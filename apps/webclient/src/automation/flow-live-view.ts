import { LIVE_CASE_GROUPS, type AutomationHistoryPage, type LiveCase, type LiveCaseGroup, type LiveCasesPage,
  type BookingAlternatives, type ExplainMailResult, type MailWorkSearchResult } from '@recued/contracts';
import { e, counted } from '@recued/ui-shared';
import { serializeChatSessionAddress } from '../shell/route.js';
import { caseFlow } from './flow-case-history.js';
import { option } from './flow-preview.js';
import { when } from './flow-model.js';
import type { Improvement } from './flow-improvements.js';
import type { FlowChange } from './flow-changes.js';

export const liveButton = (id: string, label: string, primary=false) =>
  `<button type="button" data-live="${e(id)}" class="${primary ? 'af-primary' : ''}">${e(label)}</button>`;
const linkButton = (id:string,label:string) =>
  `<button type="button" class="lc-link" data-live="${e(id)}">${e(label)} →</button>`;
const panel = (title:string,content:string) => `<section class="lc-panel"><h2>${e(title)}</h2>${content}</section>`;
const list = (items: string[]) => `<ul>${items.map(item=>`<li>${e(item)}</li>`).join('')}</ul>`;
const tones: Record<LiveCaseGroup,string> = {
  attention:'#dc922d', waiting:'#509ead', working:'#8d80c8', completed:'#31947b', closed:'#8996a4',
};
export const caseName = (row: Pick<LiveCase,'case_id'|'name'>) => row.name || 'Case ' + row.case_id.slice(-6);
export const groupsPanel = (data: LiveCasesPage, mail:boolean) => {
  const groups = (Object.keys(LIVE_CASE_GROUPS) as LiveCaseGroup[]).filter(g=>data.counts[g] || data.group===g);
  const n = groups.reduce((sum,key)=>sum+data.counts[key],0);
  const outcomes = data.outcomes.map(o=>`${o.count} · ${e(o.name)}`).join(' &nbsp; ');
  const strip = groups.filter(key=>data.counts[key]).map(key=>
    `<i style="flex:${Number(data.counts[key])};--tone:${tones[key]}"></i>`).join('');
  const branches = groups.map(key=>`<li><button type="button" data-live="group:${key}" style="--tone:${tones[key]}"
    class="lc-branch" aria-pressed="${data.group===key}" aria-controls="lc-detail">
    <b>${e(String(data.counts[key]))}</b><span>${e(LIVE_CASE_GROUPS[key])}
    ${key===data.group && data.cases[0] ? `<small>${e(data.cases[0].reason)}</small>` : ''}</span></button></li>`).join('');
  return panel('Where cases stand',`<div class="af-between lc-main"><span>All cases in view</span><b>${n}</b></div>
    ${n ? `<ol class="lc-path">${branches}</ol>` : '<p>No cases in this period.</p>'}
    ${strip ? `<div class="lc-strip" aria-hidden="true">${strip}</div>` : ''}
    ${outcomes ? `<h3>Recorded outcomes</h3><p>${outcomes}</p><small>Includes results in cases that still need attention.</small>` : ''}
    ${mail ? `<div class="lc-line">${linkButton('why','Why didn’t this email get a reply?')}</div>` : ''}`);
};

export const selection = (data: LiveCasesPage, id?:string) => {
  const {cases, next_cursor} = data;
  return cases.length>1 || next_cursor ? `<label>Choose a case<select id="lc-picker">
    ${cases.map(row=>option(row.case_id,caseName(row)+' · '+row.reason+' · '+when(row.updated_at),row.case_id===id)).join('')}
  </select></label>${next_cursor ? linkButton('more','Load older cases') : ''}` : '';
};

