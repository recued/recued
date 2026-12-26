import {
  isLiveCaseGroup, type PlaybookHistory, type LiveCasesPage, type LiveCaseGroup, type LiveCase,
  type AutomationHistoryPage, type BookingAlternatives,
} from '@recued/contracts';
import { e } from '@recued/ui-shared';
import { decisionLabel, openCaseDecision } from './case-decision.js';
import { DECISION_STYLES } from './case-decision-styles.js';
import { humanizeRpcError } from '../shell/rpc-error-copy.js';
import { when, type FlowCall, type FlowSource } from './flow-model.js';
import { caseChange, writeAI, type FlowChange } from './flow-changes.js';
import { aiForFlow } from './flow-preview.js';
import { resultsPanel, type ReportView } from './flow-results.js';
import { compareVersion, versionPicker, versionGuard } from './flow-versions.js';
import { improvements, type Improvement } from './flow-improvements.js';
import { caseName, casePanel, comparisonPanel, confirmPanel, groupsPanel, improvementPanel,
  selection, whyPanel, type SearchState } from './flow-live-view.js';

export type ActiveView = 'live' | 'improve';
interface Options {
  host: HTMLElement;
  scope: string;
  mode: ActiveView;
  source: FlowSource;
  call: FlowCall;
  beginWork: () => () => void;
  refresh: (message:string) => void;
  history: (id:string,name:string) => void;
  improve: (rule:string) => void;
  requested?: string;
}

