import {
  conversationLabels, githubConversation, githubDiscussionUrl, growthCanDraft, growthCanWatch, growthChannels, growthChecks, growthNeedsDiscussion, growthSourceSelected, growthSources, type GrowthCase,
  type GrowthChannel, type GrowthDraft, type GrowthProfile, type GrowthView,
} from '@recued/contracts';
import { e } from '@recued/ui-shared';
import { daily, decisions, external, suggestion } from './growth-daily.js';
import { recorded } from './growth-results.js';
import { button, times, when } from './growth-setup.js';

const sourceOf = (c: GrowthCase) => c.source === 'owner' ? 'Your link' :
  c.source==='feed' && githubDiscussionUrl(c.url) ? 'GitHub Discussion' : growthSources[c.source];
const checks = (v: GrowthView) => `<div class="growth-row">
  ${v.profile?.sources.length && v.can_read ? button('run/discover','Run now',true) : ''}
  ${button('capture','Add a link')}
  ${v.cases.some(c=>c.watching) && v.can_read ? button('run/responses','Check discussions') : ''}
  ${v.profile?.channels.includes('article') && (v.cases.length || v.daily?.work.length) ? button('run/plan','Plan an article') : ''}
  ${v.cases.length||v.daily ? button('run/performance','Review performance') : ''}
</div>`;
function caseLabel(c: GrowthCase, zone: string, now: number) {
  if (c.dismissed) return 'Dismissed';
  if (c.updates.length) return 'New activity';
  if (c.follow_up) return (c.follow_up <= now ? 'Follow up now' : 'Follow up · ' + when(c.follow_up,zone));
  if (c.conversation) return conversationLabels[c.conversation.state];
  return c.events.length ? 'Reviewed' : 'To review';
}
function caseButton(c: GrowthCase, zone: string, now: number) {
  return `<button type="button" class="growth-case" data-growth="case/${e(c.id)}">
    <span class="growth-between"><small>${e(sourceOf(c))} · ${e(caseLabel(c,zone,now))}</small>
    <strong>${c.score}/100</strong></span>
    <b>${e(c.title)}</b>
    <span>${e(suggestion(c)||c.reasons.join(' · '))}</span>
  </button>`;
}
export function review(v: GrowthView, p: GrowthProfile, now: number) {
  const live = v.cases.filter(c=>!c.dismissed);
  const ready = live.filter(c=>c.updates.length || (c.follow_up ? c.follow_up<=now : !c.events.length));
  const later = live.filter(c=>!ready.includes(c));
  const last = v.history[0];
  const top=`<section>
    <div class="growth-between"><h3>${e(p.business)}</h3>${button('schedule',v.state==='active'?'View schedule':v.state==='paused'?'Schedule paused':'Preview schedule')}</div>
    <p>${v.next ? 'Next check · '+e(when(v.next,p.zone))+' · '+e(p.zone) : v.state==='paused' ? 'Paused · manual runs are available' : 'Manual runs only'}</p>
    ${v.running ? '<p>A check is running. Refresh for results.</p>'+button('refresh','Refresh') : checks(v)}
    ${!v.can_read && p.sources.length ? '<p>Public searches unavailable. Check server pause and permission to get web addresses.</p>' : ''}
    ${last ? `<div class="growth-note"><strong>Last run · ${e(when(last.at,p.zone))}</strong>
      <p>${last.added} new · ${last.activity} discussion updates</p>
      ${last.issues.concat(last.notes).map(s=>'<p>'+e(s)+'</p>').join('')}
      ${last.contribution&&v.daily?.work.some(w=>w.id===last.contribution)?button('work/'+last.contribution,'Review contribution'):''}
      ${last.planned && v.cases.some(c=>c.id===last.planned) ? button('article/'+last.planned,'Review article') : ''}</div>` : ''}
    ${v.notice ? `<div class="growth-row">${e(v.notice)} ${button('acknowledge','Clear notice')}</div>` : ''}
  </section>`;
  if(v.daily && p.review) return top+daily(v,p,now,c=>caseButton(c,p.zone,now));
  return top+`<h3>Ready for review · ${ready.length}</h3>
  ${ready.length ? ready.sort((a,b)=>Number(!!b.updates.length)-Number(!!a.updates.length)||b.score-a.score)
    .map(c=>caseButton(c,p.zone,now)).join('') :
    '<p>No open items. Run a search or add a discussion, newsletter or creator link to get started.</p>'}
  ${later.length ? `<details><summary>Following up and reviewed · ${later.length}</summary>
    ${later.map(c=>caseButton(c,p.zone,now)).join('')}</details>` : ''}`;
}

