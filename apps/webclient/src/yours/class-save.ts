import type { AssetClassPreset, YoursCommand, YoursCommandResult, YoursReadRequest, YoursSnapshot } from '@recued/contracts';
import { classifyRpcError } from '../shell/rpc-error-copy.js';
import { classTiming } from './class-catalog.js';
import { yoursActions, yoursNode as node } from './yours-view.js';

type Submission = Extract<YoursCommand, { action: 'class.save' }>;
export interface ClassSession {
  original?: AssetClassPreset;
  source?: AssetClassPreset;
  pending?: Submission;
  rejected?: unknown;
}

const same = (a: unknown, b: unknown) => {
  const key = (value: unknown) => JSON.stringify(value, (_k, item: unknown) =>
    item && typeof item === 'object' && !Array.isArray(item)
      ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => a.localeCompare(b))) : item);
  return key(a) === key(b);
};
const content = ({ version: _v, owner_revision: _r, owner_generation: _g, ...rest }: AssetClassPreset) => rest;
const sections = [['name', 'Name'], ['audience', 'Audience'], ['retirement', 'Parent retirement'],
  ['fields', 'Fields and keywords'], ['rules', 'Rules'], ['sphere', 'Sphere'], ['travel_validity', 'Travel requirements']] as const;

// A compact comparison can combine independent edits. Treat the field definitions
// and their dependent rules as a unit when both owners touched them.
function compare(base: AssetClassPreset, draft: AssetClassPreset, saved: AssetClassPreset) {
  const merged = { ...saved };
  const local: string[] = [], remote: string[] = [];
  let conflict = false;
  for (const [field, label] of sections) {
    const mine = !same(base[field], draft[field]), theirs = !same(base[field], saved[field]);
    if (mine) { local.push(label); Object.assign(merged, { [field]: draft[field] }); }
    if (theirs) remote.push(label);
    if (mine && theirs && !same(draft[field], saved[field])) conflict = true;
  }
  if ((!same(base.fields, draft.fields) && !same(base.rules, saved.rules))
    || (!same(base.rules, draft.rules) && !same(base.fields, saved.fields))) conflict = true;
  return { merged, local, remote, conflict };
}

