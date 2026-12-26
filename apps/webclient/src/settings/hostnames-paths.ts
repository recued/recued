/** D-426 § 6 — Programs at a path, under the address Reception hands out. */
import {
  RECEPTION_PROGRAM_LIMIT, receptionProgramWordError,
  type ReceptionProgram, type ReceptionProgramListResult,
  type ReceptionProgramRemoveInput, type ReceptionProgramRemoveResult,
  type ReceptionProgramSetInput, type ReceptionProgramSetResult,
} from '@recued/contracts';
import { renderActionLabel, type IconName } from '@recued/ui-shared';
import { classifyRpcError, humanizeRpcError, serverLacksMethod } from '../shell/rpc-error-copy.js';
import {
  INVALID_PROGRAM_PORT, PROGRAM_PORT_HINT, PROGRAM_PORT_LABEL, RECUED_PROGRAM_PORT, programPort, publicPortProblem,
} from './program-port.js';

export interface ReceptionProgramCallers {
  list(): Promise<ReceptionProgramListResult>;
  set(input: ReceptionProgramSetInput): Promise<ReceptionProgramSetResult>;
  remove(input: ReceptionProgramRemoveInput): Promise<ReceptionProgramRemoveResult>;
}

interface Options {
  doc: Document;
  id: string;
  callers: ReceptionProgramCallers;
  exposureLink?: () => HTMLAnchorElement;
  confirmDiscard(prompt: string): boolean;
}

const messages = {
  word_invalid: 'Use small letters, digits and hyphens, up to 40, and begin with a letter.',
  word_is_receptions: 'Reception uses this word itself. Choose another one.',
  duplicate: 'There is a path with this word already. Change that one, or choose another word.',
  too_many: `${RECEPTION_PROGRAM_LIMIT} paths are the most. Remove one first.`,
  port_is_recueds: RECUED_PROGRAM_PORT,
  invalid_port: INVALID_PROGRAM_PORT,
  changed: 'This path has changed. Check the list and open it again.',
};

type Issue = keyof typeof messages;
type Action = { kind: 'add' } | { kind: 'change' | 'remove'; row: ReceptionProgram };

/** The button that sends the form: its icon, what it says, and what it says while it waits. */
const SEND: Record<Action['kind'], readonly [IconName, string, string]> = {
  add: ['save', 'Add path', 'Adding...'],
  change: ['save', 'Save changes', 'Saving...'],
  remove: ['delete', 'Confirm remove', 'Removing...'],
};

const addressBase = (address: string | null): string => {
  if (!address) return '';
  try {
    const url = new URL(address);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return '';
    return url.origin + url.pathname.replace(/\/+$/, '');
  } catch {
    return '';
  }
};

const elements = (doc: Document) => {
  const el = <K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text = '') => {
    const node = doc.createElement(tag);
    node.className = className;
    node.textContent = text;
    return node;
  };
  const button = (label: string, icon: IconName, variant: 'primary' | 'secondary' | 'danger') => {
    const btn = el('button', `rx-btn rx-btn-${variant} rx-btn-sm`);
    btn.type = 'button';
    btn.innerHTML = renderActionLabel(icon, label);
    return btn;
  };
  return { el, button };
};

const makeField = (doc: Document, id: string, name: 'word' | 'port', value: string) => {
  const { el } = elements(doc);
  const label = el('label');
  const caption = name === 'word' ? 'Word' : PROGRAM_PORT_LABEL;
  const title = el('span', 'hostnames-field-label', caption);
  const control = el('span', 'hostnames-path-input');
  const input = el('input', 'hostnames-input hostnames-mono');
  input.type = 'text';
  input.value = value;
  input.setAttribute('data-recued-hostnames-path-field', name);
  input.setAttribute('aria-label', caption);
  input.setAttribute('autocapitalize', 'none');
  input.setAttribute('spellcheck', 'false');
  input.setAttribute('autocomplete', 'off');
  if (name === 'port') input.setAttribute('inputmode', 'numeric');
  const prefix = el('span', 'hostnames-mono');
  if (name === 'word') control.appendChild(prefix);
  control.appendChild(input);
  label.appendChild(title);
  label.appendChild(control);
  const error = el('span', 'hostnames-address-problem');
  error.setAttribute('id', `${id}-path-${name}`);
  error.setAttribute('role', 'alert');
  label.appendChild(error);
  const clear = () => {
    error.textContent = '';
    input.removeAttribute('aria-invalid');
    input.removeAttribute('aria-describedby');
  };
  input.addEventListener('input', clear);
  const refuse = (message: string) => {
    error.textContent = message;
    input.setAttribute('aria-invalid', 'true');
    input.setAttribute('aria-describedby', `${id}-path-${name}`);
  };
  return { label, input, prefix, clear, refuse };
};

