import {
  MAIL_WORK_CLAIM_KINDS, type MailWorkClaimKind, type MailWorkCreateRequest, type MailWorkDetail,
  type MailWorkEmailRef, type MailWorkListRequest, type MailWorkListResult, type MailWorkSearchResult, type MailWorkUpdateRequest,
  type MailWorkThreadChatChoice, type MailWorkThreadChatRequest, type MailWorkThreadChatResult,
} from '@recued/contracts';
import { serializeShellRoute, serializeSourceRecordAddress } from '../shell/route.js';
import { classifyRpcError, humanizeRpcError } from '../shell/rpc-error-copy.js';
import { MAIL_WORK_INTENTS, mailWorkChatPrompt, type MailWorkChatHandoff, type MailWorkIntent } from './mail-work-investigation.js';
import { MAIL_WORK_STYLES } from './mail-work-styles.js';
import type { PreparedRecordLink } from '../data/record-link-insert.js';

export interface MailWorkCallers {
  list(args: MailWorkListRequest): Promise<MailWorkListResult>;
  get(args: { id: string }): Promise<MailWorkDetail>;
  create(args: MailWorkCreateRequest): Promise<MailWorkDetail>;
  update(args: MailWorkUpdateRequest): Promise<MailWorkDetail>;
  delete(args: { id: string; expected_revision: number }): Promise<{ id: string; deleted: true }>;
  review(args: { id: string; expected_revision: number }): Promise<MailWorkDetail>;
  search(args: { query: string }): Promise<MailWorkSearchResult>;
  openChat(args: { creation_id: string; title: string }): Promise<{ session_id: string }>;
  threadChat?(args: MailWorkThreadChatRequest): Promise<MailWorkThreadChatResult>;
  prepareEmail?(email: MailWorkEmailRef): Promise<PreparedRecordLink>;
}
export interface MailWorkRouteOptions {
  root: HTMLElement;
  segments: readonly string[];
  callers: MailWorkCallers;
  explore(handoff: MailWorkChatHandoff): void;
  /** Leaves this page, for example after deleting its work. Defaults to the address bar. */
  navigate?(hash: string): void;
  pollMs?: number;
}
const e = (value: string): string => value.replace(/[&<>"']/gu, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[character]!));
export const mailWorkEmailHref = (email: MailWorkEmailRef): string => serializeSourceRecordAddress({ tab: 'mail', collectionSlug: email.slug, recordId: email.record_id });
export const mailWorkFollowHref = (email: MailWorkEmailRef): string => serializeShellRoute('mail', 'follow', email.slug, email.record_id);
export const mailThreadChatHref = (email: MailWorkEmailRef): string => serializeShellRoute('mail', 'thread-chat', email.slug, email.record_id);
const workHref = (id: string): string => serializeShellRoute('mail', 'work', id);
// Separate investigations of one conversation share its subject as their name,
// so work rows also say when each was updated.
const updated = (at: number): string => `Updated ${new Date(at).toLocaleString()}`;
/** A server from before following work has no such calls, and the webclient
 * updates separately. Say what to do instead of naming the missing call. */
const errorCopy = (caught: unknown): string => classifyRpcError(caught).code === 'unknown_method'
  ? 'Update this server to follow work.' : humanizeRpcError(caught);
const labels: Record<MailWorkClaimKind, string> = {
  request: 'What is being asked', agreement: 'What is agreed', progress: 'Progress and changes', dependency: 'Waiting on',
  question: 'Uncertainties and questions', next_action: 'Possible next steps', completion_condition: 'What would count as done',
};
interface WorkFocus {
  key: string;
  selection?: [number, number, 'forward' | 'backward' | 'none'];
}

/** What Delete asks. A Chat stays with whatever "Investigate in Chat" gave it, the work's notes among them; the
 *  conversation's own Chat is the one following the email again opens (D-408 follow-up). */
export const deleteQuestion = (threadChat: boolean): string => 'Delete this followed work? Its notes and AI review are removed here. '
  + (threadChat
    ? 'The Chat stays, with any notes it was given, and following this email again continues it. Delete it in Chat if you want.'
    : 'The Chat stays, with any notes it was given. Delete it in Chat if you want.');

export const bootstrapMailWorkRoute = (opts: MailWorkRouteOptions) => {
  const { root, callers } = opts;
  const doc = root.ownerDocument;
  const chatOnly = opts.segments[0] === 'thread-chat';
  const seed = (opts.segments[0] === 'follow' || chatOnly) && opts.segments.length === 3
    ? { slug: opts.segments[1]!, record_id: opts.segments[2]! } : null;
  const id = opts.segments[0] === 'work' && opts.segments.length === 2 ? opts.segments[1]! : null;
  const valid = seed !== null || (opts.segments[0] === 'work' && opts.segments.length <= 2);
  const requestId = crypto.randomUUID();
  let current: MailWorkDetail | null = null;
  let matches: MailWorkThreadChatChoice[] = [];
  let choosingLinkedChat = false;
  let page: MailWorkListResult = { works: [], next_cursor: null };
  let found: MailWorkSearchResult | null = null;
  let query = '';
  let intent: MailWorkIntent = 'orient';
  let draft = { title: '', goal: '', owner_notes: '', resolution_note: '' };
  let dirty = false;
  let busy = false;
  let loading = valid;
  let disposed = false;
  let generation = 0;
  let remoteChanged = false;
  let error = '';
  // Delete asks about the version on screen; a reloaded version needs a new answer.
  let deleteAsked: number | null = null;
  let deleteError = '';
  let deleted = false;
  let focusAction: string | null = null;
  const expanded = new Map<string, boolean>();
  const setCurrent = (detail: MailWorkDetail): void => {
    current = detail;
    const work = detail.work;
    draft = { title: work.title, goal: work.goal, owner_notes: work.owner_notes, resolution_note: work.resolution_note };
    dirty = false; remoteChanged = false;
  };
  const button = (action: string, label: string, attrs = '', focusKey = action): string =>
    `<button type="button" data-work-action="${action}" data-work-focus="${e(focusKey)}" ${attrs} ${busy || loading ? 'disabled' : ''}>${e(label)}</button>`;
  const field = (name: keyof typeof draft, label: string, max: number, multiline = true): string => `<label>${e(label)}${multiline
    ? `<textarea data-work-field="${name}" data-work-focus="field:${name}" maxlength="${max}" ${busy ? 'disabled' : ''}>${e(draft[name])}</textarea>`
    : `<input data-work-field="${name}" data-work-focus="field:${name}" maxlength="${max}" value="${e(draft[name])}" ${busy ? 'disabled' : ''}>`}</label>`;
  const link = (email: MailWorkEmailRef, label: string): string => `<a href="${e(mailWorkEmailHref(email))}">${e(label)}</a>`;
  const intentField = (): string => `<label>What would help now? (optional)<select data-work-intent data-work-focus="intent" ${busy ? 'disabled' : ''}>${Object.entries(MAIL_WORK_INTENTS).map(([key, label]) => `<option value="${key}" ${key === intent ? 'selected' : ''}>${e(label)}</option>`).join('')}</select></label>`;
  const disclosure = (key: string, label: string, content: string, options: {
    className?: string;
    accessibleLabel?: string;
    initiallyOpen?: boolean;
  } = {}): string => `<details data-work-panel="${e(key)}"
    ${options.className ? `class="${options.className}"` : ''}
    ${options.className === 'work-command' ? 'name="work-commands"' : ''}
    ${(expanded.get(key) ?? options.initiallyOpen) ? 'open' : ''}>
    <summary data-work-focus="panel:${e(key)}"${options.accessibleLabel ? ` aria-label="${e(options.accessibleLabel)}"` : ''}>${e(label)}</summary>
    ${content}</details>`;

  const updatesText = (detail: MailWorkDetail): string => {
    if (remoteChanged) return 'This work was edited elsewhere. Use More actions to reload the saved version before saving.';
    if (!detail.work.brief) return 'Linked mail has not been reviewed yet.';
    return detail.needs_review ? 'Mail or context has changed since the last review.' : 'The current mail matches the last review.';
  };

  const renderReview = ({ work, sources, warnings }: MailWorkDetail): string => {
    const { brief } = work;
    const reviewWarnings = [...new Set([...warnings, ...(brief?.warnings ?? [])])];
    const findings = brief ? MAIL_WORK_CLAIM_KINDS.map(kind => {
      const claims = brief.claims.filter(claim => claim.kind === kind);
      if (!claims.length) return '';
      return `<section class="work-review-claim"><h3>${labels[kind]}</h3><ul>${claims.map(claim => `<li>${e(claim.text)}
        <div class="work-evidence"><span>${claim.basis === 'inference' ? 'AI inference' : claim.basis === 'owner' ? 'Your context' : 'Email evidence'}</span>
        ${claim.evidence.map(ref => link(ref, sources.find(source => source.slug === ref.slug && source.record_id === ref.record_id)?.subject || 'Source email')).join('')}</div></li>`).join('')}</ul></section>`;
    }).join('') : '';
    return `<section class="work-panel" aria-labelledby="followed-work-review">
      <div class="work-review-header"><h2 id="followed-work-review">Linked mail review</h2>
        ${button('review', 'Review with AI', work.status !== 'active' ? 'disabled' : '')}</div>
      <p><small>This review covers the linked conversations. The wider investigation is saved in Chat.</small></p>
      ${brief ? `<p><small>AI interpretation · Reviewed ${e(new Date(brief.reviewed_at).toLocaleString())}.
        Check the evidence and add corrections under Your outcome and context.</small></p>` : ''}
      ${findings}
      ${reviewWarnings.length ? disclosure('limits', `Limits of this review (${reviewWarnings.length})`,
        `<ul>${reviewWarnings.map(warning => `<li>${e(warning)}</li>`).join('')}</ul>`) : ''}
    </section>`;
  };

  const renderSources = ({ work, sources }: MailWorkDetail): string => {
    const rows = work.threads.map((thread, index) => {
      const key = `thread:${JSON.stringify([thread.slug, thread.thread_id, thread.seed_record_id])}`;
      return `<li class="work-source-row"><div>${link({ slug: thread.slug, record_id: thread.seed_record_id }, thread.subject)}
        <small>${e(thread.slug)}</small></div>
        ${work.threads.length > 1 ? disclosure(key, 'Manage', button('unlink', 'Remove from this work',
          `data-index="${index}"`, `unlink:${key}`), { accessibleLabel: `Manage ${thread.subject}` }) : ''}</li>`;
    }).join('');
    const messages = disclosure('messages', `Messages in scope (${sources.length})`,
      `<ul>${sources.map(source => `<li>${link(source, source.subject || 'Untitled email')} <small>${e(source.from)} · ${e(source.date)}${source.changed ? ' · New or changed since review' : ''}</small></li>`).join('')}</ul>`);
    const suggestions = work.brief?.search_queries.map((term, index) =>
      button('suggested-search', term, `data-index="${index}"`, `suggested-search:${index}`)).join('') ?? '';
    const matches = found?.emails.map((email, index) => {
      const linked = work.threads.some(thread => thread.slug === email.slug && (thread.thread_id === null ? thread.seed_record_id === email.record_id : thread.thread_id === email.thread_id));
      return `<div class="work-card">${link(email, email.subject || 'Untitled email')}<small class="work-meta">${e(email.from)} · ${e(email.slug)}</small>
        ${linked ? '<small>Already linked</small>' : button('link', 'Link conversation', `data-index="${index}"`, `link:${index}`)}</div>`;
    }).join('');
    const search = disclosure('search', 'Find related conversations', `<div>
      ${suggestions ? `<div class="work-actions">${suggestions}</div>` : ''}
      <label>Search mail<input data-work-search data-work-focus="search-field" value="${e(query)}" maxlength="240" ${busy ? 'disabled' : ''}></label>
      ${button('search', 'Search conversations')}
      ${found ? `${found.warnings.map(warning => `<p class="work-notice">${e(warning)}</p>`).join('')}
        ${matches || '<p>No matching conversations were found.</p>'}` : ''}
      </div>`, { className: 'work-source-search' });
    return `<section class="work-panel work-sources" aria-labelledby="followed-work-conversations">
      <h2 id="followed-work-conversations">Linked conversations</h2>
      <ul class="work-source-list">${rows}</ul>${messages}${search}
    </section>`;
  };

  const renderDetail = (detail: MailWorkDetail): string => {
    const { work } = detail;
    const started = detail.investigation_started !== false;
    const continuation = button('open-chat', 'Open investigation', started ? 'data-work-primary' : '');
    const analysis = button('explore', 'Investigate in Chat', started ? '' : 'data-work-primary');
    const analysisOptions = disclosure('analysis', started ? 'New analysis' : 'Analysis options', `<div class="work-command-panel">
      ${intentField()}
      ${started ? `${analysis}<p><small>Starts a new Chat turn using the current linked mail and saved context.</small></p>` : ''}
      </div>`, { className: 'work-command' });
    const moreActions = disclosure('actions', 'More actions', `<div class="work-command-panel">
      ${started ? '' : continuation}
      ${button('separate-current', 'Start a separate investigation')}
      ${button('reload', 'Reload saved version')}
      ${work.status === 'active' ? button('archive', 'Archive') : ''}
      ${button('delete', 'Delete followed work')}
      </div>`, { className: 'work-command' });
    const context = disclosure('context', 'Your outcome and context', `
      ${field('title', 'Name', 200, false)}
      ${field('goal', 'Desired outcome', 4000)}
      ${field('owner_notes', 'Your context, corrections and offline decisions', 12000)}
      ${button('save', 'Save context')}`, { className: 'work-panel', initiallyOpen: !work.brief || dirty });
    const resolution = disclosure('resolution', 'Resolution', `
      ${field('resolution_note', 'How was this resolved, or what changed?', 4000)}
      ${work.status === 'active' ? button('resolve', 'Mark resolved', '', 'resolution-status') : button('reopen', 'Reopen work', '', 'resolution-status')}
      <p><small>Any separate commitments keep their own status.</small></p>`, { className: 'work-panel' });
    const confirmDelete = deleteAsked === work.revision
      ? `<div class="work-notice" role="group" aria-label="Delete followed work"><p>${e(deleteQuestion(detail.thread_chat === true))}</p>
        ${deleteError ? `<p role="alert">${e(deleteError)}</p>` : ''}<div class="work-actions">${button('confirm-delete', 'Delete')}${button('cancel-delete', 'Cancel')}</div></div>`
      : '';
    const status = { active: 'Active', resolved: 'Resolved', archived: 'Archived' }[work.status];
    return `<div class="work-heading"><div><h1>${e(work.title)}</h1><small>${status} · ${e(updated(work.updated_at))}</small>
        ${work.goal ? `<p>${e(work.goal)}</p>` : ''}</div>
      <div class="work-commands">${started ? continuation : analysis}${analysisOptions}${moreActions}</div></div>
      <p class="work-notice" role="status" data-work-updates ${remoteChanged || (detail.needs_review && work.brief !== null) ? 'data-work-stale' : ''}>${e(updatesText(detail))}</p>
      ${confirmDelete}
      <div class="work-detail-grid">${renderReview(detail)}
        <aside class="work-detail-side" aria-label="Sources and work details">${renderSources(detail)}${context}${resolution}</aside>
      </div>`;
  };

  const captureFocus = (active: Element | null): WorkFocus | undefined => {
    if (!active || !root.contains(active)) return;
    const key = active.getAttribute('data-work-focus');
    if (!key) return;
    if ((active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement)
      && active.selectionStart !== null && active.selectionEnd !== null) {
      return { key, selection: [active.selectionStart, active.selectionEnd, active.selectionDirection ?? 'none'] };
    }
    return { key };
  };
  const restoreFocus = (focus: WorkFocus, reveal = false): void => {
    const target = Array.from(root.querySelectorAll<HTMLElement>('[data-work-focus]'))
      .find(node => node.getAttribute('data-work-focus') === focus.key);
    if (!target || target.matches(':disabled')) return;
    const panel = target.closest<HTMLDetailsElement>('details[data-work-panel]');
    if (reveal && panel) panel.open = true;
    if (!target.getClientRects().length) return;
    target.focus({ preventScroll: !reveal });
    if (focus.selection && (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement)) {
      target.setSelectionRange(...focus.selection);
    }
  };

  const paint = (fallback?: string): void => {
    if (disposed) return;
    const active = doc.activeElement;
    const focus = captureFocus(active);
    for (const panel of root.querySelectorAll<HTMLDetailsElement>('details[data-work-panel]')) {
      expanded.set(panel.dataset.workPanel!, panel.open);
    }
    let content = '';
    if (!valid) content = '<p role="alert">This work address is incomplete. Open an email to start following it.</p>';
    else if (seed) {
      content = `<h1>${chatOnly ? 'Chat about this' : 'Follow this work'}</h1><p>Opening Chat from ${link(seed, 'this email')}.</p>`;
      if (matches.length > 1 && !current) content = `<h1>${choosingLinkedChat ? 'Choose a linked Chat' : 'Choose an investigation'}</h1>
        <p>${choosingLinkedChat ? 'Chat about this and Follow this work will both open the Chat you choose.' : 'This conversation is followed in more than one Chat.'}</p>
        ${matches.map((work, index) => `<div class="work-card">${button('resume', work.title, `data-index="${index}" aria-describedby="mail-work-choice-${index}"`)}<small class="work-meta" id="mail-work-choice-${index}">${e(work.status)} · ${e(updated(work.updated_at))}</small></div>`).join('')}
        ${choosingLinkedChat ? '' : button('separate', 'Start a separate investigation')}`;
      if (current && error) content += `<p>Your work is saved: <a href="${e(workHref(current.work.id))}">${e(current.work.title)}</a>.</p>`;
      if (error) content += button('retry-entry', 'Try again');
    } else if (id && current) {
      content = renderDetail(current);
    } else if (id && deleted) {
      content = '<p role="status">This followed work was deleted.</p>';
    } else if (!id) {
      content = `<h1>Work you’re following</h1><p>Follow work from any email, whether you need a plan, a progress update, or help wrapping up and revisiting it.</p>
        <a href="${serializeShellRoute('data', 'mail')}">Open mail to start following work →</a><div class="work-actions">${button('reload', 'Check for updates')}</div>
        ${page.works.map(work => `<article class="work-card"><a href="${e(workHref(work.id))}">${e(work.title)}</a><small class="work-meta">${e(work.status)} · ${e(updated(work.updated_at))}${work.needs_review ? ' · Needs review' : ''}</small></article>`).join('')}
        ${!loading && !page.works.length && !error ? '<p>No work is being followed yet.</p>' : ''}${page.next_cursor ? button('more', 'More work') : ''}`;
    }
    root.innerHTML = `<style>${MAIL_WORK_STYLES}</style><section class="mail-work${id && current ? ' mail-work--detail' : ''}"><header><a href="${serializeShellRoute('mail')}">Mail</a> / <a href="${serializeShellRoute('mail', 'work')}">Following work</a></header>
      ${error ? `<p role="alert">${e(error)}</p>${!current && id ? button('reload', 'Try again') : ''}` : ''}
      ${loading ? '<p role="status">Loading work…</p>' : ''}${busy ? '<p role="status">Working…</p>' : ''}${content}</section>`;
    if (focusAction) restoreFocus({ key: focusAction }, true);
    else if (focus) restoreFocus(focus);
    else if (fallback && active === doc.body) restoreFocus({ key: fallback });
    focusAction = null;
  };
  const load = async (more = false, workId?: string): Promise<void> => {
    if (disposed || !valid) return;
    const turn = ++generation;
    loading = true; error = ''; paint();
    try {
      if (seed) {
        const owns = () => !disposed && turn === generation;
        let linked: MailWorkThreadChatResult | undefined;
        if (callers.threadChat) {
          try { linked = await callers.threadChat({ email: seed, ...(workId ? { work_id: workId } : {}) }); }
          catch (cause) { if (classifyRpcError(cause).code !== 'unknown_method') throw cause; }
        }
        if (!owns()) return;
        if (linked?.state === 'choose') {
          choosingLinkedChat = true;
          matches = linked.works;
          return;
        }
        matches = [];
        if (chatOnly) {
          if (!callers.prepareEmail) throw new Error('Opening an email in Chat is unavailable here.');
          const record = await callers.prepareEmail(seed);
          if (!owns()) return;
          const session = linked?.state === 'ready' ? await callers.openChat({ creation_id: linked.chat_session_id, title: linked.title }) : null;
          if (!owns()) return;
          busy = false;
          opts.explore({ sessionId: session?.session_id ?? null, record, replace: true,
            ...(linked?.state === 'ready' && linked.has_messages ? {} : { question: 'What should I know about this email?' }) });
          return;
        }
        if (linked?.state === 'ready') {
          const detail = await callers.create({ request_id: requestId, email: seed });
          if (!owns()) return;
          if (detail.chat_session_id !== linked.chat_session_id) throw new Error('The linked Chat changed. Open it again from Mail.');
          const firstFollow = !current && !detail.existing_work;
          setCurrent(detail);
          await enterChat(firstFollow, true, detail, linked.thread_id);
          return;
        }
        choosingLinkedChat = false;
        if (current) { await enterChat(false, true); return; }
        const value = await callers.list({ email: seed });
        if (disposed || turn !== generation) return;
        if (value.matched_email?.slug !== seed.slug || value.matched_email.record_id !== seed.record_id) {
          throw new Error('Update this server to open a Chat from this email. Its existing investigations have not been changed.');
        }
        matches = value.works;
        if (matches.length > 1) return;
        const selected = matches[0];
        const detail = selected ? await callers.get({ id: selected.id }) : await callers.create({ request_id: requestId, email: seed });
        if (disposed || turn !== generation) return;
        setCurrent(detail);
        await enterChat(!selected && !detail.existing_work, true);
      } else if (id) {
        const value = await callers.get({ id });
        if (disposed || turn !== generation) return;
        setCurrent(value);
      } else {
        const value = await callers.list(more && page.next_cursor ? { before: page.next_cursor } : {});
        if (disposed || turn !== generation) return;
        page = more ? { works: [...new Map([...page.works, ...value.works].map(work => [work.id, work])).values()], next_cursor: value.next_cursor } : value;
      }
    } catch (caught) { if (!disposed && turn === generation) error = errorCopy(caught); }
    finally { if (!disposed && turn === generation) { loading = false; paint(); } }
  };
  const save = async (extra: Partial<MailWorkUpdateRequest> = {}): Promise<void> => {
    if (!current) return;
    const value = await callers.update({ id: current.work.id, expected_revision: current.work.revision, ...draft, ...extra });
    if (!disposed) setCurrent(value);
  };
  const enterChat = async (investigate: boolean, initial = false, selected = current, selectedThread?: string | null): Promise<void> => {
    if (!selected || disposed) return;
    if (!selected.chat_session_id) throw new Error('Update this server to start a saved work investigation. Your work is saved.');
    const { session_id } = await callers.openChat({ creation_id: selected.chat_session_id, title: selected.work.title });
    if (disposed) return;
    // Session creation can be slow; use the latest owner context after it.
    const latest = await callers.get({ id: selected.work.id });
    if (disposed) return;
    if (!id || latest.work.id === id) setCurrent(latest);
    // Empty saved Chats can resume a failed handoff. Existing conversations open
    // without another turn. Initial submissions retain ordinary queue deduplication.
    const submit = initial ? latest.investigation_started === false || (latest.investigation_started === undefined && investigate) : investigate;
    const record = seed && !submit && callers.prepareEmail ? await callers.prepareEmail(seed) : undefined;
    if (disposed) return;
    busy = false;
    // The follow address is a handoff, not a place. Chat takes its history entry,
    // so Back returns to the email instead of running the handoff again.
    opts.explore({ sessionId: session_id, ...(submit ? { prompt: mailWorkChatPrompt(latest, intent), repeat: !initial,
      mailWork: { seeds: latest.work.threads.map(thread => ({
        slug: thread.slug, thread_id: thread.thread_id,
        record_id: seed && seed.slug === thread.slug && selectedThread !== undefined && selectedThread === thread.thread_id
          && (selectedThread !== null || seed.record_id === thread.seed_record_id) ? seed.record_id : thread.seed_record_id,
      })) } } : {}), ...(seed ? { replace: true } : {}), ...(record ? { record } : {}) });
  };
  const run = async (action: string, index: number, actionFocus?: string): Promise<void> => {
    if (busy || loading) return;
    busy = true; error = ''; paint();
    try {
      if (action === 'resume' && matches[index]) {
        const id = matches[index]!.id;
        if (choosingLinkedChat) await load(false, id);
        else {
          const detail = await callers.get({ id });
          if (disposed) return;
          setCurrent(detail); await enterChat(false, true);
        }
      } else if ((action === 'separate' && seed) || (action === 'separate-current' && current)) {
        if (dirty) await save();
        if (disposed) return;
        const thread = current?.work.threads[0];
        const email = seed ?? { slug: thread!.slug, record_id: thread!.seed_record_id };
        const detail = await callers.create({ request_id: requestId, email, separate: true });
        if (disposed) return;
        if (seed) setCurrent(detail);
        await enterChat(true, true, detail);
      } else if (action === 'reload' || action === 'more' || action === 'retry-entry') { await load(action === 'more'); }
      else if (action === 'save') await save();
      else if (action === 'review' && current) {
        if (dirty) await save();
        if (disposed) return;
        const value = await callers.review({ id: current.work.id, expected_revision: current.work.revision });
        if (!disposed) setCurrent(value);
      } else if ((action === 'explore' || action === 'open-chat') && current) {
        if (dirty) await save();
        await enterChat(action === 'explore');
      } else if (action === 'search' || action === 'suggested-search') {
        if (action === 'suggested-search') query = current?.work.brief?.search_queries[index] ?? '';
        if (query.trim()) { const result = await callers.search({ query }); if (!disposed) found = result; }
      } else if (action === 'link' && found?.emails[index]) await save({ link_email: found.emails[index] });
      else if (action === 'unlink' && current?.work.threads[index]) await save({ unlink_thread: current.work.threads[index] });
      else if (action === 'resolve') await save({ status: 'resolved' });
      else if (action === 'archive') await save({ status: 'archived' });
      else if (action === 'reopen') await save({ status: 'active' });
      else if ((action === 'delete' || action === 'cancel-delete') && current) {
        deleteAsked = action === 'delete' ? current.work.revision : null;
        deleteError = '';
        if (action === 'delete') root.querySelector('details[data-work-panel="actions"]')?.removeAttribute('open');
        focusAction = action === 'delete' ? 'cancel-delete' : 'delete';
      } else if (action === 'confirm-delete' && current && deleteAsked === current.work.revision) {
        try { await callers.delete({ id: current.work.id, expected_revision: current.work.revision }); }
        catch (caught) {
          // Keep the refusal beside the confirmation.
          if (!disposed) deleteError = classifyRpcError(caught).code === 'unknown_method'
            ? 'Update your server to delete followed work.' : humanizeRpcError(caught);
          focusAction = 'cancel-delete';
          return;
        }
        if (disposed) return;
        // Nothing is left to save or finish, so leaving needs no confirmation.
        current = null; deleted = true; dirty = false; busy = false;
        const list = serializeShellRoute('mail', 'work');
        if (opts.navigate) opts.navigate(list);
        else { const location = doc.defaultView?.location; if (location) location.hash = list; }
      }
    } catch (caught) { if (!disposed) error = errorCopy(caught); }
    finally { if (!disposed) { busy = false; paint(actionFocus); } }
  };
  const click = (event: Event): void => {
    const target = event.target;
    if (!(target instanceof Element)) return;
    const control = target.closest<HTMLElement>('[data-work-action]');
    if (control) void run(control.dataset.workAction!, Number(control.dataset.index ?? -1), control.dataset.workFocus);
  };
  const keydown = (event: KeyboardEvent): void => {
    if (event.key !== 'Escape' || event.defaultPrevented || !(event.target instanceof HTMLElement)) return;
    if (event.target.matches('select')) return;
    const command = event.target.closest<HTMLDetailsElement>('.work-command[open]');
    if (!command) return;
    command.open = false;
    command.querySelector<HTMLElement>('summary')?.focus({ preventScroll: true });
    event.preventDefault();
    event.stopPropagation();
  };
  const input = (event: Event): void => {
    const target = event.target;
    if (target instanceof HTMLSelectElement && target.hasAttribute('data-work-intent')) {
      if (Object.hasOwn(MAIL_WORK_INTENTS, target.value)) intent = target.value as MailWorkIntent;
      return;
    }
    if (!(target instanceof HTMLInputElement) && !(target instanceof HTMLTextAreaElement)) return;
    if (target.hasAttribute('data-work-search')) query = target.value;
    const name = target.getAttribute('data-work-field');
    if (name === 'title' || name === 'goal' || name === 'owner_notes' || name === 'resolution_note') { draft[name] = target.value; dirty = true; }
  };
  root.addEventListener('click', click);
  root.addEventListener('input', input);
  root.addEventListener('keydown', keydown);
  paint();
  const loaded = load();
  let polling = false;
  const timer = setInterval(() => {
    if (disposed || busy || loading || polling || doc.visibilityState === 'hidden') return;
    if (!id || !current || current.work.status !== 'active') return;
    polling = true;
    const revision = current.work.revision;
    const turn = generation;
    void callers.get({ id }).then(value => {
      if (disposed || busy || loading || turn !== generation || current?.work.revision !== revision) return;
      if (value.work.revision !== revision) remoteChanged = true;
      else { current = value; }
      // Polling never replaces form controls or discards unsaved context.
      const notice = root.querySelector('[data-work-updates]');
      if (notice) {
        notice.textContent = updatesText(value);
        notice.toggleAttribute('data-work-stale', remoteChanged || (value.needs_review && value.work.brief !== null));
      }
    }, () => {
      const notice = root.querySelector('[data-work-updates]');
      if (!disposed && !busy && !loading && turn === generation && current?.work.revision === revision && notice) {
        notice.textContent = 'Could not check for new mail. Use More actions to reload and try again.';
        notice.setAttribute('data-work-stale', '');
      }
    }).finally(() => { polling = false; });
  }, opts.pollMs ?? 30_000);
  return {
    refresh: () => dirty ? Promise.resolve() : load(), whenLoaded: () => loaded,
    hasUnsavedChanges: () => dirty,
    unsavedChangesPrompt: () => dirty ? 'Your work context has unsaved changes. Leave without saving?' : null,
    hasInFlightWork: () => busy,
    inFlightWorkPrompt: () => busy ? 'This work is still being saved or reviewed. Leave anyway?' : null,
    dispose() {
      disposed = true; generation++; clearInterval(timer);
      root.removeEventListener('click', click);
      root.removeEventListener('input', input);
      root.removeEventListener('keydown', keydown);
      root.replaceChildren();
    },
  };
};
