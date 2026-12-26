import { mailFollowUpHref, mailFollowUpTimeHref, mailFollowUpLabel, type MailFollowUp, type MailFollowUpCursor } from '@recued/contracts';
import { e, formatClientDateTime, renderActionIcon } from '@recued/ui-shared';
import { classifyRpcError, humanizeRpcError } from '../shell/rpc-error-copy.js';
import { readFollowUpPage, followUpNeedsAttention, followUpResultHref, type MailFollowUpListCaller } from '../mail/mail-follow-up-search.js';


const FOCUS = 'data-today-follow-up-focus';
const ROW = 'data-today-follow-up';
const TIMING = 'data-today-follow-up-timing';
type FollowUpFocus = { row: string | null; control: string };

const time = (at: number) => `<time datetime="${new Date(at).toISOString()}">${e(formatClientDateTime(at, { includeSeconds: false }))}</time>`;

const renderWatch = (watch: MailFollowUp, compact: boolean, expanded: boolean): string => {
  const href = e(followUpResultHref(watch));
  const subject = e(watch.subject);
  const action = (key: string, url: string, label: string, name: string) =>
    `<a ${FOCUS}="${key}" href="${url}" aria-label="${name}">${label}</a>`;
  const link = `<a ${FOCUS}="subject" href="${href}">${subject || '(No subject)'}</a>`;
  const status = `<div class="today-meta">${e(watch.state === 'waiting' ? 'Check due' : mailFollowUpLabel(watch))} · ${e(watch.mail_ref.slug)}</div>`;
  const failed = watch.state === 'delivery_failed' ? watch.delivery_failure : undefined;
  const reason = failed ? `<p class="today-follow-up-reason">Reported reason: ${e(failed.reason ?? failed.status)}.</p>` : '';
  const detail = watch.detail ? `<p>${e(watch.detail)}</p>` : '';
  const checked = watch.checked_at !== undefined ? `Last checked ${time(watch.checked_at)}` : 'Not checked yet';
  const open = failed ? action('report', href, 'Open delivery report', `Open delivery report for ${subject}`)
    : watch.state === 'draft_ready' && watch.draft_id ? action('draft', href, 'Open draft', `Open draft for ${subject}`) : '';
  const check = action('check', e(mailFollowUpHref(watch.id)), 'Check now', `Check now: ${subject}`);
  const timeLabel = watch.draft_id ? 'Snooze' : 'Change time';
  const change = watch.delivery_failure ? '' : action('time', e(mailFollowUpTimeHref(watch.id)), timeLabel, `${timeLabel}: ${subject}`);

  return `<li class="today-row" ${ROW}="${e(watch.id)}">${compact
    ? `<div class="today-follow-up-summary">${link}${status}</div>
      ${open || check}${reason}${detail}
      <details ${TIMING}${expanded ? ' open' : ''}>
        <summary ${FOCUS}="timing">Timing and actions</summary>
        <p class="today-meta">Check time ${time(watch.check_at)}. ${checked}.</p>
        <div class="today-task-actions">${open ? check : ''}${change}</div>
      </details>`
    : `${time(watch.check_at)}<div>${link}${status}${reason}${detail}
      <p class="today-meta">${checked}. Checks use synced messages.</p>
      <div class="today-task-actions">${open}${check}${change}</div></div>`}</li>`;
};

/** A read-only projection of owner watches. Rendering Today never checks a
 * thread, creates a draft, or changes a watch's scheduled time. */
