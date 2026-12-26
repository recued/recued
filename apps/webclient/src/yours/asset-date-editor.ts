import {
  isAssetDate, type Asset, type YoursAssetEditRequest, type YoursAssetEditResult, type YoursAssetEditReview,
  type YoursCommand, type YoursCommandResult,
} from '@recued/contracts';
import { classifyRpcError } from '../shell/rpc-error-copy.js';
import { yoursCalendarDate } from './yours-dates.js';
import { yoursNode as node } from './yours-view.js';

type Save = Extract<YoursCommand, { action: 'asset.edit' }>;
type Task = YoursAssetEditReview['tasks'][number];
const closes = (task: Task) => task.effect === 'fulfilled' || task.effect === 'cancelled';
const words = (day: string) => day ? yoursCalendarDate(day) : 'No date';

interface DateEditor {
  asset: Asset;
  field: string;
  form: HTMLFormElement;
  date: HTMLInputElement;
  actions: HTMLElement;
  read?(request: YoursAssetEditRequest): Promise<YoursAssetEditResult>;
  change(command: Save): Promise<YoursCommandResult>;
  write(action: () => Promise<YoursCommandResult | undefined>): Promise<void>;
  active(): boolean;
  dirty(changed: boolean): void;
  label(button: HTMLButtonElement, title: string): void;
  close(): void;
}

