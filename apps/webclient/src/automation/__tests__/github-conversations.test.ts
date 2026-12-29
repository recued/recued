import { describe, expect, it } from 'vitest';
import type { GithubThread, GithubView } from '@recued/contracts';
import { githubFollowUp, githubInbox, githubThreadContent } from '../github-conversations.js';

const now = Date.parse('2027-01-10T08:00:00Z');
const zone = 'America/Los_Angeles';
const thread: GithubThread = {
  id:'disc-6', project:'mill/oven', number:6, kind:'discussion', action:'comment', author:'baker',
  url:'https://github.com/mill/oven/discussions/6#discussioncomment-13', commentId:13, at:now-500,
  title:'Steam in the <morning>', excerpt:'<img src=x onerror=bad()>', ready:true, state:'promised',
  tag:'v3.1', updated:now-500, released:now-100, note:'Check the <timer>',
  history:[{at:now-5000,state:'waiting',note:'Ask <Jo>'}],
};
const view: GithubView = {revision:8, installed:true, now, threads:[thread]};
const detail = (changes:Partial<GithubThread>={}) => githubThreadContent({...thread,...changes},zone,now);

describe('GitHub conversation review',()=>{
  it('keeps the promise in view when there is new activity and the release arrives',()=>{
    const html = githubInbox(view,zone);
    expect(html).toContain('Needs attention');
    expect(html).toContain('Promised');
    expect(html).toContain('v3.1');
    expect(html).toContain('New activity');
    expect(html).toContain('Released');
    expect(html).toContain('Steam in the &lt;morning&gt;');
    expect(html).not.toContain('<morning>');
    const page = detail();
    expect(page).toContain('Check the &lt;timer&gt;');
    expect(page).toContain('Ask &lt;Jo&gt;');
    expect(page).not.toContain('<img');
    expect(page).toContain('href="'+thread.url+'"');
  });

  it('links to the exact issue comment and declines unrelated links',()=>{
    const url='https://github.com/mill/oven/issues/6#issuecomment-13';
    expect(detail({kind:'issue',url})).toContain('href="'+url+'"');
    for(const other of ['javascript:alert(1)',url.replace('github.com','github.com.example.invalid'),
        url.replace('mill/oven','mill/salt'),url.replace('issues/6','issues/67'),url.replace('comment-13','comment-14')]) {
      expect(detail({kind:'issue',url:other})).not.toContain('href="'+other+'"');
    }
  });

  it('keeps an earlier title edit even when both edits have the same timestamp and excerpt',()=>{
    const url='https://github.com/mill/oven/discussions/6';
    const edited={...thread,url,action:'edited' as const,commentId:undefined};
    const page=detail({...edited,recent:[{...edited,title:'Old <title>'}]});
    expect(page).toContain('Old &lt;title&gt;');
    expect(page).not.toContain('<title>');
  });

  it('keeps saved decisions and the clear action available after uninstalling the pack',()=>{
    const html=githubInbox({...view,installed:false},zone);
    expect(html).toContain('mill/oven');
    expect(html).toContain('Clear');
    expect(githubInbox({...view,threads:[]},zone)).not.toContain('Clear');
  });

  it('offers account settings only when the server supports them and can clear an otherwise empty review',()=>{
    expect(githubInbox(view,zone)).not.toContain('Save usernames');
    const html=githubInbox({...view,installed:false,threads:[],ownLogins:['baker','mill']},zone);
    expect(html).toContain('baker\nmill');
    expect(html).toContain('Save usernames');
    expect(html).toContain('Clear saved conversations');
  });

  it('identifies a quiet update and still shows the incoming reply it followed',()=>{
    const question={...thread,forReview:true as const,author:'jo',excerpt:'What time?'};
    const latest:GithubThread={...thread,author:'ci',actor:'bot',excerpt:'Check complete',recent:[question]};
    const html=githubInbox({...view,threads:[latest]},zone);
    expect(html).toContain('Bot');
    expect(html).toContain('New reply');
    expect(html).toContain('@jo');
    const page=detail(latest);
    expect(page).toContain('For review');
    expect(page).toContain('What time?');
    expect(detail({actor:'owner'})).toContain('Your account');
    expect(detail({author:'',actor:'unknown'})).toContain('Sender unknown');
  });

  it('separates quiet history from waits the owner chose',()=>{
    const historyOnly:GithubThread={...thread,actor:'owner',state:'waiting',tag:undefined,released:undefined,
      updated:undefined,note:undefined,ready:false,history:[]};
    const html=githubInbox({...view,threads:[historyOnly]},zone);
    expect(html).toContain('Activity only');
    expect(html).not.toContain('Following');
    expect(html).not.toContain('Needs attention');
  });
});

describe('Private follow-up',()=>{
  const read=(values:Record<string,string>)=>{
    const form=new FormData();
    for(const [key,value] of Object.entries(values)) form.set(key,value);
    return githubFollowUp(form,zone,now);
  };

  it('uses the server zone for a due time and leaves out an inactive release tag',()=>{
    expect(read({state:'promised',note:'  Retest the timer  ',when:'date',due:'2027-07-01T08:30',tag:'v0'}))
      .toEqual({state:'promised',note:'Retest the timer',due:Date.parse('2027-07-01T15:30:00Z')});
  });

  it('can wait for new activity alone or ask for a future reminder',()=>{
    expect(read({state:'waiting',due:'',tag:'unused'})).toEqual({state:'waiting'});
    expect(read({state:'waiting',due:'2027-01-10T00:01'})).toEqual({state:'waiting',due:now+60_000});
    expect(()=>read({state:'waiting',due:'2027-01-10T00:00'})).toThrow(/future/);
  });

  it('requires both a description and a valid reminder for a promise',()=>{
    expect(()=>read({state:'promised',note:'  ',when:'tag',tag:'v1'})).toThrow(/promised/);
    expect(()=>read({state:'promised',note:'Retest',when:'tag',tag:'v 1'})).toThrow(/tag/);
    expect(()=>read({state:'promised',note:'Retest',when:'date',due:''})).toThrow(/date/);
  });

  it('does not move a promise to a different time during a clock change',()=>{
    for(const due of ['2027-03-14T02:15','2027-11-07T01:15','2027-02-30T09:00']) {
      expect(()=>read({state:'promised',note:'Retest',when:'date',due})).toThrow();
    }
  });

  it('keeps the exact tag and does not reuse a hidden date or the old promise on reply',()=>{
    expect(read({state:'promised',when:'tag',tag:'  Release-2.4  ',note:'Report back',due:'2027-07-01T08:30'}))
      .toEqual({state:'promised',tag:'Release-2.4',note:'Report back'});
    expect(read({state:'needs_reply',when:'none',note:' ',tag:'Release-2.4'})).toEqual({state:'needs_reply'});
  });
});
