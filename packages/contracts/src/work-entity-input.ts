import type { AssetCreateInput, AssetUpdateInput } from './assets.js';
import { levenshtein } from './contact-match.js';
import { stripCorePrefix } from './core-pack.js';
import type { ReminderCreateInput, ReminderUpdateInput } from './reminder.js';
import type {
  BookingCreateInput, BookingUpdateInput, CommitmentCreateInput, CommitmentUpdateInput,
  NoteCreateInput, NoteUpdateInput, ProjectCreateInput, ProjectUpdateInput, TaskCreateInput, TaskUpdateInput,
} from './work-entities.js';

// Keep this complete against the write contracts. A manifest's defaults omit
// valid optional fields (e.g. clear_parent_project and source_extension_blob).
// The additional names are workflow features or fields the adapter strips.
const fields = <T>(keys: Record<keyof T, boolean>, ...extra: string[]) => new Set([...Object.keys(keys), ...extra]);
const origin = ['origin_actor', 'origin_trigger_source', 'origin_execution_source', 'work_entity_write_preadmitted'];
const task = {
  title: true, body: true, due_at: true, priority: true, state: true, progress: true, assigned_contact_id: true,
  parent_calendar_event_id: true, linked_mail_thread_id: true, parent_project_id: true, blocks_task_ids: true,
  pursuit_ids: true, checklist_edit: true, source_extension_blob: true,
};
const note = {
  title: true, body: true, related_contact_ids: true, related_calendar_event_ids: true,
  related_mail_thread_ids: true, related_project_ids: true, source_extension_blob: true,
};
const commitment = {
  statement: true, promised_for_at: true, expiry_policy: true, monetary_value: true, counterparty_contact_id: true,
  derivation_confidence: true, blocks_task_ids: true, blocks_project_ids: true, source_extension_blob: true,
};
const project = {
  title: true, description: true, state: true, target_completion_at: true, time_budget_minutes: true,
  related_contact_ids: true, parent_project_id: true, source_extension_blob: true,
};
const booking = {
  title: true, lifecycle_state: true, slot_start_at: true, slot_end_at: true, monetary_value: true,
  counterparty_contact_id: true, source_extension_blob: true,
};
const asset = {
  name: true, source: true, class_id: true, holder_contact: true, belongs_to: true, audience: true, sphere: true,
  sphere_override: true, document_number: true, serial_number: true, exact_address: true, status: true, dates: true,
  readings: true, observations: true, values: true, anchors: true, attributes: true, settings: true, rules: true, retirement: true,
};

const inputs = {
  'task-create': fields<TaskCreateInput>({ ...task, source_id: true, idempotency_key: true, done: true, completed_at: true },
    'repeat', 'container_names', ...origin),
  'task-update': fields<TaskUpdateInput>({ ...task, id: true, clear_due_at: true, clear_parent_project: true,
    clear_assigned_contact: true, clear_pursuits: true }, 'repeat', 'origin_execution_source'),
  'note-create': fields<NoteCreateInput>({ ...note, source_id: true, idempotency_key: true }, 'container_names', ...origin),
  'note-update': fields<NoteUpdateInput>({ ...note, id: true, expected_revision: true }),
  'commitment-create': fields<CommitmentCreateInput>({ ...commitment, source_id: true, direction: true, derivation: true,
    promised_at: true, derived_from_mail_thread_id: true, derived_from_meeting_id: true, evidence_blob: true }, 'idempotency_key', ...origin),
  'commitment-update': fields<CommitmentUpdateInput>({ ...commitment, id: true }, 'origin_execution_source'),
  'project-create': fields<ProjectCreateInput>({ ...project, source_id: true }, 'idempotency_key', 'container_names', ...origin),
  'project-update': fields<ProjectUpdateInput>({ ...project, id: true, clear_parent_project: true }),
  'booking-create': fields<BookingCreateInput>({ ...booking, source_id: true, idempotency_key: true }, 'reception_record_id', ...origin),
  'booking-update': fields<BookingUpdateInput>({ ...booking, id: true }),
  'asset-create': fields<AssetCreateInput>({ ...asset, source_id: true, idempotency_key: true }, ...origin),
  'asset-update': fields<AssetUpdateInput>({ ...asset, id: true }, ...origin),
  'reminder-create': fields<ReminderCreateInput>({ text: true, at: true }),
  'reminder-update': fields<ReminderUpdateInput>({ reminder_id: true, text: true, at: true }),
};

export type WorkWriteOperation = keyof typeof inputs;
const bySlug = new Map<string, ReadonlySet<string>>(Object.entries(inputs));

// Offer a correction only for a field that this particular write accepts.
// These are hints, never aliases: changing the key is the author's choice.
const suggestions = new Map<string, string[]>([
  ['status', ['state', 'lifecycle_state']], ['state', ['status', 'lifecycle_state']],
  ['title', ['statement', 'name']], ['name', ['title']], ['body', ['description']],
  ['project_id', ['parent_project_id', 'related_project_ids']], ['due_date', ['due_at']],
  ['starts_at', ['slot_start_at']], ['ends_at', ['slot_end_at']],
]);
const suggestField = (field: string, allowed: ReadonlySet<string>): string | undefined => {
  const hint = suggestions.get(field)?.find(key => allowed.has(key));
  if (hint) return hint;
  const near = [...allowed].filter(key => !origin.includes(key) && key !== 'reception_record_id' && levenshtein(field, key) === 1);
  return near.length === 1 ? near[0] : undefined;
};

/** Shared by workflow authoring and dispatch. Only top-level work write
 *  fields are closed. Nested extension data follows its own contract. */
export const workWriteFieldIssue = (slug: string, field: string): string | undefined => {
  const bare = stripCorePrefix(slug);
  const allowed = bySlug.get(bare === 'commitment-propose' ? 'commitment-create' : bare);
  if (!allowed || allowed.has(field)) return;
  const kind = bare.split('-')[0];
  const correction = suggestField(field, allowed);
  return `${kind === 'asset' ? 'An' : 'A'} ${kind} has no “${field}” field for this step.`
    + (correction ? ` Use “${correction}” instead.` : '');
};
