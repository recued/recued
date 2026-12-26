import type { SellerOverview, SellerSettingsUpdateRequest, SellerSettingsUpdateResponse } from '@recued/contracts';
import { classifyRpcError } from '../shell/rpc-error-copy.js';

const fields = ['default_grace_hours', 'sender_mail_instance_id', 'status_policy_json', 'email_policy_json'] as const;
type Key = typeof fields[number];
type Settings = SellerOverview['settings'];
type Control = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;
type Edit = { raw: string; before: Settings[Key] };
export type DefaultsDraft = { edits: Map<Key, Edit>; advanced: boolean };

const labels: Record<Key, string> = {
  default_grace_hours: 'Grace period',
  sender_mail_instance_id: 'Email sender',
  status_policy_json: 'Status policy',
  email_policy_json: 'Email policy',
};

const isPolicy = (key: Key): boolean => key === 'status_policy_json' || key === 'email_policy_json';
const format = (value: Settings[Key]): string =>
  value === null ? 'No sender' : typeof value === 'number' ? `${value} h`
    : typeof value === 'string' ? value : JSON.stringify(value, null, 2);

// Object key order and whitespace are not policy changes. Array order matters.
function equal(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b)) return false;
  return Object.keys(a).length === Object.keys(b).length && Object.entries(a).every(([key, value]) =>
    Object.prototype.hasOwnProperty.call(b, key) && equal(value, (b as Record<string, unknown>)[key]));
}

function parse(key: Key, raw: string): Settings[Key] {
  if (key === 'sender_mail_instance_id') return raw.trim() || null;
  if (key === 'default_grace_hours') {
    const hours = Number(raw);
    if (!raw.trim() || !Number.isSafeInteger(hours) || hours < 0) {
      throw new Error('Enter a whole number of hours, 0 or more.');
    }
    return hours;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw.trim() || '{}');
  } catch {
    throw new Error(`${labels[key]} has to be JSON that Recued can read.`);
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error(`${labels[key]} has to be a JSON object.`);
  }
  return parsed as Record<string, unknown>;
}

interface EditorOptions {
  doc: Document;
  overview: SellerOverview;
  draft: DefaultsDraft | null;
  controls: Record<Key, Control>;
  advanced: HTMLDetailsElement;
  refresh: HTMLButtonElement;
  save: HTMLButtonElement;
  status: HTMLElement;
  summary: HTMLElement;
  choices: HTMLElement;
  mailboxes: readonly { slug: string }[] | null;
  read: () => Promise<SellerOverview>;
  write: (request: SellerSettingsUpdateRequest) => Promise<SellerSettingsUpdateResponse>;
  render: (overview: SellerOverview, draft: DefaultsDraft | null, message: string) => void;
}