const makeEditor = ({ doc, id }: Options, action: Action) => {
  const { el, button } = elements(doc);
  const form = el('form', 'hostnames-form');
  form.setAttribute('data-recued-hostnames-path-form', action.kind);
  const title = el('h5', 'hostnames-form-title');
  form.appendChild(title);
  const word = action.kind === 'add' ? makeField(doc, id, 'word', '') : null;
  const initial = action.kind === 'change' ? String(action.row.port) : '';
  const port = action.kind === 'remove' ? null : makeField(doc, id, 'port', initial);
  const fields = el('div', 'hostnames-form-grid');
  if (word) fields.appendChild(word.label);
  if (port) {
    fields.appendChild(port.label);
    form.appendChild(fields);
    form.appendChild(el('p', 'hostnames-muted', PROGRAM_PORT_HINT));
    form.appendChild(el('p', '', 'Everyone who opens this address gets that program, and Recued asks nobody to sign in there. '
      + 'If the program lets people on its own computer in without a password, it lets everyone in.'));
    form.appendChild(el('p', '', "Its page is fenced off. It sees nothing of Recued in a visitor's browser, and it cannot remember who somebody is. "
      + 'A program people sign in to needs a name of its own.'));
  } else {
    form.appendChild(el('p', '', 'Visitors who have this address will no longer get the program.'));
  }
  const cancel = button('Cancel', 'close', 'secondary');
  cancel.setAttribute('data-recued-hostnames-path-cancel', '');
  const [icon, label] = SEND[action.kind];
  const save = button(label, icon, action.kind === 'remove' ? 'danger' : 'primary');
  save.type = 'submit';
  const actions = el('div', 'hostnames-actions');
  actions.appendChild(cancel);
  actions.appendChild(save);
  form.appendChild(actions);
  const dirty = () => Boolean(word?.input.value) || (port !== null && port.input.value !== initial);
  return { action, form, title, word, port, save, cancel, dirty };
};

type Editor = ReturnType<typeof makeEditor>;

const showIssue = (editor: Editor, issue: Issue, focus: boolean): void => {
  const field = issue === 'invalid_port' || issue === 'port_is_recueds' ? editor.port : editor.word ?? editor.port;
  field?.refuse(messages[issue]);
  if (focus) field?.input.focus();
};

const updateEditor = (editor: Editor, prefix: string): void => {
  const { action, title, word } = editor;
  if (word) {
    word.prefix.textContent = prefix;
    word.input.setAttribute('aria-description', `After ${prefix}`);
  }
  if (action.kind === 'add') title.textContent = 'Add a path';
  if (action.kind === 'change') title.textContent = `Change the port for ${prefix}${action.row.word}`;
  if (action.kind === 'remove') title.textContent = `Remove ${prefix}${action.row.word}?`;
};