export function mountAssetDateEditor(options: DateEditor) {
  const { asset, field, form, date, actions, active } = options;
  const { id, created_at, source_id } = asset;
  const date_field = { name: field, created_at, source_id, class_id: asset.class_id ?? null };
  const opening = asset.dates[field] ?? '';
  const fieldName = date.getAttribute('aria-label')!;
  let saved = opening;
  let conflict = false;
  let preview: YoursAssetEditReview | undefined;
  let decision: YoursAssetEditReview | undefined;
  let attempt: Save | undefined;
  let uncertain = false;
  let notice = '';
  let version = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let writing = false;

  form.dataset.yoursDateEditor = '';
  const header = node(form, 'header', 'yours-date-title');
  header.append(form.querySelector('h2')!);
  if (asset.serial_number) node(header, 'span', 'yours-muted', asset.serial_number);
  const card = node(form, 'div', 'yours-date-card');
  const status = node(card, 'div', 'yours-date-notice');
  status.tabIndex = -1;
  status.setAttribute('role', 'status');
  const draft = node(card, 'div', 'yours-date-entry');
  const input = date.parentElement!;
  draft.append(input);
  const comparison = node(draft, 'div', 'yours-date-comparison');
  const effects = node(draft, 'div', 'yours-date-effects');
  effects.setAttribute('aria-live', 'polite');
  draft.append(actions);
  const context = node(card, 'div', 'yours-date-context');
  const submit = actions.querySelector<HTMLButtonElement>('button[type=submit]')!;
  const cancel = actions.querySelector<HTMLButtonElement>('button[type=button]')!;
  const back = node(actions, 'button', '', 'Back to editing');
  const keep = node(actions, 'button', '', 'Keep saved date');
  back.type = keep.type = 'button';
  keep.addEventListener('click', options.close);

  const changed = () => date.value !== saved || date.validity.badInput;
  const request = (): YoursAssetEditRequest => ({
    id, date_field, patch: changed() && isAssetDate(date.value) ? { dates: { [field]: date.value } } : {},
  });
  const read = async (query: YoursAssetEditRequest) => {
    if (!options.read) throw new Error('Reconnect to review this date.');
    const result = await options.read(query);
    if (result.saved) {
      if (!query.request_id) throw new Error('Could not verify the saved date.');
      return;
    }
    const { review } = result;
    const stored = review.current.find(({ path }) => path[0] === 'dates' && path[1] === field)?.value;
    if (!review.revision || !review.today || (stored !== null && !isAssetDate(stored)))
      throw new Error('The server could not verify this date. Reload the asset and try again.');
    return { review, value: stored ?? '' };
  };
  const accept = ({ review, value }: NonNullable<Awaited<ReturnType<typeof read>>>) => {
    if (saved !== value) {
      if (!changed()) date.value = value;
      saved = value;
      conflict = changed();
    }
    if (!changed()) conflict = false;
    if (decision && decision.revision !== review.revision) {
      decision = undefined;
      notice = 'The saved date or its tasks changed again.';
    }
    preview = review;
  };

  const showDate = (parent: HTMLElement, title: string, day: string) => {
    const block = node(parent, 'div', 'yours-date-value');
    node(block, 'p', 'yours-muted', title);
    node(block, 'strong', '', words(day));
  };
  const paint = () => {
    const tasks = preview?.tasks ?? [];
    const closing = changed() ? tasks.filter(closes) : [];
    const review = conflict || closing.length > 0;
    const unchanged = !changed() && !!saved;
    options.dirty(changed() || uncertain);
    input.hidden = !!decision;
    date.readOnly = uncertain || !!decision;
    comparison.hidden = !decision;
    comparison.replaceChildren();
    if (decision) {
      showDate(comparison, 'Saved now', saved);
      showDate(comparison, 'Your date', date.value);
    }
    status.replaceChildren();
    const heading = uncertain ? 'Save unconfirmed' : decision ? 'Review the change'
      : conflict && notice ? 'Review the latest details'
      : conflict ? 'The saved date changed while you were editing'
      : saved !== opening ? 'The saved date changed' : '';
    if (heading) node(status, 'strong', '', heading);
    const detail = uncertain ? notice || 'Check whether your date was saved before trying again.'
      : notice || (decision ? fieldName : conflict ? `Saved now · ${words(saved)}. Your draft is still here.`
        : !decision && saved !== opening ? `${words(opening)} → ${words(saved)}` : '');
    if (detail) node(status, 'p', '', detail);
    status.hidden = !status.childElementCount;
    context.replaceChildren();
    showDate(context, 'Saved on this asset', saved);
    effects.replaceChildren();
    for (const task of tasks) {
      if (!closes(task) && task.field !== field) continue;
      const due = task.due_on ? yoursCalendarDate(task.due_on) : '';
      if (closing.includes(task)) {
        const outcome = task.effect === 'fulfilled' ? 'marked done' : 'cancelled';
        const next = tasks.find(t => t.rule_id === task.rule_id && (t.effect === 'scheduled' || t.effect === 'opens'));
        const schedule = next?.due_on ? ` The next task is due ${yoursCalendarDate(next.due_on)}.` : '';
        node(effects, 'p', '', `“${task.title}”${due ? ` due ${due}` : ''} would be ${outcome}.${schedule}`);
      }
      if ((task.effect === 'scheduled' || task.effect === 'opens') && closing.some(t => t.rule_id === task.rule_id)) continue;
      const row = node(context, 'div', 'yours-date-task');
      const current = closes(task) || task.effect === 'pending';
      const overdue = current && task.due_on && preview?.today && task.due_on < preview.today;
      node(row, 'strong', '', task.title);
      const when = current ? overdue ? 'Overdue' : 'Open' : task.effect === 'missing' ? 'Needs a date'
        : task.effect === 'opens' ? 'Would open' : 'Next due';
      node(row, 'p', overdue ? 'yours-date-overdue' : 'yours-muted', [when, due].filter(Boolean).join(' · '));
    }
    effects.hidden = !effects.childElementCount;
    const confirm = !closing.length ? 'Confirm date' : closing.every(t => t.effect === 'fulfilled') ? 'Save and mark done'
      : closing.every(t => t.effect === 'cancelled') ? 'Save and cancel tasks' : 'Save and close tasks';
    const label = uncertain ? 'Check saved date' : decision ? confirm : unchanged ? 'Keep saved date'
      : review ? 'Review change' : 'Save date';
    if (submit.textContent !== label) options.label(submit, label);
    const preferSaved = conflict && !decision && !uncertain;
    submit.classList.toggle('yours-primary', !preferSaved);
    keep.classList.toggle('yours-primary', preferSaved);
    cancel.hidden = !uncertain && (!!decision || conflict || unchanged);
    back.hidden = !decision || uncertain;
    keep.hidden = uncertain || (!conflict && !decision);
  };

  // An input, save or newer notification supersedes any outstanding preview.
  // Only the selected field is refreshed, so the native input stays mounted.
  const invalidate = () => { clearTimeout(timer); return ++version; };
  const refresh = async () => {
    if (!active() || writing || uncertain) return;
    const check = invalidate();
    try {
      const latest = await read(request());
      if (check !== version || !active() || !latest) return;
      notice = '';
      accept(latest);
    } catch (error) {
      if (check !== version || !active()) return;
      preview = decision = undefined;
      notice = classifyRpcError(error).copy || 'Could not check the saved date.';
    }
    paint();
  };
  date.addEventListener('input', () => {
    invalidate();
    if (!changed()) conflict = false;
    decision = preview = undefined;
    notice = '';
    paint();
    timer = setTimeout(() => { void refresh(); }, 180);
  });
  back.addEventListener('click', () => {
    decision = undefined;
    paint();
    date.focus();
  });

  const checkSave = async (command: Save) => {
    try {
      const latest = await read({ id, date_field, patch: command.patch, request_id: command.request_id });
      if (!active()) return;
      if (!latest) {
        // The receipt belongs to this request even if somebody has since
        // corrected it. The route reads the latest record on return.
        return { id, message: 'Your date was saved. Showing the latest details.' };
      }
      uncertain = false;
      decision = undefined;
      accept(latest);
      notice = 'No save was recorded. Check the date before trying again.';
    } catch {
      notice = 'Could not check this save. Your draft is here. Check again when connected.';
    }
  };
  const save = async (): Promise<YoursCommandResult | undefined> => {
    if (uncertain && attempt) return checkSave(attempt);
    if (!changed()) return { id, message: 'Kept the saved date.' };
    if (!isAssetDate(date.value)) throw new Error('Enter a valid calendar date.');
    const query = request();
    let plan = decision;
    notice = '';
    if (!plan) {
      // Even without a broadcast, compare the saved date at submission. A
      // routine change can use this same revision for a single-click save.
      const latest = await read(query);
      if (!active() || !latest) return;
      accept(latest);
      if (!changed()) return { id, message: 'This date is already saved.' };
      plan = latest.review;
      if (conflict || plan.tasks.some(closes)) {
        decision = plan;
        return;
      }
    }
    if (!attempt || attempt.expected_revision !== plan.revision || attempt.patch.dates?.[field] !== date.value) {
      attempt = { ...query, action: 'asset.edit', request_id: globalThis.crypto.randomUUID(), expected_revision: plan.revision,
        ...(plan.tasks.some(closes) ? { confirm_tasks: true } : {}) };
    }
    try {
      const result = await options.change(attempt);
      if (result?.id !== id || result.failed?.length) throw new Error('Could not confirm this save.');
      return result;
    } catch (error) {
      if (!active()) return;
      const { code, kind } = classifyRpcError(error);
      if (code === 'resource_changed') {
        decision = preview = undefined;
        conflict = true;
        const latest = await read(query);
        if (active() && latest) {
          accept(latest);
          notice = 'The saved date or its tasks changed again.';
        }
        return;
      }
      // A server refusal can be corrected in place. Transport failures
      // and malformed replies need a receipt check before any further write.
      if (code && kind === 'error') throw error;
      uncertain = true;
      decision = preview = undefined;
    }
  };
  const submitDate = async () => {
    if (!active() || writing) return;
    invalidate();
    writing = true;
    try { await options.write(save); }
    finally { writing = false; }
    if (!active()) return;
    paint();
    if (!status.hidden) {
      status.focus({ preventScroll: true });
      status.scrollIntoView({ block: 'nearest' });
    }
  };
  paint();
  void refresh();
  return { submit: submitDate, refresh, pending: () => uncertain };
}
