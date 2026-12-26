/** Kitchen home. A handoff to Kitchen may itself be a pack, so a draft's
 * editor and storage, kind, and origin are three separate pieces of information. */
import {
  KITCHEN_WORK_LIST_MAX,
  type IngredientDraftDeleteResult,
  type IngredientDraftSummary,
  type KitchenWorkCursor,
  type KitchenWorkItem,
  type KitchenWorkItemList,
} from '@recued/contracts';
import { renderActionIcon, renderActionLabel, formatExactDateTime } from '@recued/ui-shared';
import { serializeShellRoute } from '../shell/route.js';
import { humanizeRpcError } from '../shell/rpc-error-copy.js';
import { kitchenHomeStyles } from './kitchen-home-styles.js';

export const KITCHEN_HOME_ATTR = 'data-recued-kitchen-home';
export const KITCHEN_HOME_ITEM_ATTR = 'data-recued-kitchen-home-item';

type Source = 'work' | 'pack';
type Kind = 'recipe' | 'pack';
type Filter = 'all' | Kind;
type Marker = { key: string; index: number; top: number };
type Decision = { source: Source; title: string; status: 'pending' | 'conflict' | 'uncertain' };
type Row = {
  key: string; source: Source; id: string; title: string; kind: Kind;
  origin: string; started: string; target?: string; updated: number;
  status: string; needsFix: boolean; href: string;
  discard?: () => Promise<unknown>;
};
interface Listing {
  rows: Row[];
  loading: boolean;
  error: string;
  unsupported: boolean;
  generation: number;
}
interface KitchenHomeState {
  query: string;
  kind: Filter;
  origin: string;
  fixes: boolean;
  pages: number;
  resume?: Marker;
  decisions: Map<string, Decision>;
  completed?: (key: string, success: boolean) => void;
}

/** Owned by one paired client. Survives a trip to the editor, never persists source. */
export const createKitchenHomeState = (): KitchenHomeState => ({
  query: '', kind: 'all', origin: '', fixes: false, pages: 1, decisions: new Map(),
});

export interface KitchenHomeOptions {
  root: HTMLElement;
  listWork: (before?: KitchenWorkCursor) => Promise<KitchenWorkItemList>;
  listPacks: () => Promise<{ drafts: IngredientDraftSummary[] }>;
  discardWork: (id: string, revision: number) => Promise<unknown>;
  discardPack: (id: string, revision: string) => Promise<IngredientDraftDeleteResult>;
  state?: KitchenHomeState;
  confirm?: (message: string) => boolean;
  now?: () => number;
  document?: Document;
}