export const mountHostnamePaths = (opts: Options) => {
  const { doc, callers } = opts;
  const { el, button } = elements(doc);
  const host = el('div');
  host.hidden = true;
  const section = el('section', 'hostnames-addresses');
  const introduction = el('p');
  const warning = el('p', 'hostnames-path-warning');
  warning.setAttribute('role', 'status');
  const rows = el('div', 'hostnames-path-list');
  const problem = el('div', 'hostnames-error');
  problem.setAttribute('role', 'alert');
  const add = button('Add a path', 'add', 'primary');
  add.setAttribute('data-recued-hostnames-path-add', '');
  section.appendChild(el('h4', 'hostnames-local-urls-title', 'Programs at a path'));
  section.appendChild(introduction);
  section.appendChild(warning);
  section.appendChild(rows);
  section.appendChild(problem);
  section.appendChild(add);

  let data: ReceptionProgramListResult | null = null;
  let base = '';
  let editor: Editor | null = null;
  let generation = 0;
  let busy = false;
  let disposed = false;
  let refreshAfterWrite = false;
  let listError = '';
  let actionError = '';
  const controls = new Map<string, HTMLElement>();
  const prefix = () => base.replace(/^https?:\/\//, '') + '/reception/';
  const hasDraft = () => !disposed && editor?.dirty() === true;
  const mayDiscard = () => !hasDraft() || opts.confirmDiscard('Discard the unsaved path changes?');
  const inside = (node: HTMLElement) => node.contains?.(doc.activeElement) ?? false;

  const showWarning = (snapshot: ReceptionProgramListResult): void => {
    warning.innerHTML = '';
    if (editor?.action.kind !== 'add' && !snapshot.programs.some(row => row.enabled)) return;
    if (!snapshot.reception_public) {
      warning.appendChild(doc.createTextNode('Nobody can reach these yet: Reception is not open to the internet. You can open it under '));
      const link = opts.exposureLink?.();
      if (link) link.className = 'hostnames-path-link';
      warning.appendChild(link ?? doc.createTextNode('Exposure'));
      warning.appendChild(doc.createTextNode('.'));
    } else if (!snapshot.public_port.listening) {
      warning.textContent = `Nobody can reach these yet: ${publicPortProblem(snapshot.public_port)}`;
    }
  };

  const makeAddress = (row: ReceptionProgram, open: boolean): HTMLElement => {
    const path = `/reception/${row.word}/`;
    const text = base + path;
    if (!base || !open || !row.enabled) return el('span', 'hostnames-mono', text);
    const link = el('a', 'hostnames-mono hostnames-path-link', text);
    link.setAttribute('href', text);
    link.setAttribute('target', '_blank');
    link.setAttribute('rel', 'noopener noreferrer');
    controls.set('link:' + row.word, link);
    return link;
  };

  const makeRow = (row: ReceptionProgram, open: boolean): HTMLElement => {
    const item = el('div', 'hostnames-path');
    item.setAttribute('data-recued-hostnames-path', row.word);
    const details = el('div');
    details.appendChild(makeAddress(row, open));
    details.appendChild(el('div', 'hostnames-muted', `The program on port ${row.port}`));
    item.appendChild(details);
    const actions = el('div', 'hostnames-actions');
    actions.setAttribute('role', 'group');
    actions.setAttribute('aria-label', prefix() + row.word);
    const bind = (name: string, btn: HTMLButtonElement, run: () => void) => {
      const key = name + ':' + row.word;
      controls.set(key, btn);
      btn.setAttribute('data-recued-hostnames-path-' + name, row.word);
      btn.addEventListener('click', () => {
        if (!disposed && !busy && controls.get(key) === btn) run();
      });
      actions.appendChild(btn);
    };
    const toggle = el('button', 'hostnames-path-switch', row.enabled ? 'On' : 'Off');
    toggle.type = 'button';
    toggle.setAttribute('role', 'switch');
    toggle.setAttribute('aria-label', `Open the path ${row.word}`);
    toggle.setAttribute('aria-checked', String(row.enabled));
    bind('switch', toggle, () => { void togglePath(row, toggle); });
    bind('change', button('Change', 'rename', 'secondary'), () => edit({ kind: 'change', row }));
    bind('remove', button('Remove', 'delete', 'danger'), () => edit({ kind: 'remove', row }));
    item.appendChild(actions);
    return item;
  };

  const render = (): void => {
    if (disposed || (!data && !listError)) return;
    if (host.hidden) {
      host.hidden = false;
      section.setAttribute('data-recued-hostnames-paths', '');
      host.appendChild(section);
    }
    introduction.textContent = 'A program on the computer Recued runs on can have a page at your address, such as '
      + `${prefix()}shop. Recued keeps the rest of the address.`
      + (base ? '' : ' You need a public name first. Choose one for Reception links under Addresses you hand out.');
    problem.innerHTML = '';
    problem.hidden = !(listError || actionError);
    if (!problem.hidden) problem.appendChild(doc.createTextNode(listError || actionError));
    if (listError) {
      const retry = button('Retry', 'refresh', 'secondary');
      retry.addEventListener('click', () => { void refresh(); });
      problem.appendChild(retry);
    }
    add.hidden = !data || editor?.action.kind === 'add';
    if (!data) return;
    if (editor) updateEditor(editor, prefix());
    showWarning(data);
    const focused = [...controls].find(([, node]) => node === doc.activeElement)?.[0];
    controls.clear();
    rows.innerHTML = '';
    const open = data.reception_public && data.public_port.listening && !listError;
    const sorted = [...data.programs].sort((a, b) => a.word.localeCompare(b.word));
    for (const row of sorted) rows.appendChild(makeRow(row, open));
    if (focused) (controls.get(focused) ?? add).focus({ preventScroll: true });
  };

  const refresh = async (): Promise<void> => {
    if (disposed) return;
    if (busy) {
      refreshAfterWrite = true;
      return;
    }
    const ticket = ++generation;
    try {
      const snapshot = await callers.list();
      if (disposed || ticket !== generation) return;
      data = snapshot;
      listError = '';
    } catch (err) {
      if (disposed || ticket !== generation || (!data && serverLacksMethod(err))) return;
      listError = humanizeRpcError(err);
    }
    render();
  };

  const setBusy = (value: boolean, saving?: Editor): void => {
    busy = value;
    if (value) ++generation;
    if (disposed) return;
    section.setAttribute('aria-busy', String(value));
    if (editor?.word) editor.word.input.readOnly = value;
    if (editor?.port) editor.port.input.readOnly = value;
    if (saving && saving === editor) {
      const [icon, label, pending] = SEND[saving.action.kind];
      saving.save.innerHTML = renderActionLabel(icon, value ? pending : label);
      saving.save.setAttribute('aria-disabled', String(value));
    }
    if (!value && refreshAfterWrite) {
      refreshAfterWrite = false;
      void refresh();
    }
  };

  // Set is an upsert. A new word might be taken since the form opened.
  // A stale port change or switch could even recreate a removed path.
  const save = async (input: ReceptionProgramSetInput, original?: ReceptionProgram): Promise<Issue | null> => {
    const latest = await callers.list();
    if (disposed) return null;
    data = latest;
    listError = '';
    const before = latest.programs.find(row => row.word === input.word);
    if (!original) {
      if (before) return 'duplicate';
      if (latest.programs.length >= RECEPTION_PROGRAM_LIMIT) return 'too_many';
    } else if (!before || before.created_at !== original.created_at || before.port !== original.port
      || (input.enabled !== undefined && before.enabled !== original.enabled)) {
      return 'changed';
    }
    const { program, reception_public, public_port } = await callers.set(input);
    const others = latest.programs.filter(row => row.word !== program.word);
    data = { programs: [...others, program], reception_public, public_port };
    return null;
  };

  const togglePath = async (row: ReceptionProgram, toggle: HTMLElement): Promise<void> => {
    setBusy(true);
    toggle.setAttribute('aria-busy', 'true');
    actionError = '';
    try {
      const issue = await save({ word: row.word, port: row.port, enabled: !row.enabled }, row);
      if (issue) actionError = messages[issue];
    } catch (err) {
      const { code, copy } = classifyRpcError(err);
      actionError = code && Object.hasOwn(messages, code) ? messages[code as Issue] : copy;
    } finally {
      setBusy(false);
      render();
    }
  };

  const close = (current: Editor, focus: boolean): void => {
    current.form.remove();
    editor = null;
    actionError = '';
    render();
    if (!focus || disposed) return;
    const action = current.action;
    const key = action.kind === 'add' ? '' : action.kind + ':' + action.row.word;
    (controls.get(key) ?? add).focus();
  };

  const submit = async (current: Editor): Promise<void> => {
    if (disposed || busy || editor !== current) return;
    const { action, form, word, port } = current;
    word?.clear();
    port?.clear();
    const name = action.kind === 'add' ? word!.input.value : action.row.word;
    const invalid = word && receptionProgramWordError(name);
    if (invalid) return showIssue(current, invalid, true);
    const number = port && programPort(port.input.value);
    if (port && number === null) return showIssue(current, 'invalid_port', true);
    actionError = '';
    setBusy(true, current);
    try {
      if (action.kind === 'remove') {
        await callers.remove({ word: name });
        data = { ...data!, programs: data!.programs.filter(row => row.word !== name) };
      } else {
        const original = action.kind === 'change' ? action.row : undefined;
        const issue = await save({ word: name, port: number! }, original);
        if (issue) return showIssue(current, issue, inside(form));
      }
      if (!disposed) close(current, inside(form));
    } catch (err) {
      if (disposed) return;
      const { code, copy } = classifyRpcError(err);
      if (port && code && Object.hasOwn(messages, code)) showIssue(current, code as Issue, inside(form));
      else actionError = copy;
    } finally {
      setBusy(false, current);
      if (editor === current) render();
    }
  };

  const edit = (action: Action): void => {
    if (disposed || busy || !mayDiscard()) return;
    editor?.form.remove();
    const current = makeEditor(opts, action);
    editor = current;
    actionError = '';
    current.cancel.addEventListener('click', () => {
      if (!disposed && !busy && current === editor && mayDiscard()) close(current, true);
    });
    current.form.addEventListener('submit', event => {
      event.preventDefault();
      void submit(current);
    });
    section.appendChild(current.form);
    render();
    (current.word?.input ?? current.port?.input ?? current.cancel).focus();
  };
  add.addEventListener('click', () => edit({ kind: 'add' }));

  return {
    host, refresh, hasDraft,
    busy: () => busy,
    setAddress(address: string | null) {
      const next = addressBase(address);
      if (base === next) return;
      base = next;
      render();
    },
    dispose() { disposed = true; },
  };
};
