import { e } from '@recued/ui-shared';
import type {
  AutomationCaseCursor, AutomationCasesPage, AutomationHistoryPage, ExecutionListCursor, PromptScheduleRun,
} from '@recued/contracts';
import type { BroadcastSubscriber } from '../realtime/subscriber.js';
import { serializeRecipeRunsAddress } from '../shell/route.js';
import { humanizeRpcError } from '../shell/rpc-error-copy.js';
import { flowHeading, flowOutcome } from './flow-header.js';
import { flowNavigation } from './flow-navigation.js';
import { caseFlow } from './flow-case-history.js';
import { flowDiagram, flowLink } from './flow-diagram.js';
import { readFlowSource, settingsLink, when, type Flow, type FlowCall, type FlowSource, type FlowTarget } from './flow-model.js';
import { plannedFlow } from './flow-plan.js';
import { promptFlow, recordedOutcome, ruleActivity, runFlow, runStatus, type RecordedRun } from './flow-run-history.js';
import { createFlowTools, flowToolbar, stepTools } from './flow-tools.js';
import { mountLiveCases, type ActiveView } from './flow-live.js';
import { LIVE_STYLES } from './flow-live-styles.js';
import { FLOW_STYLES } from './flow-styles.js';
import { readPromptRunsPage } from './prompt-runs-view.js';

interface FlowOptions {
  scope?: string;
  serverTimeZone?: () => string | undefined;
  root: HTMLElement;
  target: FlowTarget;
  call: FlowCall;
  subscribe: BroadcastSubscriber['on'];
  beginWork: () => () => void;
}

type Visit = { kind: 'case'; name: string; id: string }
  | { kind: 'run'; name: string; id: string; run: RecordedRun }
  | { kind: 'prompt'; name: string; id: string; prompt: PromptScheduleRun };

interface Page {
  visits: Visit[];
  pages?: number;
  next?: AutomationCaseCursor | ExecutionListCursor | string | number;
}

const visitsFor = async (source: FlowSource, call: FlowCall, cases: boolean, before?: Page['next']): Promise<Page> => {
  if (source.prompt) {
    const page = readPromptRunsPage(await call('chat.schedule.runs.list', {
      schedule_id: source.prompt.schedule_id, ...(typeof before === 'string' ? { cursor: before } : {}),
    }), source.prompt);
    return { visits: page.runs.map(prompt => ({ kind: 'prompt', prompt, id: prompt.occurrence_id,
      name: `${when(prompt.queued_at ?? prompt.due_at)} · ${runStatus(prompt.outcome.status)}` })),
      ...(page.next_cursor ? { next: page.next_cursor } : {}) };
  }
  const { section, id } = source.target;
  if (!cases && section !== 'dishes' && section !== 'prompts' && source.recipeId) {
    const kind = section === 'triggers' ? 'event_trigger' : section === 'schedules' ? 'schedule' : 'auto_run';
    const page = await call('execution.list', { recipe_id: source.recipeId, automation_rule: { kind, id },
      ...(typeof before === 'object' && 'last_started_at' in before ? { cursor: before } : {}) });
    // Older servers can silently ignore the new filter. Never show a sibling rule's runs.
    if (page.automation_rule?.kind !== kind || page.automation_rule.id !== id) {
      throw new Error('The server could not verify which runs belong to this rule. Check Logs or update the server.');
    }
    return { visits: page.runs.map(row => ({ kind: 'run', run: { run_id: row.run_id }, id: row.run_id,
      name: `${row.run_id.slice(-6)} · ${recordedOutcome(row.status, row.run_yield).title} · ${when(row.started_at)}` })),
      ...(page.next_cursor ? { next: page.next_cursor } : {}) };
  }
  if (!source.dish) return { visits: [] };
  if (cases) {
    const page: AutomationCasesPage = await call('ai_automation.cases.list', { automation_id: source.dish.dish_id,
      ...(typeof before === 'object' && !('last_started_at' in before) ? { cursor: before } : {}) });
    return { visits: page.cases.map(item => ({ kind: 'case', id: item.case_id,
      name: `${item.name || 'Case ' + item.case_id.slice(-6)} · ${when(item.updated_at)}` })),
      ...(page.next_cursor ? { next: page.next_cursor } : {}) };
  }
  const limit = typeof before === 'number' ? before : 50;
  const { runs } = await call('dishes.history', { dish_id: source.dish.dish_id, limit: limit + 1 });
  return { visits: runs.slice(0, limit).map(run => ({ kind: 'run', run, id: run.run_id,
    name: `${run.run_id.slice(-6)} · ${recordedOutcome(run.commit_status, run.run_yield).title} · ${when(run.started_at)}` })),
    ...(runs.length > limit ? { next: limit + 50 } : {}) };
};