export function mountClassSave(form: HTMLFormElement, panel: HTMLElement, session: ClassSession, options: {
  read(request: YoursReadRequest): Promise<YoursSnapshot>;
  change(command: YoursCommand): Promise<YoursCommandResult>;
  active(): boolean;
  review(preset: AssetClassPreset, session: ClassSession): void;
  newId(): string;
  pending(active: boolean): void;
}) {
  const explain = (title: string, text: string, focus = true) => {
    panel.hidden = false; panel.replaceChildren();
    node(panel, 'h3', '', title);
    node(panel, 'p', '', text);
    if (focus) { panel.focus({ preventScroll: true }); panel.scrollIntoView({ block: 'center' }); }
  };
  const again = () => {
    if (session.pending) explain('Save unconfirmed', 'Your draft stays here. Check the saved class before trying again.', false);
  };
  const action = (host: HTMLElement, label: string, click: () => void) => {
    const button = node(host, 'button', '', label);
    button.type = 'button';
    button.addEventListener('click', () => { if (options.active() && button.isConnected) click(); });
    return button;
  };
  let retry = false;
  panel.tabIndex = -1;
  panel.setAttribute('role', 'status');
  if (session.pending) { again(); options.pending(true); }

  const save = async (draft: AssetClassPreset, create: boolean): Promise<YoursCommandResult | undefined> => {
    const initial = !session.pending;
    const request = session.pending ?? { action: 'class.save', preset: draft, create, request_id: crypto.randomUUID() };
    if (initial || retry) {
      try {
        const result = await options.change(request);
        if (!options.active()) return;
        if (result?.id !== request.preset.id || result.failed?.length) throw new Error('Could not confirm the saved class.');
        if (initial) return result;
      } catch (error) {
        if (!options.active()) return;
        const { code } = classifyRpcError(error);
        if (initial && (code === 'unauthorized' || code === 'forbidden')) throw error;
        session.pending = request; options.pending(true);
        if (code !== 'bad_request') {
          explain('Save unconfirmed', 'The server may have saved this class. Check before trying again. Your draft stays here.');
          return;
        }
        session.rejected = error;
      }
    }
    let saved: AssetClassPreset | undefined;
    try {
      const reply = await options.read({ mark_shown: false });
      if (!options.active()) return;
      const matches = reply.classes.filter(item => item.id === request.preset.id);
      if (matches.length > 1) throw new Error('Ambiguous class');
      saved = matches[0];
    } catch {
      if (options.active()) explain('Could not check this class', 'Your draft stays here. Check again when the server is available.');
      return;
    }
    const original = session.original;
    const confirmed = saved && saved.origin === 'owner' && saved.owner_revision === request.request_id &&
      saved.version === (request.create ? 1 : request.preset.version + 1) && same(content(saved), content(request.preset));
    if (confirmed && same(content(draft), content(request.preset))) {
      return { id: saved!.id, message: 'Class save confirmed.' };
    }

    if (request.create ? !saved : saved && original && same(saved, original)) {
      if (session.rejected) {
        // The rejection can precede a failed read. Once an unchanged class is
        // verified, let the owner correct the details instead of retrying them.
        const error = session.rejected;
        session.pending = session.rejected = undefined;
        options.pending(false); panel.hidden = true;
        throw error;
      }
      explain('Save not found yet', 'Retry sends the original request with the same ID. You can review any later changes separately.');
      action(yoursActions(panel), 'Retry original save', () => {
        retry = true;
        try { form.requestSubmit(); } finally { retry = false; }
      });
      return;
    }

    const base = confirmed ? request.preset : original;
    // A reused id can refer to a different owner class, even at the same version.
    const comparable = saved?.origin === 'owner' && base && (confirmed ||
      (saved.owner_generation === base.owner_generation && saved.version > base.version));
    const diff = comparable ? compare(base, draft, saved) : undefined;
    const copy = () => {
      const { owner_revision: _r, owner_generation: _g, ...rest } = draft;
      options.review({ ...rest, id: options.newId(), name: draft.name, version: 1 }, {});
    };
    if (!saved) {
      explain('This class was removed', 'The original no longer exists. Keep your work as a separate class with a new ID.');
    } else if (diff) {
      explain(confirmed ? 'Original save confirmed' : 'This class changed', confirmed
        ? 'Your later edits are still in this draft. Review them before saving.'
        : `The saved class is now v${saved.version}. Check both versions before continuing.`);
      const sides = node(panel, 'div', 'yours-class-differences');
      for (const [label, preset, changes] of [['Saved', saved, diff.remote], ['Your draft', draft, diff.local]] as const) {
        const side = node(sides, 'div', '');
        node(side, 'strong', '', `${label} · ${preset.name}`);
        node(side, 'p', 'yours-muted', changes.length ? changes.join(' · ') : 'No other changes');
        for (const rule of preset.rules) node(side, 'p', '', `${rule.title} · ${classTiming(rule)}`);
      }
      if (diff.conflict) node(panel, 'p', '', 'Both versions changed related details. Save a copy to keep both.');
    } else {
      explain('This class ID is in use', 'A different class uses this ID. Save a separate copy to keep your draft.');
    }
    const choices = yoursActions(panel);
    if (diff && !diff.conflict && saved) {
      action(choices, confirmed ? 'Review later changes' : 'Review combined draft', () =>
        options.review(diff.merged, { original: saved })).className = 'yours-primary';
    }
    action(choices, 'Save as new class', copy);
    if (saved?.origin === 'owner') action(choices, 'Load saved version', () => {
      if (form.ownerDocument.defaultView?.confirm('Discard this draft and open the saved class?')) {
        options.review(saved, { original: saved });
      }
    });
  };
  return { save, invalidate: again };
}
