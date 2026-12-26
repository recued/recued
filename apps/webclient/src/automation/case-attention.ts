import type { AttentionCase, AttentionPage } from '@recued/contracts';
import { e } from '@recued/ui-shared';
import type { BroadcastSubscriber } from '../realtime/subscriber.js';
import { type FlowCall, caseHref, ruleHref, when } from './flow-model.js';
import { decisionLabel, openCaseDecision } from './case-decision.js';
import { DECISION_STYLES } from './case-decision-styles.js';

export interface CaseAttentionOptions {
  call: FlowCall;
  beginWork: () => () => void;
  subscribe: BroadcastSubscriber['on'];
  memory: { selected?: string; count?: number };
}

const groupSize = 3;
const groupStart = (index: number) => Math.floor(Math.max(index,0)/groupSize)*groupSize;

const age = (at: number) => {
  const min = Math.max(0,Math.floor((Date.now()-at)/60000));
  return min < 1 ? 'Just now' : min < 60 ? `${min} min ago` : min < 1440 ? `${Math.floor(min/60)} hr ago` : `${Math.floor(min/1440)} d ago`;
};

export const createCaseAttention = (doc: Document, options: CaseAttentionOptions|undefined, onChange: () => void, today=false) => {
  if (!options) return;
  const { call, beginWork, memory } = options;
  const host = doc.createElement('section');
  host.className = 'cd-queue';
  host.setAttribute('aria-label','Cases that need you');
  host.hidden = true;
  let focus: HTMLElement | undefined;
  let disposed = false;
  let epoch = 0;
  let reviewing = false;
  let notice = '';
  let nextRule = '';
  let receiptHref = '';
  let error = '';
  let rows: AttentionCase[] = [];
  let total = 0;
  let cursor: AttentionPage['next_cursor'];
  let timer: ReturnType<typeof setTimeout> | undefined;
  const render = (move=false) => {
    if (disposed || reviewing) return;
    const held = host.contains(doc.activeElement) ? doc.activeElement as HTMLElement : undefined;
    const heldHref = held?.getAttribute('href');

    host.hidden = !rows.length && !notice && !error;
    const selected = rows.findIndex(r => r.case_id === memory.selected);
    const from = groupStart(selected);
    const last = from+groupSize;
    const items = rows.slice(from,last).map((row,i) => {
      const active = i+from===selected;
      const label = decisionLabel(row);
      const href = caseHref(row.automation_id,row.case_id,!!today);
      return `<div class="cd-case" data-active="${active}">
        <button data-queue="${from+i}" type="button" aria-expanded="${active}">
          <span><strong>${e(row.name || 'Case '+row.case_id.slice(-6))}</strong> · ${e(row.automation_name)}</span>
          <small data-since="${row.since}" title="${e(when(row.since))}">${age(row.since)}</small>
        </button>
        <p>${e(row.reason)}${row.next_at ? ' · Due '+e(when(row.next_at)) : ''}</p>
        ${active ? `<div class="cd-body"><div class="cd-actions">
          ${label?`<button class="cd-primary" type="button" data-queue="decide">${e(label)}</button>`:
            row.pending?'<a class="cd-primary" href="#approvals">Review approval</a>':''}
          <a href="${e(href)}" ${!label&&!row.pending?'class="cd-primary"':''}>${label||row.pending?'What happened':'Open case'}</a>
          ${selected+1<total?'<button type="button" data-queue="next">Next case</button>':''}
        </div></div>`:''}</div>`;
    }).join('');
    host.innerHTML = `<style>${DECISION_STYLES}</style>
      <div class="cd-heading"><h2>Needs you · ${total}</h2>
        <button type="button" data-queue="refresh">Refresh</button></div>
      ${notice?`<p tabindex="-1" role="status">${e(notice)}</p>`:''}
      ${receiptHref?`<div class="cd-actions"><a href="${e(receiptHref)}">Check case history</a></div>`:''}
      ${nextRule?`<div class="cd-actions"><button type="button" data-queue="once">Just this time</button><a href="${e(nextRule)}">Use this next time…</a></div>`:''}
      ${error?`<p role="alert">${e(error)}</p>`:''}
      ${from && !error ? `<div class="cd-actions"><button type="button" data-queue="previous">Previous cases</button>
        ${from>groupSize?'<button type="button" data-queue="first">Back to oldest</button>':''}</div>` : ''}
      ${error && notice ? '' : items}
      ${total>last && !error ? `<button type="button" data-queue="more">Show next cases (${total-last})</button>`:''}`;

    const key = move ? String(selected) : held?.dataset.queue;
    const target = !move && heldHref
      ? Array.from(host.querySelectorAll('a')).find(a=>a.getAttribute('href')===heldHref)
      : key && host.querySelector<HTMLElement>(move && notice?'[role="status"]':`[data-queue="${key}"]`);
    if (target) target.focus({preventScroll:!move});
  };
  const load = async (move=false, index?:number) => {
    if (reviewing || disposed) return;
    const token = ++epoch;
    try {
      let page = await call('ai_automation.cases.attention',{});
      if (token!==epoch) return;
      if (!page?.cases) throw new Error('No case list');
      const next = [...page.cases];
      const old = rows.findIndex(r=>r.case_id===memory.selected);
      const size = Math.max(groupStart(index??old)+groupSize,memory.count??0);
      while (next.length<size && page.next_cursor) {
        const after = page.next_cursor;
        page = await call('ai_automation.cases.attention',{cursor:after});
        if (token!==epoch) return;
        next.push(...page.cases);
        if (!page.cases.length || page.next_cursor?.case_id===after.case_id) break;
      }
      rows = Array.from(new Map(next.map(r=>[r.case_id,r])).values());
      const changed = total!==page.total;
      total = page.total;
      cursor = page.next_cursor;
      const keep = index===undefined && rows.find(r=>r.case_id===memory.selected);
      memory.selected = (keep || rows[Math.min(Math.max(0,index??old),rows.length-1)])?.case_id;
      memory.count = rows.length;
      error = '';
      render(move);
      if (changed) onChange();
    } catch {
      // Earlier servers still have their ordinary Approvals and What happened paths.
      if (token===epoch && (move || !host.hidden || notice)) {
        error = 'Could not refresh these cases. Check the connection and try again.';
        render(move);
      }
    }
  };
  host.onclick = event => {
    const key = (event.target as Element).closest<HTMLElement>('[data-queue]')?.dataset.queue;
    if (!key || reviewing) return;
    const selected = rows.findIndex(r => r.case_id === memory.selected);
    const row = rows[selected];
    if (key==='refresh') { void load(true); return; }
    notice = nextRule = receiptHref = '';
    if (key==='once') { render(true); return; }
    if (key==='decide' && row) {
      const panel = host.querySelector<HTMLElement>('.cd-body')!;
      reviewing = true;
      host.querySelectorAll<HTMLButtonElement>('[data-queue]').forEach(control=>{ control.disabled=true; });
      const token = ++epoch;
      openCaseDecision(panel,row,{call,beginWork,active:()=>!disposed && token===epoch,
        close:(receipt,rule)=>{
          nextRule=rule ? ruleHref(row.automation_id,rule,today) : '';
          reviewing = false;
          notice = receipt??'';
          if (receipt) {
            receiptHref=caseHref(row.automation_id,row.case_id,today);
            // Never offer the completed action again while the next page is being read.
            rows.splice(selected,1);
            memory.selected = rows[selected]?.case_id ?? rows.at(-1)?.case_id;
          }
          render(true);
          void load(true,receipt && selected>=rows.length && cursor ? selected : undefined);
        }});
      return;
    }
    const start = groupStart(selected);
    const index = key==='first'?0:key==='next'?selected+1:key==='more'?start+groupSize:
      key==='previous'?Math.max(0,start-groupSize):Number(key);
    if (groupStart(index)+groupSize>rows.length && cursor) { void load(true,index); return; }
    if (!rows[index]) return;
    memory.selected = rows[index].case_id;
    render(true);
  };
  const off = options.subscribe('ai_automation.case_changed',()=>{
    clearTimeout(timer);
    timer = setTimeout(()=>void load(),250);
  });
  // Updating the age must not replace an editor, a link or the current keyboard focus.
  const ages = doc.defaultView?.setInterval?.(()=>{
    if (!doc.hidden && !host.hidden) host.querySelectorAll<HTMLElement>('[data-since]').forEach(node=>{
      node.textContent=age(Number(node.dataset.since));
    });
  },60_000);
  let started = false;
  return {
    empty:()=>host.hidden,
    total:()=>total,
    rememberFocus:()=>{ focus=host.contains(doc.activeElement)?doc.activeElement as HTMLElement:undefined; },
    mount(root:HTMLElement) {
      const slot=root.querySelector?.('[data-case-attention-slot]');
      if (!slot || disposed) return;
      slot.appendChild(host);
      if (focus && host.contains(focus)) focus.focus({preventScroll:true});
      focus=undefined;
      if (!started) { started=true; void load(); }
    },
    dispose() { disposed=true; ++epoch; clearTimeout(timer); doc.defaultView?.clearInterval?.(ages); off(); }
  };
};
