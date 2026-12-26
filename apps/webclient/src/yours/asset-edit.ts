import type { Asset, AssetPatch, YoursAssetEditRequest, YoursAssetEditResult, YoursAssetEditReview, YoursCommand, YoursCommandResult } from '@recued/contracts';
import { classifyRpcError } from '../shell/rpc-error-copy.js';
import { yoursCalendarDate } from './yours-dates.js';
import { yoursNode as add } from './yours-view.js';

type Save = Extract<YoursCommand, { action: 'asset.edit' }>;
type Task = YoursAssetEditReview['tasks'][number];
type Action = () => Promise<YoursCommandResult | undefined>;
const actionWords = { pending: 'Open task', fulfilled: 'Will mark done', cancelled: 'Will cancel',
  opens: 'Will open', scheduled: 'Upcoming', missing: 'Needs a date' };
const closes = (task: Task) => task.effect === 'fulfilled' || task.effect === 'cancelled';
const describe = (task: Task) => task.title + (task.due_on ? ` · ${yoursCalendarDate(task.due_on)}` : '');
const from = (value: unknown, path: string[]) => path.reduce<unknown>((v, key) =>
  v && typeof v === 'object' && Object.hasOwn(v, key) ? (v as Record<string, unknown>)[key] : undefined, value);
const canonical = (v: unknown) => JSON.stringify(v ?? null, (_key, inner) => inner && typeof inner === 'object' && !Array.isArray(inner)
  ? Object.fromEntries(Object.entries(inner).sort(([a], [b]) => a.localeCompare(b))) : inner);
const words = (value: unknown) => value == null ? 'Empty' : typeof value === 'string' ? value : canonical(value);