export const editedAgo = (at: number, now: number): string => {
  const seconds = Math.max(0, Math.round((now - at) / 1000));
  if (seconds < 60) return 'edited just now';
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `edited ${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `edited ${hours} h ago`;
  if (hours < 48) return 'edited yesterday';
  return `edited ${new Date(at).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}`;
};

const workRow = (item: KitchenWorkItem, options: KitchenHomeOptions): Row => ({
  key: `work:${item.draft_id}`, source: 'work', id: item.draft_id,
  title: item.title, kind: item.kind, origin: item.from,
  started: item.base ? 'Changes to your recipe'
    : item.from === 'Kitchen' ? (item.kind === 'recipe' ? 'New recipe' : 'New pack') : `From ${item.from}`,
  ...(item.base && { target: `${item.base.recipe_id} · v${item.base.version}` }),
  updated: item.updated_at,
  status: item.ready ? 'Ready to save' : `${item.problems} ${item.problems === 1 ? 'problem' : 'problems'} to fix`,
  needsFix: !item.ready,
  href: item.base ? serializeShellRoute('kitchen', 'recipe', item.base.recipe_id)
    : serializeShellRoute('kitchen', 'import', item.draft_id),
  discard: () => options.discardWork(item.draft_id, item.revision),
});

const packRow = (draft: IngredientDraftSummary, options: KitchenHomeOptions): Row => {
  const { revision, draft_id, operation_count } = draft;
  const target = draft.base_pack_slug ?? draft.slug;
  return {
    key: `pack:${draft_id}`, source: 'pack', id: draft_id,
    title: draft.title?.trim() || draft.slug || 'New pack', kind: 'pack', origin: 'Kitchen',
    started: draft.base_pack_slug ? 'Changes to your pack' : 'New pack',
    ...(target && { target }), updated: draft.updated_at, needsFix: false,
    status: `${operation_count} ${operation_count === 1 ? 'operation' : 'operations'}`,
    href: serializeShellRoute('kitchen', 'pack', draft_id),
    ...(revision && { discard: async () => {
      const result = await options.discardPack(draft_id, revision);
      if (!result.ok) throw Object.assign(new Error(result.message), { code: result.code });
    } }),
  };
};

const listing = (): Listing => ({ rows: [], loading: true, error: '', unsupported: false, generation: 0 });
const sourceLabel = { work: 'Recipe drafts and imports', pack: 'Pack builder drafts' };
const description = (row: Row) => [row.kind === 'recipe' ? 'Recipe' : 'Pack', row.started,
  row.target, row.target && row.origin !== 'Kitchen' ? `From ${row.origin}` : ''].filter(Boolean).join(' · ');

export const mountKitchenHomeRoute = (options: KitchenHomeOptions) => {
  const doc = options.document ?? options.root.ownerDocument;
  const now = options.now ?? Date.now;
  const confirmDiscard = options.confirm ?? ((message: string) => doc.defaultView?.confirm(message) ?? false);
  const state = options.state ?? createKitchenHomeState();
  const sources = { work: listing(), pack: listing() };
  let next: KitchenWorkCursor | null = null;
  let limited = false;
  let disposed = false;
  let message = '';
  let review: Row | undefined;
  let visible: Row[] = [];
  const links = new Map<string, HTMLAnchorElement>();
  const buttons = new Map<string, HTMLButtonElement>();
  const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text?: string) => {
    const node = doc.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined) node.textContent = text;
    return node;
  };
  const link = (label: string, href: string, cls = '') => {
    const node = el('a', cls, label);
    node.setAttribute('href', href);
    return node;
  };
  const button = (label: string, cls: string, click: () => void) => {
    const node = el('button', cls, label);
    node.type = 'button';
    node.addEventListener('click', click);
    return node;
  };
  const host = el('section');
  host.setAttribute(KITCHEN_HOME_ATTR, '');
  const style = el('style', '', kitchenHomeStyles);
  const lead = el('header', 'kh-head');
  const saved = el('nav', 'kh-saved');
  saved.setAttribute('aria-label', 'Edit saved work');
  saved.append(el('span', '', 'Saved'), link('Recipes', '#recipes'), link('Packs', '#packs'));
  const create = el('div', 'kh-create');
  const newRecipe = link('New recipe', '#kitchen/new/recipe', 'rx-btn rx-btn-primary');
  const newPack = link('New pack', '#kitchen/pack', 'rx-btn rx-btn-secondary');
  newRecipe.innerHTML = renderActionLabel('add', 'New recipe');
  newPack.innerHTML = renderActionLabel('add', 'New pack');
  create.append(newRecipe, newPack);
  lead.append(el('h1', '', 'Kitchen'), saved, create);

  const panel = el('div', 'kh-panel');
  const heading = el('div', 'kh-heading');
  const count = el('span', 'kh-count');
  const refresh = button('Refresh', 'kh-icon', () => refreshAll());
  refresh.innerHTML = renderActionIcon('refresh');
  refresh.setAttribute('aria-label', 'Refresh drafts');
  refresh.title = 'Refresh drafts';
  heading.append(el('h2', '', 'In progress'), count, refresh);
  const filters = el('div', 'kh-filters');
  const search = el('input');
  search.type = 'search';
  search.value = state.query;
  search.setAttribute('aria-label', 'Search drafts');
  search.addEventListener('input', () => { state.query = search.value; filterChanged(); });
  const origin = el('select');
  origin.setAttribute('aria-label', 'Draft source');
  origin.addEventListener('change', () => { state.origin = origin.value; filterChanged(); });
  const kinds = el('div', 'kh-kinds');
  kinds.setAttribute('role', 'group');
  kinds.setAttribute('aria-label', 'Draft kind');
  const groups = (['all', 'recipe', 'pack'] as const).map(kind => {
    const label = kind === 'all' ? 'All' : kind === 'recipe' ? 'Recipes' : 'Packs';
    const b = button(label, '', () => { state.kind = kind; filterChanged(); });
    kinds.append(b);
    return { b, kind };
  });
  const fixes = button('Needs fixes', 'kh-fixes', () => { state.fixes = !state.fixes; filterChanged(); });
  filters.append(search, origin, kinds, fixes);
  const info = el('div', 'kh-info');
  const status = el('p', 'kh-status');
  status.setAttribute('role', 'status');
  const clear = button('Clear filters', 'kh-text', () => {
    state.kind = 'all'; state.origin = ''; state.fixes = false; state.query = ''; search.value = '';
    filterChanged();
    (filters.hidden ? refresh : search).focus?.();
  });
  info.append(status, clear);
  const notices = el('div', 'kh-notices');
  const messages = el('div', 'kh-messages');
  const list = el('ul', 'kh-list');
  const older = button('Load older work', 'rx-btn rx-btn-secondary kh-older', () => { void load('work', true); });
  const toolbar = el('div', 'kh-toolbar');
  toolbar.append(heading, filters);
  panel.append(toolbar, notices, info, messages, older, list);
  host.append(style, lead, panel);
  options.root.append(host);
  const pane = host.closest?.('[data-recued-webclient-content]');
  const pend = (key: string) => state.decisions.get(key)?.status === 'pending';

  const rowView = (row: Row, index: number, duplicate: boolean) => {
    const entry = el('li', 'kh-row');
    entry.setAttribute(KITCHEN_HOME_ITEM_ATTR, row.key);
    const pending = pend(row.key);
    const blocked = state.decisions.has(row.key);
    const identity = description(row) + (duplicate ? ` · Draft ${row.id.slice(-8)}` : '');
    const resume = link('', row.href, 'kh-open');
    const age = editedAgo(row.updated, now());
    const conditionText = pending ? 'Discarding…' : blocked ? 'Discard unconfirmed' : row.status;
    resume.setAttribute('aria-label', `Continue ${row.title} · ${identity} · ${age} · ${conditionText}`);
    if (blocked) {
      resume.removeAttribute('href');
      resume.setAttribute('aria-disabled', 'true');
    }
    resume.addEventListener('click', ev => {
      if (state.decisions.has(row.key)) { ev.preventDefault(); return; }
      if (ev.ctrlKey || ev.metaKey || ev.shiftKey || ev.altKey) return;
      state.resume = { key: row.key, index, top: resume.getBoundingClientRect().top };
    });
    const glyph = el('span', `kh-type kh-${row.kind}`);
    glyph.innerHTML = renderActionIcon(row.kind === 'recipe' ? 'note' : 'database');
    const descriptionBlock = el('span', 'kh-details');
    const summary = el('span', 'kh-title');
    summary.append(el('strong', '', row.title), el('span', 'kh-kind', row.kind === 'recipe' ? 'Recipe' : 'Pack'));
    const meta = el('span', 'kh-meta', `${row.started} · ${age}`);
    meta.title = formatExactDateTime(row.updated);
    descriptionBlock.append(summary, meta);
    const detail = [row.target, row.target && row.origin !== 'Kitchen' ? `From ${row.origin}` : '',
      duplicate ? `Draft ${row.id.slice(-8)}` : ''].filter(Boolean);
    if (detail.length) meta.textContent += ` · ${detail.join(' · ')}`;
    const condition = el('span', row.needsFix ? 'kh-condition kh-problem' : 'kh-condition', conditionText);
    const arrow = el('span', 'kh-arrow');
    arrow.innerHTML = renderActionIcon('chevron-right');
    resume.append(glyph, descriptionBlock, condition, arrow);
    links.set(row.key, resume);
    entry.append(resume);
    if (row.discard) {
      const remove = button('', 'kh-icon kh-remove', () => {
        if (state.decisions.has(row.key) || !row.discard || disposed) return;
        remove.focus?.({ preventScroll: true });
        if (!confirmDiscard(`Discard "${row.title}"?\n${identity}\n\nThis draft cannot be brought back.`)) return;
        state.decisions.set(row.key, { source: row.source, title: row.title, status: 'pending' });
        message = '';
        render();
        void discard(row);
      });
      remove.innerHTML = renderActionLabel('delete', 'Discard');
      remove.setAttribute('aria-label', `Discard ${row.title} · ${identity}`);
      remove.title = `Discard ${row.title}`;
      if (pending) remove.setAttribute('aria-busy', 'true');
      if (blocked) remove.setAttribute('aria-disabled', 'true');
      entry.append(remove);
      buttons.set(row.key, remove);
    }
    return entry;
  };

  // Consume the marker on entry. Only an explicit trip from a row creates another one.
  let returning = state.resume;
  delete state.resume;
  const focusAt = (index: number) => {
    const row = visible[Math.min(index, visible.length - 1)];
    return (row && (state.decisions.has(row.key) ? buttons : links).get(row.key)) ?? (clear.hidden ? newRecipe : clear);
  };
  const restore = () => {
    if (!returning || sources.work.loading || sources.pack.loading) return;
    const marker = returning;
    returning = undefined;
    if (doc.activeElement && host.contains(doc.activeElement)) return;
    const target = links.get(marker.key) ?? focusAt(marker.index);
    target.focus({ preventScroll: true });
    if (pane) pane.scrollTop += target.getBoundingClientRect().top - marker.top;
    target.scrollIntoView({ block: 'nearest' });
  };

  const notice = (text: string, action?: string, click?: () => void) => {
    const line = el('div', 'kh-notice');
    line.append(el('span', '', text));
    if (action && click) line.append(button(action, 'kh-text', () => {
      refresh.focus?.({ preventScroll: true });
      click();
    }));
    notices.append(line);
  };
  notices.setAttribute('aria-live', 'polite');
  const render = (): void => {
    const active = doc.activeElement;
    const index = active ? visible.findIndex(r => links.get(r.key) === active || buttons.get(r.key) === active) : -1;
    const prior = visible[index];
    const onRemove = prior && buttons.get(prior.key) === active;
    const { work, pack } = sources;
    const rows = [...work.rows, ...pack.rows].sort((a, b) => b.updated - a.updated || a.key.localeCompare(b.key));
    const query = state.query.toLocaleLowerCase().trim();
    const filtered = Boolean(query || state.kind !== 'all' || state.origin || state.fixes);
    visible = rows.filter(r => (!query || `${r.title} ${description(r)}`.toLocaleLowerCase().includes(query))
      && (state.kind === 'all' || state.kind === r.kind) && (!state.origin || r.origin === state.origin)
      && (!state.fixes || r.needsFix));

    const partial = Boolean(next || limited);
    const ready = !work.loading && !pack.loading && !work.error && !pack.error;
    count.textContent = `${rows.length}${partial ? '+' : ''}`;
    count.hidden = !rows.length && !ready;
    refresh.setAttribute('aria-busy', String(work.loading || pack.loading));
    filters.hidden = rows.length < 4 && !filtered && !partial && !filters.contains?.(active);
    search.placeholder = partial ? 'Search loaded drafts' : 'Search drafts';
    const origins = new Set(rows.map(r => r.origin));
    if (state.origin) origins.add(state.origin);
    origin.hidden = origins.size < 2 && !state.origin;
    origin.replaceChildren(...['', ...Array.from(origins).sort()].map(name => {
      const option = el('option', '', name || 'All sources');
      option.value = name;
      return option;
    }));
    origin.value = state.origin;
    for (const { b, kind } of groups) b.setAttribute('aria-pressed', String(state.kind === kind));
    fixes.hidden = !state.fixes && !rows.some(r => r.needsFix);
    fixes.setAttribute('aria-pressed', String(state.fixes));
    clear.hidden = !filtered;
    status.textContent = !rows.length && ready && !partial ? 'Nothing in progress.'
      : filtered && !visible.length ? (ready && !partial ? 'No matching drafts.' : 'No matches in loaded drafts.')
      : filtered ? `${visible.length} of ${rows.length}${partial ? ' loaded' : ''} drafts` : '';
    info.hidden = !status.textContent && clear.hidden;
    messages.textContent = message;
    if (message && review && rows.some(row => row.key === review?.key) && !state.decisions.has(review.key)) {
      const open = link(`Open ${review.title}`, review.href);
      messages.append(' ', open);
    }
    messages.hidden = !message;
    older.hidden = !next;
    older.disabled = work.loading;
    notices.replaceChildren();
    for (const source of ['work', 'pack'] as const) {
      const lane = sources[source];
      if (lane.loading) notice(`Loading ${sourceLabel[source].toLowerCase()}…`);
      else if (lane.error) notice(`${sourceLabel[source]} · ${lane.error}${lane.rows.length ? ' Showing previous results.' : ''}`,
        lane.unsupported ? undefined : `Retry ${sourceLabel[source].toLowerCase()}`, () => { void load(source); });
    }
    if (limited) notice(`Only the first ${KITCHEN_WORK_LIST_MAX} work items are available. Update your Recued server to load older work.`);
    if (pack.rows.some(row => !row.discard)) notice('Update your Recued server to discard pack drafts safely.');
    for (const d of state.decisions.values()) {
      if (d.status === 'pending') continue;
      const text = d.status === 'conflict' ? `“${d.title}” changed or was removed. Review the latest drafts.`
        : `Could not confirm whether “${d.title}” was discarded.`;
      notice(text, sources[d.source].loading ? undefined : 'Check status', () => { void load(d.source); });
    }

    const label = (row: Row) => JSON.stringify([row.title, description(row)]);
    const frequencies = new Map<string, number>();
    for (const row of rows) frequencies.set(label(row), (frequencies.get(label(row)) ?? 0) + 1);
    links.clear();
    buttons.clear();
    list.replaceChildren(...visible.map((row, i) => rowView(row, i, frequencies.get(label(row))! > 1)));
    if (prior) {
      const current = (onRemove ? buttons : links).get(prior.key);
      if (current) current.focus({ preventScroll: true });
      else focusAt(index).focus();
    } else if (active === older && older.hidden) {
      focusAt(0).focus();
    }
    restore();
  };
  const filterChanged = () => {
    returning = undefined;
    message = '';
    render();
  };

  // Re-read the previously loaded depth after a return or a removal. A cursor
  // belongs to one read generation and never advances on an unsuccessful page.
  const load = async (source: Source, append = false) => {
    const lane = sources[source];
    const generation = ++lane.generation;
    const current = () => !disposed && generation === lane.generation;
    const checks = [...state.decisions].filter(([, d]) => d.source === source && d.status !== 'pending');
    lane.loading = true;
    const loadingNotice = !lane.rows.length || append || checks.length || lane.error;
    lane.error = '';
    if (loadingNotice) render();
    try {
      if (source === 'pack') {
        const result = await options.listPacks();
        if (!current()) return;
        lane.rows = result.drafts.map(d => packRow(d, options));
      } else {
        const items = new Map((append ? lane.rows : []).map(row => [row.key, row]));
        let cursor = append ? next : null;
        let pages = append ? state.pages : 0;
        const depth = append ? pages + 1 : state.pages;
        do {
          const part = await options.listWork(cursor ?? undefined);
          if (!current()) return;
          if (cursor && part.next === undefined) throw new Error('The server cannot load older drafts.');
          for (const item of part.items) {
            const row = workRow(item, options);
            items.set(row.key, row);
          }
          limited = part.next === undefined && part.items.length >= KITCHEN_WORK_LIST_MAX;
          cursor = part.next ?? null;
          pages++;
        } while (cursor && pages < depth);
        state.pages = pages;
        next = cursor;
        lane.rows = [...items.values()];
      }
      for (const [key, decision] of checks) {
        if (state.decisions.get(key) !== decision) continue;
        state.decisions.delete(key);
        const kept = lane.rows.find(row => row.key === key);
        review = decision.status === 'conflict' ? kept : undefined;
        message = kept ? (decision.status === 'conflict'
          ? `“${decision.title}” changed. The latest version was kept.`
          : `“${kept.title}” is still in progress.`)
          : `“${decision.title}” is no longer in ${source === 'work' && (next || limited) ? 'the loaded drafts' : 'progress'}.`;
      }
    } catch (error) {
      if (!current()) return;
      const code = (error as { code?: string } | null)?.code;
      lane.unsupported = code === 'unknown_method';
      lane.error = lane.unsupported ? 'Unavailable on this server version.'
        : code === 'not_configured' ? 'Storage is not configured.' : humanizeRpcError(error);
    }
    if (!current()) return;
    lane.loading = false;
    render();
  };

  const completed = (key: string, success: boolean) => {
    const decision = state.decisions.get(key);
    if (!decision) return;
    const { source } = decision;
    const lane = sources[source];
    // A read started before the reply cannot establish the outcome.
    lane.generation++;
    const reload = lane.loading || (source === 'work' && Boolean(next || limited));
    lane.loading = false;
    if (success) {
      state.decisions.delete(key);
      lane.rows = lane.rows.filter(row => row.key !== key);
    }
    render();
    if (decision.status === 'conflict' || (success && reload)) void load(source);
  };
  state.completed = completed;
  const discard = async (row: Row) => {
    const decision = state.decisions.get(row.key)!;
    try {
      await row.discard!();
    } catch (error) {
      decision.status = (error as { code?: string } | null)?.code === 'conflict' ? 'conflict' : 'uncertain';
      state.completed?.(row.key, false);
      return;
    }
    if (state.completed) state.completed(row.key, true);
    else state.decisions.delete(row.key);
  };
  const refreshAll = () => {
    message = '';
    void load('work');
    void load('pack');
  };
  messages.setAttribute('aria-live', 'polite');
  doc.defaultView?.addEventListener('focus', refreshAll);
  refreshAll();

  return {
    hasInFlightWork: () => [...state.decisions.values()].some(d => d.status === 'pending'),
    dispose(): void {
      disposed = true;
      doc.defaultView?.removeEventListener('focus', refreshAll);
      if (state.completed === completed) delete state.completed;
      host.remove();
    },
  };
};
