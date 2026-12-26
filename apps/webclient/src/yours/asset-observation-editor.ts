import { formatClientDateTime } from '@recued/ui-shared';
import { yoursFieldError } from './yours-field-errors.js';
import { validateAsset, type Asset, type AssetPatch } from '@recued/contracts';
import { factKey } from './fact-words.js';
import { assetFieldName } from './reading-words.js';

/** A reading's or condition's name ("Sleep", "Battery"): every place the page names one calls this. */
export const assetObservationFieldName = (name: string) => assetFieldName(name);
const localTime = (at: number) => {
  const date = new Date(at); const pad = (value: number) => String(value).padStart(2, '0');
  return `${String(date.getFullYear()).padStart(4, '0')}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
};

// A repeated wall time can have two offsets, including shifts shorter than an
// hour. Test both sides of the local day and round-trip each candidate.
const localInstants = (text: string) => {
  const first = new Date(text);
  const normalized = text.length === 16 ? `${text}:00` : text;
  if (!text || !Number.isFinite(first.getTime()) || localTime(first.getTime()) !== normalized) return [];
  const day = 86400000;
  const offsets = new Set([-day, 0, day].map(delta => new Date(first.getTime() + delta).getTimezoneOffset()));
  return [...offsets].map(offset => first.getTime() + (offset - first.getTimezoneOffset()) * 60000)
    .filter(instant => localTime(instant) === normalized).sort((a, b) => a - b);
};
export const observationTime = (instant: number) => formatClientDateTime(instant);

/** A manual observation writes one typed fact through the existing owner path.
 * Values are never prefilled from an old sample or another field's draft. */
export const mountAssetObservationEditor = (host: HTMLElement, asset: Asset, kind: 'reading' | 'condition', changed: () => void, initialField?: string,
  options: { newOrUnknownOnly?: boolean; blankTime?: boolean; suggestedNewField?: string;
    /** D-339 slice 18 — readings saved as measurements rather than as the owner's own value (a Body's weight
     *  and height): the unit each is kept in, and what the form says of them in place of the priority line. */
    measured?: { units: Readonly<Record<string, string>>; words: string } } = {}) => {
  const doc = host.ownerDocument;
  const node = <K extends keyof HTMLElementTagNameMap>(tag: K, parent: HTMLElement, text?: string) => {
    const value = doc.createElement(tag); if (text !== undefined) value.textContent = text; parent.append(value); return value;
  };
  const input = (parent: HTMLElement, title: string, name: string, type = 'text') => {
    const label = node('label', parent, title); const field = node('input', label); field.type = type; field.name = name;
    field.setAttribute('aria-label', title); field.dataset.yoursFocus = name; field.addEventListener('input', changed); return field;
  };
  const select = (parent: HTMLElement, title: string, name: string, choices: Array<[string, string]>) => {
    const label = node('label', parent, title); const field = node('select', label); field.name = name;
    field.setAttribute('aria-label', title); field.dataset.yoursFocus = name;
    for (const [key, title] of choices) { const option = node('option', field, title); option.value = key; }
    field.addEventListener('change', changed); return field;
  };
  const group = (className: string) => {
    const container = node('div', host); container.className = className; return container;
  };
  const map = kind === 'reading' ? asset.readings : asset.observations;
  const NEW_FIELD = '__new__';
  const selection = group('yours-observation-selection');
  const picker = select(selection, kind === 'reading' ? 'Reading' : 'Condition', 'observation-field', [
    ...(options.newOrUnknownOnly ? [['', 'Choose a reading'] as [string, string]] : []),
    ...Object.keys(map).filter(key => !options.newOrUnknownOnly || map[key] === null).map(key => [key, assetObservationFieldName(key)] as [string, string]),
    [NEW_FIELD, kind === 'reading' ? 'New reading…' : 'New condition…'],
  ]);
  if (options.newOrUnknownOnly) picker.required = true;
  if (initialField && Object.hasOwn(map, initialField) && (!options.newOrUnknownOnly || map[initialField] === null)) picker.value = initialField;
  const custom = node('div', selection);
  // The name is typed in words; the record keeps it as `gas_pressure`.
  const example = kind === 'reading' ? 'gas pressure' : 'water leak';
  const name = input(custom, 'Field name', 'observation-name'); name.maxLength = 64;
  const chosenField = () => picker.value === NEW_FIELD ? factKey(name.value) : picker.value;
  if (options.suggestedNewField && !Object.hasOwn(map, options.suggestedNewField)) name.value = options.suggestedNewField;
  node('p', custom, `A short name, such as ${example}.`).className = 'yours-muted';
  const previous = node('p', host); previous.dataset.yoursObservationPrevious = ''; previous.className = 'yours-muted';
  const entry = group('yours-observation-entry');
  const value = kind === 'reading' ? input(entry, 'Value', 'observation-value', 'number') : null;
  if (value) { value.step = 'any'; value.required = true; }
  const unit = kind === 'reading' ? input(entry, 'Unit', 'observation-unit') : null;
  if (unit) { unit.required = true; unit.maxLength = 80; }
  const unitHint = kind === 'reading' ? node('p', entry) : null;
  if (unitHint) { unitHint.className = 'yours-muted'; unitHint.dataset.yoursObservationUnit = ''; }
  const state = kind === 'condition' ? select(entry, 'What you observed', 'observation-state', [
    ['', 'Choose what you observed'], ['present', 'Present'], ['possible', 'Possibly present'], ['clear', 'Clear'],
  ]) : null;
  if (state) state.required = true;
  const time = group('yours-observation-time');
  const at = input(time, 'Observed at', 'observation-at', 'datetime-local'); at.required = true; at.step = '1';
  const capturedAt = Math.floor(Date.now() / 1000) * 1000;
  at.value = options.blankTime ? '' : localTime(capturedAt); const capturedText = at.value;
  const explicitInstants = new Map<string, number>();
  const edited = new Set<string>();
  const now = node('button', time, options.blankTime ? 'Observed now' : 'Use current time'); now.type = 'button';
  const zone = node('p', time); zone.className = 'yours-muted';
  const offsets = node('fieldset', time); offsets.className = 'yours-observation-offsets';
  const instant = () => explicitInstants.get(picker.value) ?? (!edited.has(picker.value) && !options.blankTime
    ? capturedAt : localInstants(at.value).length === 1 ? new Date(at.value).getTime() : undefined);
  const showTime = () => {
    const choices = localInstants(at.value);
    offsets.replaceChildren(); offsets.hidden = choices.length < 2;
    zone.textContent = 'Device time · ' + Intl.DateTimeFormat().resolvedOptions().timeZone.replaceAll('_', ' ');
    if (offsets.hidden) return;
    node('legend', offsets, 'Which time?');
    for (const [index, candidate] of choices.entries()) {
      const label = node('label', offsets);
      const radio = node('input', label); radio.type = 'radio'; radio.name = 'observation-offset';
      radio.value = String(candidate); radio.checked = instant() === candidate;
      radio.addEventListener('input', () => { explicitInstants.set(picker.value, candidate); changed(); });
      const date = new Date(candidate);
      const offset = -date.getTimezoneOffset();
      const absolute = Math.abs(offset);
      const utc = `UTC${offset < 0 ? '−' : '+'}${Math.floor(absolute / 60)}${absolute % 60 ? ':' + String(absolute % 60).padStart(2, '0') : ''}`;
      const local = date.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit', timeZoneName: 'short' });
      node('span', label, `${index ? 'Second' : 'First'} ${local} (${utc})`);
    }
  };
  at.addEventListener('input', () => { edited.add(picker.value); explicitInstants.delete(picker.value); showTime(); });
  now.addEventListener('click', () => {
    const current = Math.floor(Date.now() / 1000) * 1000;
    explicitInstants.set(picker.value, current); at.value = localTime(current);
    showTime(); changed(); now.dispatchEvent(new Event('input', { bubbles: true })); at.focus();
  });
  const OWN_PRIORITY = 'Your entry takes priority over automatic updates to this field.';
  const priority = node('p', host, OWN_PRIORITY); priority.className = 'yours-observation-priority';
  type Draft = { value: string; unit: string; state: string; at: string };
  const drafts = new Map<string, Draft>(); let selected = picker.value;
  const ruleUnits = (key: string) => [...new Set(asset.rules.flatMap(rule => rule.when.kind === 'objective' && rule.when.field === key ? [rule.when.unit] : []))];
  const update = () => {
    const fresh = selected === NEW_FIELD; const draft = drafts.get(selected);
    custom.hidden = !fresh; name.disabled = !fresh; name.required = fresh;
    if (value && unit && unitHint) {
      const reading = fresh ? null : asset.readings[selected]; const units = fresh ? [] : ruleUnits(selected);
      const measuredUnit = fresh || !options.measured || !Object.hasOwn(options.measured.units, selected) ? undefined : options.measured.units[selected];
      value.value = draft?.value ?? '';
      unit.value = reading?.unit ?? measuredUnit ?? (units.length === 1 ? units[0]! : draft?.unit ?? '');
      unit.readOnly = !!reading || !!measuredUnit || units.length === 1;
      unitHint.textContent = units.length > 1 ? 'Rules for this reading use different units. Edit those rules before recording a value.'
        : reading ? 'Unit from the last recorded reading.' : measuredUnit ? 'The unit it is kept in.' : units.length === 1 ? 'Unit from this asset’s rule.' : 'Enter the unit you observed.';
      priority.textContent = measuredUnit && options.measured ? options.measured.words : OWN_PRIORITY;
      previous.textContent = reading ? `Last recorded: ${reading.value} ${reading.unit} · ${observationTime(reading.as_of)}` : fresh ? 'Add the value you observed.' : 'No reading recorded yet. Enter the actual value.';
    } else if (state) {
      const condition = fresh ? null : asset.observations[selected]; state.value = draft?.state ?? '';
      previous.textContent = condition ? `Last recorded: ${condition.active ? 'Present' : 'Clear'} · ${condition.certainty === 'conditional' ? 'possible' : 'confirmed'} · ${observationTime(condition.as_of)}`
        : fresh ? 'Choose the condition you observed.' : 'No condition recorded yet. Unknown is not clear.';
    }
    at.value = draft?.at ?? capturedText; showTime();
  };
  picker.addEventListener('change', () => {
    drafts.set(selected, { value: value?.value ?? '', unit: unit?.value ?? '', state: state?.value ?? '', at: at.value });
    selected = picker.value; update();
  });
  update();
  return { selection, picker, entry, time, at, previous, priority, value, state, unit, name, instant, offsets,
    field: chosenField,
    read(): AssetPatch {
    const fresh = picker.value === NEW_FIELD; const key = chosenField();
    if (!/^[a-z][a-z0-9_]{0,63}$/u.test(key) || ['constructor', 'prototype', '__proto__'].includes(key)) yoursFieldError(fresh ? name : picker, `Use another short name in Latin letters, such as ${example}.`);
    if (fresh && Object.hasOwn(map, key)) yoursFieldError(name, options.newOrUnknownOnly && map[key] !== null
      ? 'That reading already has a value. Use Update reading to record another observation.' : 'That field already exists. Choose it from the list.');
    if (!fresh && !Object.hasOwn(map, key)) yoursFieldError(picker, 'Choose an existing field or add a new one.');
    const asOf = instant();
    if (asOf === undefined && !offsets.hidden) yoursFieldError(offsets.querySelector('input')!, 'Choose which occurrence of this time you observed.');
    if (asOf === undefined || asOf < 0) yoursFieldError(at, 'Enter a valid observation time in this device’s time zone.');
    if (asOf > Date.now()) yoursFieldError(at, 'Choose an observation time that has already happened.');
    let patch: AssetPatch;
    if (value && unit) {
      if (!value.value.trim() || !Number.isFinite(Number(value.value))) yoursFieldError(value, 'Enter the actual reading; unknown is not zero.');
      if (!unit.value.trim()) yoursFieldError(unit, 'Enter the reading’s unit.');
      if (!fresh && ruleUnits(key).length > 1) yoursFieldError(picker, 'Rules for this reading use different units. Edit those rules first.');
      patch = { readings: { [key]: { value: Number(value.value), unit: unit.readOnly ? unit.value : unit.value.trim(), as_of: asOf, evidence: [] } } };
    } else {
      if (!state || !['present', 'possible', 'clear'].includes(state.value)) yoursFieldError(state ?? picker, 'Choose what you observed. Unknown is not clear.');
      patch = { observations: { [key]: { active: state.value !== 'clear', certainty: state.value === 'possible' ? 'conditional' : 'confirmed',
        as_of: asOf, evidence: [], source: 'owner' } } };
    }
    validateAsset({ ...asset, readings: { ...asset.readings, ...patch.readings }, observations: { ...asset.observations, ...patch.observations } });
    return patch;
  } };
};
