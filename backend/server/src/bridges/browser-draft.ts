import { BRIDGE_INSPECT_MAX_VALUE_CHARS, BROWSER_DRAFT_MARKER, isBridgeFormControls, isBridgeFormData,
  type BrowserActStep, type BrowserDraftFailure } from '@recued/contracts';

export const draftReason: Record<BrowserDraftFailure, string> = {
  source_unverified: 'I could not read a complete source record before filling the draft',
  source_mismatch: 'The displayed record did not match the requested identity and fields',
  identifier_unverified: 'I could not verify one displayed identifier for a unique matching record and item',
  message_mismatch: 'The draft field did not include every required source value',
  form_unverified: 'I could not verify the form and all its requested controls',
  field_mismatch: 'The form did not keep all the requested values together',
  document_changed: 'The draft document or its address changed',
};

const editable = new Set(['text', 'textarea', 'search', 'url', 'email', 'tel', 'number', 'date', 'select-one', 'select-multiple']);

/** Match complete, case-sensitive terms. A longer order or SKU sharing a
 * prefix cannot satisfy the requirement. This check never rewrites text. */
function mentions(text: string, fact: string) {
  const escaped = fact.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp('(?<![\\p{L}\\p{M}\\p{N}_-])' + escaped + '(?![\\p{L}\\p{M}\\p{N}_-])', 'u').test(text);
}

/** One instance per parsed draft. Bind a copied identifier only in this
 * batch's expected message. Neither the recipe nor the receipt gets its value. */
export function browserDraft(steps: readonly BrowserActStep[]) {
  const last = steps.at(-1), first = steps[0];
  if (last?.do !== 'read' || !last.verify_draft || !last.selector) return;
  const source = first?.do === 'read' ? first.draft_source : undefined;
  const fields = steps.flatMap((s, i) => s.do === 'type' ? [{ step: i + 1, selector: s.selector!, value: s.value!, url: s.url }] : []);
  const url = fields[0]!.url!;
  const message = source && fields.find(f => f.selector === source.into);
  const includesFacts = (value: string) => !source || [source.identity, ...source.fields].every(f => mentions(value, f.text));
  let bound = !source?.copy;
  let initial: { page: string; keys: string[] } | undefined;
  return {
    selector: last.selector, url,
    includesSource: !source || !!message && includesFacts(message.value) && (!source.copy || mentions(message.value, BROWSER_DRAFT_MARKER)),
    receipt: { status: 'ready_for_review', checked_fields: fields.length, source_checked: !!source, submit_requested: false,
      ...(source?.copy ? { identifier_copied: true } : {}) },
    bind(identifier: string) {
      if (bound || !message) return;
      const value = message.value.replace(BROWSER_DRAFT_MARKER, identifier);
      if (value.length > BRIDGE_INSPECT_MAX_VALUE_CHARS || !includesFacts(value) || !mentions(value, identifier)) return;
      message.value = value;
      bound = true;
      return message;
    },
    check(n: number, page: string, read?: Record<string, unknown>): BrowserDraftFailure | undefined {
      if (!bound) return 'identifier_unverified';
      if (!read) return 'form_unverified';
      if (read.page !== page || read.url !== url || initial && initial.page !== page) return 'document_changed';
      const { form_controls: controls, form_data: data } = read;
      if (!isBridgeFormControls(controls) || !controls.complete || !isBridgeFormData(data)
        || !data.complete && read.only_hidden_inputs_omitted !== true) return 'form_unverified';
      const keys: string[] = [];
      for (const field of fields) {
        const matches = controls.items.filter(c => c.selector === field.selector);
        const c = matches[0];
        if (!c || c.disabled || matches.length !== 1 || !editable.has(c.type)
          || source?.copy && field === message && c.type !== 'textarea' && c.type !== 'text'
          || controls.items.filter(item => item.name === c.name).length !== 1) return 'form_unverified';
        const key = JSON.stringify([c.type, c.name]);
        if (initial && initial.keys[keys.length] !== key) return 'form_unverified';
        keys.push(key);
        if (field.step >= n) continue;
        const values = data.entries.filter(e => e.name === c.name).map(e => e.value);
        const expected = c.type === 'select-multiple' ? field.value.split('\n') : [field.value];
        if (values.length !== expected.length || values.some((v, i) => v !== expected[i])) return 'field_mismatch';
      }
      initial ??= { page, keys };
      return;
    },
  };
}