export const casePanel = (item:LiveCase, page:AutomationHistoryPage, draft:BookingAlternatives|undefined, canImprove:boolean, review?:string) => {
  const {life, chat_session_id:chat} = page.current;
  const history = caseFlow(page).steps;
  const current = history.at(-1);
  const steps = history.slice(0,-1).slice(-4).map(step =>
    `<li><time>${step.at ? e(when(step.at)) : ''}</time><span>${e(step.title)}${step.text ? `<small>${e(step.text)}</small>` : ''}</span></li>`);
  const loss = item.conflict;
  const saved = draft?.kept || loss?.kept;
  const canDraft = loss && !saved && !life.closed && !life.taken_over && !page.pending && !page.current.waiting?.length && chat;
  const conflict = loss ? `<div class="lc-wash"><strong>Time unavailable</strong><p>${e(loss.wanted)} was missing from the calendar’s openings at the last check.</p>${
    saved ? '<strong>Draft saved in Chat. Nothing sent.</strong>' : draft ? `<p>${e(draft.body)}</p>
      <small>Check the times again and save this reply in the case Chat. You choose whether to send it there.</small>
      <div class="af-row">${liveButton('keep','Save draft in Chat',true)}${liveButton('discard','Discard draft')}</div>` :
    canDraft ? `${loss.draft ? `<p>${e(loss.draft)}</p><small>Prepared at the earlier check. Openings can change.</small>` : ''}
    <div class="af-row">${review?liveButton('review',review,true):''}${liveButton('prepare',loss.draft?'Check openings again':'Prepare two new options',!review)}</div>
    <small>Reads the booking calendar. No message or booking will be made.</small>` : '<small>Check the case in Chat before replying.</small>'}</div>` : '';
  return `<div class="lc-label">${e(item.reason)}</div><h2>${e(caseName(item))}</h2>
    ${current ? `<p>${e(current.text)}</p>` : ''}
    ${item.next_at ? `<p>Next scheduled check or reminder · ${e(when(item.next_at))}</p>` : ''}
    ${steps.length ? `<ol class="lc-list">${steps.join('')}</ol>` : ''}
    ${conflict}
    ${item.follow_up ? `<details class="lc-line"><summary>Change my follow-up reminder</summary>
      <p>Currently due ${e(when(item.follow_up.due_at))}. Only you will be notified if there is no reply.</p>
      <div class="af-row">${[1440,2880].filter(minutes=>minutes!==item.follow_up!.minutes && item.follow_up!.sent_at+minutes*60000>Date.now())
        .map(minutes=>liveButton('timing:'+minutes,'After '+minutes/60+' hours')).join('') || 'The other reminder times have passed.'}</div></details>`:''}
    <div class="af-row">${!loss && review?liveButton('review',review,true):''}
    ${chat ? `<a href="${e(serializeChatSessionAddress({sessionId:chat}))}">${saved ? 'Review draft in Chat' : 'Open case in Chat'} →</a>` : ''}
    ${page.pending ? '<a href="#approvals">Review approvals →</a>' : ''}
    ${page.current.waiting?.length ? '<a href="#today/stream">Review timed actions →</a>' : ''}
    ${!life.closed ? liveButton('hold',life.handed_over ? 'Hand back' : 'Take over') : ''}
    ${liveButton('history','Full history')}</div>
    ${canImprove ? `<div class="lc-line"><h3>Next time</h3><p>Only this case changes unless you apply a new rule.</p>
      <div class="af-row">${liveButton('once','Just this time') + liveButton('improve',loss?'Draft alternatives next time':'Review a rule for this case')}</div></div>` : ''}`;
};

export interface SearchState { query:string; matches?:MailWorkSearchResult; selected?:number; why?:ExplainMailResult }
export const whyPanel = ({query,matches,selected,why}:SearchState) => `<h2>Why no reply?</h2>
  <p>Find an email to check the saved decision. This won’t start the automation.</p>
  <form id="lc-search"><label>Subject or sender<input required name="query" maxlength="200" value="${e(query)}"></label>
    <div class="af-row"><button class="af-primary" type="submit">Find email</button>${liveButton('close-search','Back to cases')}</div></form>
  ${matches ? `${matches.warnings.map(w=>`<p>${e(w)}</p>`).join('')}
    ${matches.emails.length ? `<div class="lc-line"><label>Email<select id="lc-email">${option('','Choose an email') +
      matches.emails.map((m,i)=>option(i,[m.subject||'Untitled',m.sender_name||m.from,m.slug].join(' · '),i===selected)).join('')}</select></label></div>` : '<p>No matching email found.</p>'}` : ''}
  ${why ? `<div class="lc-wash"><strong>${why.recorded ? 'Recorded decision' : 'Current check only · no saved decision'}</strong>
    <p>${e(why.reason)}</p>${why.case_id ? linkButton('why-history','See case history') : ''}</div>` : ''}`;
export const improvementPanel = (items: Improvement[],pick?:Improvement,saved?:string) => panel('Review a change',
  `<p>Suggestions use recent corrections and booking checks. You decide what to apply.</p>
  ${!items.length ? '<p>No supported changes for the recorded decisions yet.</p>' : ''}
  ${items.map(item=>`<button class="lc-branch lc-choice" type="button" data-live="pick:${e(item.id)}"
    aria-pressed="${item===pick}" aria-controls="lc-detail"><span>
    ${item.id===saved?'<small>Saved draft</small>':item.suggested ? '<small>Suggested from your choices</small>' : ''}
    ${e(item.title)}<small>${e(item.reason)}</small></span></button>`).join('')}`);

export const comparisonPanel = (pick: Improvement | undefined, data:LiveCasesPage, saved?:string, paired=false) => !pick ?
  `<h2>Nothing to change yet</h2><p>After matching decisions or a calendar conflict, come back to check what could change.</p>` :
  `<div class="lc-label">What would change?</div><h2>${e(pick.title)}</h2>
  <p>${!pick.id.startsWith('grid-') ? 'Recorded checks from the past 30 days.' :
    `Last ${counted(data.review?.actions.length ?? 0, 'decision')} in 30 days.${data.review?.more?' Earlier decisions are excluded.':''}`} Nothing is being replayed.</p>
  ${list(pick.lines)}
  ${pick.examples.length ? `<details><summary>See examples</summary>
    ${pick.examples.map((id,i)=>`<div>${linkButton('example:'+i,'Case '+id.slice(-6))}</div>`).join('')}</details>` : ''}
  <div class="lc-line"><small>Saving remembers this choice ${paired?'on the paired server':'in this browser'}. Review it again before applying.</small>
  <div class="af-row">${liveButton('review','Review and apply',true)}
    ${pick.id===saved ? liveButton('forget','Remove saved draft') : liveButton('save','Save rule as draft')}</div></div>`;

export const confirmPanel = (change:FlowChange) => `<h2>${e(change.title)}</h2>${list(change.lines)}
  <div class="af-row">${change.readOnly?'':liveButton('apply',change.confirm,true)}${liveButton('back',change.readOnly?'Back':'Cancel')}</div>`;
