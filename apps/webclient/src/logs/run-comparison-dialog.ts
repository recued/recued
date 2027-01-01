import type {
  ExecutionGetRequest, ExecutionGetResponse, ExecutionListCursor, ExecutionListQuery, ExecutionListResponse,
  PolicyResult, RunAnchorStatus, RunApprovalOutcome, RunDetail, RunFeedRow,
} from '@recued/contracts';
import { escapeHtml as e, formatExactDateTime } from '@recued/ui-shared';
import { humanizeRpcError } from '../shell/rpc-error-copy.js';
import { canCompareRun, compareGatewayOperations, compareRunWork, gatewayCallId, isEarlierSuccessfulRun, matchesComparisonBaseline } from './run-comparison.js';
import { runReviewHref } from './run-review.js';

interface Labels {
  status: Readonly<Record<RunAnchorStatus, string>>;
  policy: Readonly<Record<PolicyResult, string>>;
  approval: Readonly<Record<RunApprovalOutcome, string>>;
}

interface ComparisonDeps {
  list(query: ExecutionListQuery): Promise<ExecutionListResponse>;
  get(query: ExecutionGetRequest): Promise<ExecutionGetResponse>;
  labels: Labels;
}

/** Two runs of one workflow often start within the same minute: the second tells them apart. */
const stamp = (ts: number): string => formatExactDateTime(ts, { invalidText: 'Time unavailable' });

const renderComparison = (earlier: RunDetail, later: RunDetail, currentHref: string, labels: Labels): string => {
  const earlierHash = earlier.audit.recipe_hash?.trim();
  const laterHash = later.audit.recipe_hash?.trim();
  const definitionsMatch = !!earlierHash && earlierHash === laterHash;
  const earlierApproval = earlier.approvals.outcome;
  const laterApproval = later.approvals.outcome;
  const work = compareRunWork(earlier.audit, later.audit);
  const facts = [
    { label: 'Run status', earlier: labels.status[earlier.audit.status], later: labels.status[later.audit.status] },
    { label: 'Recorded policy result', earlier: labels.policy[earlier.gateway.policy_result], later: labels.policy[later.gateway.policy_result] },
    ...(earlierApproval || laterApproval ? [{ label: 'Approval outcome',
      earlier: earlierApproval ? labels.approval[earlierApproval] : 'No outcome recorded',
      later: laterApproval ? labels.approval[laterApproval] : 'No outcome recorded' }] : []),
    ...(earlierHash && laterHash && !definitionsMatch ? [{ label: 'Recipe definition', earlier: earlierHash, later: laterHash }] : []),
    ...work.rows,
  ];
  const beforeCalls = earlier.gateway.per_call_trace;
  const afterCalls = later.gateway.per_call_trace;
  const operations = compareGatewayOperations(beforeCalls, afterCalls);
  const outcomeList = (counts: typeof operations[number]['earlier']): string => counts.length === 0
    ? 'No calls recorded for this operation'
    : `<ul>${counts.map(({ count, decision, verdict }) =>
      `<li>${count} ${e(decision)} · ${e(labels.status[verdict] ?? verdict)}</li>`).join('')}</ul>`;
  const operationRows = operations.map(operation => `<tr>
    <th scope="row">${e(operation.does ?? gatewayCallId(operation))}<small>${
      operation.does === undefined ? '' : `${e(gatewayCallId(operation))} · `}${e(operation.kind)}</small></th>
    <td>${outcomeList(operation.earlier)}</td><td>${outcomeList(operation.later)}</td>
  </tr>`).join('');
  const factRows = (group: 'changed' | 'matched' | 'incomplete'): string => facts.filter(fact => {
    if (fact.earlier === undefined || fact.later === undefined) return group === 'incomplete';
    return group === (fact.earlier === fact.later ? 'matched' : 'changed');
  }).map(fact => `<tr><th scope="row">${e(fact.label)}</th><td>${e(fact.earlier ?? 'Not recorded')}</td><td>${e(fact.later ?? 'Not recorded')}</td></tr>`).join('');
  const changes = factRows('changed') + operationRows;
  const matches = factRows('matched');
  const incomplete = factRows('incomplete');
  const earlierHref = runReviewHref(earlier.audit.run_id);
  return `
    ${work.summary ? `<p><strong>${e(work.summary)}</strong></p>` : ''}
    <table aria-label="Recorded run evidence">
      <thead><tr><th scope="col">Evidence</th>
        <th scope="col">${earlierHref ? `<a href="${e(earlierHref)}" data-comparison-run="earlier">Earlier run</a>` : 'Earlier run'}
          <small>${e(stamp(earlier.audit.started_at))}</small></th>
        <th scope="col"><a href="${e(currentHref)}" data-comparison-run="current">This run</a>
          <small>${e(stamp(later.audit.started_at))}</small></th>
      </tr></thead>
      ${changes ? `<tbody><tr class="run-comparison-group"><th scope="rowgroup" colspan="3">Recorded differences</th></tr>${changes}</tbody>` : ''}
      ${incomplete ? `<tbody><tr class="run-comparison-group"><th scope="rowgroup" colspan="3">Recorded for one run only</th></tr>${incomplete}</tbody>` : ''}
      ${matches ? `<tbody><tr class="run-comparison-group"><th scope="rowgroup" colspan="3">Matching evidence</th></tr>${matches}</tbody>` : ''}
    </table>
    ${work.rows.length ? '<p>Item counts include each attempt in a repeating step. One item can be counted in several steps.</p>' : ''}
    ${definitionsMatch ? '<p>Same recorded recipe definition.</p>' : !earlierHash || !laterHash
      ? '<p>Recipe definition comparison is unavailable. A run is missing its recorded hash.</p>' : ''}
    ${!beforeCalls.length || !afterCalls.length ? `<p>${!beforeCalls.length && !afterCalls.length
      ? 'Neither run has recorded Gateway calls.' : `No Gateway calls were recorded for ${beforeCalls.length ? 'this run' : 'the earlier run'}.`}</p>`
      : operations.length === 0 ? '<p>Recorded Gateway call outcomes match.</p>' : ''}`;
};

