import { formatClientDateTime } from '@recued/ui-shared';
import type { ContactRecord, YoursCommand, YoursCommandResult, YoursReadRequest, YoursSnapshot } from '@recued/contracts';
import { classifyRpcError } from '../shell/rpc-error-copy.js';
import { lastTimeClassName, lastTimeStateText } from './last-time-words.js';
import { yoursActions, yoursChoice, yoursDisclosure, yoursInput, yoursNode as node } from './yours-view.js';

export interface MemorySettingsState {
  adding: boolean;
  enter?: boolean;
  drafts: Map<string, string>;
}
interface Options {
  state: MemorySettingsState;
  contacts: ContactRecord[];
  read(input: YoursReadRequest): Promise<YoursSnapshot>;
  change(input: YoursCommand): Promise<YoursCommandResult>;
  write(action: () => Promise<YoursCommandResult | undefined>, focus: { key: string; asset_id: string }): Promise<void>;
  dirty(value: boolean): void;
  button(parent: HTMLElement, title: string, action: () => void | Promise<void>, key?: string): HTMLButtonElement;
}

type Place = NonNullable<YoursSnapshot['memory_places']>[number];
type Exclusion = YoursSnapshot['suppressions'][number];
const normal = (name: string) => name.normalize('NFKC').trim().replace(/\s+/gu, ' ').toLocaleLowerCase('en');
const byName = (snapshot: YoursSnapshot, name: string) => snapshot.memory_places?.find(place =>
  [place.name, ...place.aliases].some(alias => normal(alias) === normal(name)));
const byKey = (snapshot: YoursSnapshot, key: string) => key.startsWith('label:')
  ? byName(snapshot, key.slice(6)) : snapshot.memory_places?.find(place => place.key === key);
const aliases = (place?: Place) => place?.aliases.length ? `Also known as ${place.aliases.join(', ')}` : '';
const percent = (value: number) => value.toLocaleString(undefined, { style: 'percent', maximumFractionDigits: 3 });
const rowKey = (id: string) => `memory-row-${id}`;
const editorKeys = ['exclude-kind', 'exclude-person', 'exclude-place', 'exclude-from', 'exclude-to'];

