import { canonicalJSONStringify, type Asset, type AssetAttributeReadingCommand, type AssetReading,
  type YoursCommand, type YoursCommandResult, type YoursReadRequest, type YoursSnapshot } from '@recued/contracts';
import { renderIcon } from '@recued/ui-shared/icon-render';
import { classifyRpcError } from '../shell/rpc-error-copy.js';
import { assetObservationFieldName as title, mountAssetObservationEditor, observationTime } from './asset-observation-editor.js';
import type { AssetRequests } from './asset-requests.js';
import { isBodyMeasurementField } from './body-measure.js';
import { yoursNode as node } from './yours-view.js';

interface Options {
  form: HTMLFormElement;
  actions: HTMLElement;
  asset: Asset;
  attribute: string;
  text: string;
  requests: AssetRequests;
  read(request: YoursReadRequest): Promise<YoursSnapshot>;
  change(command: YoursCommand): Promise<YoursCommandResult>;
  write(action: () => Promise<YoursCommandResult | undefined>): Promise<void>;
  active(): boolean;
  dirty(value: boolean): void;
  restart(asset: Asset): void;
  update(asset: Asset, field: string): void;
  measurements: boolean;
}

type Draft = AssetAttributeReadingCommand;
type Review = NonNullable<YoursSnapshot['attribute_reading_review']>;
const describe = (reading: Omit<AssetReading, 'evidence'>) => `${reading.value} ${reading.unit} · ${observationTime(reading.as_of)}`;
const identity = (asset: Asset) => [asset.id, asset.created_at, asset.name, asset.serial_number ?? null, asset.class_id ?? null, asset.status, asset.sync_state];
const source = (asset: Asset, key: string) => ({ value: asset.attributes[key] ?? null, source: asset.field_sources['attributes.' + key] ?? null });
const target = (asset: Asset, key: string) => ({ exists: Object.hasOwn(asset.readings, key), value: asset.readings[key] ?? null,
  source: asset.field_sources['readings.' + key] ?? null });
const same = (a: unknown, b: unknown) => canonicalJSONStringify(a) === canonicalJSONStringify(b);
const rulesFor = (asset: Asset, field: string) => asset.rules.filter(({ when }) => when.kind === 'objective'
  ? when.field === field : when.kind === 'interval' && when.mileage && field === 'odometer');

function summary(parent: HTMLElement, asset: Asset, draft: Draft) {
  const box = node(parent, 'div', 'reading-summary');
  const line = node(box, 'div', 'reading-line');
  node(line, 'strong', '', title(draft.field));
  if (asset.serial_number) node(line, 'span', 'yours-muted', asset.serial_number);
  const amount = node(box, 'div', 'reading-amount', String(draft.reading.value));
  node(amount, 'span', '', ' ' + draft.reading.unit);
  node(box, 'span', 'yours-muted', observationTime(draft.reading.as_of));
}

function notice(parent: HTMLElement, heading: string, words: string, warning = false) {
  const box = node(parent, 'div', 'reading-callout' + (warning ? ' reading-warning' : ''));
  node(box, 'span', '').innerHTML = renderIcon('info', undefined, { decorative: true, size: 18 });
  node(box, 'strong', '', heading);
  node(box, 'p', '', words);
}

/** Keep the original outcome separate from this field's current value, even after a correction. */
export function readingReceipt(parent: HTMLElement, asset: Asset, result: NonNullable<YoursCommandResult['attribute_reading_resolution']>,
  occurrences: YoursSnapshot['occurrences']) {
  if (result.status === 'stopped') {
    node(parent, 'p', '', 'A delayed request can no longer add a reading or open a task. Start again from the note.');
    return;
  }
  const { field, reading } = result;
  const current = asset.readings[field];
  node(parent, 'strong', '', title(field) + ' · ' + describe(reading));
  if (!current || current.as_of !== reading.as_of || current.value !== reading.value || current.unit !== reading.unit)
    node(parent, 'p', '', 'Now on this asset · ' + (current ? describe(current) : 'Unknown'));
  readingTasks(parent, asset, field, occurrences);
}

