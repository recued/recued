import {
  asCurrencyCode, assetOdometerUnit, formatMinorAmount, isAssetOdometer, toMinorUnits, YOURS_SERVICE_COST_MAX_MINOR_DIGITS,
  type Asset, type AssetOdometer, type FileAttachmentSelection, type YoursAssetServiceCorrectionInput,
  type YoursAssetServiceCorrectionReview, type YoursAssetServiceCost, type YoursAssetServiceVisit, type YoursCommandResult,
} from '@recued/contracts';
import { openExistingFilePicker } from '../chat/existing-file-picker.js';
import { classifyRpcError } from '../shell/rpc-error-copy.js';
import type { YoursRouteOptions } from './bootstrap-yours-route.js';
import { yoursCalendarDate } from './yours-dates.js';
import { yoursFieldError } from './yours-field-errors.js';
import { yoursActions, yoursNode as add } from './yours-view.js';

export type ServiceEditor = {
  type: 'service_visit';
  asset: Asset;
  today: string;
  canAttachReceipt: boolean;
  trackCosts: boolean;
  visit?: YoursAssetServiceVisit & { revision: number };
};
const amount = (cost?: YoursAssetServiceCost | null) => cost ? formatMinorAmount(cost.amount_minor, cost.currency) ?? 'Cost unavailable' : 'No cost recorded';
const number = new Intl.NumberFormat(undefined, { maximumFractionDigits: 3 }).format;
const reading = (value?: AssetOdometer | null) => value ? `${number(value.value)} ${value.unit}` : 'None recorded';
const decimalMark = new Intl.NumberFormat(undefined, { numberingSystem: 'latn' }).formatToParts(1.1)
  .find(part => part.type === 'decimal')?.value ?? '.';

function showComparison(panel: HTMLElement, saved: YoursAssetServiceVisit, draft: YoursAssetServiceCorrectionInput,
  review: YoursAssetServiceCorrectionReview) {
  panel.replaceChildren();
  const title = add(panel, 'h3', '', 'Review service correction');
  title.tabIndex = -1;
  const labels = add(panel, 'div', 'yours-service-columns');
  add(labels, 'span', '', 'Saved');
  add(labels, 'span', '', 'After correction');
  const list = add(panel, 'dl', 'yours-service-comparison');
  const compare = (label: string, before: string, after: string) => {
    const row = add(list, 'div', '');
    add(row, 'dt', '', label);
    const values = add(row, 'dd', '');
    add(values, 'span', '', before);
    add(values, 'span', 'yours-service-arrow', '→');
    add(values, 'strong', '', after);
  };
  if (saved.serviced_on !== draft.serviced_on) compare('Service date', yoursCalendarDate(saved.serviced_on), yoursCalendarDate(draft.serviced_on));
  if (draft.odometer !== undefined && (saved.odometer?.value !== draft.odometer?.value || saved.odometer?.unit !== draft.odometer?.unit))
    compare('Odometer', reading(saved.odometer), reading(draft.odometer));
  if (review.cost_change) compare('Service cost', amount(review.cost_change.before), amount(review.cost_change.after));
  for (const item of review.due_dates) compare(item.title === 'Service' ? 'Next service' : item.title, item.before ? yoursCalendarDate(item.before) : 'No date',
    item.after ? yoursCalendarDate(item.after) : 'No date');
  for (const item of review.mileage_targets ?? []) compare(`${item.title} mileage target`,
    item.before === null ? 'No target' : `${number(item.before)} ${item.unit}`,
    item.after === null ? 'No target' : `${number(item.after)} ${item.unit}`);
  if (saved.work_performed !== draft.work_performed) compare('Work performed', saved.work_performed, draft.work_performed);
  else add(panel, 'p', 'yours-muted', saved.work_performed);
  if (saved.receipt) add(panel, 'p', 'yours-muted', `Receipt stays attached · ${saved.receipt.filename}`);
  panel.hidden = false;
  title.focus({ preventScroll: true });
  panel.scrollIntoView({ block: 'start' });
}

