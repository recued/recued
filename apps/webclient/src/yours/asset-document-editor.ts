import {
  assetDocumentDetails, normalizeAssetDocumentDetails, type Asset, type AssetDocumentDetails, type Link, type YoursCommandResult,
} from '@recued/contracts';
import type { YoursRouteOptions } from './bootstrap-yours-route.js';
import { yoursNode as add } from './yours-view.js';

export type DocumentEditor = {
  type: 'document';
  asset: Asset;
  file: Link;
  filename: string;
  remove: boolean;
  last: boolean;
};
const fields = [['purpose', 'Purpose'], ['applies_to', 'Applies to'], ['revision', 'Document revision']] as const;
export const documentFacts = (parent: HTMLElement, details: AssetDocumentDetails) => {
  const facts = add(parent, 'dl', 'yours-document-facts');
  for (const [key, title] of fields) {
    const row = add(facts, 'div', '');
    add(row, 'dt', '', title);
    add(row, 'dd', details[key] ? '' : 'yours-muted', details[key] ?? 'Not set');
  }
};

export function mountDocumentEditor(form: HTMLFormElement, actions: HTMLElement, value: DocumentEditor, options: {
  rpc: Pick<YoursRouteOptions, 'read' | 'change' | 'links'>;
  active(): boolean;
  write(fn: () => Promise<YoursCommandResult | undefined>): Promise<void>;
  done(id?: string): void;
}) {
  const { asset, file, remove } = value;
  const ids = { asset_id: asset.id, link_id: file._id, record_id: file.to_id };
  let base = assetDocumentDetails(asset, file.to_id);
  let last = value.last;
  const current = () => form.isConnected && options.active();
  form.dataset.yoursDocumentEditor = '';
  const context = add(form, 'div', 'yours-document-name');
  add(context, 'strong', '', value.filename);
  add(context, 'span', 'yours-muted', asset.name);
  const body = add(form, 'div', 'yours-document-body');
  const notice = add(form, 'section', 'yours-document-review');
  notice.hidden = true;
  form.append(actions);
  const submit = actions.querySelector<HTMLButtonElement>('button[type=submit]')!;
  const cancel = actions.querySelector<HTMLButtonElement>('button[type=button]')!;
  const title = form.querySelector('h2')!;
  title.tabIndex = -1;
  const focus = (el: HTMLElement) => {
    el.tabIndex = -1;
    el.focus({ preventScroll: true });
    el.scrollIntoView({ block: 'start' });
  };
  const originalLabel = remove ? 'Remove from asset' : 'Save details';
  const inputs = new Map<keyof AssetDocumentDetails, HTMLInputElement>();
  const readDraft = () => normalizeAssetDocumentDetails(Object.fromEntries([...inputs].map(([key, input]) => [key, input.value])));
  const removal = () => {
    body.replaceChildren();
    add(body, 'p', '', last ? 'This is the last link on this asset. Removing it clears the document details below.'
      : 'Another link on this asset keeps the document details below.');
    documentFacts(body, base);
    add(body, 'p', 'yours-muted', 'The original file stays in Files.');
    cancel.textContent = 'Keep attachment';
    submit.className = 'yours-danger';
  };
  if (remove) removal();
  else {
    for (const [key, label] of fields) {
      const input = add(add(body, 'label', '', label + ' (optional)'), 'input', '');
      input.name = key; input.dataset.yoursFocus = 'document-' + key;
      input.value = base[key] ?? ''; input.maxLength = key === 'revision' ? 100 : 200;
      inputs.set(key, input);
    }
    add(body, 'p', 'yours-muted', 'These notes apply only to this asset. Document revision is your own label for the document.');
  }
  const finish = (message: string, id?: string) => { options.done(id); return { message }; };
  const leave = add(actions, 'button', '', 'Keep saved details');
  leave.type = 'button'; leave.hidden = true;
  leave.addEventListener('click', () => void options.write(async () => finish('Showing current attachments.', submit.hidden ? undefined : file._id)));
  const adjust = add(actions, 'button', '', 'Edit draft');
  adjust.type = 'button'; adjust.hidden = true;
  let reviewed: (() => AssetDocumentDetails) | undefined;
  adjust.addEventListener('click', () => {
    if (!reviewed || !form.reportValidity()) return;
    const merged = reviewed();
    for (const [key, input] of inputs) input.value = merged[key] ?? '';
    reviewed = undefined;
    body.hidden = false; notice.replaceChildren(); notice.hidden = true;
    adjust.hidden = true; submit.textContent = needsCheck ? 'Check attachment' : originalLabel;
    inputs.get('purpose')?.focus();
  });

  // An unchanged field follows the newer record. Two different edits to the same
  // field need an explicit decision before either Save or Edit draft can proceed.
  const compare = (latest: AssetDocumentDetails, draft: AssetDocumentDetails) => {
    const opening = base;
    base = latest;
    body.hidden = true;
    notice.replaceChildren(); notice.hidden = false;
    const heading = add(notice, 'h3', '', 'Document details changed');
    const result: AssetDocumentDetails = { ...latest };
    const choices = new Map<keyof AssetDocumentDetails, HTMLInputElement>();
    const describe = (v?: string) => v ?? 'Not set';
    for (const [key, label] of fields) {
      const theirs = latest[key] !== opening[key];
      const mine = draft[key] !== opening[key] && draft[key] !== latest[key];
      if (!theirs && !mine) continue;
      const row = add(notice, 'fieldset', '');
      add(row, 'legend', '', label);
      add(row, 'p', 'yours-muted', 'When you started · ' + describe(opening[key]));
      if (theirs && mine) {
        for (const choice of ['saved', 'draft']) {
          const line = add(row, 'label', 'yours-document-choice');
          const radio = add(line, 'input', '');
          radio.type = 'radio'; radio.name = 'choose-' + key; radio.required = true;
          if (choice === 'draft') choices.set(key, radio);
          add(line, 'span', '', choice === 'draft' ? 'Use draft · ' + describe(draft[key]) : 'Keep saved · ' + describe(latest[key]));
        }
      } else {
        if (mine) result[key] = draft[key];
        add(row, 'strong', '', (mine ? 'Your change · ' : 'Keep saved · ') + describe(result[key]));
      }
    }
    reviewed = () => {
      const chosen = { ...result };
      for (const [key, radio] of choices) if (radio.checked) chosen[key] = draft[key];
      return normalizeAssetDocumentDetails(chosen);
    };
    submit.textContent = 'Save reviewed details';
    adjust.hidden = false; cancel.hidden = true; leave.hidden = false;
    focus(heading);
  };

  // Once a reply and the verification read both fail, the next submission
  // only checks the link. A retry must never send the old snapshot blindly.
  let needsCheck = false;
  const save = () => options.write(async () => {
    if (submit.hidden) return;
    const draft = remove ? {} : reviewed ? reviewed() : readDraft();
    let problem: unknown;
    if (!needsCheck) {
      if (!remove && JSON.stringify(base) === JSON.stringify(draft)) return finish('No changes to save.', file._id);
      try {
        const result = await options.rpc.change(remove
          ? { action: 'file.detach', ...ids, expected_details: base, expected_last_reference: last }
          : { action: 'file.details', ...ids, expected_details: base, details: draft });
        if (!current()) return;
        options.done(remove ? undefined : file._id);
        return result;
      } catch (error) {
        if (!current() || !options.rpc.links) throw error;
        problem = error;
      }
    }
    const check = await Promise.all([
      options.rpc.read({ asset_id: asset.id, mark_shown: false }), options.rpc.links!(asset.id),
    ]).catch(() => undefined);
    if (!current()) return;
    const updated = check?.[0].assets.find(row => row.id === asset.id);
    if (!check || !updated) {
      needsCheck = true; submit.textContent = 'Check attachment';
      throw new Error('Couldn’t confirm the change. Check the attachment before trying again.');
    }
    needsCheck = false;
    submit.textContent = reviewed ? 'Save reviewed details' : originalLabel;
    const matches = check[1].filter(row => row.role === 'attachment' && row.to_collection === 'file' && row.to_id === file.to_id);
    if (!matches.some(row => row._id === file._id)) {
      if (remove) return finish('The original attachment is no longer on this asset.');
      // A previous conflict may have hidden the form. Keep the chosen draft
      // available to copy without offering a write against a replacement link.
      body.hidden = false;
      for (const [key, input] of inputs) {
        input.value = draft[key] ?? '';
        input.readOnly = true;
      }
      notice.replaceChildren(); notice.hidden = false;
      focus(add(notice, 'h3', '', 'The original attachment was removed.'));
      add(notice, 'p', '', 'You can copy your draft. It was not applied to another attachment.');
      submit.hidden = true; adjust.hidden = true; cancel.hidden = true; leave.hidden = false; leave.textContent = 'Back to Files';
      return;
    }
    const latest = assetDocumentDetails(updated, file.to_id);
    if (!remove && JSON.stringify(latest) === JSON.stringify(draft)) return finish('Document details saved.', file._id);
    if (JSON.stringify(latest) === JSON.stringify(base) && (!remove || last === (matches.length === 1))) {
      throw problem ?? new Error('The attachment is unchanged. Review your changes and try again.');
    }
    if (remove) {
      base = latest; last = matches.length === 1;
      removal();
      title.textContent = 'Attachment changed. Check before removing.';
      cancel.hidden = true; leave.hidden = false; leave.textContent = 'Keep attachment';
      focus(title);
    } else compare(latest, draft);
  });
  return save;
}
