/** Plain wording for held calls. Work from the already labelled, secret-filtered
 * arguments. A file or a Records operation keeps its exact source as well. */
import {
  acceptsVisitorRequest, approvalFieldLabel, humanizeAskField, isInternalReference, reviewAmount,
  type ArgEditField, type ServerPendingAskDetail,
} from '@recued/contracts';
import { formatBytes } from './archive/export-store.js';
import { readArgPath } from './ask-landing-held-op-details.js';

const object = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

const actions: Readonly<Record<string, string>> = { create: 'Add', update: 'Change', upsert: 'Add or change', delete: 'Delete' };
const names: Readonly<Record<string, string>> = {
  order_key: 'Order', entitlement_key: 'Access level', lifecycle_source: 'Access managed by',
  ical_uid: 'Calendar invitation reference', body_b64: 'Encoded file',
  // 2026-12-26 — of an appointment, and of what someone sent through one of the owner's links.
  timezone: 'Time zone', is_all_day: 'All day', 'metadata.reception_visitor_name': 'Visitor name', 'metadata.reception_mime_type': 'File type',
};
/** D-437 §5 — of the yes to an import, which is a call of a pack's own batch: it names what it saves instead of bringing it. */
const ofAnImport: Readonly<Record<string, Partial<ServerPendingAskDetail>>> = {
  import_id: { label: 'Import' }, on_changed: { label: 'Records with other values here' }, review_id: { detail: true },
};
/** 2026-12-26 — how long an appointment takes, which stood there as "Duration minutes: 60". */
const lengthSaid = (minutes: number): string => (minutes >= 120 && minutes % 30 === 0 ? `${minutes / 60} hours`
  : `${minutes} ${minutes === 1 ? 'minute' : 'minutes'}`);

const words = (key: string, value: unknown, currency: unknown): string => {
  const amount = reviewAmount(key, value, currency);
  const label = humanizeAskField(amount ? key.slice(0, -6) : key);
  if (object(value)) return label + ': ' + fields(value);
  if (Array.isArray(value)) return label + ': ' + (value.map(v => object(v) ? fields(v) : String(v)).join(', ') || '(empty)');
  return label + ': ' + (amount ?? (value === '' ? '(empty)' : String(value)));
};

const fields = (values: Record<string, unknown>): string => Object.entries(values)
  .map(([key, value]) => words(key, value, values.currency)).join('\n') || '(empty)';

// Only the installed Records binding has this vocabulary. Unknown shapes keep
// the original row in the open. Never read a private before/after snapshot here.
const changeRows = (key: string, input: unknown, writtenByRecipe: boolean): ServerPendingAskDetail[] | undefined => {
  if ((key === 'values' || key === 'set') && object(input)) return [{ label: 'New values', value: fields(input) }];
  if (key !== 'ops' || !Array.isArray(input) || input.length === 0) return undefined;
  const rows: ServerPendingAskDetail[] = [];
  for (const op of input) {
    if (!object(op) || typeof op.entity !== 'string' || typeof op.action !== 'string' || !Object.hasOwn(actions, op.action)
      || !object(op.args) || Object.keys(op).some(part => !['entity', 'action', 'args'].includes(part))) return undefined;
    const args = op.args;
    const lines = Object.entries(args).flatMap(([name, value]) => {
      if ((name === 'set' || name === 'values') && object(value)) return [fields(value)];
      if (name === 'unset' && Array.isArray(value) && value.every(k => typeof k === 'string'))
        return value.length ? ['Clear: ' + value.map(humanizeAskField).join(', ')] : [];
      // A revision is still in the original call, beside these rows.
      if (writtenByRecipe && (name === 'expected_revision' || name === 'expected_version') && isInternalReference(name, value)) return [];
      if (name === 'id' && typeof value === 'string') return ['Record: ' + value];
      return [words(name, value, args.currency)];
    });
    rows.push({ label: `${rows.length + 1}. ${actions[op.action]} ${op.entity.replace(/[_-]/g, ' ')}`,
      value: lines.join('\n') || '(empty)' });
  }
  return rows;
};

const fileContents = (encoded: string): string | undefined => {
  const bytes = Buffer.from(encoded, 'base64');
  if (!bytes.length || bytes.toString('base64') !== encoded) return undefined;
  const text = bytes.toString('utf8');
  return text.trim() && !/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/u.test(text) && Buffer.from(text).equals(bytes)
    ? text : `${bytes.length} ${bytes.length === 1 ? 'byte' : 'bytes'}`;
};

export const readableCallRows = (
  rows: readonly ServerPendingAskDetail[], schema: readonly ArgEditField[], shown: Record<string, unknown>,
  slug: string, packRecords: boolean, byRecipe: (key: string) => boolean,
): ServerPendingAskDetail[] => {
  // A pack may use the same caption twice. Never use one field's value to
  // explain a different row that happened to have the same caption.
  const keys = new Map<string, string | undefined>();
  for (const field of schema) {
    const caption = field.label || field.key;
    keys.set(caption, keys.has(caption) ? undefined : field.key);
  }
  return rows.flatMap((row): ServerPendingAskDetail[] => {
    const key = keys.get(row.label);
    if (!key || row.detail) return [row];
    const value = readArgPath(shown, key);
    if (shown.import_id && shown.review_id && Object.hasOwn(ofAnImport, key)) return [{ ...row, ...ofAnImport[key] }];
    if (packRecords) {
      const changes = changeRows(key, value, byRecipe(key));
      if (changes) return [...changes.map(change => ({ ...row, ...change })),
        { ...row, label: 'Original record changes', detail: true }];
    }
    if (slug === 'file-write' && key === 'body_b64' && typeof value === 'string') {
      const contents = fileContents(value);
      if (contents !== undefined) return [{ ...row, label: 'File contents', value: contents },
        { ...row, label: 'Encoded file', detail: true }];
    }
    // What a changed email draft keeps where a box was left blank: the counterpart of "Empties".
    if (slug === 'mail-draft-update' && key === 'keep' && Array.isArray(value)) return [{ ...row, label: 'Keeps', value: value.map((name) => approvalFieldLabel(String(name))).join(', ') }];
    if (key === 'body_format' && value === 'html') return [{ ...row, label: 'Message format', value: 'Formatted text (HTML)' }];
    if (packRecords && /^(?:set|values)\.[a-z_]+_minor$/u.test(key)) {
      const group = key.slice(0, key.indexOf('.'));
      const field = key.slice(group.length + 1);
      const amount = reviewAmount(field, value, readArgPath(shown, group + '.currency'));
      if (amount) return [{ ...row, label: humanizeAskField(field.slice(0, -6)), value: amount }];
    }
    if (key === 'amount_minor' && slug.startsWith('seller-')) {
      const amount = reviewAmount(key, value, shown.currency);
      if (amount) return [{ ...row, label: 'Amount', value: amount }];
    }
    // A caption the pack wrote itself stands as written; one that is the field's own name reads in words.
    if (typeof value === 'number' && value > 0 && /(?:^|\.)duration_minutes$/u.test(key) && key.endsWith(row.label))
      return [{ ...row, label: 'Length', value: lengthSaid(value) }];
    if (acceptsVisitorRequest(slug)) {
      if (key === 'top_tier_kind' && typeof value === 'string') return [{ ...row, label: 'It becomes', value: humanizeAskField(value) }];
      if (key === 'metadata.reception_size_bytes' && typeof value === 'number') return [{ ...row, label: 'File size', value: formatBytes(value) }];
    }
    if (Object.hasOwn(names, row.label)) return [{ ...row, label: names[row.label]! }];
    return [row];
  });
};