export function schedule(v: GrowthView, p: GrowthProfile, sample = false) {
  const active = v.state === 'active', paused = v.state === 'paused';
  const preview=v.criteria_preview;
  const projects=p.github?.all ? 'across public GitHub' : 'in '+p.github?.projects.join(', ');
  const timesList = times(v.next_checks,p.zone);
  const available = v.can_schedule && (!p.sources.length || v.can_read);
  return `<section><h3>${sample ? 'Rehearsal · examples only' : active ? 'Scheduled checks' : 'Preview schedule'}</h3>
    ${sample&&p.review?'<div class="growth-note"><strong>Example week · no actions</strong><p>Two readers ask the same question. Check both sources, keep one idea and choose a venue. The samples below show the writing step after you confirm the rules and proof.</p></div>':''}
    <p>${sample ? 'No web requests, model calls or saved changes. The samples use local English templates.' :
      'Each run prepares a private review in Automation. Today shows new items and reminders.'}</p>
    <div class="growth-note"><strong>${e(p.time)} · ${e(p.zone)}</strong>
      ${timesList || 'Choose a public source or a weekly check in Setup.'}</div>
    ${p.review ? `<p>Review up to three suggestions. Keep up to ${p.review.capacity} contributions each week. Discovery won't draft.${p.sort?' AI sorts new finds in one call for each search.':''} Monday planning needs a kept idea with proof and a destination.</p>` : ''}
    ${p.discussions?.length?`<p>Read recent public GitHub Discussions in ${e(p.discussions.join(', '))}. Only opening posts are checked. Search terms stay on this server for this read.</p>`:''}
    ${p.feeds?.length?`<p>Read exactly these public feeds · ${e(p.feeds.join(', '))}. Terms are matched locally.</p>`:''}
    ${p.sources.some(s=>s!=='feed') ? `<p>Searches ${e(p.sources.filter(s=>s!=='feed').map(s=>s==='forum' && p.forum ? p.forum.host :
      s==='github' && p.github ? 'GitHub issues '+projects : growthSources[s]).join(', '))} for ${e([...p.topics,...p.competitors].join(', '))}.</p>` : ''}
    ${p.github?.all ? `<p>${p.github.replies && p.github.projects.length ? 'Assisted GitHub replies only in '+e(p.github.projects.join(', '))+'.' : 'Assisted GitHub replies are off.'}</p>` : ''}
    ${growthNeedsDiscussion(p.criteria) ? '<p>Discovery also reads recent public comments on matching issues. A sample can miss earlier replies.</p>' : ''}
    ${p.criteria?.instructions ? `<p>${p.sort && p.criteria.maxDaily!==0 ? 'AI sorting uses your instructions when available.' : 'Sorting instructions are saved but inactive.'} Local ranking does not check them.</p>` : ''}
    ${sample && preview ? `<div class="growth-note"><strong>Try these filters on saved finds</strong>
      <p>${preview.accepted} pass · ${preview.excluded} filtered out · ${preview.keptExcluded} of those were kept by you.</p>
      <p>Uses saved public details only. Missing facts can rule a find out. No new search or AI review. Your saved work stays in place.</p></div>` : ''}
    <p>${p.model==='off' ? 'Local templates only.' : e(p.model)+' · up to '+p.daily_calls+' AI calls a day. Checks stop using AI after '+p.daily_tokens+' tokens.'}
      Review every draft before using it. Recued won’t post, publish, contact anyone or buy ads.</p>
    ${sample ? '' : active ? button('pause','Pause schedule') : !available ?
      '<p>Scheduling unavailable. Check Automation and web access.</p>' : timesList ? button(paused?'resume':'start',paused?'Resume schedule':'Switch on schedule',true) : ''}
    ${!sample && (active||paused) ? button('manual','Switch to manual') : ''}
  </section>`;
}
function proof(f: GrowthDraft['evidence'][number]) {
  return `<p>${e(f.fact)} ${external(f.url,new URL(f.url).hostname)}</p>`;
}

function sourceChanges(d: GrowthDraft, p: GrowthProfile) {
  const previous = d.evidence.filter(f=>!p.evidence.some(now=>now.url===f.url && now.fact===f.fact));
  if (!previous.length) return '';
  return `<div class="growth-note"><strong>A fact or source changed in Setup</strong>
    <p>This draft originally used older information. Check any claims before using it.</p>
    <details><summary>Compare sources</summary><h4>Removed or changed</h4>${previous.map(proof).join('')}
      <h4>Current facts</h4>${p.evidence.map(proof).join('')}</details></div>`;
}

function evidence(d: GrowthDraft) {
  return `${d.outline?.length ? '<h4>Article plan</h4><ol>'+d.outline.map(s=>'<li>'+e(s)+'</li>').join('')+'</ol>' : ''}
    <h4>Check the claims</h4>${d.evidence.map(proof).join('')}`;
}
export function samples(v: GrowthView, p: GrowthProfile) {
  return schedule(v,p,true) + (v.sample ?? []).map(c => {
    const d = c.drafts[0]!;
    return `<section><small>${e(growthChannels[d.channel])} · example</small>
      <h3>${e(d.title)}</h3>${evidence(d)}<p class="growth-pre">${e(d.text)}</p></section>`;
  }).join('') + '<footer>'+button('back-setup','Back to setup')+button('save-sample','Save for manual use',true)+'</footer>';
}
export function history(v: GrowthView, p: GrowthProfile, now: number) {
  return `<section><h3>Today’s AI usage · ${e(p.zone)}</h3>
    <p>${v.usage.calls} / ${p.daily_calls} calls · ${v.usage.tokens} reported tokens · threshold ${p.daily_tokens}</p>
    ${p.sort&&v.can_criteria?`<p>${v.usage.evaluated??0}${p.criteria?.maxDaily!==undefined?' / '+p.criteria.maxDaily:''} finds sent for AI sorting today</p>`:''}
    ${v.usage.unknown ? '<p>Usage unavailable for a call. Templates only until the next local day.</p>' : ''}
    <p>Reports count retained cases and outcomes you record. They don’t measure visits or confirm delivery.</p>
    ${button('run/performance','Review performance')}</section>
    ${v.daily?.archive?.length?`<details><summary>Archived sources · ${v.daily.archive.length}</summary>
      ${v.daily.archive.map(c=>`<section>${external(c.url,c.title)}<p>${e(c.excerpt)}</p>
        ${c.events.map(ev=>'<p>'+e(ev.note)+'</p>').join('')}
        ${c.drafts.map(d=>'<strong>'+e(d.title)+'</strong><p class="growth-pre">'+e(d.text)+'</p>').join('')}</section>`).join('')}</details>`:''}
    ${v.cases.some(c=>c.dismissed) ? `<details><summary>Dismissed cases</summary>${v.cases.filter(c=>c.dismissed).map(c=>caseButton(c,p.zone,now)).join('')}</details>` : ''}
    <h3>Recent runs</h3>
    ${v.history.map(run=>`<section>
      <small>${e(when(run.at,p.zone))} · ${run.scheduled ? 'Scheduled' : 'Manual'}</small>
      <strong>${e(run.checks.map(k=>growthChecks[k]).join(' · ') || 'Prepare a draft')}</strong>
      <p>${run.added} new · ${run.activity} discussion updates</p>
      ${[...run.issues,...run.notes].map(s=>'<p>'+e(s)+'</p>').join('')}
      ${run.contribution&&v.daily?.work.some(w=>w.id===run.contribution)?button('work/'+run.contribution,'Review contribution'):''}
      ${run.planned && v.cases.some(c=>c.id===run.planned) ? button('article/'+run.planned,'Review article') : ''}
    </section>`).join('') || '<p>No checks yet.</p>'}`;
}
export function capture() {
  return `<section><h3>Add an opportunity</h3>
    <p>Bring a question from a community, a newsletter or an editorial contact. Recued uses only the details you enter.</p>
    <label>Title<input name="title" maxlength="180"></label>
    <label>Public link<input name="url" type="url" placeholder="https://…" maxlength="500"></label>
    <label>Why is it a good fit?<textarea name="excerpt" rows="4" maxlength="350"></textarea></label>
    ${button('add','Add for review',true)}</section>`;
}
function draftEditor(c: GrowthCase, d: GrowthDraft, p: GrowthProfile) {
  const done = c.events.find(v=>v.channel===d.channel && v.kind==='completed');
  const locked = !!p.review || !!done || !!c.dismissed || !p.channels.includes(d.channel) || !growthCanDraft(c,d.channel,p);
  return `<section>
    <small>${e(growthChannels[d.channel])} · ${d.author==='model' ? 'AI draft' : d.author==='owner' ? 'Edited by you' : 'Local template'}</small>
    ${evidence(d)}${sourceChanges(d,p)}
    <label>Draft title<input name="draft-title" maxlength="240" value="${e(d.title)}"${locked?' readonly':''}></label>
    <label>Draft text<textarea name="draft-text" rows="11" maxlength="10000"${locked?' readonly':''}>${e(d.text)}</textarea></label>
    ${locked ? `<p>${done ? 'Marked complete by you · '+e(done.note) : 'Saved for reference'}</p>` :
      `<p>Verify claims, community rules and consent. Save edits before using this draft.</p>
      <div class="growth-row">${button('edit','Save edits')}${d.author==='template' && p.model!=='off' ? button('draft/'+d.channel,'Try AI draft') : ''}
        ${button('handoff','Review next step',true)}</div>
      <details><summary>Already used this draft?</summary>
        <p>Record a manual action and remind me in 3 days. This doesn’t send or publish.</p>
        <label>Where did you use it?<input name="completed" maxlength="350" placeholder="Publication link or a short note"></label>
        ${button('completed','Mark complete')}</details>`}
  </section>`;
}
function conversation(c:GrowthCase,zone:string) {
  const f=c.conversation;
  return `<section><h3>Conversation on GitHub</h3>
    <p>Check replies on GitHub and post there yourself. These notes and reminders stay in this campaign.</p>
    ${f?`<strong>${e(conversationLabels[f.state])}${f.due?' · '+e(when(f.due,zone)):''}</strong>
      ${f.note?'<p class="growth-pre">'+e(f.note)+'</p>':''}
      <details><summary>Earlier decisions</summary>${f.history.map(entry=>
        `<p>${e(when(entry.at,zone))} · ${e(conversationLabels[entry.state])} ${e(entry.note??'')}${entry.due?' · Due '+e(when(entry.due,zone)):''}</p>`).join('')}</details>`:''}
    <label>What did you say or promise?<textarea name="conversation-note" maxlength="600" rows="2"></textarea></label>
    <label>Remind me when waiting or making a promise<select name="conversation-days">
      <option value="1">Tomorrow</option><option value="3" selected>In 3 days</option>
      <option value="7">In a week</option><option value="14">In 2 weeks</option><option value="30">In 30 days</option>
    </select></label>
    <div class="growth-row">${button('conversation/needs_reply','Needs my reply')}${button('conversation/waiting','Waiting for them')}
      ${button('conversation/promised','Record promise')}${button('conversation/resolved','Resolve')}</div></section>`;
}

export function caseDetail(c: GrowthCase, p: GrowthProfile, selected: GrowthChannel | undefined, now: number, v:GrowthView) {
  const current = c.drafts.find(d=>d.channel===selected);
  const choices = p.review ? [] : p.channels.filter(k=>growthCanDraft(c,k,p));
  const channels = [...new Set([...choices,...c.drafts.map(d=>d.channel)])];
  const canWatch = growthCanWatch(c,p);
  return `<section>
    <div class="growth-between"><small>${e(sourceOf(c))} · ${e(caseLabel(c,p.zone,now))}</small>
      <strong>${c.score}/100</strong></div>
    <h3>${external(c.url,c.title)}</h3>
    ${c.published ? '<small>'+e(when(c.published,p.zone))+'</small>' : ''}
    <p>${e(c.excerpt)}</p><p>${e(c.reasons.join(' · '))}</p>
    ${c.issue?`<p>At discovery · ${c.issue.state==='open'?'Open':'Closed'}${c.issue.comments===undefined?'':' · '+c.issue.comments+' comments'}${c.issue.updated?' · Updated '+e(when(c.issue.updated,p.zone)):''}</p>`:''}
    ${c.issue?.discussion?.text?`<details><summary>Public comments at discovery${c.issue.discussion.partial?' · partial sample':''}</summary>
      <p class="growth-pre">${e(c.issue.discussion.text)}</p></details>`:''}
    ${p.sort && p.criteria?.instructions && !c.sorted && c.source!=='owner'?'<p>Ranked locally. AI has not checked your instructions.</p>':''}
    ${suggestion(c) ? '<p>AI suggests · <strong>'+e(suggestion(c))+'</strong></p>' : ''}
    ${!growthSourceSelected(c,p) ? '<p class="growth-note">This source is no longer selected. Reconnect it in Setup to prepare or use drafts.</p>' :
      c.source==='feed' && githubDiscussionUrl(c.url) ? '<p class="growth-note">Only the opening post is available here. Check the project rules and any replies on GitHub.</p>' :
      c.source==='github' ? growthCanDraft(c,'reply',p) ? '' : '<p class="growth-note">AI drafts are off for this project. Check its rules and write your own comment.</p>' :
      !growthCanDraft(c,'pitch',p) ? '<p class="growth-note">Hacker News is research only. Write anything you post there yourself. Articles here are for your own site.</p>' : ''}
    ${!growthCanDraft(c,'reply',p) && growthCanDraft(c,'pitch',p) && c.source!=='podcasts' ? '<p class="growth-note">Use this for research. Write your own comments. Only pitch through a separate editorial contact that accepts proposals.</p>' : ''}
    ${canWatch && !c.dismissed ? `<div class="growth-row">
      ${button(c.watching?'unwatch':'watch',c.watching?'Stop watching':'Watch discussion')}
      <span>${p.responses?'Every 6 hours when scheduled':'Run Check discussions manually'} · first check sets the baseline.</span></div>` : ''}
    ${c.updates.length ? '<h4>New public comments · may be unrelated</h4>'+c.updates.map(u=>external(u.url,u.text)).join('') : ''}
  </section>
  ${!c.dismissed && v.daily ? decisions(c,v):''}
  ${v.daily?.replyReporting?v.daily.work.filter(w=>w.cases[0]===c.id && w.route?.channel==='reply' && w.draft)
    .map(w=>recorded(v.daily!,w)).join(''):''}
  <div class="growth-row">${channels.map(k=>c.drafts.some(d=>d.channel===k)
    ? button('show/'+k,growthChannels[k],k===selected) : c.dismissed ? '' : button('draft/'+k,'Prepare '+growthChannels[k].toLowerCase())).join('')}</div>
  ${current ? draftEditor(c,current,p) : !p.review && !choices.length ? '<p>Research only with your current channels.</p>' : ''}
  ${!c.dismissed && v.daily && v.can_discussions && githubConversation(c.url) ? conversation(c,p.zone) : ''}
  ${c.dismissed ? '' : `<section><h3>Follow up</h3>
    ${c.conversation&&c.conversation.state!=='resolved'?'':`<div class="growth-row">${button('reviewed','Mark reviewed')}${button('follow_up','Remind me in 3 days')}${button('dismiss','Dismiss case')}</div>`}
    ${v.daily?`<label>Private case note<input name="result" maxlength="350"></label>
      <p>Case notes stay here. Record a post or response on the contribution to include it in History.</p>
      ${button('result','Save note')}`:`<label>What happened?<input name="result" maxlength="350" placeholder="A reply, referral, signup or other outcome"></label>
      ${button('result','Record outcome')}`}</section>`}
  ${c.events.length ? `<section><h3>Case history</h3>${c.events.map(event=>`<p>${e(when(event.at,p.zone))} · ${e(event.channel ? growthChannels[event.channel]+' · ' : '')}${e(event.note)}</p>`).join('')}</section>` : ''}`;
}

export interface GrowthDestinations { mail: { slug:string; address:string }[]; wordpress:boolean }
export function handoff(c: Pick<GrowthCase,'url'>, d: GrowthDraft, destinations: GrowthDestinations, p: GrowthProfile) {
  const pitch = d.channel==='pitch';
  return `<section><h3>Review ${e(growthChannels[d.channel].toLowerCase())}</h3>
    ${sourceChanges(d,p)}
    <strong>${e(d.title)}</strong><p class="growth-pre">${e(d.text)}</p>
    ${button('copy','Copy text')}
    ${d.channel==='reply' ? `<p>Open the original discussion, check its rules and post yourself if allowed. ${external(c.url,'Open discussion')}</p>` : ''}
    ${pitch ? `<p>Check whether ${external(c.url,'the creator')} welcomes pitches. Use a public editorial contact only.</p>` : ''}
    ${pitch && destinations.mail.length ? `<label>From<select name="sender">${destinations.mail.map(m=>`<option value="${e(m.slug)}">${e(m.address)}</option>`).join('')}</select></label>
      <label>Editorial contact<input type="email" name="recipient" autocomplete="off" maxlength="254"></label>
      <p>Save one local draft. Review the recipient and choose Send separately in Mail.</p>${button('mail','Save draft in Mail',true)}` :
      pitch ? '<p>No sending mailbox available. Copy the draft to your own editor.</p>' : ''}
    ${d.channel==='article' ? `<p>Copy into your site’s editor and review the final page before publishing.</p>
      ${destinations.wordpress ? '<p>Check the WordPress site, content and account. The recipe can create a draft. Publish separately in WordPress.</p>'+button('wordpress','Review WordPress draft',true) :
        '<p>Install WordPress for its separate post draft recipe. Other destinations use manual copy.</p>'}` : ''}
    <p>Copying or saving a draft never marks the case complete.</p></section>`;
}