export const createTodayFollowUps = (opts: { list?: MailFollowUpListCaller; now(): number; changed(): void }) => {
  let rows: MailFollowUp[] = [], loading = false, loaded = false, error: string | undefined;
  /** ⛔ A server without reply watches (one not yet updated answers `unknown_method`; one with the service
   *  unwired, `not_configured`) has none to show: the card stays away and Today's empty state and freshness
   *  check are not held by it. Found at the 26.11.26 cut: an older server kept an alert on Today, hid
   *  "Nothing is due" and failed every return-to-Today check. Each load still asks, so an update brings it in. */
  let absent = false;
  const expanded = new Set<string>();
  let generation = 0, disposed = false;
  const settledEmpty = (): boolean => loaded && !loading && !error && rows.length === 0;
  const load = async (): Promise<void> => {
    if (!opts.list || disposed) return;
    const token = ++generation, at = opts.now(), found = new Map<string, MailFollowUp>();
    let cursor: MailFollowUpCursor | null = null;
    loading = true; error = undefined; opts.changed();
    try {
      // There can be at most 256 active watches. The server applies the active
      // attention filter before paging, so terminal history cannot hide one.
      for (let pages = 0; pages < 6; pages++) {
        const page = await readFollowUpPage(opts.list, { attention_at: at, ...(cursor ? { cursor } : {}) });
        if (disposed || token !== generation) return;
        for (const watch of page.watches) {
          if (!followUpNeedsAttention(watch, at)) throw Error('The reply watch summary could not be confirmed. Refresh and try again.');
          found.set(watch.id, watch);
        }
        cursor = page.next_cursor;
        if (!cursor) break;
      }
      if (cursor) throw Error('Some reply watches are still missing. Refresh to check again.');
      rows = [...found.values()].sort((a, b) => a.check_at - b.check_at || a.id.localeCompare(b.id)); loaded = true; absent = false;
    } catch (cause) {
      if (disposed || token !== generation) return;
      const code = classifyRpcError(cause).code;
      if (code === 'unknown_method' || code === 'not_configured') { absent = true; rows = []; }
      else error = humanizeRpcError(cause);
    }
    if (disposed || token !== generation) return;
    loading = false; opts.changed();
  };
  return {
    load,
    loading: () => loading,
    readyDrafts: () => rows.filter(watch => watch.state === 'draft_ready' && watch.draft_id),
    canClaimEmpty: () => !opts.list || absent || settledEmpty(),
    current: () => !opts.list || absent || loaded && !loading && !error,
    capture(root: HTMLElement, active: Element | null): FollowUpFocus | undefined {
      // Read the existing disclosures before replacement, including a toggle
      // whose event has yet to fire. The narrow layout keeps these choices.
      for (const timing of root.querySelectorAll?.<HTMLDetailsElement>(`[${TIMING}]`) ?? []) {
        const row = timing.closest(`[${ROW}]`)?.getAttribute(ROW);
        if (!row) continue;
        if (timing.open) expanded.add(row);
        else expanded.delete(row);
      }
      const control = active?.getAttribute(FOCUS);
      return control ? { row: active?.closest(`[${ROW}]`)?.getAttribute(ROW) ?? null, control } : undefined;
    },
    restoreFocus(root: HTMLElement, focus: FollowUpFocus | undefined): boolean {
      if (!focus) return false;
      const panel = root.querySelector<HTMLElement>('[data-today-follow-ups]');
      const row = focus.row === null ? panel
        : Array.from(panel?.querySelectorAll(`[${ROW}]`) ?? []).find(el => el.getAttribute(ROW) === focus.row);
      const target = row?.querySelector<HTMLElement>(`[${FOCUS}="${focus.control}"]`)
        ?? row?.querySelector<HTMLElement>(`[${FOCUS}="subject"]`)
        ?? panel?.querySelector<HTMLElement>(`[${FOCUS}="refresh"]`)
        ?? root.querySelector<HTMLElement>('.today-header-actions .today-refresh');
      // A link visible at the narrow width may now be inside the disclosure.
      const timing = target?.closest<HTMLDetailsElement>(`[${TIMING}]`);
      if (timing && target?.tagName !== 'SUMMARY') timing.open = true;
      target?.focus({ preventScroll: true });
      return !!target;
    },
    render(actionAttr: string, compact = false): string {
      if (!opts.list || absent) return '';
      const empty = settledEmpty();
      const quiet = compact && empty;
      const emptyStatus = 'No reply watches need attention.';
      return `<section class="today-reminders${compact ? ' today-follow-ups-compact' : ''}${quiet ? ' today-panel-empty' : ''}" aria-label="Reply watches" data-today-follow-ups aria-busy="${loading}">
        <header class="today-reminders-header"><div><h2>Reply watches</h2><p>${quiet ? emptyStatus : compact
          ? 'All mailboxes · Checks use synced messages' : 'Due checks, ready drafts, and watches needing attention · All mailboxes'}</p></div>
          <button type="button" class="today-refresh${compact ? ' today-panel-refresh' : ''}" ${FOCUS}="refresh" ${actionAttr}="today-follow-ups-refresh" aria-disabled="${loading}"
            ${compact ? 'aria-label="Refresh reply watches" title="Refresh reply watches"' : ''}>${compact ? renderActionIcon('refresh') : 'Refresh reply watches'}</button></header>
        ${loading ? `<p role="status">${loaded ? 'Updating reply watches. These are the last confirmed results.' : 'Loading reply watches…'}</p>` : ''}
        ${error ? `<p role="alert">${e(error)} <a ${FOCUS}="mail" href="#mail">Open Mail</a></p>` : ''}
        ${empty && !quiet ? `<p>${emptyStatus}</p>` : ''}
        ${rows.length ? `<ul class="today-list">${rows.map(watch => renderWatch(watch, compact, expanded.has(watch.id))).join('')}</ul>` : ''}</section>`;
    },
    dispose() { disposed = true; generation++; },
  };
};