const appendPage = (page: Page, next: Page, cumulative: boolean): Page => {
  const seen = new Set(page.visits.map(row => row.id));
  return { ...next, pages: (page.pages ?? 1) + 1, visits: cumulative ? next.visits
    : [...page.visits, ...next.visits.filter(row => !seen.has(row.id))] };
};

export const mountAutomationFlow = ({ root, target, call, subscribe, beginWork, serverTimeZone, scope: pair = '' }: FlowOptions) => {
  const doc = root.ownerDocument;
  const host = doc.createElement('div');
  host.className = 'automation-flow';
  root.replaceChildren(host);

  let source: FlowSource | undefined;
  let diagram: ReturnType<typeof flowDiagram> | undefined;
  let view: Flow | undefined;
  const navigation = flowNavigation(doc.defaultView, call, pair);
  const returning = navigation.restore;
  let wantedRun = returning?.run;
  let loadedPages = returning?.pages ?? 1;
  let history = !!target.caseId || !!wantedRun;
  let planStep = history ? undefined : returning?.step;
  let runStep = history ? returning?.step : undefined;
  let revealSelection = !!returning?.step;
  let unavailable = '';
  let checkingSource = false;
  let activeView: ActiveView | undefined = target.rule?'improve':undefined;
  let live: ReturnType<typeof mountLiveCases> | undefined;
  let requested: string | undefined = target.rule;
  let cases = !!target.caseId;
  let page: Page | undefined;
  let visit: Visit | undefined = target.caseId ? {kind:'case',id:target.caseId,name:'Case '+target.caseId.slice(-6)} : undefined;
  let timeline: AutomationHistoryPage | undefined;
  let error = '';
  let changed = '';
  let loading = false;
  let disposed = false;
  let request = 0;
  let message = '';
  const tools = createFlowTools({
    host, call, beginWork,
    refresh: text => { message = text; void read('refresh'); },
    highlight: walk => {
      diagram?.highlight(host, walk.steps);
      const banner = host.querySelector<HTMLElement>('#af-sample')!;
      banner.hidden = false;
      banner.innerHTML = `<div class="af-between"><strong>Example only</strong><button id="af-clear" type="button">Clear example</button></div>
        <p>${e(walk.note)}</p>${walk.reason.map(reason => `<p>${e(reason)}</p>`).join('')}
        <p>Follow the highlighted steps below. Nothing was sent or saved.</p>`;
      banner.focus();
      banner.scrollIntoView({ block: 'nearest' });
    },
  });

  const historyPicker = (current: FlowSource): string => {
    if (!current.dish && !current.prompt && !page?.visits.length) return '';
    const label = cases ? 'Case' : current.prompt ? 'Prompt run' : 'Automation run';
    return `<div class="af-pick">
      ${current.dish?.ai_automation ? `<label>Activity<select id="af-kind">
        <option value="cases"${cases ? ' selected' : ''}>Cases</option>
        <option value="runs"${cases ? '' : ' selected'}>Recipe runs</option>
      </select></label>` : ''}
      ${page?.visits.length ? `<label>${label}<select id="af-visit">
        ${!visit ? '<option value="">Choose one…</option>' : ''}
        ${page.visits.map((row, i) => `<option value="${i}"${visit?.id === row.id ? ' selected' : ''}>${e(row.name)}</option>`).join('')}
      </select></label>` : ''}
      ${page?.next === undefined ? '' : `<button id="af-more" type="button">Load older ${cases ? 'cases' : 'runs'}</button>`}
    </div>`;
  };

  const paint = (focus?: string) => {
    if (disposed) return;
    const active = host.contains(doc.activeElement) ? doc.activeElement?.id : undefined;
    const settings = settingsLink(target.section, target.id);
    diagram = view?.steps.length ? flowDiagram(view, history, step => source && !unavailable && !loading
      ? stepTools(source, history, step) : '', true) : undefined;
    const note = view?.note;
    const scope = history && cases && target.section !== 'dishes' && source?.dish
      ? 'Cases cover the whole automation, including its other starts.' : '';
    live?.dispose();
    live = undefined;
    const canShowCases = source?.dish?.ai_automation?.switched_over && target.section === 'dishes';
    if (source && !canShowCases) activeView=undefined;
    const missingRun = !cases && wantedRun !== undefined;
    const noResults = history && !diagram && !unavailable && !error && !loading && !page?.visits.length && !missingRun && source;
    const selectionMissing = history && !visit && page && !loading && !error && (missingRun || page.visits.length);
    const toolbar = !activeView && source && !unavailable && !loading && !error && (!history || timeline)
      ? flowToolbar(source, history, timeline) : '';
    host.innerHTML = `<style>${FLOW_STYLES}${activeView ? LIVE_STYLES : ''}</style>
      <div class="af-between af-top">
        <nav aria-label="Flow navigation" class="af-row af-back">
          ${target.today?'<a href="#today">← Today</a>':'<a href="#automation">← Automation</a>'}${source ? flowLink(settings) : ''}
        </nav>
        <button type="button" id="af-refresh">Refresh</button>
      </div>
      <header class="af-head">${flowHeading(source, !!unavailable)}</header>
      <div class="af-between af-toolbar">
        ${source ? `<div role="group" aria-label="View flow" class="af-tabs">
          <button type="button" id="af-plan" aria-pressed="${!history && !activeView}">How it works</button>
          ${canShowCases ? `<button type="button" id="af-live" aria-pressed="${activeView==='live'}">Live cases</button>
            <button type="button" id="af-improve" aria-pressed="${activeView==='improve'}">Make it better</button>` : ''}
          <button type="button" id="af-history" aria-pressed="${history}">What happened</button>
        </div>` : ''}
        ${toolbar ? `<div class="af-row af-tools">${toolbar}</div>` : ''}
      </div>
      ${unavailable ? `<p role="alert" class="af-warning">${e(unavailable)} Showing the last settings. Refresh before making changes.</p>` : ''}
      ${message ? `<p role="status" class="af-saved">${e(message)}</p>` : ''}
      <section id="af-sample" tabindex="-1" hidden></section>
      <div id="af-status" role="status">${changed ? `<p class="af-warning">${e(changed)}</p>` : ''}</div>
      ${history && source ? historyPicker(source) : ''}
      ${selectionMissing ? `<p class="af-warning" role="status">${page?.next !== undefined
        ? 'The previous run is outside this page. Choose a run or load older runs.'
        : 'The previous run is no longer available. Choose another run or refresh.'}</p>` : ''}
      ${view?.result && visit ? flowOutcome(view.result, visit.id) : ''}
      ${error ? `<p role="alert" class="af-warning">${e(error)}</p>` : ''}
      ${loading ? '<p role="status">Reading the flow…</p>' : ''}
      ${(view?.warnings ?? []).map(w => `<p class="af-warning">${e(w)}</p>`).join('')}
      ${scope ? `<p class="af-caption">${scope}</p>` : ''}
      ${note ? `<p class="af-caption">${e(note)}</p>` : ''}
      ${timeline?.next_cursor ? '<p class="af-caption"><button type="button" id="af-earlier">Show earlier steps</button></p>' : ''}
      ${activeView ? '<div id="af-live-body"></div>' : diagram?.html ?? ''}
      ${noResults ? `<div class="af-empty"><h2>${cases ? 'No cases yet' : 'No recorded runs'}</h2>
        <p>${cases ? 'When a case opens, its steps and current position will appear here.' : 'Check how this automation starts or view activity in Logs.'}</p>
        ${cases ? '' : `<a href="${e(serializeRecipeRunsAddress(source?.recipeId))}">Open Logs</a>`}</div>` : ''}`;
    if (checkingSource) {
      for (const tab of host.querySelectorAll<HTMLButtonElement>('.af-tabs button')) tab.disabled = true;
    }
    if (activeView && source && !loading && !error && !unavailable) {
      live = mountLiveCases({host:host.querySelector<HTMLElement>('#af-live-body')!,source,mode:activeView,
        call,beginWork,scope:pair,...(requested && {requested}),
        refresh(text) { message=text; requested=undefined; void read('refresh'); },
        improve(rule) { showActive('improve',rule); },
        history(id,name) {
          activeView=undefined;
          history=cases=true;
          visit={kind:'case',name,id};
          page={visits:[visit]};
          void read('pick');
        },
      });
    }
    const selected = history ? visit?.kind === 'run' ? runStep : undefined : planStep;
    diagram?.ready(host, selected, revealSelection && !loading);
    const restored = revealSelection && !loading && selected && diagram?.selectedKey() === selected;
    if (!loading) revealSelection = false;
    const id = restored ? undefined : focus ?? active;
    if (id) (doc.getElementById(id) ?? host.querySelector(history ? '#af-history' : '#af-plan'))?.focus({ preventScroll: true });
  };

  const clearVisit = () => { visit = undefined; view = undefined; timeline = undefined; };
  const showVisit = async (current: FlowSource, selected: Visit, epoch: number, older?: AutomationHistoryPage) => {
    if (selected.kind === 'case' && current.dish) {
      const fresh = await call('ai_automation.case.history', { automation_id: current.dish.dish_id, case_id: selected.id,
        ...(older?.next_cursor ? { cursor: older.next_cursor } : {}) });
      if (disposed || epoch !== request) return;
      if (!fresh || fresh.current.case_id !== selected.id || fresh.current.automation_id !== current.dish.dish_id) {
        throw new Error('This case is no longer available. Refresh or choose another case.');
      }
      if (older && older.current.updated_at !== fresh.current.updated_at) {
        stale('This case changed while reading earlier steps. Refresh to see its latest history.');
        return;
      }
      timeline = older ? { ...fresh, events: [...older.events, ...fresh.events] } : fresh;
      view = caseFlow(timeline);
    } else if (selected.kind === 'run') {
      const result = await runFlow(call, current, selected.run);
      if (disposed || epoch !== request) return;
      view = result;
      if (result.result) selected.name = `${selected.id.slice(-6)} · ${result.result.title} · ${when(result.result.at)}`;
    } else if (selected.kind === 'prompt' && current.prompt) view = promptFlow(current.prompt, selected.prompt);
  };

  // Only the newest request can paint. Changing the view never lets a slow read replace a different case.
  const read = async (mode: 'refresh' | 'list' | 'more' | 'pick' | 'earlier') => {
    const epoch = ++request;
    const previous = visit;
    if (mode === 'refresh') {
      changed = '';
      if (!history && diagram) planStep = diagram.selectedKey();
      if (history && visit?.kind === 'run' && diagram) runStep = diagram.selectedKey();
      if (diagram && !message && !unavailable && (history ? runStep : planStep)) revealSelection = true;
    }
    if (mode === 'refresh' || mode === 'list') {
      if (previous?.kind === 'run' && history && !cases) wantedRun = previous.id;
      page = undefined;
      clearVisit();
    }
    if (mode === 'more' && visit?.kind === 'run') runStep = diagram?.selectedKey();
    if (mode === 'pick') { view = undefined; timeline = undefined; }
    error = '';
    loading = true;
    checkingSource = mode === 'refresh';
    paint();
    try {
      if (mode === 'refresh') {
        const fresh = await readFlowSource(target, call);
        const zone = serverTimeZone?.();
        if (fresh && zone) fresh.timeZone = zone;
        if (disposed || epoch !== request) return;
        source = fresh ?? undefined;
        checkingSource = false;
        unavailable = '';
        if (!source) throw new Error('This automation could not be found. Go back to Automation to check what is available.');
        if (!history) cases = !!source.dish?.ai_automation?.switched_over;
        else if (!source.dish?.ai_automation) cases = false;
      }
      const current = source;
      if (!current) return;
      if (activeView && current.dish?.ai_automation?.switched_over) return;
      if (!history) view = plannedFlow(current);
      else if (mode === 'earlier' && visit && timeline) await showVisit(current, visit, epoch, timeline);
      else if (mode === 'pick' && visit) await showVisit(current, visit, epoch);
      else {
        const more = mode === 'more' && page;
        const dishes = !cases && target.section === 'dishes';
        const restore = !cases && !current.prompt && wantedRun !== undefined;
        // dishes.history returns a growing prefix. Rule history has scoped cursors.
        // Re-read only the depth the owner previously loaded, never a run by id alone.
        const before = more ? more.next : dishes && restore ? loadedPages * 50 : undefined;
        const next = await visitsFor(current, call, cases, before);
        if (disposed || epoch !== request) return;
        let loaded = more ? appendPage(more, next, dishes) : { ...next, pages: dishes && restore ? loadedPages : 1 };
        while (!more && !dishes && restore && loaded.next && (loaded.pages ?? 1) < loadedPages
            && !loaded.visits.some(row => row.id === wantedRun)) {
          const older = await visitsFor(current, call, cases, loaded.next);
          if (disposed || epoch !== request) return;
          loaded = appendPage(loaded, older, false);
        }
        page = loaded;
        if (!cases && !current.prompt) loadedPages = page.pages ?? 1;
        const keep = previous && (previous.kind === 'case') === cases;
        const wanted = restore ? wantedRun : keep ? previous.id : undefined;
        visit = wanted === undefined ? page.visits[0] : page.visits.find(row => row.id === wanted);
        if (!visit && previous?.kind === 'case' && cases) {
          visit = previous;
          page.visits.push(visit);
        }
        if (visit?.kind === 'run') wantedRun = visit.id;
        if (visit && (!more || !view || previous?.id !== visit.id || dishes)) await showVisit(current, visit, epoch);
        else if (!visit) {
          view = undefined;
          if (!page.visits.length && !wanted && !cases && !current.prompt && !dishes) view = ruleActivity(current);
        }
      }
    } catch (err) {
      if (epoch === request) {
        if (checkingSource && source) {
          unavailable = humanizeRpcError(err);
          revealSelection = false;
          if (!history && !activeView) view = plannedFlow(source, !!unavailable);
        } else error = humanizeRpcError(err);
      }
    } finally {
      if (epoch === request && !disposed) { checkingSource = loading = false; paint(); }
    }
  };
  const showActive = (mode:ActiveView, rule?:string) => {
    ++request;
    loading=history=false;
    clearVisit();
    error=message='';
    activeView=mode;
    requested=rule;
    paint(mode==='live' ? 'af-live' : 'af-improve');
  };
  host.addEventListener('click', event => {
    const element = event.target as Element;
    if (element.closest('a[href]') && !activeView && (!history || visit?.kind === 'run')) {
      const step = diagram?.selectedKey();
      navigation.remember({ pages: loadedPages, ...(step && { step }), ...(history && visit && { run: visit.id }) });
    }
    const button = element.closest<HTMLButtonElement>('button');
    if (!button || button.closest('dialog,#af-live-body') || live?.inFlight()) return;
    if (button.id==='af-live' || button.id==='af-improve') {
      showActive(button.id==='af-live'?'live':'improve'); return;
    }
    if (button.id === 'af-clear') {
      diagram?.highlight(host, []);
      host.querySelector<HTMLElement>('#af-sample')!.hidden = true;
      host.querySelector<HTMLElement>('[data-af-tool=try]')?.focus();
      return;
    }
    if (button.dataset.afTool && source && view && !loading && !unavailable) {
      const selected = diagram?.selected();
      tools.open(button.dataset.afTool, { source, plan: view, ...(selected && { selected }),
        ...(timeline && { page: timeline }), ...(visit && { name: visit.name }) });
      return;
    }
    message = '';
    if (button.id === 'af-return' && diagram) {
      const index = diagram.selectedIndex();
      diagram.select(host, index, true);
      host.querySelector<HTMLButtonElement>(`[data-step="${index}"]`)?.focus();
      return;
    }
    if (button.dataset.step !== undefined) {
      diagram?.select(host, Number(button.dataset.step), true);
      return;
    }
    button.focus({ preventScroll: true });
    if (button.id === 'af-refresh') void read('refresh');
    if (button.id === 'af-more' && !loading) void read('more');
    if (button.id === 'af-earlier' && !loading) void read('earlier');
    if (button.id === 'af-plan' && (history || activeView)) {
      if (visit?.kind === 'run') runStep = diagram?.selectedKey();
      activeView=undefined;
      ++request;
      loading = history = false;
      timeline = undefined;
      error = '';
      view = source ? plannedFlow(source, !!unavailable) : undefined;
      paint();
    } else if (button.id === 'af-history' && !history) {
      if (!activeView) planStep = diagram?.selectedKey();
      activeView=undefined;
      history = true;
      void read('list');
    }
  });
  host.addEventListener('change', event => {
    const select = event.target as HTMLSelectElement;
    if (select.id === 'af-jump') {
      if (select.value !== '') diagram?.reveal(host, Number(select.value));
    } else if (select.id === 'af-kind') {
      cases = select.value === 'cases';
      void read('list');
    } else if (select.id === 'af-visit') {
      const selected = page?.visits[Number(select.value)];
      if (!selected || !select.value) return;
      if (selected.kind === 'run') {
        wantedRun = selected.id;
        runStep = undefined;
      }
      visit = selected;
      void read('pick');
    }
  });
  // Moving the inspector also changes the page height. Let WebKit finish its resize delivery
  // before moving it, and never schedule another move for a height-only change.
  const viewport = doc.defaultView;
  let frame: number | undefined;
  let width: number | undefined;
  const observer = !viewport || typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(([entry]) => {
    if (disposed || !entry || width === entry.contentRect.width) return;
    width = entry.contentRect.width;
    if (frame !== undefined) return;
    frame = viewport.requestAnimationFrame(() => {
      frame = undefined;
      if (!disposed) diagram?.resize(host);
    });
  });
  observer?.observe(host);
  const stale = (message: string) => {
    changed = message;
    const status = host.querySelector('#af-status');
    if (status) status.textContent = message;
  };
  const off = [
    subscribe('ai_automation.case_changed', event => {
      if (event.automation_id===source?.dish?.dish_id) live?.changed();
      if (history && cases && event.automation_id === source?.dish?.dish_id) stale('Case activity changed. Refresh to see the latest steps.');
    }),
    subscribe('automation_rule_changed', () => stale('Automation settings changed. Refresh to check the latest flow.')),
  ];
  void read('refresh');
  return {
    dispose: () => {
      disposed = true;
      request++;
      tools.dispose();
      live?.dispose();
      observer?.disconnect();
      if (frame !== undefined) viewport?.cancelAnimationFrame(frame);
      off.forEach(stop => stop());
      host.remove();
    },
    hasInFlightWork: () => tools.inFlight() || !!live?.inFlight(),
    hasUnsavedChanges: tools.unsaved,
  };
};