export const createRunComparisonDialog = (doc: Document, deps?: ComparisonDeps) => {
  let active: { current(): boolean; close(restore: boolean): void } | undefined;
  return {
    available: () => deps !== undefined,
    sync() { if (active && !active.current()) active.close(false); },
    dispose() { active?.close(false); },
    open(run: RunDetail, title: string, currentHref: string, current: () => boolean, restoreFocus: () => void) {
      if (active || !deps || !current() || !canCompareRun(run.audit)) return;
      const dialog = doc.createElement('dialog');
      if (typeof dialog.showModal !== 'function') return;
      dialog.className = 'run-comparison-dialog';
      dialog.setAttribute('aria-labelledby', 'run-comparison-title');
      dialog.innerHTML = `<style>${STYLES}</style>
        <h2 id="run-comparison-title" tabindex="-1">Compare runs</h2>
        <div class="run-comparison-body">
          <div class="run-comparison-controls">
            <p class="run-comparison-recipe" title="${e(title)}">${e(title)}</p>
            <label>Earlier successful run<select data-baseline disabled></select></label>
            <p data-list-status role="status" hidden></p>
            <p data-list-error role="alert" hidden></p>
            <button type="button" data-retry-list hidden>Retry earlier runs</button>
            <button type="button" data-more hidden>Load older runs</button>
          </div>
          <div class="run-comparison-evidence">
            <p data-baseline-status role="status" hidden></p>
            <p data-baseline-error role="alert" hidden></p>
            <button type="button" data-retry-baseline hidden>Retry run comparison</button>
            <div data-comparison-result></div>
          </div>
        </div>
        <footer><button type="button" data-close>Close</button></footer>`;
      const heading = dialog.querySelector('h2')!;
      const select = dialog.querySelector<HTMLSelectElement>('[data-baseline]')!;
      const listStatus = dialog.querySelector<HTMLElement>('[data-list-status]')!;
      const listError = dialog.querySelector<HTMLElement>('[data-list-error]')!;
      const retryList = dialog.querySelector<HTMLButtonElement>('[data-retry-list]')!;
      const more = dialog.querySelector<HTMLButtonElement>('[data-more]')!;
      const baselineStatus = dialog.querySelector<HTMLElement>('[data-baseline-status]')!;
      const baselineError = dialog.querySelector<HTMLElement>('[data-baseline-error]')!;
      const retryBaseline = dialog.querySelector<HTMLButtonElement>('[data-retry-baseline]')!;
      const evidence = dialog.querySelector<HTMLElement>('.run-comparison-evidence')!;
      const result = dialog.querySelector<HTMLElement>('[data-comparison-result]')!;
      const candidates = new Map<string, RunFeedRow>();
      let cursor: ExecutionListCursor | undefined;
      let loadingList = false;
      let baselineRead = 0;
      const previousCursors = new Set<string>();
      const close = (restore: boolean): void => {
        active = undefined;
        dialog.remove();
        if (restore && current()) restoreFocus();
      };
      active = { current, close };
      const owns = () => active?.close === close && current();
      const message = (host: HTMLElement, text: string): void => {
        host.textContent = text;
        host.hidden = text === '';
      };
      const paintCandidates = (): void => {
        const selected = select.value;
        select.innerHTML = '<option value="">Choose a run</option>'
          + [...candidates.values()].map(row => `<option value="${e(row.run_id)}">${e(stamp(row.started_at))} · ${e(row.run_id)}</option>`).join('');
        select.value = candidates.has(selected) ? selected : '';
        select.disabled = candidates.size === 0;
      };
      const loadCandidates = async (): Promise<void> => {
        if (!owns() || loadingList) return;
        const restorePicker = doc.activeElement === more || doc.activeElement === retryList;
        loadingList = true;
        more.disabled = retryList.disabled = true;
        message(listStatus, 'Loading earlier runs…');
        message(listError, '');
        try {
          const page = await deps.list({ recipe_id: run.audit.recipe_id, status: ['succeeded'], until: run.audit.started_at,
            limit: 20, ...(cursor ? { cursor } : {}) });
          if (!owns()) return;
          const next = page.next_cursor;
          if (next) {
            const key = JSON.stringify([next.last_started_at, next.last_run_id]);
            if (previousCursors.has(key)) throw new Error('The server returned the same history page.');
            previousCursors.add(key);
          }
          for (const row of page.runs) {
            if (isEarlierSuccessfulRun(row, run.audit)) candidates.set(row.run_id, row);
          }
          cursor = next;
          paintCandidates();
          retryList.hidden = true;
          more.hidden = cursor === undefined;
          message(listStatus, candidates.size ? '' : cursor
            ? 'No comparable runs in this page. Load older runs to look further back.' : 'No earlier successful runs are available for this recipe.');
          if (restorePicker && !dialog.contains(doc.activeElement)) (select.disabled ? heading : select).focus();
        } catch (error) {
          if (owns()) {
            message(listStatus, '');
            message(listError, humanizeRpcError(error));
            retryList.hidden = false;
            more.hidden = true;
            if (restorePicker && !dialog.contains(doc.activeElement)) {
              retryList.disabled = false;
              retryList.focus();
            }
          }
        } finally {
          if (owns()) { loadingList = false; more.disabled = retryList.disabled = false; }
        }
      };
      const readBaseline = async (): Promise<void> => {
        if (!owns()) return;
        const seq = ++baselineRead;
        const earlier = candidates.get(select.value);
        result.replaceChildren();
        evidence.scrollTop = 0;
        message(baselineError, '');
        message(baselineStatus, earlier ? 'Loading the earlier run…' : '');
        retryBaseline.hidden = true;
        if (!earlier) return;
        try {
          const { run: baseline } = await deps.get({ run_id: earlier.run_id });
          if (!owns() || seq !== baselineRead) return;
          if (!baseline || !matchesComparisonBaseline(earlier, baseline.audit, baseline.gateway.policy_result, run.audit)) {
            throw new Error('The server could not confirm the selected baseline. Choose another run or retry.');
          }
          result.innerHTML = renderComparison(baseline, run, currentHref, deps.labels);
          message(baselineStatus, 'Comparison ready.');
        } catch (error) {
          if (!owns() || seq !== baselineRead) return;
          message(baselineStatus, '');
          message(baselineError, humanizeRpcError(error));
          retryBaseline.hidden = false;
        }
      };
      more.addEventListener('click', () => { void loadCandidates(); });
      retryList.addEventListener('click', () => { void loadCandidates(); });
      select.addEventListener('change', () => { void readBaseline(); });
      retryBaseline.addEventListener('click', () => { select.focus(); void readBaseline(); });
      dialog.querySelector('[data-close]')!.addEventListener('click', () => close(true));
      dialog.addEventListener('cancel', event => { event.preventDefault(); close(true); });
      result.addEventListener('click', event => {
        const link = (event.target as Element).closest('[data-comparison-run]');
        const href = link?.getAttribute('href');
        const location = doc.defaultView?.location;
        if (!href || !location || event.defaultPrevented || event.button !== 0
          || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        close(link?.getAttribute('data-comparison-run') === 'current');
        if (location.hash !== href) location.hash = href;
      });
      paintCandidates();
      doc.body.append(dialog);
      dialog.showModal();
      heading.focus();
      void loadCandidates();
    },
  };
};

const STYLES = `
.run-comparison-dialog {
  width:min(60rem,calc(100vw - 24px)); max-height:calc(100dvh - 24px); box-sizing:border-box;
  padding:0; overflow:hidden; border:1px solid var(--border); border-radius:12px;
  background:var(--surface); color:var(--fg); font:inherit;
}
.run-comparison-dialog[open] { display:flex; flex-direction:column; }
.run-comparison-dialog::backdrop { background:#0006; }
.run-comparison-dialog h2, .run-comparison-dialog footer { flex:none; margin:0; padding:12px 16px; }
.run-comparison-dialog h2 { font-size:1.2rem; border-bottom:1px solid var(--border); }
.run-comparison-dialog footer { border-top:1px solid var(--border); text-align:end; }
.run-comparison-body { min-height:0; overflow:auto; overscroll-behavior:contain; padding:12px 16px; overflow-wrap:anywhere; }
.run-comparison-body p { margin:0 0 10px; }
.run-comparison-dialog [role=alert] { color:var(--danger,var(--fg)); }
.run-comparison-dialog :is(button,select) { min-height:40px; max-width:100%; box-sizing:border-box; padding:6px 10px;
  background:var(--surface); color:inherit; border:1px solid var(--border); border-radius:6px; font:inherit; }
.run-comparison-dialog select { display:block; width:100%; margin:4px 0 12px; }
.run-comparison-dialog table { width:100%; table-layout:fixed; border-collapse:collapse; margin:12px 0; }
.run-comparison-dialog :is(th,td) { padding:8px 6px; text-align:start; vertical-align:top; border-bottom:1px solid var(--border); }
.run-comparison-dialog .run-comparison-group th { background:var(--surface-muted,var(--surface)); }
.run-comparison-dialog a { color:var(--accent); }
.run-comparison-dialog small { display:block; color:var(--muted); font-weight:normal; }
.run-comparison-dialog ul { list-style:none; margin:0; padding:0; }
.run-comparison-dialog li + li { margin-top:4px; }
.run-comparison-dialog [hidden] { display:none !important; }

@media (min-width:1280px) and (min-height:560px) and (hover:hover) and (pointer:fine) {
  .run-comparison-dialog[open] {
    display:grid; grid-template-columns:minmax(0,1fr) auto; grid-template-rows:auto minmax(0,1fr);
  }
  .run-comparison-dialog h2 {
    grid-column:1; grid-row:1; display:flex; align-items:center; padding:8px 16px;
  }
  .run-comparison-dialog footer {
    grid-column:2; grid-row:1; padding:8px 16px; border-top:0; border-bottom:1px solid var(--border);
  }
  .run-comparison-body {
    grid-column:1/-1; grid-row:2; display:flex; flex-direction:column; padding:0; overflow:hidden;
  }
  .run-comparison-controls {
    flex:none; display:grid; grid-template-columns:minmax(0,1fr) minmax(0,1.5fr) auto;
    align-items:end; gap:8px 12px; padding:10px 16px; border-bottom:1px solid var(--border);
  }
  .run-comparison-controls .run-comparison-recipe {
    grid-column:1; grid-row:1; align-self:center; margin:0;
    overflow:hidden; text-overflow:ellipsis; white-space:nowrap;
  }
  .run-comparison-controls label { position:relative; grid-column:2; grid-row:1; min-width:0; }
  .run-comparison-controls label::after {
    content:""; position:absolute; inset-inline-end:14px; inset-block-end:18px;
    width:6px; height:6px; color:var(--fg-muted); border:solid currentColor; border-width:0 1.5px 1.5px 0;
    transform:rotate(45deg); pointer-events:none;
  }
  .run-comparison-controls select {
    appearance:none; height:40px; margin:4px 0 0; padding-inline-end:30px; text-overflow:ellipsis;
  }
  .run-comparison-controls button { grid-column:3; grid-row:1; }
  .run-comparison-controls p[role] { grid-column:1/-1; margin:0; }
  .run-comparison-evidence {
    min-height:0; overflow:auto; overscroll-behavior:contain; padding:0 16px 12px;
  }
  .run-comparison-evidence > p[role] { margin:10px 0; }
  .run-comparison-dialog table {
    margin:0 0 12px; border-collapse:separate; border-spacing:0;
  }
  .run-comparison-dialog thead {
    position:sticky; inset-block-start:0; z-index:1; background:var(--surface);
  }
}
`;
