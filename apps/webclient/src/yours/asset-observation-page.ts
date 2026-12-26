import { assetObservationBasis, observationTimeConflicts, type Asset, type AssetPatch, type AssetReading, type YoursAssetObservation,
  type YoursCommandResult, type YoursOccurrence, type YoursReadRequest, type YoursSnapshot } from '@recued/contracts';
import { classifyRpcError } from '../shell/rpc-error-copy.js';
import { assetObservationFieldName, observationTime, type mountAssetObservationEditor } from './asset-observation-editor.js';
import { yoursNode as node } from './yours-view.js';

type Basis = YoursAssetObservation['expected'];
type Review = { basis: Basis; occupied?: AssetReading; changed: boolean };
type Fields = ReturnType<typeof mountAssetObservationEditor>;
interface Options {
  asset: Asset;
  kind: 'condition' | 'reading';
  occurrences: YoursOccurrence[];
  fields: Fields;
  form: HTMLFormElement;
  actions: HTMLElement;
  active(): boolean;
  read(input: YoursReadRequest): Promise<YoursSnapshot>;
  change(input: YoursAssetObservation): Promise<YoursCommandResult>;
  write(action: () => Promise<YoursCommandResult | undefined>): Promise<void>;
  label(button: HTMLButtonElement, title: string): void;
  keep(): void;
  history?(field: string): void;
  measured(field: string, unit: string): boolean;
}

const words = (value: Basis['value']) => !value ? 'Unknown' : 'unit' in value
  ? `${value.value} ${value.unit}` : !value.active ? 'Clear' : value.certainty === 'conditional' ? 'Possibly present' : 'Present';
const describe = (value: Basis['value']) => value ? `${words(value)} · ${observationTime(value.as_of)}` : 'No observation recorded';
const tasksFor = (asset: Asset, rows: YoursOccurrence[]) => rows.filter(row => row.asset_id === asset.id
  && row.subject_kind !== 'occasion' && row.commitment?.lifecycle_state === 'pending');

/** Keep the form mounted across reads. A review belongs to just its field,
 * and an unanswered write must be checked before another draft can be sent. */
