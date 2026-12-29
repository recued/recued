/** D-429 §3.2 — what approving a change would empty. Look only at the held call, after optional settings
 *  have fallen out. An empty control, an empty request envelope and a field sent empty are different things. */
import {
  askDetailLabel, emptiesDetail, humanizeAskField, parseMailDraftContent, stripCorePrefix, type ApiExecutionBinding, type ArgEditField, type Checkpoint,
  type ExecutionSource, type IngredientManifest, type RecordsExecutionBinding, type ServerPendingAskDetail, withoutSecretsOf,
} from '@recued/contracts';
import { describeCatalogDispatch } from '@recued/engine';
import { buildConnectionApiBody } from '@recued/ingredients';
import { isSecretShapedKey } from './ask-card-default-details.js';
import { kernelReviewDetails, kernelSlugOf } from './ask-card-kernel-details.js';
import { buildAskLandingDetails } from './ask-landing-held-op-details.js';
import type { ReadRecordNow, RecordNow } from './changed-since-written.js';
import { graphqlVariablesOf } from './raw-op-fields.js';
import { calendarChatUpdateInput } from './collections/calendar/chat-update-input.js';

type Args = Record<string, unknown>;
type Field = { key: string; path?: string; was?: unknown };
type Binding = ApiExecutionBinding | RecordsExecutionBinding;
export type ApprovalManifest = (slug: string) => IngredientManifest | null;

const object = (value: unknown): value is Args => value !== null && typeof value === 'object' && !Array.isArray(value);
const blankText = (value: unknown): boolean => typeof value === 'string' && value.trim() === '';
const empty = (value: unknown): boolean => value === null || blankText(value)
  || (Array.isArray(value) && !value.length) || (object(value) && !Object.keys(value).length);

/** The operation key, never its subject ("update.create" creates an update). A PUT alone can create a record.
 *  A Records upsert without a revision can only insert. Mixed batches are read one action at a time. */
export const changesExistingRecord = (key: string, binding: Binding, risk: string, args: Args, description?: string): boolean => {
  if (risk === 'read') return false;
  if (binding.kind === 'core.records') return binding.action === 'update'
    || (binding.action === 'upsert' && typeof args.expected_revision === 'number')
    || (binding.action === 'batch' && binding.allow?.some(({ action }) => action === 'update' || action === 'upsert') === true);
  if (binding.kind !== 'rest' && binding.kind !== 'graphql' && binding.kind !== 'mcp') return false;
  if (binding.kind === 'rest' && !['PATCH', 'POST', 'PUT'].includes(binding.method)) return false;
  const action = key.split('.').at(-1)!;
  if (/(^|_)(creates?|upserts?|insert|delete|preview|validate|retrieve|dry_run)(_|$)/u.test(action)
    || /^(add|send|list|search)(_|$)/u.test(action)) return false;
  return /(^|_)(update|updates|patch|edit|modify|replace|rename|reschedule)(_|$)/u.test(action)
    || (binding.kind === 'rest' && (binding.method === 'PATCH' || /^\s*updates?\b/iu.test(description ?? '')));
};

/** Inside a whole JSON body or a list of changes, a null survives. An empty body itself names no field. */
const blanksIn = (value: unknown, prefix = '', omitList?: (key: string) => boolean): Field[] => {
  if (Array.isArray(value) && !value.length && omitList?.(prefix)) return [];
  if (prefix && empty(value)) return [{ key: prefix }];
  if (Array.isArray(value)) return value.flatMap((item, index) => object(item) ? blanksIn(item, `${prefix}[${index + 1}]`, omitList) : []);
  if (!object(value)) return [];
  return Object.entries(value).flatMap(([key, part]) => isSecretShapedKey(key) ? []
    : blanksIn(part, prefix ? `${prefix}.${key}` : key, omitList));
};

const words = (key: string): string => key.replace(/([a-z0-9])([A-Z])/gu, '$1_$2').replace(/([A-Z]+)([A-Z][a-z])/gu, '$1_$2');