export function renderMemorySettings(parent: HTMLElement, snapshot: YoursSnapshot, options: Options) {
  const { contacts, state, button } = options;
  const doc = parent.ownerDocument;
  const root = node(parent, 'section', 'yours-memory');
  const active = snapshot.suppressions.filter(row => !row.of);
  const on = snapshot.settings.last_time === 'on';
  const rates = snapshot.recall_rates ?? [];
  const remember = (field: HTMLInputElement | HTMLSelectElement, initial: string) => {
    if (field.value === initial) state.drafts.delete(field.name);
    else state.drafts.set(field.name, field.value);
    options.dirty(state.drafts.size > 0);
  };
  const field = (host: HTMLElement, title: string, key: string, type = 'text') => {
    const input = yoursInput(host, title, key, state.drafts.get(key) ?? '', () => remember(input, ''), type);
    return input;
  };
  const clear = (keys: string[]) => {
    for (const key of keys) state.drafts.delete(key);
    options.dirty(state.drafts.size > 0);
  };
  const heading = (host: HTMLElement, title: string, key: string) => {
    const target = node(host, 'h4', '', title);
    target.tabIndex = -1; target.dataset.yoursFocus = key;
    return target;
  };
  const feedback = (host: HTMLElement) => {
    const alert = node(host, 'p', 'memory-error');
    alert.setAttribute('role', 'alert'); alert.tabIndex = -1;
    const reset = () => {
      alert.textContent = '';
      host.querySelector('[aria-invalid]')?.removeAttribute('aria-invalid');
    };
    host.addEventListener('input', reset);
    host.addEventListener('reset', reset);
    return (text: string, target: HTMLElement = alert) => {
      reset(); alert.textContent = text;
      if (target !== alert) target.setAttribute('aria-invalid', 'true');
      // During a request the controller temporarily disables all fields.
      if (target.matches(':disabled')) alert.focus(); else target.focus();
    };
  };

  // A lost reply may follow a committed write. Check the requested state before
  // offering another attempt. Forgetting evidence is never inferred or replayed.
  const save = (input: YoursCommand, report: (text: string) => void, focus: string, keys: string[],
    verify?: (current: YoursSnapshot) => YoursCommandResult | undefined) => {
    const target = { key: focus, asset_id: '' };
    return options.write(async () => {
      let result: YoursCommandResult | undefined;
      try { result = await options.change(input); }
      catch (cause) {
        const error = classifyRpcError(cause);
        if (['bad_request', 'forbidden', 'unauthorized', 'unknown_method'].includes(error.code ?? '')) {
          report(error.copy); return;
        }
        if (!verify) { report('Could not confirm the reset. Refresh and check the retained evidence before trying again.'); return; }
        try { result = verify(await options.read({ include_memory_places: true, mark_shown: false })); }
        catch { report('Could not check whether the change was saved. Refresh to check again. Your entries are kept here.'); return; }
        if (!result) { report('The change is missing from your saved settings. Check your entries and try again.'); return; }
      }
      clear(keys);
      if (keys === editorKeys) {
        state.adding = false;
        if (result.id) target.key = rowKey(result.id);
      }
      if (input.action === 'place.save' && result.id) target.key = `place-${result.id}`;
      return result;
    }, target);
  };

  const overview = node(root, 'section', 'memory-overview');
  const status = node(overview, 'div', '');
  node(status, 'h3', '', 'Last time');
  node(status, 'p', '', snapshot.settings.last_time === 'unasked'
    ? 'Off until you allow it. Recued measures relevance privately.'
    : lastTimeStateText({ last_time: snapshot.settings.last_time, asked: false, classes: rates }));
  const choice = on ? 'off' : 'on';
  button(overview, on ? 'Turn last time off' : 'Allow last time', () =>
    save({ action: 'settings.update', last_time: choice }, switchError, 'memory-switch', [], current =>
      current.settings.last_time === choice ? { message: `Last time is ${choice}.` } : undefined), 'memory-switch');
  const switchError = feedback(status);

  const layout = node(root, 'div', 'memory-layout');
  const intro = node(layout, 'header', 'memory-intro');
  const title = node(intro, 'div', 'memory-line');
  node(title, 'h3', '', 'Memory exclusions');
  const launch = button(title, 'Add exclusion', () => showEditor(true), 'memory-add');
  launch.classList.add('yours-primary');
  node(intro, 'p', '', 'Excluded memories stay in your records. They stay out of suggestions even when Last time is on.');

  const editor = node(layout, 'form', 'memory-panel memory-editor');
  editor.noValidate = true;
  node(editor, 'h3', '', 'New exclusion');
  const kind = yoursChoice(editor, 'Exclude', 'exclude-kind', [['person', 'Person'], ['place', 'Place'], ['date_range', 'Date range']],
    state.drafts.get('exclude-kind') ?? 'person', () => { remember(kind, 'person'); update(); });
  const contactName = (person: ContactRecord) => person.name && contacts.some(other => other !== person && other.name === person.name)
    ? `${person.name} (${person.email})` : person.name || person.email;
  const person = yoursChoice(editor, 'Person to exclude', 'exclude-person',
    [['', 'Choose a person'], ...contacts.map(item => [item.contact_id ?? item.email, contactName(item)] as [string, string])],
    state.drafts.get('exclude-person') ?? '', () => remember(person, ''));
  const place = field(editor, 'Place to exclude', 'exclude-place'); place.maxLength = 500;
  const from = field(editor, 'Block from', 'exclude-from', 'date');
  const to = field(editor, 'Block through', 'exclude-to', 'date');
  const hint = node(editor, 'p', 'memory-hint'); hint.setAttribute('aria-live', 'polite');
  const report = feedback(editor);
  const controls = yoursActions(editor);
  const submit = node(controls, 'button', 'yours-primary', 'Save exclusion'); submit.type = 'submit';
  button(controls, 'Cancel', () => {
    clear(editorKeys); editor.reset();
    kind.value = 'person'; person.value = ''; place.value = ''; from.value = ''; to.value = '';
    update(); showEditor(false); launch.focus();
  }).classList.add('yours-quiet');
  function showEditor(open: boolean) {
    state.adding = open; editor.hidden = !open; launch.hidden = open;
    if (open) { kind.focus({ preventScroll: true }); editor.scrollIntoView({ block: 'nearest' }); }
  }
  function update() {
    for (const [input, visible] of [[person, 'person'], [place, 'place'], [from, 'date_range'], [to, 'date_range']] as const) {
      input.disabled = visible !== kind.value; input.parentElement!.hidden = input.disabled;
    }
    const known = byName(snapshot, place.value);
    const unsupported = kind.value === 'place' && !snapshot.memory_places;
    submit.disabled = unsupported;
    hint.textContent = unsupported ? 'Update your Recued server to save a place and its exclusion together.'
      : kind.value === 'date_range' ? 'Both days are included, in your local time. Any memory overlapping these dates is excluded.'
      : kind.value === 'place' ? known ? `Excludes ${known.name} and all its other names. ${aliases(known)}`
        : 'Includes earlier memories with this name.'
      : contacts.length ? 'Applies to every memory that includes this person.' : 'Add a contact first to exclude a person.';
  }
  update(); place.addEventListener('input', update);
  kind.addEventListener('change', () => editor.scrollIntoView({ block: 'nearest' }));
  editor.hidden = !state.adding; launch.hidden = state.adding;
  if (state.enter) {
    state.enter = false;
    doc.defaultView?.requestAnimationFrame(() => { if (editor.isConnected && state.adding) showEditor(true); });
  }
  editor.addEventListener('submit', event => {
    event.preventDefault();
    if (submit.disabled) return;
    const saved = (row?: Exclusion) => row && { id: row.id, message: 'Exclusion confirmed in your saved settings.' };
    if (kind.value === 'place') {
      const name = place.value.trim();
      if (!name) return report('Enter a place name.', place);
      void save({ action: 'place.exclude', name }, report, 'memory-add', editorKeys, current => {
        const match = byName(current, name);
        return match && saved(current.suppressions.find(row => row.kind === 'place' && row.value === match.key));
      });
    } else if (kind.value === 'date_range') {
      if (!from.value) return report('Choose a start date.', from);
      if (!to.value) return report('Choose an end date.', to);
      const start = Date.parse(`${from.value}T00:00`); const end = Date.parse(`${to.value}T23:59:59.999`);
      if (!(end >= start)) return report('Choose an end date on or after the start date.', to);
      void save({ action: 'suppression.save', suppression: { kind: 'date_range', from: start, to: end } }, report, 'memory-add', editorKeys,
        current => saved(current.suppressions.find(row => row.kind === 'date_range' && row.from === start && row.to === end)));
    } else {
      const value = person.value;
      if (!value) return report('Choose a person to exclude.', person);
      void save({ action: 'suppression.save', suppression: { kind: 'person', value } }, report, 'memory-add', editorKeys,
        current => saved(current.suppressions.find(row => row.kind === 'person' && row.value === value)));
    }
  });

  const list = node(layout, 'div', 'memory-list');
  const groups = [['person', 'People'], ['place', 'Places'], ['date_range', 'Date ranges'],
    ['episode', 'Hidden episodes'], ['proposal_kind', 'Suggestion categories']] as const;
  const rows = groups.flatMap(([type]) => active.filter(row => row.kind === type));
  if (!rows.length) node(list, 'p', 'memory-empty', 'No exclusions yet. Add a person, place or date range here, or hide an episode from its page.');
  for (const [type, label] of groups) {
    const items = rows.filter(row => row.kind === type);
    if (!items.length) continue;
    const group = node(list, 'section', 'memory-group');
    node(group, 'h3', '', `${label} · ${items.length}`);
    for (const item of items) {
      const key = item.value ?? '';
      const entry = node(group, 'article', 'memory-line memory-row');
      const body = node(entry, 'div', '');
      const contact = type === 'person' && contacts.find(value => (value.contact_id ?? value.email) === key);
      const known = type === 'place' ? byKey(snapshot, key) : undefined;
      const added = `Added ${formatClientDateTime(item.created_at)}`;
      const name = type === 'person' ? `Person: ${contact ? contactName(contact) : key.includes('@') ? key : 'Unavailable contact'}`
        : type === 'place' ? `Place: ${known?.name ?? (key.startsWith('label:') ? key.slice(6) : 'Unavailable place')}`
        : type === 'date_range' ? `${new Date(item.from!).toLocaleDateString()} – ${new Date(item.to!).toLocaleDateString()}`
        : type === 'episode' ? `Episode: ${item.label ?? 'Previously hidden or deleted'}`
        : `Suggestion class: ${lastTimeClassName(key.replace(/^recall:/u, ''))}`;
      heading(body, name, rowKey(item.id));
      const context = type === 'episode' ? 'Includes the evidence for this episode.'
        : type === 'date_range' ? 'Both dates included' : type === 'place' && known ? aliases(known)
        : type === 'person' && contact ? '' : type === 'proposal_kind' ? '' : added;
      if (context) node(body, 'p', '', context);
      const removeError = feedback(body);
      button(entry, 'Remove exclusion', () => {
        if (!doc.defaultView?.confirm(`Remove this exclusion?\n\n${name}${context ? '\n' + context : ''}\n\nMatching memories can appear in suggestions again.`)) return;
        const index = rows.indexOf(item);
        const next = rows[index + 1] ?? rows[index - 1];
        return save({ action: 'suppression.delete', id: item.id }, removeError,
          next ? rowKey(next.id) : state.adding ? 'exclude-kind' : 'memory-add', [],
          current => current.suppressions.some(row => row.id === item.id) ? undefined : { message: 'Exclusion removed.' });
      }, `remove-${item.id}`);
    }
  }

  const tools = node(layout, 'div', 'memory-tools');
  const names = yoursDisclosure(tools, 'Place names');
  const directory = node(names, 'div', 'memory-stack');
  node(directory, 'p', '', 'Link other names to the same place. An exclusion covers all its names, including earlier memories.');
  for (const known of snapshot.memory_places ?? []) {
    const item = node(directory, 'div', 'memory-place');
    heading(item, known.name, `place-${known.key}`);
    if (known.aliases.length) node(item, 'p', '', aliases(known));
  }
  const placeName = field(directory, 'Place name', 'place-name'); placeName.maxLength = 500;
  const other = field(directory, 'Other names (comma-separated)', 'place-aliases');
  const nameError = feedback(directory);
  button(directory, 'Save place names', () => {
    const name = placeName.value.trim();
    if (!name) return nameError('Enter a place name.', placeName);
    const values = other.value.split(',').map(value => value.trim()).filter(Boolean);
    return save({ action: 'place.save', name, aliases: values }, nameError, 'place-name', [placeName.name, other.name], current => {
      const match = byName(current, name);
      return match && values.every(alias => byName(current, alias)?.key === match.key)
        ? { id: match.key, message: `Names confirmed for ${match.name}.` } : undefined;
    });
  });

  const recall = yoursDisclosure(tools, 'Last time in your overview');
  const measures = node(recall, 'div', 'memory-stack');
  node(measures, 'p', '', 'A category needs at least five scored suggestions and a minimum rate you accept. The switch above also applies in Settings → Privacy.');
  if (!rates.length) node(measures, 'p', '', 'Nothing measured yet. Suggestions stay private while Recued measures their relevance.');
  for (const rate of rates) {
    const row = node(measures, 'article', 'memory-rate');
    const id = rate.class_id;
    const key = `rate-${id}`;
    const ready = rate.scored >= 5;
    const excluded = active.some(item => item.kind === 'proposal_kind' && (item.value === `recall:${id}` || item.value === 'recall'));
    const measured = `${rate.relevant} of ${rate.scored}`;
    heading(row, lastTimeClassName(id), `measured-${id}`);
    node(row, 'p', '', `${measured} relevant · ${percent(rate.rate)}`);
    const current = rate.minimum_rate === null ? 'No minimum set' : `Minimum ${percent(rate.minimum_rate)}${rate.minimum_rate === rate.rate ? ' (measured rate)' : ''}`;
    node(row, 'p', '', `${current} · ${!ready ? 'Needs more scores' : excluded ? 'Excluded' : rate.qualified ? on ? 'Eligible' : 'Rate met, Last time is off' : 'Ineligible'}`);
    const outcome = (meets: boolean) => excluded ? 'This category is excluded.' : !meets ? 'Below this minimum. Ineligible.'
      : on ? 'Eligible for your overview.' : 'Meets the minimum. Last time is off.';
    const exact = node(row, 'div', 'memory-exact');
    node(exact, 'p', '', ready ? `At exactly ${measured} — ${outcome(true)}` : `${5 - rate.scored} more to score before you can set a minimum.`);
    button(exact, 'Accept this rate', () => setRate(rate.rate), `exact-${id}`).disabled = !ready;
    const minimum = field(row, 'Minimum rate (%)', key, 'number');
    minimum.min = '0'; minimum.max = '100'; minimum.step = 'any'; minimum.placeholder = '0 to 100'; minimum.disabled = !ready;
    const preview = node(row, 'p', 'memory-hint'); preview.setAttribute('aria-live', 'polite');
    const valid = () => minimum.value !== '' && minimum.valueAsNumber >= 0 && minimum.valueAsNumber <= 100;
    const explain = () => {
      const custom = minimum.value !== '' || minimum.validity.badInput;
      preview.textContent = !custom ? '' : !valid() ? 'Enter a percentage from 0 to 100.'
        : `At ${minimum.value}% — ${outcome(rate.rate >= minimum.valueAsNumber / 100)}`;
    };
    minimum.addEventListener('input', explain); explain();
    const rateError = feedback(row);
    const setRate = (value: number) => save({ action: 'recall.class', class_id: id, minimum_rate: value }, rateError, `measured-${id}`, [key],
      current => current.recall_rates?.some(item => item.class_id === id && item.minimum_rate === value)
        ? { message: 'Minimum rate confirmed.' } : undefined);
    const actions = yoursActions(row);
    button(actions, 'Save minimum', () => valid() ? setRate(minimum.valueAsNumber / 100)
      : rateError('Enter a percentage from 0 to 100. Enter 0 to allow any measured rate.', minimum), `custom-${id}`).disabled = !ready;
  }

  const evidence = yoursDisclosure(tools, 'Retained evidence');
  const records = node(evidence, 'div', 'memory-stack');
  node(records, 'p', '', 'Forgetting permanently clears retained evidence, scores and open Last time offers. Your own records remain.');
  for (const receipt of snapshot.history_receipts ?? []) {
    node(records, 'p', '', `${receipt.mailbox} · ${receipt.candidates} candidates · ${new Date(receipt.at).toLocaleDateString()}`);
  }
  const forgetError = feedback(records);
  button(records, 'Forget retained memory evidence', () => {
    if (!doc.defaultView?.confirm('Permanently forget retained memory evidence, scores and open Last time offers? Your own records remain.')) return;
    return save({ action: 'history.forget', confirmed: true }, forgetError, 'memory-forget', rates.map(rate => `rate-${rate.class_id}`));
  }, 'memory-forget').classList.add('yours-danger');
}