export function bindDefaultsEditor(opts: EditorOptions) {
  const { doc, overview, controls, advanced, save, refresh, choices, status, summary } = opts;
  const saved = overview.settings;
  const conflicts = new Map<Key, Edit>();
  let active = true;
  let pending = false;
  let needsRead = false;

  function differs(key: Key): boolean {
    try { return !equal(parse(key, controls[key].value), saved[key]); }
    catch { return true; } // Preserve incomplete input, including invalid JSON.
  }

  function draft(): DefaultsDraft | null {
    const edits = new Map<Key, Edit>();
    for (const key of fields) {
      if (differs(key)) edits.set(key, conflicts.get(key) ?? { raw: controls[key].value, before: saved[key] });
    }
    return edits.size ? { edits, advanced: advanced.open } : null;
  }

  function message(text: string, error = false): void {
    status.textContent = text;
    status.setAttribute('role', error ? 'alert' : 'status');
    status.setAttribute('data-kind', error ? 'error' : 'info');
  }

  function describe(key: Key): string {
    if (isPolicy(key)) return `${labels[key]} edited`;
    const raw = controls[key].value;
    const next = key === 'sender_mail_instance_id' ? raw || 'No sender' : raw ? `${raw} h` : 'Enter hours';
    return `${labels[key]} · ${format(saved[key])} → ${next}`;
  }

  function sync(): void {
    const changed = fields.filter(key => !conflicts.has(key) && differs(key));
    const clearing = changed.includes('sender_mail_instance_id') && !controls.sender_mail_instance_id.value;
    // A blur-time change between pointerdown and pointerup can cancel a
    // WebKit click if it replaces the text node under the pointer.
    const label = clearing ? 'Save without sender' : 'Save settings';
    if (save.textContent !== label) save.textContent = label;
    save.disabled = pending || needsRead || conflicts.size > 0 || !changed.length;
    refresh.disabled = pending;
    for (const key of fields) controls[key].disabled = pending || conflicts.has(key);
    const description = changed.map(describe).join('  ·  ')
      + (clearing ? '. Saving stops customer claim emails until you choose a sender.' : '');
    if (summary.textContent !== description) summary.textContent = description;
  }

  function showConflicts(): void {
    while (choices.firstChild) choices.removeChild(choices.firstChild);
    for (const [key, edit] of conflicts) {
      const card = doc.createElement('section');
      const title = doc.createElement('strong');
      title.textContent = `${labels[key]} changed elsewhere`;
      card.appendChild(title);
      const yours = key === 'default_grace_hours'
        ? (edit.raw ? `${edit.raw} h` : 'Empty')
        : edit.raw || (isPolicy(key) ? '{}' : 'No sender');
      for (const [label, value] of [['Saved now', format(saved[key])], ['Your edit', yours]]) {
        const line = doc.createElement('div');
        line.textContent = `${label} · ${value}`;
        card.appendChild(line);
      }
      for (const useSaved of [true, false]) {
        const button = doc.createElement('button');
        button.type = 'button';
        button.textContent = useSaved ? 'Use saved value' : 'Keep my edit';
        button.setAttribute('aria-label', `${button.textContent} for ${labels[key].toLowerCase()}`);
        button.addEventListener('click', () => {
          if (!active || pending || conflicts.get(key) !== edit) return;
          if (useSaved) controls[key].value = isPolicy(key) ? format(saved[key]) : String(saved[key] ?? '');
          conflicts.delete(key);
          showConflicts();
          message('');
          sync();
          controls[key].focus?.();
        });
        card.appendChild(button);
      }
      choices.appendChild(card);
    }
  }

  function requireRead(text: string): void {
    needsRead = true;
    message(text, true);
    refresh.textContent = 'Refresh defaults';
  }

  async function submit(): Promise<void> {
    if (!active || pending || needsRead || conflicts.size) return;
    const current = draft();
    const sender = controls.sender_mail_instance_id.value;
    const available = opts.mailboxes?.some(item => item.slug === sender);
    if (sender && (available === false || (available === undefined && sender !== saved.sender_mail_instance_id))) {
      message(available === false ? 'That mailbox cannot send. Pick an account that can, or No sender.'
        : 'Recued cannot see your mailboxes right now. Keep the one you saved, or choose No sender.', true);
      controls.sender_mail_instance_id.focus?.();
      return;
    }
    if (!current) return;
    const changes: Partial<Record<Key, Settings[Key]>> = {};
    const expected: Partial<Record<Key, Settings[Key]>> = {};
    for (const [key, edit] of current.edits) {
      try {
        changes[key] = parse(key, edit.raw);
        expected[key] = edit.before;
      } catch (err) {
        if (isPolicy(key)) advanced.open = true;
        message((err as Error).message, true);
        controls[key].setAttribute('aria-invalid', 'true');
        controls[key].focus?.();
        return;
      }
    }

    pending = true;
    sync();
    message('Saving settings.');
    try {
      // On older servers compare immediately before writing. Only the new
      // transactional check can also catch a change after this read.
      if (!overview.supports_settings_compare) {
        const latest = await opts.read();
        if (!active) return;
        if ([...current.edits.keys()].some(key => !equal(latest.settings[key], expected[key]))) {
          opts.render(latest, current, 'Review the latest saved settings.');
          return;
        }
      }
      const request = changes as SellerSettingsUpdateRequest;
      const response = await opts.write(overview.supports_settings_compare
        ? { ...request, expected: expected as SellerSettingsUpdateRequest['expected'] } : request);
      if (!active) return;
      if (!response?.settings || !response.overview?.settings
        || response.settings.updated_at !== response.overview.settings.updated_at
        || !fields.every(key => response.settings[key] !== undefined && equal(response.settings[key], response.overview.settings[key]))
        || ![...current.edits.keys()].every(key => equal(changes[key], response.settings[key]))) {
        requireRead('The reply did not confirm your changes. Refresh to check the saved settings.');
        return;
      }
      opts.render(response.overview, null, 'Settings saved.');
    } catch (err) {
      if (!active) return;
      const { code, copy } = classifyRpcError(err);
      if (code === 'conflict') {
        requireRead('These settings changed elsewhere. Refresh to compare with your edits.');
      } else if (code === 'bad_request' || code === 'forbidden' || code === 'unknown_method') {
        message(copy, true);
      } else {
        requireRead('The save could not be confirmed. Refresh to check what was saved before trying again.');
      }
    } finally {
      pending = false;
      if (active) sync();
    }
  }

  if (opts.draft) {
    advanced.open = opts.draft.advanced;
    for (const [key, edit] of opts.draft.edits) {
      const field = controls[key];
      field.value = edit.raw;
      // Losing a mailbox during Refresh must never turn a pending choice into a clear.
      if (key === 'sender_mail_instance_id' && edit.raw && field.value !== edit.raw) {
        const option = doc.createElement('option');
        option.value = edit.raw;
        option.textContent = opts.mailboxes ? `${edit.raw} (unavailable)` : `${edit.raw} (not verified)`;
        option.disabled = true;
        field.appendChild(option);
        field.value = edit.raw;
      }
      if (differs(key) && !equal(saved[key], edit.before)) {
        conflicts.set(key, edit);
        if (isPolicy(key)) advanced.open = true;
      }
    }
  }
  for (const key of fields) {
    const field = controls[key];
    const change = (): void => {
      if (!active || pending) return;
      field.removeAttribute('aria-invalid');
      if (!needsRead) message('');
      sync();
    };
    field.addEventListener('input', change);
    field.addEventListener('change', change);
  }
  showConflicts();
  sync();
  save.addEventListener('click', () => { void submit(); });
  return { draft, get pending() { return pending; }, detach: () => { active = false; } };
}