/** The same draft always logs under one ID. Even a late first request must compete for that same row. */
export function mountServiceEditor(form: HTMLFormElement, actions: HTMLElement, value: ServiceEditor, options: {
  rpc: Pick<YoursRouteOptions, 'read' | 'change' | 'reviewServiceCorrection' | 'files'>;
  signal: AbortSignal;
  active(): boolean;
  changed(): void;
  write(action: () => Promise<YoursCommandResult | undefined>): Promise<void>;
  saved(id: string, corrected: boolean): void;
  error(reason: unknown): void;
}) {
  const { asset, trackCosts } = value;
  const { rpc } = options;
  const doc = form.ownerDocument;
  const active = () => form.isConnected && options.active();
  let visit = value.visit;
  const id = visit?.id ?? `service:${globalThis.crypto.randomUUID()}`;
  let review: { input: YoursAssetServiceCorrectionInput; result: YoursAssetServiceCorrectionReview } | undefined;
  let receipt: FileAttachmentSelection | undefined;
  let version = 0;
  let reviewing = false;
  let pending = false;
  let locked = false;
  const vehicle = asset.class_id === 'vehicle';
  const mileage = asset.rules.flatMap(rule => rule.enabled && rule.when.kind === 'interval' && rule.when.mileage
    ? [rule.when.mileage] : [])[0];
  const input = (parent: HTMLElement, label: string, key: string, initial = '', type = 'text') => {
    const field = add(add(parent, 'label', '', label), 'input', '');
    field.type = type; field.name = field.dataset.yoursFocus = 'service-' + key; field.value = initial;
    field.setAttribute('aria-label', label);
    return field;
  };
  const button = (parent: HTMLElement, text: string, action: () => void) => {
    const control = add(parent, 'button', '', text);
    control.type = 'button';
    control.addEventListener('click', action);
    return control;
  };
  form.dataset.yoursServiceEditor = '';
  const notice = add(form, 'section', 'yours-service-recovery');
  notice.hidden = true;
  const fields = add(form, 'div', 'yours-service-fields');
  const date = input(fields, 'Service date', 'date', visit?.serviced_on ?? value.today, 'date');
  date.required = true; date.max = value.today;
  const work = add(add(fields, 'label', '', 'Work performed'), 'textarea', '');
  work.name = work.dataset.yoursFocus = 'service-work'; work.rows = 3;
  work.required = true; work.maxLength = 2000; work.value = visit?.work_performed ?? '';
  const distance = vehicle ? add(fields, 'div', 'yours-service-pair') : undefined;
  const odometer = distance ? input(distance, 'Odometer at service', 'odometer',
    visit?.odometer ? String(visit.odometer.value) : '', 'number') : undefined;
  const unit = distance ? add(add(distance, 'label', '', 'Odometer unit'), 'select', '') : undefined;
  const updateRequired = () => {
    if (odometer) odometer.required = !visit && !!mileage && date.value > (asset.dates.last_serviced_on ?? '');
  };
  if (odometer && unit) {
    odometer.min = '0'; odometer.step = 'any';
    updateRequired();
    unit.name = unit.dataset.yoursFocus = 'service-odometer-unit';
    add(unit, 'option', '', 'Miles').value = 'mi';
    add(unit, 'option', '', 'Kilometers').value = 'km';
    unit.value = visit?.odometer?.unit ?? mileage?.unit ?? assetOdometerUnit(asset.readings.odometer?.unit) ?? 'mi';
  }
  const prices = trackCosts ? add(fields, 'div', 'yours-service-pair') : undefined;
  const cost = prices ? input(prices, 'Service cost (optional)', 'cost',
    visit?.cost ? formatMinorAmount(visit.cost.amount_minor, visit.cost.currency)?.split(' ')[0]?.replace('.', decimalMark) : '') : undefined;
  const currency = prices ? input(prices, 'Currency code', 'currency', visit?.cost?.currency) : undefined;
  if (cost && currency) {
    cost.inputMode = 'decimal'; cost.maxLength = YOURS_SERVICE_COST_MAX_MINOR_DIGITS + 1;
    currency.maxLength = 3; currency.placeholder = 'USD'; currency.autocapitalize = 'characters'; currency.spellcheck = false;
  }
  const receiptArea = add(fields, 'div', 'yours-service-receipt');
  if (visit?.receipt) add(receiptArea, 'p', '', `Receipt · ${visit.receipt.filename}`);
  const files = rpc.files;
  if (!visit && files && value.canAttachReceipt) {
    const name = add(receiptArea, 'p', '');
    name.setAttribute('role', 'status'); name.hidden = true;
    const tools = yoursActions(receiptArea);
    const choose = button(tools, 'Choose receipt from Files', () => {
      choose.focus({ preventScroll: true });
      void openExistingFilePicker(doc, files.list, [], options.signal, undefined, files,
        { single: true, title: 'Choose a service receipt' }).then(selection => {
        if (!active() || visit || !selection?.[0]) return;
        receipt = selection[0]; options.changed();
        name.textContent = receipt.filename; name.hidden = false; remove.hidden = false;
      }).catch(options.error);
    });
    const remove = button(tools, 'Remove receipt', () => {
      receipt = undefined; options.changed();
      name.hidden = true; remove.hidden = true; choose.focus();
    });
    remove.hidden = true;
  }
  const panel = add(form, 'section', 'yours-service-review');
  panel.setAttribute('aria-label', 'Review service correction');
  panel.hidden = true;
  form.append(actions);
  const submit = actions.querySelector<HTMLButtonElement>('button[type=submit]')!;
  const cancel = actions.querySelector<HTMLButtonElement>('button[type=button]')!;
  const back = button(actions, 'Back to edit', () => { invalidate(); date.focus(); });
  back.hidden = true;
  const invalidate = () => {
    version++;
    updateRequired();
    review = undefined;
    panel.hidden = true; back.hidden = true;
    cancel.hidden = !notice.hidden;
    actions.hidden = locked;
    submit.textContent = visit ? 'Review correction' : 'Save service';
  };
  form.addEventListener('input', () => { options.changed(); invalidate(); });
  unit?.addEventListener('change', () => { options.changed(); invalidate(); });

  const draft = () => {
    const work_performed = work.value.trim();
    if (!work_performed) yoursFieldError(work, 'Enter the work performed.');
    let distance: AssetOdometer | null = null;
    if (odometer?.value.trim()) {
      const reading = { value: Number(odometer.value), unit: unit?.value };
      if (!isAssetOdometer(reading)) yoursFieldError(odometer, 'Enter an actual odometer reading in miles or kilometers.');
      distance = reading;
    }
    let price: YoursAssetServiceCost | null = null;
    const text = cost?.value.trim();
    if (cost && currency && text) {
      const code = asCurrencyCode(currency.value);
      if (!code) yoursFieldError(currency, 'Enter a three-letter currency code, such as USD.');
      const minor = decimalMark !== '.' && text.includes('.') ? undefined
        : toMinorUnits(text.replace(decimalMark, '.').replace(/^\./u, '0.'), 'major', code);
      if (minor === undefined || minor < 0n || String(minor).length > YOURS_SERVICE_COST_MAX_MINOR_DIGITS)
        yoursFieldError(cost, 'Enter a non-negative amount with the decimal places used by this currency and omit thousands separators.');
      price = { amount_minor: String(minor), currency: code };
    }
    return { serviced_on: date.value, work_performed, distance, price };
  };

  // A lost reply and a conflicting correction both require the current visit. Never match by date or cost.
  const reconcile = async (reason: unknown, token: number, submitted: ReturnType<typeof draft>) => {
    if (!active() || token !== version) return;
    const failure = classifyRpcError(reason);
    const snapshot = await rpc.read({ asset_id: asset.id, service_visit_id: id, mark_shown: false }).catch(() => undefined);
    if (!active() || token !== version) return;
    const history = snapshot?.asset_service_visits;
    const saved = history?.requested_visit ?? history?.visits.find(row => row.id === id);
    if (!history || history.asset_id !== asset.id || !saved || saved.id !== id || (visit && saved.revision === visit.revision)) {
      if (!failure.connectionCaused) throw reason;
      throw new Error(visit ? 'Could not confirm the correction. Review your draft again before saving.'
        : 'Could not confirm this visit. Retry here to check the same save, even if you edit the details.');
    }
    pending = false;
    const firstLog = !visit;
    // A lost reply can confirm the exact draft, or a late original can win against an edited retry.
    const matches = submitted.serviced_on === saved.serviced_on && submitted.work_performed === saved.work_performed
      && (!trackCosts || (submitted.price?.currency === saved.cost?.currency && submitted.price?.amount_minor === saved.cost?.amount_minor))
      && (!odometer || (submitted.distance?.value === saved.odometer?.value && submitted.distance?.unit === saved.odometer?.unit));
    locked = !history.can_correct || !rpc.reviewServiceCorrection || saved.revision === undefined;
    if (saved.revision !== undefined) visit = { ...saved, revision: saved.revision };
    invalidate();
    // Once the visit is known, leaving through Keep reloads it. Cancel would redisplay the old snapshot.
    cancel.hidden = true;
    actions.hidden = locked || matches;
    receiptArea.replaceChildren();
    notice.replaceChildren();
    notice.hidden = false;
    const heading = add(notice, 'h3', '', firstLog ? 'This visit was saved' : 'The saved visit changed');
    heading.tabIndex = -1;
    add(notice, 'strong', '', [yoursCalendarDate(saved.serviced_on), amount(saved.cost),
      ...(saved.odometer ? [reading(saved.odometer)] : [])].join(' · '));
    add(notice, 'p', 'yours-service-work', saved.work_performed);
    if (saved.receipt) add(notice, 'p', '', `Saved receipt · ${saved.receipt.filename}`);
    if (receipt) add(notice, 'p', '', `Your draft selected ${receipt.filename}. A correction cannot change the saved receipt.`);
    add(notice, 'p', 'yours-muted', locked ? 'Corrections are unavailable for this visit.'
      : 'Keep the saved visit, or edit the draft below and review your changes.');
    const keep = button(notice, 'Keep saved visit', () => {
      void options.write(async () => {
        options.saved(id, false);
        return { message: 'Saved visit kept.' };
      });
    });
    if (firstLog) form.querySelector('h2')!.textContent = `Service for ${asset.name}`;
    if (matches || locked) keep.classList.add('yours-primary');
    heading.focus({ preventScroll: true });
    notice.scrollIntoView({ block: 'start' });
  };

  const save = async () => {
    if (reviewing || actions.hidden || !active()) return;
    let values: ReturnType<typeof draft>;
    try { values = draft(); }
    catch (error) {
      const field = form.querySelector<HTMLElement>('[aria-invalid=true]');
      if (!field) throw error;
      field.closest('label')?.scrollIntoView({ block: 'center' });
      return;
    }
    const { serviced_on, work_performed, distance, price } = values;
    const token = version;
    const common = { asset_id: asset.id, serviced_on, work_performed };
    if (visit && !review) {
      if (!rpc.reviewServiceCorrection) throw new Error('Corrections are unavailable for this visit.');
      const input: YoursAssetServiceCorrectionInput = { ...common, visit_id: visit.id, expected_revision: visit.revision,
        request_id: `service:${globalThis.crypto.randomUUID()}`, ...(trackCosts ? { cost: price } : {}),
        ...(odometer ? { odometer: distance } : {}) };
      reviewing = true; submit.disabled = true; submit.textContent = 'Reviewing…';
      try {
        const result = await rpc.reviewServiceCorrection(input).catch(error => reconcile(error, token, values));
        if (!result || !active() || token !== version) return;
        review = { input, result }; back.hidden = false; cancel.hidden = true;
        showComparison(panel, visit, input, result);
      } finally {
        reviewing = false;
        submit.disabled = false;
        submit.textContent = review ? 'Save correction' : 'Review correction';
      }
      return;
    }
    const approved = review;
    await options.write(async () => {
      let result: YoursCommandResult;
      try {
        pending = true;
        result = await rpc.change(approved
          ? { action: 'asset.service.correct', ...approved.input, review_revision: approved.result.revision }
          : { action: 'asset.service.log', ...common, request_id: id,
            ...(receipt ? { receipt: { file_id: receipt.file_id, selection_revision: receipt.selection_revision } } : {}),
            ...(price ? { cost: price } : {}), ...(distance ? { odometer: distance } : {}) });
      } catch (reason) {
        if (!active()) return;
        invalidate();
        await reconcile(reason, version, values);
        return;
      }
      if (!active()) return;
      pending = false;
      options.saved(id, !!approved);
      return result;
    });
  };
  return { save, pending: () => pending };
}