export const mountLiveCases = (opts:Options) => {
  const { host, source, call, mode } = opts;
  const doc = host.ownerDocument;
  const id = source.dish!.dish_id;
  const improve = mode === 'improve';
  const mail = aiForFlow(source)?.works === 'mail';
  const storageKey = 'recued.live.rule.v1.' + opts.scope + '.' + id;
  let saved = '';
  try { saved = doc.defaultView?.localStorage.getItem(storageKey) ?? ''; } catch { /* Local storage can be unavailable. */ }
  let versions:PlaybookHistory|undefined;
  let report:ReportView|undefined;
  let data: LiveCasesPage | undefined;
  let item: LiveCase | undefined;
  let page: AutomationHistoryPage | undefined;
  let search: SearchState | undefined;
  let draft: BookingAlternatives | undefined;
  let change: FlowChange | undefined;
  let options: Improvement[] = [];
  let pick: Improvement | undefined;
  let once = false;
  let disposed = false;
  let writing = false;
  let decision: ReturnType<typeof openCaseDecision>|undefined;
  const asDecision = (row:LiveCase, history:AutomationHistoryPage) => row.review && ({
    ...row,...row.review, automation_id:id,automation_name:source.name, since:row.updated_at,
    playbook:history.current.life.playbook ?? 'support',chat_session_id:history.current.chat_session_id??undefined
  });
  let loading = false;
  let request = 0;
  let message = '';
  let receipt: { id:string; name:string; text:string; rule?:string }|undefined;
  let error = '';
  let pending = false;
  const related = () => {
    if (!item) return;
    if (item.conflict) return options.find(rule=>rule.id==='alternatives');
    return options.find(rule=>rule.examples.includes(item!.case_id));
  };
  const draw = (focus=false) => {
    if (disposed) return;
    const status = (error ? `<p role="alert" class="af-warning">${e(error)}</p>` : '') +
      (message ? `<p role="status" class="af-saved">${e(message)}</p>` : '') +
      (receipt ? `<p role="status" class="af-saved">${e(receipt.text)}</p>
        <button type="button" data-live="receipt">Check case history</button>${receipt.rule && data?
        `<div class="af-row"><button data-live="once">Just this time</button><button data-live="suggest">Use this next time…</button></div>`:''}` : '');
    if (!data) {
      host.innerHTML = status ? status + (error ? `<button type="button" data-live="refresh">${improve?'Refresh rules':'Refresh cases'}</button>` : '')
        : '<p role="status">Reading cases…</p>';
      if (focus) host.querySelector('button')?.focus();
      return;
    }
    const available = item && page && !draft && !page.current.life.handed_over && !page.current.life.closed && asDecision(item,page);
    const content = report && versions ? resultsPanel(versions,report) : change ? confirmPanel(change) : search ? whyPanel(search) : improve ?
      comparisonPanel(pick,data,saved,!!versions) : selection(data,item?.case_id) +
        (item && page ? casePanel(item,page,draft,!once && !!related(),available?decisionLabel(available):undefined) :
          loading ? '<p>Reading this case…</p>' : '<p>No cases to show here.</p>');
    const current = doc.activeElement?.id;
    host.innerHTML = `<div class="af-between lc-top"><p>${improve ?
      'Compare a rule with saved activity before changing how Recued works.' :
      'All open cases and cases closed in the last 30 days. Select a branch to see its cases.'}</p>
      ${!improve && !search ? '<small>Updates while this view is open</small>' : ''}</div>
      <div class="lc-grid">${improve ? `<div>${improvementPanel(options,pick,saved)}
          <section class="lc-panel">${versionPicker(versions)}
            ${versions?.draft && (versions.draft.base!==versions.versions[0]?.id || !options.some(o=>o.id===saved))?
              '<p>The saved draft is from earlier settings. Review the current rules before replacing it.</p><button data-live="forget">Remove old draft</button>':''}
          </section></div>` : groupsPanel(data,mail)}
        <section id="lc-detail" class="lc-panel" tabindex="-1" aria-label="Details">${status}${content}</section>
      </div>`;
    const detail = host.querySelector<HTMLElement>('#lc-detail')!;
    if (focus) {
      detail.focus({preventScroll:true});
      detail.scrollIntoView({block:'nearest'});
    } else if (current) doc.getElementById(current)?.focus({preventScroll:true});
  };

  const select = async (row:LiveCase|undefined, epoch:number) => {
    if (!row) { item=undefined; page=undefined; return; }
    const result = await call('ai_automation.case.history',{automation_id:id,case_id:row.case_id});
    if (disposed || epoch!==request) return;
    if (!result || result.current.case_id!==row.case_id || result.current.automation_id!==id ||
        result.current.updated_at!==row.updated_at) throw new Error('The case changed. Refresh to read it again.');
    item=row;
    page=result;
  };
  const load = async (epoch:number, group?:LiveCaseGroup, more=false, passive=false) => {
    const cursor = more && data?.next_cursor;
    const fresh = await call('ai_automation.cases.live',{automation_id:id,review:true,...(group && {group}),...(cursor && {cursor})});
    if (disposed || epoch!==request) return;
    if (!fresh || fresh.automation_id!==id || (group && fresh.group!==group) || !fresh.review)
      throw new Error('Live cases are unavailable. Check that the paired server supports this view.');
    const list = data?.cases ?? [];
    if (more) {
      const seen = new Set(list.map(c=>c.case_id));
      fresh.cases=[...list,...fresh.cases.filter(row=>!seen.has(row.case_id))];
    }
    if (!improve) {
      const chosen = more ? fresh.cases[list.length] : passive ? fresh.cases.find(c=>c.case_id===(item?.case_id??receipt?.id)) : undefined;
      await select(chosen ?? fresh.cases[0],epoch);
      if (disposed || epoch!==request) return;
    }
    if (improve && fresh.review.versions) {
      const history = await call('ai_automation.playbook.versions',{automation_id:id},{timeout:5000}).catch(()=>undefined);
      if (disposed || epoch!==request) return;
      // This server supports shared drafts. A failed read cannot become a local draft
      // or a write without the reviewed version and draft identifiers.
      if (history?.automation_id!==id || !history.versions?.[0]?.id) {
        throw new Error('Could not check the playbook version. Refresh before reviewing changes.');
      }
      versions=history;
      saved=history.draft?.rule??saved;
    }
    data=fresh;
    options=improvements(source,fresh.review);
    pick=options.find(rule=>rule.id===(opts.requested || saved)) ?? options.find(rule=>rule.suggested) ?? options[0];
  };

  const run = async (action:(epoch:number)=>Promise<void>,write=false,focus=true) => {
    if (disposed || writing) return;
    const epoch=++request;
    error=message='';
    loading=true;
    const done=write ? opts.beginWork() : undefined;
    writing=write;
    host.setAttribute('aria-busy','true');
    if (write) {
      host.inert=true;
      const status=doc.createElement('p');
      status.setAttribute('role','status');
      status.textContent=change ? 'Saving changes…' : 'Checking the calendar…';
      host.querySelector('#lc-detail')?.prepend(status);
    }
    try { await action(epoch); }
    catch (err) {
      if (!disposed && epoch===request) {
        error=humanizeRpcError(err);
        change=undefined;
        if (write) draft=undefined;
      }
    } finally {
      done?.();
      if (!disposed && epoch===request) {
        host.removeAttribute('aria-busy');
        host.inert=false;
        loading=writing=false;
        draw(focus);
      }
    }
  };
  const history = (caseId?:string) => {
    if (caseId) opts.history(caseId,caseId===item?.case_id && item ? caseName(item) : 'Case '+caseId.slice(-6));
  };
  const clear = () => { draft=change=search=receipt=undefined; once=false; message=error=''; };
  const storeRule = (value?:string) => {
    const storage = doc.defaultView?.localStorage;
    if (!storage) throw new Error('This browser cannot save a rule draft.');
    if (value) storage.setItem(storageKey,value);
    else storage.removeItem(storageKey);
    saved=value ?? '';
  };
  const prepare = async (keep:boolean,epoch:number) => {
    if (!item?.conflict || !page || (keep && !draft)) return;
    const response=await call('ai_automation.case.alternatives',{automation_id:id,case_id:item.case_id,
      conflict_id:item.conflict.id,...(keep && draft && {reviewed:draft.body})});
    if (disposed || epoch!==request) return;
    if (response.kept!==keep || response.chat_session_id!==page.current.chat_session_id)
      throw new Error('Check the draft in Chat before trying again.');
    draft=response;
  };
  const loadReport=(days:7|30=7,index=1)=>{
    if (!versions) return;
    const current=versions.versions[0]!,previous=versions.versions[index];
    change=undefined;
    void run(async epoch=>{
      const fresh=await call('ai_automation.playbook.results',{automation_id:id,version:current.id,days,
        ...(previous && {compare:previous.id})});
      if (!disposed && request===epoch) report={days,index,report:fresh};
    });
  };
  const click = (key:string) => {
    const [action,value] = key.split(':');
    if (writing || disposed || decision?.writing()) return;
    if (action==='receipt' && receipt) { opts.history(receipt.id,receipt.name); return; }
    if (action==='suggest' && receipt?.rule) { opts.improve(receipt.rule); return; }
    if (action!=='refresh') receipt=undefined;
    if (loading) { ++request; loading=false; host.removeAttribute('aria-busy'); }
    if (decision) { decision=undefined; ++request; }
    if (action==='review' && item && page) {
      const row = asDecision(item,page);
      if (!row || !decisionLabel(row)) return;
      const epoch = ++request;
      const detail=host.querySelector<HTMLElement>('#lc-detail')!;
      detail.innerHTML=`<style>${DECISION_STYLES}</style><div class="cd-body"></div>`;
      decision=openCaseDecision(detail.querySelector<HTMLElement>('.cd-body')!,row,{
        call,beginWork:opts.beginWork,active:()=>!disposed && epoch===request,
        close:(text,rule)=>{
          decision=undefined;
          if (!text) {
            // Back stays on this exact case, including on a later page.
            draw(true);
            if (pending) changed();
            return;
          }
          // The action succeeded independently of a subsequent list read. Keep the receipt
          // and remove the completed action even if we lose the connection now.
          receipt={id:row.case_id,name:caseName(row),text,rule};
          data=undefined;
          item=page=undefined;
          void run(async current=>{
            draw(true);
            await load(current);
          });
        }
      });
      return;
    }
    message=error='';
    if (action==='refresh') { void run(epoch=>load(epoch)); return; }
    if (action==='group' && isLiveCaseGroup(value)) {
      clear();
      void run(epoch=>load(epoch,value)); return;
    }
    if (action==='more') { clear(); void run(epoch=>load(epoch,data?.group,true)); return; }
    if (action==='history') { history(item?.case_id); return; }
    if (action==='why-history') { history(search?.why?.case_id); return; }
    if (action==='example') { history(pick?.examples[Number(value)]); return; }
    if (action==='why') { clear(); search={query:''}; }
    if (action==='close-search' || action==='discard') clear();
    if (action==='hold' && item && page) change=caseChange(call,source,page,caseName(item));
    if (action==='prepare' || action==='keep') {
      void run(epoch=>prepare(action==='keep',epoch),true); return;
    }
    if (action==='timing' && item?.follow_up) {
      const row=item, timer=item.follow_up;
      const minutes=Number(value)===1440?1440:2880;
      const at=timer.sent_at+minutes*60000;
      change={reminder:minutes===1440?'day':'two_days',title:'Move this reminder?',confirm:'Move my reminder',lines:[
        'Remind only me on '+when(at)+' if there is no reply.',
        'Only this case changes. Other reminders and connected automations keep their times.'],
        apply:async()=>{
          await call('ai_automation.case.change_reminder',{automation_id:id,case_id:row.case_id,id:timer.id,due_at:timer.due_at,minutes},{replay:false});
          return 'Your reminder moved to '+when(at)+'.';
        }};
    }
    if (action==='once') { once=true; message='No future rule changed.'; }
    if (action==='improve') { opts.improve(related()?.id ?? ''); return; }
    if (action==='results') { loadReport(); return; }
    if (action==='dismiss-results'||action==='pick'||action==='version') report=undefined;
    if (action==='pick') { change=undefined; pick=options.find(choice=>choice.id===value); }
    if (action==='version' && versions) {
      const compared=compareVersion(source,versions,Number(value));
      const guard=versionGuard(versions);
      change={title:'Restore these rules?',confirm:'Restore reviewed rules',readOnly:!compared.changed,lines:compared.lines,
        apply:()=>writeAI(call,source,compared.patch,guard)};
    }
    if ((action==='save' || action==='forget') && versions) {
      const expected=versionGuard(versions);
      const rule=action==='save'?pick?.id??null:null;
      if (action==='save' && versions.draft && versions.draft.rule!==rule &&
          !doc.defaultView?.confirm('Replace the saved rule draft on the paired server?')) return;
      void run(async epoch=>{
        const fresh=await call('ai_automation.playbook.draft',{automation_id:id,...expected,rule},{replay:false});
        if (disposed || epoch!==request) return;
        versions=fresh;
        try { storeRule(); } catch { /* Server draft is authoritative. */ }
        saved=fresh.draft?.rule??'';
        message=rule?'Draft saved on the paired server. The live rule is unchanged.':'Draft removed.';
      },true);
      return;
    }
    if (action==='save' && pick) { storeRule(pick.id); message='Draft saved in this browser. The live rule is unchanged.'; }
    if (action==='forget') { storeRule(); message='Draft removed.'; }
    if (action==='review' && pick?.patch) {
      const rule=pick;
      const patch=pick.patch;
      const guard=versions && {...versionGuard(versions),...(versions.draft?.rule===rule.id && {consume:true as const})};
      change={title:'Apply this rule?',confirm:'Apply rule',lines:[rule.title,...rule.lines,...(versions?[`This automation has ${versions.open} open cases. Past actions will not run again.`]:[])],
        apply:async () => {
          const savedMessage=await writeAI(call,source,patch,guard);
          if (saved===rule.id) try { storeRule(); } catch { /* Do not retry a successful write. */ }
          return savedMessage;
        }};
    }
    if (action==='back') change=undefined;
    if (action==='apply' && change) {
      const reviewed=change;
      void run(async () => {
        const text=await reviewed.apply();
        if (disposed) return;
        if (reviewed.reminder && item) {
          const group=data?.group;
          receipt={id:item.case_id,name:caseName(item),text};
          change=data=item=page=undefined;
          await load(request,group,false,true);
          receipt.rule=options.find(o=>o.id===reviewed.reminder)?.id;
        } else opts.refresh(text);
      },true);
      return;
    }
    draw(true);
    if (action==='why') host.querySelector<HTMLInputElement>('[name=query]')?.focus();
  };
  host.onclick=event=>{
    const key=(event.target as HTMLElement).closest<HTMLButtonElement>('[data-live]')?.dataset.live;
    if (!key) return;
    try { click(key); } catch(err) { error=humanizeRpcError(err); draw(true); }
  };
  host.onsubmit=event=>{
    event.preventDefault();
    if (!search || writing) return;
    const query=host.querySelector<HTMLInputElement>('[name=query]')!.value.trim();
    if (!query) return;
    search={query};
    void run(async epoch=>{
      const matches=await call('mail.work.search',{query});
      if (epoch===request) search={query,matches};
    });
  };
  host.onchange=event=>{
    const field=event.target as HTMLSelectElement;
    if (writing) return;
    if (field.id==='lc-days' && report) {loadReport(field.value==='7'?7:30,report.index); return;}
    if (field.id==='lc-prior' && report) {loadReport(report.days,Number(field.value)); return;}
    if (field.id==='lc-picker') {
      const next=data?.cases.find(row=>row.case_id===field.value);
      clear();
      if (next) void run(epoch=>select(next,epoch));
    } else if (field.id==='lc-email' && search?.matches) {
      const index=Number(field.value);
      const email=field.value && search.matches.emails[index];
      const {query,matches}=search;
      search={query,matches};
      if (!email) { ++request;loading=false;host.removeAttribute('aria-busy'); draw();return; }
      void run(async epoch=>{
        const why=await call('ai_automation.case.explain_mail',{automation_id:id,slug:email.slug,record_id:email.record_id});
        if (epoch===request) search={query,matches,selected:index,why};
      });
    }
  };
  // Bursts of case events coalesce. Never replace the owner's draft, review or search.
  let timer: number | undefined;
  const win=doc.defaultView;
  const changed = () => {
    if (improve || disposed || !win) return;
    pending=true;
    if (timer!==undefined) return;
    timer=win.setTimeout(()=>{
      timer=undefined;
      if (disposed || !pending || doc.hidden) return;
      if (loading) { changed(); return; }
      if (decision || change || (draft && !draft.kept) || search || (data?.cases.length ?? 0)>25) return;
      if (draft?.kept) draft=undefined;
      pending=false;
      void run(epoch=>load(epoch,data?.group,false,true),false,false);
    },350);
  };
  const interval=improve ? undefined : win?.setInterval(changed,60_000);
  const visible = () => { if (!doc.hidden && pending) changed(); };
  doc.addEventListener('visibilitychange',visible);
  draw();
  void run(epoch=>load(epoch),false,false);
  return { changed, inFlight:()=>writing || !!decision?.writing(), dispose(){
    disposed=true;
    ++request;
    win?.clearTimeout(timer);
    win?.clearInterval(interval);
    doc.removeEventListener('visibilitychange',visible);
    host.onclick=host.onsubmit=host.onchange=null;
  }};
};