export const mountAssetEdit = (form: HTMLFormElement, summary: HTMLElement, options: {
  asset: Asset;
  own: Partial<Asset>;
  preview(): AssetPatch;
  read?: (input: YoursAssetEditRequest) => Promise<YoursAssetEditResult>;
  change(input: Save): Promise<YoursCommandResult>;
  write(action: Action): Promise<void>;
  active(): boolean;
}) => {
  const { asset } = options;
  const submit = form.querySelector<HTMLButtonElement>('button[type=submit]')!;
  const panel = add(form, 'section', 'yours-edit-review');
  form.querySelector('h2')!.after(panel);
  panel.hidden = true; panel.tabIndex = -1;
  panel.setAttribute('aria-label', 'Review changes');
  const active = () => form.isConnected && options.active();
  let version = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let pending: Save | undefined;
  const read = async (patch: AssetPatch, request_id?: string) => {
    if (!options.read) throw new Error('Update your server and reload to review this asset.');
    const result = await options.read({ id: asset.id, patch, ...(request_id ? { request_id } : {}) });
    if (!result?.saved && !result?.review) throw new Error('Update your server and reload to review this asset.');
    return result;
  };
  const paint = (plan: YoursAssetEditReview) => {
    const task = plan.tasks.find(closes) ?? plan.tasks.find(t => t.effect === 'pending')
      ?? plan.tasks.find(t => t.effect === 'opens') ?? plan.tasks[0];
    summary.replaceChildren();
    if (task) {
      const lead = add(summary, 'div', 'yours-edit-lead');
      add(lead, 'strong', '', task.title);
      add(lead, 'span', 'yours-edit-tag', actionWords[task.effect]);
      const date = task.due_on ? `Due ${yoursCalendarDate(task.due_on)}` : 'No due date';
      const next = plan.tasks.find(t => t.rule_id === task.rule_id && t !== task && t.due_on);
      add(summary, 'p', '', next ? `${date} · Next ${yoursCalendarDate(next.due_on!)}` : date);
    } else add(summary, 'strong', '', plan.retirement ? 'No open tasks to close' : 'No upcoming tasks');
    if (plan.retirement) {
      const { parts, contracts } = plan.retirement;
      add(summary, 'p', '', `${parts.length} linked parts · ${contracts.length} contracts. Review before saving.`);
    }
    const recipient = plan.audience === 'owner' ? 'Only me' : plan.destinations.length ? 'My household' : 'Only me for now';
    const due = summary.querySelector('p');
    if (due) due.append(` · ${recipient}`);
    else add(summary, 'p', '', `Reminders · ${recipient}`);
  };
  const update = (delay = 220) => {
    const token = ++version;
    clearTimeout(timer);
    summary.setAttribute('aria-busy', 'true');
    summary.textContent = 'Checking tasks and reminders…';
    timer = setTimeout(async () => {
      if (!active() || token !== version) return;
      try {
        const result = await read(options.preview());
        if (active() && version === token && !result.saved) paint(result.review);
      } catch (error) {
        if (active() && version === token) summary.textContent = error instanceof Error ? error.message : 'Could not check tasks. Try saving again.';
      } finally {
        if (version === token) summary.removeAttribute('aria-busy');
      }
    }, delay);
  };
  const button = (host: HTMLElement, label: string, click: () => void, primary = false) => {
    const control = add(host, 'button', primary ? 'yours-primary' : '', label);
    control.type = 'button';
    control.addEventListener('click', click);
  };
  const close = () => {
    panel.hidden = true;
    panel.replaceChildren();
    submit.hidden = false;
    delete form.dataset.editReviewing;
  };
  const focusReview = () => {
    form.dataset.editReviewing = '';
    panel.hidden = false;
    submit.hidden = true;
    panel.focus({ preventScroll: true });
    panel.scrollIntoView({ block: 'start' });
  };
  const explain = (patch: AssetPatch, plan: YoursAssetEditReview, stale: boolean) => {
    const conflicts = plan.current.filter(({ path, value }) =>
      canonical(from(options.own, path)) !== canonical(value) && canonical(from(patch, path)) !== canonical(value));
    const closing = plan.tasks.filter(closes);
    if (!stale && !conflicts.length && !plan.expands_audience && !plan.retirement && !closing.length) return false;
    panel.replaceChildren();
    const title = conflicts.length ? 'This asset changed' : plan.retirement ? `Mark ${asset.name} as ${patch.status}?`
      : plan.expands_audience ? 'Share reminders with your household?' : 'Review changes';
    add(panel, 'h3', '', title);
    if (stale) add(panel, 'p', '', 'Something changed during review. Check the latest details before confirming again.');
    for (const { path, value } of conflicts) {
      const row = add(panel, 'div', 'yours-edit-conflict');
      add(row, 'strong', '', path.join(' · ').replaceAll('_', ' '));
      add(row, 'p', '', `Saved · ${words(value)}`);
      add(row, 'p', '', `Your draft · ${words(from(patch, path))}`);
    }
    for (const [key, value] of Object.entries(patch.dates ?? {})) {
      if (conflicts.some(item => item.path[0] === 'dates' && item.path[1] === key)) continue;
      const date = value ? yoursCalendarDate(value) : 'No date';
      const before = options.own.dates?.[key];
      add(panel, 'p', 'yours-edit-change', `${key.replaceAll('_', ' ')} · ${before ? yoursCalendarDate(before) + ' → ' : ''}${date}`);
    }
    if (plan.retirement) {
      const { parts, contracts } = plan.retirement;
      add(panel, 'p', '', parts.length ? `Also marked ${patch.status} · ${parts.join(', ')}` : 'No linked parts will change.');
      add(panel, 'p', '', contracts.length
        ? `Still active · ${contracts.join(', ')}. A task in Due will remind you to cancel or transfer each contract.`
        : 'No contracts need a follow-up.');
    }
    if (plan.expands_audience) add(panel, 'p', '', plan.destinations.length
      ? `Reminders will also go to ${plan.destinations.join(' and ')}.`
      : 'Only you receive reminders now. They will also go to the household when a destination is connected.');
    for (const task of closing) add(panel, 'p', 'yours-edit-effect', `${actionWords[task.effect]} · ${describe(task)}`);
    for (const task of plan.tasks.filter(t => t.effect === 'opens')) add(panel, 'p', '', `Will open · ${describe(task)}`);

    const actions = add(panel, 'div', 'yours-actions');
    const confirm = conflicts.length ? 'Use my changes' : plan.retirement ? patch.status === 'sold' ? 'Confirm sale' : patch.status === 'lost' ? 'Mark lost' : 'Retire asset'
      : plan.expands_audience ? 'Share and save' : 'Confirm changes';
    button(actions, confirm, () => void options.write(() => commit(patch, plan)), true);
    if (conflicts.length) button(actions, 'Keep saved values', () => void options.write(async () => {
      const rest = structuredClone(patch);
      for (const { path: [key, field] } of conflicts) {
        const map = rest[key as keyof AssetPatch];
        if (field && map && typeof map === 'object') {
          delete (map as Record<string, unknown>)[field];
          if (Object.keys(map).length) continue;
        }
        delete rest[key as keyof AssetPatch];
      }
      if (!Object.keys(rest).length) return { id: asset.id, message: 'Kept the saved values.' };
      return save(rest);
    }));
    button(actions, 'Back to editing', () => {
      close();
      const field = plan.retirement ? 'status' : plan.expands_audience ? 'audience'
        : conflicts[0]?.path[0] === 'dates' ? 'date-' + conflicts[0].path[1] : conflicts[0]?.path[0] ?? (closing[0]?.field ? 'date-' + closing[0].field : 'name');
      const control = form.elements.namedItem(field);
      (control instanceof HTMLElement ? control : submit).focus();
    });
    focusReview();
    return true;
  };
  const verify = async (command: Save, original?: unknown): ReturnType<Action> => {
    let result: YoursAssetEditResult;
    try { result = await read(command.patch, command.request_id); }
    catch {
      if (!active()) return;
      panel.replaceChildren();
      add(panel, 'h3', '', 'Save unconfirmed');
      add(panel, 'p', '', 'Your server may have saved this edit. Check the result before making more changes.');
      button(panel, 'Check save', () => void options.write(() => verify(command)), true);
      focusReview();
      return;
    }
    if (!active()) return;
    pending = undefined;
    if (result.saved) return { id: command.id, message: 'Edit saved. Showing the latest details.' };
    close();
    paint(result.review);
    if (explain(command.patch, result.review, result.review.revision !== command.expected_revision)) {
      panel.querySelector('h3')!.after(add(panel, 'p', 'yours-edit-effect', 'No save was recorded. Review the draft before trying again.'));
      return;
    }
    throw original ?? new Error('No save was recorded. Check your draft and save again.');
  };
  const commit = async (patch: AssetPatch, plan: YoursAssetEditReview): ReturnType<Action> => {
    if (!active()) return;
    const command: Save = { action: 'asset.edit', id: asset.id, patch, request_id: globalThis.crypto.randomUUID(),
      expected_revision: plan.revision,
      ...(plan.retirement ? { confirm_retirement: true } : {}),
      ...(plan.expands_audience ? { confirm_household: true } : {}),
      ...(plan.tasks.some(closes) ? { confirm_tasks: true } : {}) };
    pending = command;
    try {
      const result = await options.change(command);
      if (result?.id !== asset.id) throw new Error('Could not confirm this save.');
      pending = undefined;
      return result;
    } catch (error) {
      if (!active()) return;
      const { code } = classifyRpcError(error);
      if (code === 'resource_changed' || code === 'bad_request' || code === 'unauthorized' || code === 'forbidden') {
        pending = undefined;
        close();
        if (code === 'resource_changed') return save(patch, true);
        throw error;
      }
      return verify(command, error);
    }
  };
  const save = async (patch: AssetPatch, stale = false): ReturnType<Action> => {
    ++version;
    clearTimeout(timer);
    summary.removeAttribute('aria-busy');
    const result = await read(patch);
    if (!active() || result.saved) return;
    paint(result.review);
    if (explain(patch, result.review, stale)) return;
    return commit(patch, result.review);
  };
  form.addEventListener('input', event => {
    const control = event.target as HTMLInputElement;
    if (control.dataset.dateField || ['class', 'audience', 'status'].includes(control.name)) update();
  });
  update(0);
  return {
    submit: (patch: AssetPatch) => panel.hidden ? save(patch) : Promise.resolve(undefined),
    pending: () => !!pending,
  };
};
