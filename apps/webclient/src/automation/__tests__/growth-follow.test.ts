import { expect, it } from 'vitest';
import type { GrowthFollowEntry, GrowthFollowView, GrowthView } from '@recued/contracts';
import { render } from '../growth-follow.js';

const note:GrowthFollowEntry={id:'later',work:'baker',reply:'first',recorded:1,date:'2026-12-15',
  question:'How long for <buns>?',next:'Check </textarea><script> with the baker.'};
const view=(row:GrowthFollowView['items'][number],notes=[note])=>({
  profile:{zone:'UTC'},cases:[{id:'source',title:'Overnight bread',
    events:[{kind:'result',note:'Keep <sample> private'}]}],
  daily:{
    today:'2026-12-15',work:[{id:'baker',cases:['source'],route:{name:'Baking club'}}],
    results:[{id:'ad',kind:'unrelated',note:'Buy more'},{id:'first',kind:'reply',date:'2026-12-14',note:'Sourdough & rye'}],
    follow:notes,followView:{items:[row],due:row.due?1:0},
  },
} as GrowthView);

it('connects the original reply to the later question and keeps private wording as text, including in corrections',()=>{
  const v=view({work:'baker',reply:'first',open:'later',due:true});
  const page=render(v,'');
  expect(page).toContain('Sourdough &amp; rye');
  expect(page).not.toContain('Buy more');
  expect(page).toContain('Due now');
  expect(page).toContain('How long for &lt;buns&gt;?');
  expect(page).not.toContain('Add next exchange');
  const correction=render(v,'later');
  expect(correction).toContain('Keep &lt;sample&gt; private');
  expect(correction).toContain('Check &lt;/textarea&gt;&lt;script&gt;');
  expect(correction).not.toContain('<script>');
});

it('opens just the chosen exchange from the daily review and leaves correction to its own button',()=>{
  const v=view({work:'baker',reply:'first',open:'later',due:true});
  const d=v.daily!;
  d.work.unshift({...d.work[0]!,id:'other'});
  d.follow!.unshift({...note,id:'other-note',work:'other',question:'Another private question'});
  d.followView!.items.unshift({work:'other',reply:'first',open:'other-note',due:true});
  d.followView!.due=2;
  expect(render(v,'')).toContain('Another private question');
  const direct=render(v,'baker');
  expect(direct).toContain('How long for &lt;buns&gt;?');
  expect(direct).toContain('data-growth="save-follow/done-later"');
  expect(direct).toContain('data-growth="follow/later"');
  expect(direct).not.toMatch(/Another private question|Save correction/);
  expect(render(view({work:'baker',reply:'first'},[]),'baker')).toContain('Save follow-up');
});

it('allows correction without a new reminder after completion and shows only history when contact stops',()=>{
  const v=view({work:'baker',reply:'first'},[{...note,done:2}]);
  expect(render(v,'')).toContain('Add next exchange');
  expect(render(v,'later')).not.toContain('follow-date');
  const closed=render(view({work:'baker'}),'later');
  expect(closed).toContain('Reminder off');
  expect(closed).toContain('Remove note');
  expect(closed).not.toMatch(/Correct follow-up|Complete follow-up|Add next exchange|Save follow-up/);
  delete v.daily!.followView;
  expect(render(v,'')).toBe('');
});