export const mountObservationPage = (options: Options) => {
  const { form, fields, asset, kind, actions } = options;
  const { entry, selection, previous, priority, time, at, state, picker, unit } = fields;
  const group = kind === 'reading' ? 'readings' : 'observations';
  const tasks = tasksFor(asset, options.occurrences);
  const reviews = new Map<string, Review>();
  let pending: YoursAssetObservation | undefined;
  let attempt: YoursAssetObservation | undefined;
  let confirmed = '';
  let unavailable = false;
  let blocked = false;
  let buttonLabel = '';
  let checkFailed = false;
  const title = form.querySelector('h2')!;
  const header = node(form, 'div', 'yours-observation-header');
  header.append(title);
  node(header, 'p', 'yours-observation-asset', ['For ' + asset.name, asset.serial_number].filter(Boolean).join(' · '));
  const notice = node(form, 'div', 'yours-observation-notice');
  notice.setAttribute('role', 'status'); notice.tabIndex = -1;
  const headline = node(notice, 'strong', '');
  const detail = node(notice, 'p', '');
  const draft = node(form, 'div', 'yours-observation-draft');
  const draftTitle = node(draft, 'h3', 'yours-observation-draft-title');
  const controls = node(draft, 'fieldset', 'yours-observation-fields');
  controls.setAttribute('aria-label', 'Your observation');
  controls.append(selection, entry, time);
  const effect = node(draft, 'p', 'yours-observation-effect');
  draft.append(actions);
  const save = actions.querySelector<HTMLButtonElement>('button[type=submit]')!;
  const cancel = actions.querySelector<HTMLButtonElement>('button[type=button]')!;
  const keep = node(actions, 'button', ''); keep.type = 'button';
  keep.addEventListener('click', options.keep);
  const side = node(form, 'aside', 'yours-observation-side');
  side.setAttribute('aria-label', 'Saved on this asset');
  node(side, 'h3', '', 'Saved on this asset');
  const latest = node(side, 'div', 'yours-observation-latest');
  const saved = node(latest, 'strong', '');
  const stamp = node(latest, 'p', 'yours-muted');
  side.append(previous);
  const occupied = node(side, 'p', 'yours-observation-slot');
  const history = node(side, 'button', '', 'Reading history'); history.type = 'button';
  history.addEventListener('click', () => options.history?.(fields.field()));
  const related = node(side, 'div', 'yours-observation-related');
  side.append(priority);

  const opening = () => assetObservationBasis(asset, group, fields.field(), tasks);
  const current = () => reviews.get(fields.field())?.basis ?? opening();
  const focusNotice = () => {
    notice.focus({ preventScroll: true }); notice.scrollIntoView({ block: 'nearest' });
  };
  const paint = () => {
    const field = fields.field();
    const review = reviews.get(field);
    const basis = current();
    const value = basis.value;
    const instant = fields.instant();
    const slot = review?.occupied?.as_of === instant ? review?.occupied : undefined;
    const clear = state?.value === 'clear';
    const measured = options.measured(field, unit?.value ?? '');
    // The empty state is required by the form. Let native validation
    // point to it when the owner can confirm an unconfirmed observation.
    const confirming = !!state && state.value !== 'possible';
    const closes = clear && basis.tasks.length > 0;
    const changed = !!review?.changed;
    const needsReview = changed && !confirmed;
    const subject = kind;
    const name = assetObservationFieldName(field);
    const task = basis.tasks.map(row => row.title).join(' · ');
    let label = needsReview ? 'Review change' : confirmed && closes ? (basis.tasks.length > 1 ? 'Save Clear and close tasks' : 'Save Clear and close task')
      : confirmed ? 'Confirm ' + subject : 'Save ' + subject;
    let heading = '', body = '';
    blocked = false;
    controls.disabled = !!pending;
    draftTitle.hidden = !pending && !changed && !slot;
    draftTitle.textContent = pending ? 'Awaiting confirmation' : 'Your draft';
    latest.hidden = !value;
    saved.textContent = words(value);
    stamp.textContent = value ? observationTime(value.as_of) : '';
    previous.hidden = !!value && !changed;
    if (changed) previous.textContent = 'When you opened this draft · ' + describe(opening().value);
    occupied.hidden = !slot || slot.as_of === value?.as_of;
    occupied.textContent = slot ? 'In history · ' + describe(slot) : '';
    related.replaceChildren();
    if (basis.tasks.length) {
      node(related, 'h4', '', basis.tasks.length === 1 ? 'Open task' : 'Open tasks');
      for (const item of basis.tasks) node(related, 'p', '', item.title);
    } else {
      const rules = asset.rules.filter(rule => rule.enabled && rule.when.field === field
        && rule.when.kind === (kind === 'condition' ? 'condition' : 'objective'));
      if (rules.length) {
        node(related, 'h4', '', 'Used by');
        for (const rule of rules) node(related, 'p', '', rule.title);
      }
    }
    related.hidden = !related.childElementCount;
    if (pending) {
      label = 'Check saved entry';
      heading = checkFailed ? 'Could not check the saved entry' : 'The save reply did not arrive';
      body = 'Your draft is still here. Check what was saved before trying again.';
    } else if (unavailable || (changed && (basis.exists !== opening().exists
      || value && 'unit' in value && value.unit !== unit?.value))) {
      blocked = true; heading = 'The saved field changed';
      body = 'Check the latest details and reopen the field before recording another observation.';
    } else if (instant === undefined && !fields.offsets.hidden) {
      blocked = true; heading = 'This time happens twice'; body = 'Choose which time you observed before saving.';
    } else if (!measured && instant !== undefined && (slot || observationTimeConflicts(value, instant, confirming, Date.now()))) {
      blocked = true;
      const same = !!slot || instant === value?.as_of;
      heading = same ? `A ${subject} already exists at this time` : `A newer ${subject} is on file`;
      body = `${name} · ${describe(slot ?? value)}. `
        + (same && kind === 'reading' ? 'Check the time or review the saved reading in history.' : 'Keep the saved entry or enter the time of a later check.');
    } else if (changed) {
      heading = confirmed ? closes ? 'Close the open task?' : 'Confirm this observation' : 'The saved observation or its tasks changed';
      body = `${name} · ${describe(value)}. ${confirmed && instant !== undefined
        ? 'Your observation at ' + observationTime(instant) + ' will become current.' : 'Review your draft against the saved entry.'}`;
    } else if (!measured && value && value.as_of > Date.now()) {
      heading = 'The saved ' + subject + ' is dated in the future';
      body = 'Enter what you observed now. It will become the current ' + subject + '.';
    } else if (review) {
      heading = 'No matching save found'; body = 'Your draft is unchanged. You can try saving it again.';
    }
    if (blocked) label = 'Save ' + subject;
    effect.textContent = !pending && closes ? blocked ? `Still open · ${task}` : `Recording Clear will close “${task}”.` : '';
    effect.hidden = !effect.textContent;
    notice.hidden = !heading;
    notice.classList.toggle('yours-observation-warning', blocked || !!pending || changed);
    headline.textContent = heading; detail.textContent = body;
    history.hidden = kind !== 'reading' || !options.history || !!pending || unavailable || !basis.exists || !blocked;
    save.disabled = blocked;
    // Replacing a button's contents on input blur can swallow the click
    // between pointerdown on the label and pointerup on its replacement.
    if (buttonLabel !== label) { options.label(save, label); buttonLabel = label; }
    keep.hidden = !!pending || !(changed || unavailable || slot || (blocked && value && fields.offsets.hidden));
    keep.textContent = unavailable ? 'View latest details' : 'Keep saved ' + subject;
    cancel.hidden = !keep.hidden;
    keep.classList.toggle('yours-primary', blocked);
    save.classList.toggle('yours-primary', !blocked);
  };
  const edit = () => { confirmed = ''; paint(); };
  form.addEventListener('input', edit);
  picker.addEventListener('change', edit);
  paint();

  const check = async (input: YoursAssetObservation): Promise<YoursCommandResult | undefined> => {
    pending = input;
    try {
      const fresh = await options.read({ asset_id: asset.id, observation_check: input, mark_shown: false });
      if (!options.active()) return;
      const latest = fresh.assets.find(row => row.id === asset.id);
      const report = fresh.observation_check;
      if (!latest || latest.created_at !== asset.created_at || latest.source_id !== asset.source_id || latest.class_id !== asset.class_id) {
        pending = undefined; unavailable = true; return;
      }
      if (report?.request_id !== input.request_id || typeof report.saved !== 'boolean') {
        checkFailed = true; return;
      }
      const field = input.expected.field;
      const basis = assetObservationBasis(latest, group, field, tasksFor(latest, fresh.occurrences));
      pending = undefined; checkFailed = false;
      if (report.saved) {
        return { id: asset.id, message: `Your entry was already saved. Current ${assetObservationFieldName(field)} · ${describe(basis.value)}.` };
      }
      reviews.set(field, { basis, occupied: report.occupied, changed: JSON.stringify(basis) !== JSON.stringify(opening()) });
      confirmed = '';
    } catch { checkFailed = true; }
    return undefined;
  };

  return async (patch: AssetPatch) => {
    if (blocked || !options.active()) return;
    const expected = current();
    const signature = JSON.stringify([patch, expected]);
    if (!pending && reviews.get(fields.field())?.changed && confirmed !== signature) {
      confirmed = signature; paint(); focusNotice(); return;
    }
    if (!pending && (!attempt || JSON.stringify([attempt.patch, attempt.expected]) !== signature)) {
      attempt = { action: 'asset.observation.record', id: asset.id, patch, expected, request_id: globalThis.crypto.randomUUID() };
    }
    const command = pending ?? attempt!;
    await options.write(async () => {
      if (pending) return check(command);
      try { return await options.change(command); }
      catch (error) {
        const failure = classifyRpcError(error);
        if (failure.code === 'resource_changed') return check(command);
        if (!failure.connectionCaused) throw error;
        pending = command;
        return undefined;
      }
    });
    if (!options.active()) return;
    paint();
    if (!notice.hidden) focusNotice();
  };
};