export function readingTasks(parent: HTMLElement, asset: Asset, field: string, occurrences: YoursSnapshot['occurrences']) {
  const ids = new Set(rulesFor(asset, field).map(rule => rule.id));
  const related = occurrences.filter(row => row.asset_id === asset.id && ids.has(row.rule_id) && row.commitment?.lifecycle_state === 'pending');
  if (!related.length) return;
  const section = node(parent, 'div', 'reading-tasks');
  node(section, 'strong', '', 'Open in Due · ' + related.map(row => row.title).join(' · '));
  node(section, 'p', 'yours-muted', 'Marking a reading incorrect can leave a task open. Review it separately.');
  node(section, 'a', '', 'Open Due').href = '#yours/occurrences';
}

export function mountAttributeReading(options: Options) {
  const { form, actions, asset, attribute, requests } = options;
  let draft: Draft | undefined;
  let review: Review | undefined;
  let conflict: { heading: string; words: string; latest?: Asset; occupied?: boolean } | undefined;
  let pending = requests.read();
  let checkFailed = false;
  let working = false;
  let generation = 0;
  let refreshed = false;
  const heading = form.querySelector('h2')!;
  heading.tabIndex = -1;
  form.dataset.yoursAttributeReading = '';
  form.noValidate = true;
  const grid = node(form, 'div', 'reading-grid');
  const note = node(grid, 'section', 'reading-panel reading-note');
  const badge = node(note, 'div', 'reading-identity');
  node(badge, 'span', 'reading-icon').innerHTML = renderIcon('asset', undefined, { decorative: true, size: 24 });
  node(badge, 'strong', '', asset.name);
  if (asset.serial_number) node(badge, 'span', 'yours-muted', asset.serial_number);
  node(note, 'h3', 'reading-caption', title(attribute));
  node(note, 'blockquote', '', options.text);
  node(note, 'p', 'yours-muted', 'The note stays as written. Later edits won’t change the reading.');
  const panel = node(grid, 'section', 'reading-panel');
  panel.dataset.yoursObservationEditor = 'reading';
  const header = node(panel, 'div', 'reading-heading');
  const eyebrow = node(header, 'p', 'reading-caption');
  const name = node(header, 'h3', '');
  name.tabIndex = -1;
  const controls = node(panel, 'div', 'reading-controls');
  const fields = mountAssetObservationEditor(controls, asset, 'reading', () => options.dirty(true), undefined,
    { newOrUnknownOnly: true, blankTime: true, suggestedNewField: attribute });
  const details = node(panel, 'div', 'reading-details');
  panel.append(actions);
  const save = actions.querySelector<HTMLButtonElement>('[type=submit]')!;
  const cancel = actions.querySelector<HTMLButtonElement>('[type=button]')!;
  const setStep = (step: string, caption: string, label: string) => {
    eyebrow.textContent = step;
    name.textContent = caption;
    save.textContent = label;
    save.hidden = !label;
  };
  const focus = () => {
    name.focus({ preventScroll: true });
    (grid.getBoundingClientRect().height < (form.ownerDocument.defaultView?.innerHeight ?? 0) - 145 ? form : panel)
      .scrollIntoView({ block: 'start' });
  };
  const measurement = () => asset.class_id === 'body' && isBodyMeasurementField(fields.field());
  const paint = () => {
    details.replaceChildren();
    controls.hidden = !!(review || pending || conflict);
    cancel.textContent = 'Cancel';
    save.disabled = false;
    if (pending) {
      setStep('Save unconfirmed', checkFailed ? 'Couldn’t confirm the save' : 'Check the original save', checkFailed ? 'Check again' : 'Check save');
      node(details, 'p', '', checkFailed ? 'The request is still unconfirmed. Return here to check when connected.' : 'No reply yet. The reading may be saved.');
      if (draft) summary(details, asset, draft);
      notice(details, 'Check before trying again', 'If the request hasn’t arrived, checking stops it. Nothing will be sent again.', true);
      cancel.textContent = 'Leave and check later';
    } else if (conflict) {
      const { latest, occupied } = conflict;
      const canRestart = latest && latest.created_at === asset.created_at && typeof latest.attributes[attribute] === 'string'
        && latest.sync_state === 'live' && ['active', 'lent'].includes(latest.status);
      setStep('Nothing recorded', conflict.heading, occupied ? 'Update reading' : canRestart ? 'Start again' : '');
      if (draft) summary(details, asset, draft);
      notice(details, 'Current details', conflict.words, true);
      if (canRestart && !occupied) node(details, 'p', 'yours-muted', 'Starting again clears this draft and uses the latest details.');
      cancel.textContent = 'Keep current';
    } else if (review && draft) {
      setStep('Review', 'Confirm this reading', 'Record reading');
      summary(details, asset, draft);
      for (const task of review.tasks) {
        const rule = asset.rules.find(item => item.id === task.rule_id)?.when;
        const threshold = rule?.kind === 'objective' && rule.mode === 'condition'
          ? ` The rule starts at ${rule.target} ${rule.unit} or ${rule.direction === 'rising' ? 'higher' : 'lower'}.` : '';
        const effect = task.effect === 'opens' ? 'Saving will open this task in Due.' + threshold
          : task.effect === 'closes' ? 'Saving will close this task in Due.' : 'This task will stay open in Due.';
        notice(details, task.title, effect);
      }
      if (!review.tasks.length) notice(details, 'No task changes', 'This reading won’t open or close a task in Due.');
      node(details, 'p', 'yours-muted', 'Your entry takes priority until you allow automatic updates for this reading.');
      cancel.textContent = 'Edit details';
    } else {
      const measured = measurement();
      const show = !!fields.picker.value && !measured;
      fields.entry.hidden = fields.time.hidden = !show;
      fields.previous.hidden = fields.priority.hidden = true;
      setStep('Reading details', 'Choose where to record it', measured ? 'Continue to measurements' : 'Review reading');
      save.disabled = !fields.picker.value || (measured && !options.measurements);
      if (measured) notice(details, title(fields.field()) + ' is a Body measurement', options.measurements
        ? 'Enter it in Measurements. A report from a newer day can replace it. Your note stays separate.'
        : 'Open this Body in a webclient with Measurements to continue.');
      else if (!show) node(details, 'p', 'yours-muted', 'Choose an empty reading or add a new one. Use Update reading for a field with a value.');
    }
  };
  fields.picker.addEventListener('change', paint);
  fields.name.addEventListener('input', paint);

  const compare = (fresh: YoursSnapshot, refused: boolean) => {
    const latest = fresh.assets.find(row => row.id === asset.id);
    if (!latest || !same(identity(asset), identity(latest))) {
      return { latest, heading: 'The asset changed', words: latest ? [latest.name, latest.serial_number].filter(Boolean).join(' · ') : 'This asset is no longer available.' };
    }
    if (!same(source(asset, attribute), source(latest, attribute))) {
      const current = latest.attributes[attribute];
      return { latest, heading: 'The note changed', words: typeof current === 'string' ? current : 'This text is no longer available.' };
    }
    if (draft) {
      const { field } = draft;
      const current = latest.readings[field];
      if (current) return { latest, heading: 'This reading already has a value', occupied: true, words: title(field) + ' · ' + describe(current) };
      if (!same(draft.expected_target, target(latest, field)) || fresh.attribute_reading_review?.occupied)
        return { latest, heading: 'The reading changed', words: 'Check the latest reading and its history before choosing another time.' };
      if (!same(rulesFor(asset, field), rulesFor(latest, field)) || (review && review.revision !== fresh.attribute_reading_review?.revision))
        return { latest, heading: 'The rule or its tasks changed', words: 'Review the latest rules and tasks for ' + title(field) + '.' };
    }
    if (refused) return { latest, heading: 'The save was refused', words: 'Check the note, destination and observation time before starting again.' };
    return undefined;
  };
  const load = async (refused = false) => {
    const version = ++generation;
    const fresh = await options.read({ asset_id: asset.id, mark_shown: false, ...(draft ? { attribute_reading_review: draft } : {}) });
    if (!options.active() || version !== generation) return;
    refreshed = true;
    conflict = compare(fresh, refused);
    if (conflict) { options.dirty(false); return; }
    if (!draft) return;
    const next = fresh.attribute_reading_review;
    if (!next?.revision || next.request_id !== draft.request_id) throw new Error('Update the server to review this reading before saving.');
    review = next;
    options.dirty(false);
  };
  const send = async (input: Draft) => {
    requests.remember(input.request_id);
    try {
      const result = await options.change(input);
      const outcome = result.attribute_reading_resolution;
      if (result.id !== asset.id || outcome?.status !== 'saved' || outcome.field !== input.field || !same(outcome.reading, input.reading))
        throw new Error('Unconfirmed reading.');
      if (options.active()) requests.forget(input.request_id);
      return result;
    } catch (error) {
      const { code } = classifyRpcError(error);
      if (code !== 'resource_changed' && code !== 'bad_request') {
        pending = input.request_id;
        options.dirty(false);
        return;
      }
      requests.forget(input.request_id);
      if (!options.active()) return;
      review = undefined;
      if (code === 'resource_changed') {
        conflict = { heading: 'The reading changed', words: 'Refresh to see the current details.' };
        await load(true);
      } else {
        draft = undefined; options.dirty(true);
        throw error;
      }
    }
  };
  const run = async (action: () => Promise<YoursCommandResult | undefined | void>) => {
    if (working || !options.active()) return;
    working = true; generation++;
    try { await options.write(async () => (await action()) || undefined); }
    finally {
      working = false;
      if (!review && !pending && !conflict) draft = undefined;
      if (options.active()) { paint(); focus(); }
    }
  };
  const submit = async () => {
    if (working || save.disabled || save.hidden || !options.active()) return;
    if (pending) {
      const request = pending;
      return run(async () => {
        try { return await requests.check(options.change, request); }
        catch (error) { checkFailed = true; throw error; }
      });
    }
    if (conflict) {
      if (conflict.latest && conflict.occupied && draft) options.update(conflict.latest, draft.field);
      else if (conflict.latest) options.restart(conflict.latest);
      return;
    }
    if (review && draft) {
      const input = { ...draft, review_revision: review.revision };
      return run(() => send(input));
    }
    if (measurement()) {
      if (options.measurements) options.update(asset, fields.field());
      return;
    }
    const field = fields.field();
    const reading = fields.read().readings?.[field];
    if (!reading) throw new Error('Confirm the reading and its observation time.');
    draft = { action: 'asset.record_attribute_reading', id: asset.id, request_id: 'reading:' + globalThis.crypto.randomUUID(),
      attribute, expected_source: { value: options.text, source: asset.field_sources['attributes.' + attribute] ?? null },
      field, expected_target: target(asset, field), reading: { value: reading.value, unit: reading.unit, as_of: reading.as_of } };
    return run(() => load());
  };
  paint();
  return {
    submit,
    async refresh() {
      if (pending || working) return;
      if (conflict) return run(() => load(true));
      // A warehouse notification can arrive between pointer down and submit.
      // A background read must not disable controls or move focus under the owner.
      try { await load(); }
      catch { return; } // Explicit review still requires a fresh response.
      if (options.active() && !working && conflict) { paint(); focus(); }
    },
    back() {
      generation++;
      if (!pending && !conflict && review) {
        draft = undefined; review = undefined;
        options.dirty(true); paint(); fields.picker.focus(); return;
      }
      return { refresh: refreshed || !!pending };
    },
  };
}