/** Adding or removing no members leaves the collection alone. A replacement list, even of IDs, does not. */
const deltaList = (path: string): boolean =>
  /(?:^|[_-])(?:add|append|rem|remove|delete|insert|attach|detach|unlink|grant|revoke|assign|unassign)(?:$|[_-])/iu.test(words(path.split('.').at(-1)!));

const declaresBody = (schema: unknown): boolean => object(schema) && object(schema.properties)
  && Object.keys(schema.properties).some((key) => /^(?:body(?:\.|$)|body_raw$)/u.test(key));

/** Use the adapter's body, including static overrides, body_raw precedence, omission of null body.* fields,
 *  and the form encoder's omission of an empty list. Never open a connection or resolve credentials. */
const serviceFields = (input: Args, binding: ApiExecutionBinding, key: string, schema: unknown): Field[] => {
  if (binding.kind === 'mcp') return blanksIn(input.args, '', deltaList);
  if (binding.kind === 'graphql') {
    const variables = input['body.variables'];
    if (!object(variables)) return [];
    const names = new Set(graphqlVariablesOf(binding.query));
    return blanksIn(Object.fromEntries(Object.entries(variables).filter(([key]) => names.has(key))), '', deltaList);
  }
  if (binding.kind !== 'rest' || binding.upload !== undefined) return [];
  const headers = new Headers();
  for (const [key, value] of Object.entries(input)) {
    if (key.toLowerCase() === 'header.content-type' && value != null) headers.set('content-type', String(value));
  }
  const body = buildConnectionApiBody(input, headers);
  // On an operation with a body, the query selects the target or the response, even if this call omits the body.
  if (!body) return declaresBody(binding.request_schema) || declaresBody(schema) ? []
    : Object.keys(input).filter((key) => key.startsWith('query.') && blankText(input[key])).map((key) => ({ key }));
  if (headers.get('content-type')?.toLowerCase().startsWith('application/x-www-form-urlencoded')) {
    return Array.from(new URLSearchParams(body)).flatMap(([key, value]) => blankText(value) ? [{ key: `body.${key}` }] : []);
  }
  if (!/^[\s]*[\[{]/u.test(body)) return [];
  const omit = /(?:^|[._])append$/u.test(key) ? () => true : deltaList;
  return blanksIn(JSON.parse(body), '', omit).map(({ key }) => ({ key: `body.${key}` }));
};

const setFields = (args: Args): Field[] => [
  ...blanksIn(args.set).map(({ key }) => ({ key: `set.${key}` })),
  ...(Array.isArray(args.unset) ? args.unset.flatMap((key) => typeof key === 'string' && key ? [{ key }] : []) : []),
];

const blankValues = (args: Args, name: 'value' | 'values'): Field[] =>
  blanksIn(args[name]).map(({ key }) => ({ key, path: `${name}.${key}` }));

const recordsFields = (action: string, args: Args): Field[] => {
  if (action === 'update') return setFields(args);
  if (action === 'upsert' && typeof args.expected_revision === 'number') return blankValues(args, 'values');
  if (action !== 'batch' || !Array.isArray(args.ops)) return [];
  return args.ops.flatMap((op, index) => !object(op) || !object(op.args) || (op.action !== 'update' && op.action !== 'upsert') ? []
    : recordsFields(op.action, op.args).map(({ key }) => ({ key: `ops[${index + 1}].${key}` })));
};

/** Replacing an object also clears members left out of the new value. Do not report a field
 *  already empty, or a child whose whole parent is already being named. */
const lostFields = (record: RecordNow, root: string): Field[] => {
  const hide = withoutSecretsOf(record.values);
  const compare = (before: RecordNow['values'], after: RecordNow['sends'], parent: string): Field[] =>
    Object.entries(before).flatMap(([field, was]) => {
      if (empty(was) || isSecretShapedKey(field)) return [];
      const key = parent ? `${parent}.${field}` : field;
      const next = Object.hasOwn(after, field) ? after[field] : undefined;
      if (next === undefined || empty(next)) return [{ key, path: `${root}.${key}`, was: hide(key, was) }];
      return object(was) && object(next) ? compare(was, next, key) : [];
    });
  return compare(record.values, record.sends, '');
};

const catalogFields = (manifestOf: ApprovalManifest, cp: Checkpoint, id: string, args: Args, recordNow?: ReadRecordNow): Field[] => {
  const slug = cp.raw_op?.catalog_slug ?? cp.approved_target?.ingredient_slug;
  const manifest = slug ? manifestOf(slug) : undefined;
  if (!manifest?.operations) return [];
  const key = cp.raw_op?.operation ?? Object.keys(manifest.operations).find((op) => manifest.operations?.[op]?.operation_id === id || op === id);
  const spec = key ? manifest.operations[key] : undefined;
  if (!key || !spec || spec.risk_tier === 'read') return [];
  const call = describeCatalogDispatch(manifest, key, args, cp.raw_op?.connection_name ?? cp.approved_target?.connection_name ?? '');
  if (!call || call.family === 'cli') return [];
  if (!changesExistingRecord(key, call.binding, spec.risk_tier, args, spec.description)) return [];
  if (call.family === 'kernel') {
    const record = call.binding.action === 'upsert' ? recordNow?.(id, args, true, { binding: call.binding }) : undefined;
    return record ? lostFields(record, 'values') : recordsFields(call.binding.action, args);
  }
  return serviceFields(call.input, call.binding, key, spec.request_schema);
};

/** work-entity-ingredients.ts writes a complete row. Null is usually "keep", a blank date is omitted by
 *  withDateInputs, required text is refused, and an empty list of links really replaces the old list. */
const localFields = (slug: string, args: Args): Field[] => {
  const text = (...keys: string[]): Field[] => keys.filter((key) => blankText(args[key])).map((key) => ({ key }));
  const lists = (...keys: string[]): Field[] => keys.filter((key) => Array.isArray(args[key]) && args[key].length === 0).map((key) => ({ key }));
  const replaced = (...keys: string[]): Field[] => keys.filter((key) => args[key] != null && empty(args[key])).map((key) => ({ key }));
  const cleared = (...keys: string[]): Field[] => keys.filter((key) => args[key] === null).map((key) => ({ key }));
  const flags = (...keys: string[]): Field[] => keys.filter((key) => args[`clear_${key}`] === true).map((key) => ({ key }));
  const blob = replaced('source_extension_blob');
  switch (slug) {
    case 'shared-patch': return setFields(args);
    case 'shared-compare-and-set': return typeof args.expected_revision === 'number' ? blankValues(args, 'value') : [];
    case 'calendar-update': {
      if (!object(args.patch)) return [];
      const patch = args.patch;
      // The calendar dispatcher translates an explicit alert into the final list of reminders.
      // A key without a value is no part of the change: the action leaves it out.
      const clears = (key: string): boolean => empty(patch[key]);
      const fields = ['summary', 'location', 'description', 'conference_url', 'attendees'].filter(clears);
      if (patch.alert_minutes === null || (patch.alert_minutes === undefined && clears('reminders'))) fields.push('reminders');
      return fields.map((key) => ({ key: `patch.${key}` }));
    }
    case 'task-update': return [...text('body', 'parent_project_id', 'assigned_contact_id', 'parent_calendar_event_id', 'linked_mail_thread_id'),
      ...lists('blocks_task_ids'), ...flags('due_at', 'parent_project', 'assigned_contact', 'pursuits'), ...blob];
    case 'note-update': return [...text('title'), ...cleared('title'),
      ...(args.body ? text('body') : []), ...replaced('related_contact_ids', 'related_calendar_event_ids', 'related_mail_thread_ids', 'related_project_ids'), ...blob];
    case 'project-update': return [...text('description', 'parent_project_id'), ...cleared('description', 'target_completion_at', 'time_budget_minutes'),
      ...replaced('related_contact_ids'), ...flags('parent_project'), ...blob];
    case 'commitment-update': return [...text('counterparty_contact_id', 'derivation_confidence'), ...cleared('promised_for_at', 'counterparty_contact_id', 'derivation_confidence'),
      ...lists('blocks_task_ids', 'blocks_project_ids'), ...blob];
    case 'booking-update': return args.slot_start_at === null && args.slot_end_at === null
      ? [{ key: 'slot_start_at' }, { key: 'slot_end_at' }, ...blob] : blob;
    case 'mail-draft-update': {
      // The saved content replaces the draft as a whole. An explicitly empty recipient list is dropped from it.
      const content = args.content;
      if (!object(content)) return [];
      parseMailDraftContent(content);
      return Object.entries(content).filter(([, value]) => empty(value)).map(([key]) => ({ key: `content.${key}` }));
    }
    case 'asset-update': return [...lists('values', 'anchors'),
      ...text('holder_contact', 'class_id', 'document_number', 'serial_number', 'exact_address'),
      ...cleared('holder_contact', 'belongs_to', 'class_id', 'sphere_override', 'document_number', 'serial_number', 'exact_address', 'sphere'),
      ...['dates', 'readings', 'observations', 'attributes', 'settings'].flatMap((group) => object(args[group])
        ? Object.entries(args[group]).flatMap(([name, value]) => value === null ? [{ key: `${group}.${name}` }] : []) : [])];
    default: return [];
  }
};

/** Chat applies a smaller patch than a recipe. In particular a blank title does nothing. */
const chatChange = (tool: string, args: Args): { slug: string; args: Args } | undefined => {
  if (tool === 'calendar.update') return { slug: 'calendar-update', args: calendarChatUpdateInput(args) };
  if (tool !== 'work.update') return undefined;
  const { id, kind, body } = args;
  switch (kind) {
    case 'task': return { slug: 'task-update', args: { id, body, clear_due_at: args.clear_due_at, clear_pursuits: args.clear_pursuits } };
    case 'project': return { slug: 'project-update', args: { id, description: typeof body === 'string' ? body : undefined,
      ...(args.clear_target_completion_at === true ? { target_completion_at: null } : {}) } };
    case 'commitment': return { slug: 'commitment-update', args: { id,
      ...(args.clear_promised_for_at === true ? { promised_for_at: null } : {}) } };
    case 'asset': return { slug: 'asset-update', args };
    default: return undefined;
  }
};

const fieldName = (key: string, fields: readonly ArgEditField[]): string => {
  const label = fields.find((field) => field.key === key)?.label;
  const readable = (name: string): string => {
    const split = words(name);
    if (split === name) return humanizeAskField(name);
    return humanizeAskField(split.toLowerCase().replace(/^id_([a-z]+)s$/u, '$1_ids'));
  };
  if (label && label !== key && label !== key.replace(/^(?:body|query)\./u, '') && !label.startsWith('new_')) return /^[a-zA-Z0-9_.]+$/u.test(label) ? readable(label) : askDetailLabel(label);
  return readable(key.replace(/^(?:body\.(?:properties\.|data\.|fields\.)?|query\.|patch\.|set\.|content\.)/u, ''));
};

const namedChange = (key: string, fields: readonly ArgEditField[], slug: string, now: RecordNow | undefined, zone: string): string[] => {
  if (key.split('.').some(isSecretShapedKey)) return [];
  const name = fieldName(key, fields);
  if (!now) return [name];
  const field = key.replace(/^patch\./u, '');
  const current = now.values[field];
  if (current === undefined || empty(current)) return [];
  const values = { [field]: current };
  // Without a secret in it, as the rows of the call are.
  const read = kernelReviewDetails(slug, now.inside ? { [now.inside]: values } : values);
  if (!read) return [name];
  const rows = buildAskLandingDetails({ args: read.args, arg_schema: { fields: read.fields }, proposed_action: '' }, { timeZone: zone }).details;
  const was = rows.map((row) => row.value).join(', ');
  return [`${name} (now: ${was})`];
};

const replacementName = (key: string, was: unknown): string[] => {
  if (key.split('.').some(isSecretShapedKey)) return [];
  const value = Array.isArray(was) && was.every((part) => typeof part === 'string') ? was.join(', ')
    : typeof was === 'string' ? was : JSON.stringify(was);
  const line = value.replace(/\s+/gu, ' ').trim();
  return [`${fieldName(key, [])} (now: ${line.length > 90 ? line.slice(0, 89) + '…' : line})`];
};

const names = new Intl.ListFormat('en', { type: 'conjunction' });

const none = { rows: [], keys: new Set<string>() };

/** A display failure must leave the rest of the approval intact. No lookup at the service. */
export const emptiesForCall = (input: {
  checkpoint?: Checkpoint; source?: ExecutionSource | undefined; slug: string; args: Args; fields: readonly ArgEditField[]; zone: string;
  now?: RecordNow | undefined; recordNow?: ReadRecordNow | undefined; manifest?: ApprovalManifest | undefined;
}): { rows: ServerPendingAskDetail[]; keys: ReadonlySet<string> } => {
  try {
    const { checkpoint } = input;
    const tool = checkpoint ? checkpoint.raw_op?.tier1_tool : input.slug;
    // Chat already named the record, including a calendar search result on its own calendar.
    const recorded = checkpoint?.preflight_context?.value_labels?.empties?.fields;
    if (tool && typeof recorded === 'string' && !checkpoint?.arg_overrides) return { ...none, rows: [emptiesDetail(recorded)] };
    const chat = tool === undefined ? undefined : chatChange(tool, input.args);
    if (tool !== undefined && !chat) return none;
    const slug = chat?.slug ?? stripCorePrefix(input.slug);
    const args = chat?.args ?? input.args;
    const catalog = checkpoint?.raw_op?.catalog_slug ?? checkpoint?.approved_target?.operation_id;
    const meta = input.source && checkpoint ? {
      execution_source: input.source, step_id: checkpoint.gated_step_id ?? '', run_id: checkpoint.run_id,
      ...(checkpoint.recipe_id ? { recipe_id: checkpoint.recipe_id } : {}),
    } : undefined;
    const replacing = !chat && ['shared-write', 'shared-compare-and-set', 'shared-patch', 'mail-draft-update'].includes(slug)
      ? input.recordNow?.(slug, args, true, meta ? { meta } : {}) : undefined;
    const changed = replacing ? lostFields(replacing, slug === 'mail-draft-update' ? 'content' : slug === 'shared-patch' ? 'set' : 'value')
      : !chat && checkpoint && catalog && input.manifest && !kernelSlugOf(slug)
        ? catalogFields(input.manifest, checkpoint, input.slug, args, input.recordNow) : localFields(slug, args);
    if (!changed.length) return none;
    const now = input.now ?? (chat || slug === 'calendar-update' ? input.recordNow?.(slug, args, true) : undefined);
    const keys = new Set<string>();
    const shown = changed.flatMap(({ key, path, was }) => {
      const names = was !== undefined ? replacementName(key, was) : namedChange(key, input.fields, slug, now, input.zone);
      if (names.length) keys.add(path ?? key);
      return names;
    });
    const unique = [...new Set(shown)];
    const summary = slug !== 'mail-draft-update' && unique.length > 5 && changed.some(({ was }) => was !== undefined)
      ? names.format([...unique.slice(0, 5), `${unique.length - 5} more`]) : names.format(unique);
    const rows = summary ? [emptiesDetail(summary)] : [];
    return { rows, keys };
  } catch {
    return none;
  }
};

export const emptiesRow = (input: Parameters<typeof emptiesForCall>[0]): ServerPendingAskDetail[] => emptiesForCall(input).rows;
