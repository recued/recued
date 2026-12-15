/** D-174 P5 - Compose local draft route.
 *
 *  Compose is now the local capture surface for the four atomic own-it
 *  kinds. It does not create Reception endpoints and it does not push
 *  drafts out to external systems; commits go through the existing
 *  pair-RPC local write paths.
 */

import type {
  BookingLifecycleState,
  CommitmentDerivation,
  CommitmentDirection,
  CommitmentExpiryPolicy,
  ContactRecord,
  ProjectState,
  TaskPriority,
  WorkEntity,
  WorkEntityUpsertRpcRequest,
  WorkEntityUpsertRpcResponse,
} from '@recued/contracts';
import { BOOKING_DEFAULT_LIFECYCLE_STATE, RpcError } from '@recued/contracts';
import { humanizeRpcError } from '../shell/rpc-error-copy.js';
import {
  QUICK_TASK_CHECKED, QUICK_TASK_UNCONFIRMED, confirmedQuickTask, quickTaskFailure, quickTaskId, quickTaskRequestKey,
  type QuickTaskCreateRequest, type QuickTaskDraft, type QuickTaskSaveCallers,
} from './quick-task-save.js';

export const COMPOSE_ROUTE_STYLES_MARKER = 'data-recued-compose-styles';
export const COMPOSE_ROUTE_HOST_ATTR = 'data-recued-compose-route';
export const COMPOSE_ROUTE_HEADING_ATTR = 'data-recued-compose-heading';
export const COMPOSE_ROUTE_INTENT_ATTR = 'data-recued-compose-capture';
export const COMPOSE_ROUTE_TARGET_CHIP_ATTR = 'data-recued-compose-target';
export const COMPOSE_ROUTE_FIELD_ATTR = 'data-recued-compose-field';
export const COMPOSE_ROUTE_COMMIT_ATTR = 'data-recued-compose-commit';
const COMPOSE_ROUTE_TASK_DISCARD_ATTR = 'data-recued-compose-task-discard';
export const COMPOSE_ROUTE_CONFIRMATION_ATTR =
  'data-recued-compose-confirmation';
export const COMPOSE_ROUTE_STATUS_ATTR = 'data-recued-compose-status';
export const COMPOSE_ROUTE_ERROR_ATTR = 'data-recued-compose-error';
export const COMPOSE_ROUTE_PREVIEW_ATTR = 'data-recued-compose-draft';
export const COMPOSE_ROUTE_RECEPTION_LINK_ATTR =
  'data-recued-compose-reception-link';
export const COMPOSE_ROUTE_KITCHEN_LINK_ATTR =
  'data-recued-compose-kitchen-link';

export type ComposeLocalTargetKind =
  | 'contact'
  | 'task'
  | 'note'
  | 'commitment'
  // R18 — Project added so the fast-access create (L1 menu + chat) offers the
  // same kind set as Data's full create (owner: "create consistent everywhere
  // including project"). Quick-capture depth; the full form stays in Data.
  | 'project'
  // D-267 follow-on — Booking. ⛔ NOT the reception path: that mints a booking
  // at APPROVE and writes `reception_record_id` itself, which is why the create
  // op refuses that field as an argument. This is the owner-authored booking
  // the D-210 contract explicitly allows — "nothing stops the owner minting one
  // by hand" — and the reason `pending` exists in the lifecycle at all.
  | 'booking';

export type ComposeRouteStage =
  | 'drafting'
  | 'committing'
  | 'committed'
  | 'error';

export type ComposeContactUpsertCaller = (
  args: {
    email: string;
    name?: string;
    last_interaction?: number;
    first_seen?: number;
    phone?: string;
    company?: string;
  },
) => Promise<{ contact: ContactRecord }>;

export type ComposeWorkEntityUpsertCaller = (
  args: WorkEntityUpsertRpcRequest,
) => Promise<WorkEntityUpsertRpcResponse>;

interface ComposeCommitConfirmation {
  readonly target: ComposeLocalTargetKind;
  readonly rpc: 'contact.upsert' | 'work_entity.upsert';
  readonly label: string;
  readonly entity_id?: string;
}

export interface ComposeRouteState {
  readonly stage: ComposeRouteStage;
  readonly target: ComposeLocalTargetKind;
  readonly capture_text: string;
  readonly values: Readonly<Record<string, string>>;
  readonly confirmation: ComposeCommitConfirmation | null;
  readonly error: string | null;
}

export interface BootstrapComposeRouteOptions {
  readonly root: HTMLElement;
  readonly document?: Document;
  readonly initialCaptureText?: string;
  readonly contactUpsertCaller?: ComposeContactUpsertCaller;
  readonly workEntityUpsertCaller?: ComposeWorkEntityUpsertCaller;
  readonly quickTaskSave?: QuickTaskSaveCallers;
  /** Host chrome can mirror the authoritative commit boundary without
   *  observing or parsing the route's DOM. */
  readonly onStateChange?: (state: ComposeRouteState) => void;
}

export interface ComposeRoute {
  readonly getState: () => ComposeRouteState;
  /** True when any target still owns user-entered values, including drafts
   *  parked behind a different target chip. */
  readonly hasUnsavedChanges: () => boolean;
  readonly selectTarget: (target: ComposeLocalTargetKind) => void;
  readonly setCaptureText: (text: string) => void;
  readonly setFieldValues: (values: Readonly<Record<string, string>>) => void;
  readonly commitDraft: () => Promise<void>;
  readonly discardTaskRecovery: () => boolean;
  readonly hasUnconfirmedTaskSave: () => boolean;
  readonly dispose: () => void;
}

export interface ComposeTargetModel {
  readonly kind: ComposeLocalTargetKind;
  readonly label: string;
  readonly rpc: 'contact.upsert' | 'work_entity.upsert';
  readonly fields: readonly ComposeFieldModel[];
}

export interface ComposeFieldModel {
  readonly key: string;
  readonly label: string;
  /** ⚠ `datetime-local` exists for the booking SLOT and nothing else. A
   *  date-only input resolves to midnight, so a same-day start and end would be
   *  EQUAL — and the store refuses `slot_end_at` that is not after
   *  `slot_start_at`. The value reaches `dateValue` carrying a `T`, which
   *  parses it as the owner's LOCAL time; that is what someone entering an
   *  appointment means. */
  readonly type: 'text' | 'email' | 'textarea' | 'date' | 'datetime-local' | 'select';
  readonly required?: boolean;
  readonly options?: readonly ComposeFieldOption[];
}

export interface ComposeFieldOption {
  readonly value: string;
  readonly label: string;
}

const TASK_PRIORITY_OPTIONS: readonly ComposeFieldOption[] = [
  { value: '', label: 'None' },
  { value: 'low', label: 'Low' },
  { value: 'medium', label: 'Medium' },
  { value: 'high', label: 'High' },
];

const COMMITMENT_DIRECTION_OPTIONS: readonly ComposeFieldOption[] = [
  { value: 'outbound', label: 'Outbound' },
  { value: 'inbound', label: 'Inbound' },
  { value: 'internal', label: 'Internal' },
];

const COMMITMENT_DERIVATION_OPTIONS: readonly ComposeFieldOption[] = [
  { value: 'user_declared', label: 'Entered manually' },
  { value: 'mail_extracted', label: 'From an email' },
  { value: 'meeting_extracted', label: 'From a meeting' },
  { value: 'recipe_emitted', label: 'From a recipe' },
  { value: 'peer_received', label: 'From a peer' },
];

const COMMITMENT_EXPIRY_OPTIONS: readonly ComposeFieldOption[] = [
  { value: 'escalate_overdue', label: 'Escalate overdue' },
  { value: 'strict_expire', label: 'Strict expire' },
  { value: 'indefinite', label: 'Indefinite' },
];

// R18 — PROJECT_STATES from contracts; 'active' is the new-project default.
const PROJECT_STATE_OPTIONS: readonly ComposeFieldOption[] = [
  { value: 'active', label: 'Active' },
  { value: 'paused', label: 'Paused' },
  { value: 'completed', label: 'Completed' },
  { value: 'archived', label: 'Archived' },
];

/** ⛔ `pending` IS NOT THE DEFAULT even though it sorts first in the contract —
 *  a booking is born `confirmed`, and the contract pins that by NAME
 *  (`BOOKING_DEFAULT_LIFECYCLE_STATE`) precisely so nobody reaches for
 *  `BOOKING_LIFECYCLE_STATES[0]`. The order below is narrative, matching how a
 *  person reads a lifecycle; the default is set in `seededValues`. */
const BOOKING_LIFECYCLE_OPTIONS: readonly ComposeFieldOption[] = [
  { value: 'pending', label: 'Pending' },
  { value: 'confirmed', label: 'Confirmed' },
  { value: 'completed', label: 'Completed' },
  { value: 'cancelled', label: 'Cancelled' },
  { value: 'no_show', label: 'No show' },
];

export const COMPOSE_LOCAL_TARGETS: readonly ComposeTargetModel[] = [
  {
    kind: 'contact',
    label: 'Contact',
    rpc: 'contact.upsert',
    fields: [
      { key: 'email', label: 'Email', type: 'email', required: true },
      { key: 'name', label: 'Name', type: 'text' },
      { key: 'phone', label: 'Phone', type: 'text' },
      { key: 'company', label: 'Company', type: 'text' },
    ],
  },
  {
    kind: 'task',
    label: 'Task',
    rpc: 'work_entity.upsert',
    fields: [
      { key: 'title', label: 'Title', type: 'text', required: true },
      { key: 'body', label: 'Body', type: 'textarea' },
      { key: 'due_at', label: 'Due', type: 'date' },
      {
        key: 'priority',
        label: 'Priority',
        type: 'select',
        options: TASK_PRIORITY_OPTIONS,
      },
    ],
  },
  {
    kind: 'note',
    label: 'Note',
    rpc: 'work_entity.upsert',
    fields: [
      { key: 'title', label: 'Title', type: 'text' },
      { key: 'body', label: 'Body', type: 'textarea', required: true },
    ],
  },
  {
    kind: 'commitment',
    label: 'Commitment',
    rpc: 'work_entity.upsert',
    fields: [
      {
        key: 'statement',
        label: 'Statement',
        type: 'textarea',
        required: true,
      },
      { key: 'promised_for_at', label: 'Promised for', type: 'date' },
      {
        key: 'direction',
        label: 'Direction',
        type: 'select',
        options: COMMITMENT_DIRECTION_OPTIONS,
      },
      {
        key: 'derivation',
        label: 'Source',
        type: 'select',
        options: COMMITMENT_DERIVATION_OPTIONS,
      },
      {
        key: 'expiry_policy',
        label: 'Expiry policy',
        type: 'select',
        options: COMMITMENT_EXPIRY_OPTIONS,
      },
    ],
  },
  {
    kind: 'project',
    label: 'Project',
    rpc: 'work_entity.upsert',
    fields: [
      { key: 'title', label: 'Title', type: 'text', required: true },
      { key: 'description', label: 'Description', type: 'textarea' },
      { key: 'target_completion_at', label: 'Target completion', type: 'date' },
      { key: 'state', label: 'State', type: 'select', options: PROJECT_STATE_OPTIONS },
    ],
  },
  {
    kind: 'booking',
    label: 'Booking',
    rpc: 'work_entity.upsert',
    fields: [
      // ⚠ The SERVICE, not the customer's name — identity lives on
      // `counterparty_contact_id`, which quick-capture does not set.
      { key: 'title', label: 'What was booked', type: 'text', required: true },
      { key: 'slot_start_at', label: 'Starts', type: 'datetime-local' },
      { key: 'slot_end_at', label: 'Ends', type: 'datetime-local' },
      { key: 'lifecycle_state', label: 'State', type: 'select', options: BOOKING_LIFECYCLE_OPTIONS },
      // `no_show` and `completed` are what an owner counts at the end of a
      // month, and counting needs the value — so it is worth two fields here.
      { key: 'monetary_amount', label: 'Value', type: 'text' },
      { key: 'monetary_currency', label: 'Currency', type: 'text' },
    ],
  },
] as const;

const COMPOSE_TARGET_BY_KIND = new Map(
  COMPOSE_LOCAL_TARGETS.map((target) => [target.kind, target]),
);

const COMPOSE_ROUTE_CHROME_STYLES = `
[${COMPOSE_ROUTE_HOST_ATTR}] {
  --bg-soft: var(--surface-sunk);
  --accent-dim: var(--accent);
  --fail: var(--danger);
  --fail-soft: var(--danger-weak);
  max-width: var(--wc-content-max, 1080px);
  margin: 0 auto;
  padding: 16px;
}
[${COMPOSE_ROUTE_HOST_ATTR}] .compose-header {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-bottom: 14px;
}
[${COMPOSE_ROUTE_HOST_ATTR}] .compose-title {
  margin: 0;
  font-size: 18px;
  font-weight: 650;
}
[${COMPOSE_ROUTE_HOST_ATTR}] .compose-panel {
  display: grid;
  gap: 14px;
  padding: 14px;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: var(--bg);
}
[${COMPOSE_ROUTE_HOST_ATTR}] .compose-label {
  display: grid;
  gap: 6px;
  font-size: 12px;
  font-weight: 600;
  color: var(--fg-muted);
}
[${COMPOSE_ROUTE_HOST_ATTR}] textarea,
[${COMPOSE_ROUTE_HOST_ATTR}] input,
[${COMPOSE_ROUTE_HOST_ATTR}] select {
  width: 100%;
  box-sizing: border-box;
  min-height: var(--wc-control-h, 38px);
  padding: 8px 10px;
  border: 1px solid var(--border-strong);
  border-radius: 4px;
  background: var(--surface);
  color: var(--fg);
  font: inherit;
}
[${COMPOSE_ROUTE_HOST_ATTR}] textarea {
  min-height: 96px;
  resize: vertical;
}
[${COMPOSE_ROUTE_HOST_ATTR}] .compose-targets {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
[${COMPOSE_ROUTE_TARGET_CHIP_ATTR}] {
  min-height: var(--wc-control-h, 38px);
  padding: 6px 12px;
  border: 1px solid var(--border-strong);
  border-radius: 999px;
  background: var(--surface);
  color: var(--fg);
  font: inherit;
  font-size: 12px;
  font-weight: 650;
  cursor: pointer;
}
[${COMPOSE_ROUTE_TARGET_CHIP_ATTR}][data-active="true"] {
  border-color: var(--accent);
  background: var(--accent-weak);
  color: var(--accent-dim);
}
[${COMPOSE_ROUTE_PREVIEW_ATTR}] {
  display: grid;
  gap: 12px;
}
[${COMPOSE_ROUTE_PREVIEW_ATTR}] .compose-fields {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px;
}
[${COMPOSE_ROUTE_PREVIEW_ATTR}] .compose-field-wide {
  grid-column: 1 / -1;
}
[${COMPOSE_ROUTE_STATUS_ATTR}] {
  min-height: 18px;
  font-size: 13px;
  color: var(--fg-muted);
}
[${COMPOSE_ROUTE_ERROR_ATTR}] {
  display: none;
  padding: 8px 10px;
  border: 1px solid var(--fail);
  border-radius: 4px;
  background: var(--fail-soft);
  color: var(--fail);
  font-size: 13px;
}
[${COMPOSE_ROUTE_ERROR_ATTR}][data-active="true"] {
  display: block;
}
[${COMPOSE_ROUTE_COMMIT_ATTR}] {
  justify-self: start;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-height: var(--wc-control-h, 38px);
  padding: 6px 12px;
  border: 1px solid var(--accent);
  border-radius: 4px;
  background: var(--accent);
  color: var(--on-accent);
  font: inherit;
  font-size: 12px;
  font-weight: 650;
  cursor: pointer;
}
[${COMPOSE_ROUTE_HOST_ATTR}] .compose-save-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
[${COMPOSE_ROUTE_TASK_DISCARD_ATTR}] {
  min-height: var(--wc-control-h, 38px);
  padding: 6px 12px;
  border: 1px solid var(--border-strong);
  border-radius: 4px;
  background: var(--surface);
  color: var(--fg);
  font: inherit;
  font-size: 12px;
  cursor: pointer;
}
[${COMPOSE_ROUTE_COMMIT_ATTR}][aria-disabled="true"] {
  cursor: not-allowed;
  opacity: 0.55;
}
[${COMPOSE_ROUTE_CONFIRMATION_ATTR}] {
  display: grid;
  gap: 4px;
  padding: 10px;
  border: 1px solid var(--border-strong);
  border-radius: 6px;
  background: var(--surface);
  font-size: 13px;
  overflow-wrap: anywhere;
}
[${COMPOSE_ROUTE_CONFIRMATION_ATTR}] strong {
  color: var(--accent-dim);
}
@media (max-width: 760px) {
  [${COMPOSE_ROUTE_HOST_ATTR}] {
    padding-bottom: calc(16px + env(safe-area-inset-bottom, 0px));
  }
  [${COMPOSE_ROUTE_HOST_ATTR}] textarea,
  [${COMPOSE_ROUTE_HOST_ATTR}] input,
  [${COMPOSE_ROUTE_HOST_ATTR}] select {
    min-height: 44px;
    font-size: 16px;
  }
  [${COMPOSE_ROUTE_PREVIEW_ATTR}] .compose-fields {
    grid-template-columns: 1fr;
  }
}
`;

export const COMPOSE_ROUTE_STYLES = COMPOSE_ROUTE_CHROME_STYLES;

const removeChildren = (el: HTMLElement): void => {
  while (el.firstChild) el.removeChild(el.firstChild);
};

const errMessage = (err: unknown): string =>
  humanizeRpcError(err);

const nonEmpty = (value: string | undefined): string | undefined => {
  const trimmed = (value ?? '').trim();
  return trimmed.length > 0 ? trimmed : undefined;
};

const dateValue = (value: string | undefined): number | undefined => {
  const trimmed = nonEmpty(value);
  if (trimmed === undefined) return undefined;
  const parsed = Date.parse(trimmed.includes('T') ? trimmed : `${trimmed}T00:00:00.000Z`);
  return Number.isFinite(parsed) ? parsed : undefined;
};

const selectedOption = <T extends string>(
  value: string | undefined,
  allowed: readonly T[],
  fallback: T,
): T => allowed.includes(value as T) ? (value as T) : fallback;

const targetFor = (kind: ComposeLocalTargetKind): ComposeTargetModel => {
  const target = COMPOSE_TARGET_BY_KIND.get(kind);
  if (target === undefined) {
    throw new Error(`Recued does not know what to make: ${kind}`);
  }
  return target;
};

const seededValues = (
  target: ComposeLocalTargetKind,
  captureText: string,
): Record<string, string> => {
  const capture = captureText.trim();
  if (target === 'task') return capture.length > 0 ? { title: capture } : {};
  if (target === 'note') return capture.length > 0 ? { body: capture } : {};
  if (target === 'project') return capture.length > 0 ? { title: capture } : {};
  if (target === 'commitment') {
    return {
      ...(capture.length > 0 ? { statement: capture } : {}),
      direction: 'outbound',
      derivation: 'user_declared',
      expiry_policy: 'escalate_overdue',
    };
  }
  if (target === 'booking') {
    return {
      ...(capture.length > 0 ? { title: capture } : {}),
      lifecycle_state: BOOKING_DEFAULT_LIFECYCLE_STATE,
    };
  }
  return {};
};

const initialState = (
  initialCaptureText: string | undefined,
): ComposeRouteState => {
  const captureText = initialCaptureText ?? '';
  return {
    stage: 'drafting',
    target: 'contact',
    capture_text: captureText,
    values: seededValues('contact', captureText),
    confirmation: null,
    error: null,
  };
};

const contactUpsertArgs = (
  values: Readonly<Record<string, string>>,
): Parameters<ComposeContactUpsertCaller>[0] => {
  const email = nonEmpty(values.email);
  if (email === undefined) throw new Error('Email is required.');
  if (!email.includes('@')) throw new Error('An email address needs an @ in it.');
  const out: Parameters<ComposeContactUpsertCaller>[0] = { email };
  const name = nonEmpty(values.name);
  const phone = nonEmpty(values.phone);
  const company = nonEmpty(values.company);
  if (name !== undefined) out.name = name;
  if (phone !== undefined) out.phone = phone;
  if (company !== undefined) out.company = company;
  return out;
};

const taskUpsertArgs = (
  captureText: string,
  values: Readonly<Record<string, string>>,
): Omit<QuickTaskCreateRequest, 'idempotency_key'> => {
  const title = nonEmpty(values.title) ?? nonEmpty(captureText);
  if (title === undefined) throw new Error('Title is required.');
  const out: Omit<QuickTaskCreateRequest, 'idempotency_key'> = { kind: 'task', title };
  const body = nonEmpty(values.body);
  const due = dateValue(values.due_at);
  const priority = selectedOption<TaskPriority>(values.priority, ['low', 'medium', 'high'], 'medium');
  if (body !== undefined) out.body = body;
  if (due !== undefined) out.due_at = due;
  if (nonEmpty(values.priority) !== undefined) out.priority = priority;
  return out;
};

const workEntityUpsertArgs = (
  target: Exclude<ComposeLocalTargetKind, 'contact'>,
  captureText: string,
  values: Readonly<Record<string, string>>,
): WorkEntityUpsertRpcRequest => {
  if (target === 'task') return taskUpsertArgs(captureText, values);
  if (target === 'note') {
    const body = nonEmpty(values.body) ?? nonEmpty(captureText);
    if (body === undefined) throw new Error('Body is required.');
    const out: { kind: 'note'; body: string; title?: string } = {
      kind: 'note',
      body,
    };
    const title = nonEmpty(values.title);
    if (title !== undefined) out.title = title;
    return out;
  }
  if (target === 'project') {
    const title = nonEmpty(values.title) ?? nonEmpty(captureText);
    if (title === undefined) throw new Error('Title is required.');
    const out: {
      kind: 'project';
      title: string;
      description?: string;
      target_completion_at?: number;
      state?: ProjectState;
    } = { kind: 'project', title };
    const description = nonEmpty(values.description);
    const targetCompletion = dateValue(values.target_completion_at);
    if (description !== undefined) out.description = description;
    if (targetCompletion !== undefined) out.target_completion_at = targetCompletion;
    if (nonEmpty(values.state) !== undefined) {
      out.state = selectedOption<ProjectState>(
        values.state,
        ['active', 'paused', 'completed', 'archived'],
        'active',
      );
    }
    return out;
  }
  if (target === 'booking') {
    const title = nonEmpty(values.title) ?? nonEmpty(captureText);
    if (title === undefined) throw new Error('Type what was booked.');
    const out: {
      kind: 'booking';
      title: string;
      lifecycle_state?: BookingLifecycleState;
      slot_start_at?: number;
      slot_end_at?: number;
      monetary_value?: { amount: string; currency: string };
    } = { kind: 'booking', title };
    const slot = bookingSlot(values);
    const value = bookingValue(values);
    if (slot !== undefined) {
      out.slot_start_at = slot.slot_start_at;
      out.slot_end_at = slot.slot_end_at;
    }
    if (value !== undefined) out.monetary_value = value;
    if (nonEmpty(values.lifecycle_state) !== undefined) {
      out.lifecycle_state = selectedOption<BookingLifecycleState>(
        values.lifecycle_state,
        ['pending', 'confirmed', 'completed', 'cancelled', 'no_show'],
        BOOKING_DEFAULT_LIFECYCLE_STATE,
      );
    }
    // ⛔ `reception_record_id` is NEVER set here. That provenance means "this
    // came from an approved reservation", and the server writes it; accepting
    // it as a field would let a hand-made booking claim a visitor submission
    // that does not exist.
    return out;
  }
  const statement = nonEmpty(values.statement) ?? nonEmpty(captureText);
  if (statement === undefined) throw new Error('Statement is required.');
  const out: {
    kind: 'commitment';
    direction: CommitmentDirection;
    statement: string;
    derivation: CommitmentDerivation;
    promised_for_at?: number;
    expiry_policy?: CommitmentExpiryPolicy;
  } = {
    kind: 'commitment',
    direction: selectedOption<CommitmentDirection>(
      values.direction,
      ['outbound', 'inbound', 'internal'],
      'outbound',
    ),
    statement,
    derivation: selectedOption<CommitmentDerivation>(
      values.derivation,
      [
        'user_declared',
        'mail_extracted',
        'meeting_extracted',
        'recipe_emitted',
        'peer_received',
      ],
      'user_declared',
    ),
  };
  const promisedFor = dateValue(values.promised_for_at);
  const expiryPolicy = selectedOption<CommitmentExpiryPolicy>(
    values.expiry_policy,
    ['strict_expire', 'escalate_overdue', 'indefinite'],
    'escalate_overdue',
  );
  if (promisedFor !== undefined) out.promised_for_at = promisedFor;
  if (nonEmpty(values.expiry_policy) !== undefined) {
    out.expiry_policy = expiryPolicy;
  }
  return out;
};

/** ⛔⛔ THE SLOT IS A PAIR OR IT IS NOTHING. The store refuses a start without
 *  an end ("a start with no end is a corrupt time, not a partly known one") and
 *  refuses an end that is not after the start. Both are enforced HERE so the
 *  owner is told which field to fix, rather than reading a server refusal about
 *  a record they cannot see. ⚠ Absent-entirely is a legitimate state, not an
 *  incomplete one: an owner-authored enquiry exists before a time is agreed. */
const bookingSlot = (
  values: Readonly<Record<string, string>>,
): { slot_start_at: number; slot_end_at: number } | undefined => {
  const start = dateValue(values.slot_start_at);
  const end = dateValue(values.slot_end_at);
  if (start === undefined && end === undefined) return undefined;
  if (start === undefined) throw new Error('Add a start time, or remove the end time.');
  if (end === undefined) throw new Error('Add an end time, or remove the start time.');
  if (end <= start) throw new Error('The end time must be after the start time.');
  return { slot_start_at: start, slot_end_at: end };
};

/** ⛔ AMOUNT AND CURRENCY TOGETHER OR NEITHER — the storage CHECK pairs them,
 *  exactly as `commitment` does. The amount stays a STRING all the way to the
 *  server (decimal, scale 2): parsing it to a float here would round money. */
const bookingValue = (
  values: Readonly<Record<string, string>>,
): { amount: string; currency: string } | undefined => {
  const amount = nonEmpty(values.monetary_amount);
  const currency = nonEmpty(values.monetary_currency);
  if (amount === undefined && currency === undefined) return undefined;
  if (amount === undefined) throw new Error('Add an amount, or remove the currency.');
  if (currency === undefined) throw new Error('Add a currency, or remove the amount.');
  if (!/^-?\d+(\.\d{1,2})?$/.test(amount)) {
    throw new Error('The amount has to be a number with no more than two decimal places.');
  }
  if (!/^[A-Za-z]{3}$/.test(currency)) {
    throw new Error('The currency has to be three letters, like USD.');
  }
  return { amount, currency: currency.toUpperCase() };
};

const workEntityLabel = (
  target: ComposeLocalTargetKind,
  entity: WorkEntity,
): string => {
  const row = entity as unknown as Readonly<Record<string, unknown>>;
  if (target === 'task' && typeof row.title === 'string') return row.title;
  if (target === 'note' && typeof row.title === 'string') return row.title;
  if (target === 'note' && typeof row.body === 'string') return row.body;
  if (target === 'commitment' && typeof row.statement === 'string') {
    return row.statement;
  }
  if (target === 'project' && typeof row.title === 'string') return row.title;
  if (target === 'booking' && typeof row.title === 'string') return row.title;
  if (typeof row.id === 'string') return row.id;
  return targetFor(target).label;
};

const workEntityId = (entity: WorkEntity): string | undefined => {
  const row = entity as unknown as Readonly<Record<string, unknown>>;
  return typeof row.id === 'string' ? row.id : undefined;
};

const statusText = (state: ComposeRouteState): string => {
  if (state.stage === 'committing') return 'Committing draft';
  if (state.stage === 'committed') return 'Committed';
  if (state.stage === 'error') return 'Error';
  return `Drafting ${targetFor(state.target).label}`;
};

export const bootstrapComposeRoute = (
  opts: BootstrapComposeRouteOptions,
): ComposeRoute => {
  const doc = opts.document ?? (globalThis as { document?: Document }).document;
  if (doc === undefined) {
    throw new Error(
      'bootstrapComposeRoute: no document available - pass `opts.document` for non-browser environments',
    );
  }

  if (
    doc.head.querySelector(`style[${COMPOSE_ROUTE_STYLES_MARKER}]`) === null
  ) {
    const style = doc.createElement('style');
    style.setAttribute(COMPOSE_ROUTE_STYLES_MARKER, '');
    style.textContent = COMPOSE_ROUTE_STYLES;
    doc.head.appendChild(style);
  }

  const routeRoot = doc.createElement('div');
  routeRoot.setAttribute(COMPOSE_ROUTE_HOST_ATTR, '');

  const header = doc.createElement('header');
  header.className = 'compose-header';
  const heading = doc.createElement('h1');
  heading.className = 'compose-title';
  heading.setAttribute(COMPOSE_ROUTE_HEADING_ATTR, '');
  heading.textContent = 'Compose';
  header.appendChild(heading);
  routeRoot.appendChild(header);

  const panel = doc.createElement('section');
  panel.className = 'compose-panel';

  const captureLabel = doc.createElement('label');
  captureLabel.className = 'compose-label';
  captureLabel.textContent = 'Capture';
  const capture = doc.createElement('textarea') as HTMLTextAreaElement;
  capture.setAttribute(COMPOSE_ROUTE_INTENT_ATTR, '');
  capture.setAttribute('aria-label', 'Capture text');
  captureLabel.appendChild(capture);
  panel.appendChild(captureLabel);

  const targetGroup = doc.createElement('div');
  targetGroup.className = 'compose-targets';
  targetGroup.setAttribute('role', 'group');
  targetGroup.setAttribute('aria-label', 'Create type');
  const targetButtons = new Map<ComposeLocalTargetKind, HTMLButtonElement>();
  for (const target of COMPOSE_LOCAL_TARGETS) {
    const button = doc.createElement('button') as HTMLButtonElement;
    button.setAttribute('type', 'button');
    button.setAttribute(COMPOSE_ROUTE_TARGET_CHIP_ATTR, target.kind);
    button.textContent = target.label;
    targetButtons.set(target.kind, button);
    targetGroup.appendChild(button);
  }
  panel.appendChild(targetGroup);

  const status = doc.createElement('div');
  status.setAttribute(COMPOSE_ROUTE_STATUS_ATTR, '');
  status.setAttribute('role', 'status');
  status.setAttribute('aria-live', 'polite');
  panel.appendChild(status);

  const error = doc.createElement('div');
  error.setAttribute(COMPOSE_ROUTE_ERROR_ATTR, '');
  error.setAttribute('data-active', 'false');
  error.setAttribute('role', 'alert');
  panel.appendChild(error);

  const draftHost = doc.createElement('div');
  draftHost.setAttribute(COMPOSE_ROUTE_PREVIEW_ATTR, '');
  panel.appendChild(draftHost);
  routeRoot.appendChild(panel);
  opts.root.appendChild(routeRoot);

  let disposed = false;
  const taskCallers = opts.quickTaskSave;
  let taskSave = taskCallers?.recovery?.load() ?? null;
  let keptTaskDraft = taskSave;
  let checkingTaskSave = false;
  const taskRecoveryState = (draft: QuickTaskDraft, error?: string): ComposeRouteState => ({
    stage: 'error', target: 'task', capture_text: draft.captureText, values: draft.values, confirmation: null,
    error: error ?? (draft.phase === 'unconfirmed' ? QUICK_TASK_UNCONFIRMED
      : draft.phase === 'checked' ? QUICK_TASK_CHECKED : 'Your task draft is ready to retry.'),
  });
  let state = taskSave ? taskRecoveryState(taskSave) : initialState(opts.initialCaptureText);
  const targetDrafts = new Map<
    ComposeLocalTargetKind,
    Record<string, string>
  >([[state.target, { ...state.values }]]);
  let renderedConfirmation: HTMLElement | null = null;
  let renderedCommit: HTMLButtonElement | null = null;
  let pendingCommitFocus = false;

  const activeTaskSave = (): QuickTaskDraft | null => state.target === 'task' ? taskSave : null;
  const taskFieldsLocked = (): boolean => {
    const draft = activeTaskSave();
    return draft !== null && draft.phase !== 'retry';
  };
  const keepTaskDraft = (draft: QuickTaskDraft): void => {
    taskSave = draft;
    if (taskCallers?.recovery?.save(draft)) keptTaskDraft = draft;
  };
  const keepTaskEdits = (captureText: string, values: Readonly<Record<string, string>>): void => {
    const draft = activeTaskSave();
    if (draft?.phase === 'retry') keepTaskDraft({ ...draft, captureText, values });
  };
  const taskStatus = (): string => {
    const draft = activeTaskSave();
    if (checkingTaskSave) return 'Checking save';
    if (state.stage === 'error' && draft?.phase === 'unconfirmed') return 'Save unconfirmed';
    if (state.stage === 'error' && draft) return draft.phase === 'checked' ? 'Ready to retry' : 'Save failed';
    return statusText(state);
  };

  const emit = (next: ComposeRouteState): void => {
    state = next;
    if (!disposed) render();
  };

  const setFieldValue = (
    key: string,
    value: string,
  ): void => {
    if (state.stage === 'committing' || taskFieldsLocked()) return;
    state = {
      ...state,
      stage: 'drafting',
      values: { ...state.values, [key]: value },
      confirmation: null,
      error: null,
    };
    targetDrafts.set(state.target, { ...state.values });
    keepTaskEdits(state.capture_text, state.values);
    // Field edits do not change the form's shape. Reset feedback in place so
    // native Tab/select focus is never destroyed by rebuilding every control.
    status.textContent = statusText(state);
    error.textContent = '';
    error.setAttribute('data-active', 'false');
    if (renderedConfirmation !== null) {
      try {
        draftHost.removeChild(renderedConfirmation);
      } catch {
        /* a concurrent full render already detached it */
      }
      renderedConfirmation = null;
    }
  };

  const syncValuesFromDom = (): Record<string, string> => {
    const values: Record<string, string> = { ...state.values };
    const fields = draftHost.querySelectorAll(`[${COMPOSE_ROUTE_FIELD_ATTR}]`);
    for (const field of Array.from(fields)) {
      const key = field.getAttribute(COMPOSE_ROUTE_FIELD_ATTR);
      if (key === null) continue;
      values[key] = (field as HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement).value;
    }
    return values;
  };

  const hasUnsavedChanges = (): boolean => {
    const captureText = disposed ? state.capture_text : capture.value;
    // Closing is safe when the saved browser copy reflects the current outcome.
    const recoverable = taskSave?.phase === keptTaskDraft?.phase
      && taskSave?.request.idempotency_key === keptTaskDraft?.request.idempotency_key ? keptTaskDraft : null;
    if (taskSave && !recoverable) return true;
    const keptCapture = state.target === 'task' && captureText === recoverable?.captureText;
    if (captureText.trim().length > 0 && !keptCapture) return true;

    // Target switches deliberately retain each target's draft. Overlay chrome
    // must therefore inspect the whole draft map, not only the currently
    // rendered fields, before allowing a user dismissal to destroy the route.
    const drafts = new Map(targetDrafts);
    drafts.set(
      state.target,
      disposed ? { ...state.values } : syncValuesFromDom(),
    );
    for (const [target, values] of drafts) {
      const keptTask = target === 'task' ? recoverable : null;
      const baseline = keptTask?.values ?? seededValues(target, '');
      const keys = new Set([
        ...Object.keys(baseline),
        ...Object.keys(values),
      ]);
      for (const key of keys) {
        if ((values[key] ?? '').trim() !== (baseline[key] ?? '').trim()) {
          return true;
        }
      }
    }
    return false;
  };

  const setCaptureText = (text: string): void => {
    if (state.stage === 'committing' || taskFieldsLocked()) return;
    keepTaskEdits(text, state.values);
    emit({
      ...state,
      stage: 'drafting',
      capture_text: text,
      confirmation: null,
      error: null,
    });
  };

  const selectTarget = (target: ComposeLocalTargetKind): void => {
    if (state.stage === 'committing') return;
    const currentValues = syncValuesFromDom();
    targetDrafts.set(state.target, { ...currentValues });
    if (target === state.target) return;
    if (target === 'task' && taskSave) {
      emit(taskRecoveryState(taskSave));
      return;
    }
    const nextValues = {
      ...(targetDrafts.get(target)
        ?? seededValues(target, state.capture_text)),
    };
    targetDrafts.set(target, { ...nextValues });
    emit({
      stage: 'drafting',
      target,
      capture_text: state.capture_text,
      values: nextValues,
      confirmation: null,
      error: null,
    });
  };

  const setFieldValues = (
    values: Readonly<Record<string, string>>,
  ): void => {
    if (state.stage === 'committing' || taskFieldsLocked()) return;
    const next = {
      ...state,
      stage: 'drafting',
      values: { ...state.values, ...values },
      confirmation: null,
      error: null,
    } satisfies ComposeRouteState;
    targetDrafts.set(next.target, { ...next.values });
    keepTaskEdits(next.capture_text, next.values);
    emit(next);
  };

  const confirmWorkEntity = (target: ComposeLocalTargetKind, entity: WorkEntity): void => {
    const resetValues = seededValues(target, '');
    targetDrafts.set(target, { ...resetValues });
    const id = workEntityId(entity);
    emit({
      stage: 'committed', target, capture_text: '', values: resetValues, error: null,
      confirmation: { target, rpc: 'work_entity.upsert', label: workEntityLabel(target, entity),
        ...(id !== undefined ? { entity_id: id } : {}) },
    });
  };

  const confirmTaskSave = (draft: QuickTaskDraft, entity: WorkEntity): void => {
    taskCallers?.recovery?.discard(draft.request.idempotency_key);
    taskSave = null;
    keptTaskDraft = null;
    confirmWorkEntity('task', entity);
  };

  const discardTaskRecovery = (): boolean => {
    if (!taskSave) return true;
    if (taskCallers?.recovery?.discard(taskSave.request.idempotency_key) === false && keptTaskDraft) {
      emit({ ...state, error: 'This draft could not be cleared from the tab. Try discarding it again.' });
      return false;
    }
    const values = seededValues('task', '');
    taskSave = null;
    keptTaskDraft = null;
    targetDrafts.set('task', values);
    if (state.target === 'task') {
      emit({ stage: 'drafting', target: 'task', capture_text: '', values, confirmation: null, error: null });
    }
    return true;
  };

  const checkTaskSave = async (callers: QuickTaskSaveCallers, draft: QuickTaskDraft): Promise<void> => {
    checkingTaskSave = true;
    emit({ ...state, stage: 'committing', error: null });
    try {
      const result = await callers.read(quickTaskId(draft.request));
      if (disposed) return;
      checkingTaskSave = false;
      if (result?.entity === null) {
        const checked: QuickTaskDraft = { ...draft, phase: 'checked' };
        keepTaskDraft(checked);
        emit(taskRecoveryState(checked));
        return;
      }
      const task = confirmedQuickTask(result?.entity, draft.request);
      if (!task) throw new Error('Recued couldn’t verify the saved task. Try checking again.');
      confirmTaskSave(draft, task);
    } catch (cause) {
      if (disposed) return;
      checkingTaskSave = false;
      emit(taskRecoveryState(draft, quickTaskFailure(cause).message));
    }
  };

  const saveTask = async (
    callers: QuickTaskSaveCallers, captureText: string, values: Readonly<Record<string, string>>,
  ): Promise<void> => {
    const previous = taskSave;
    if (previous?.phase === 'unconfirmed') return checkTaskSave(callers, previous);
    const request = previous?.phase === 'checked' ? previous.request : {
      ...taskUpsertArgs(captureText, values), idempotency_key: previous?.request.idempotency_key ?? quickTaskRequestKey(),
    };
    const draft: QuickTaskDraft = { request, captureText, values, phase: 'unconfirmed' };
    keepTaskDraft(draft);
    emit({ ...state, stage: 'committing', capture_text: captureText, values, confirmation: null, error: null });
    try {
      const result = await callers.create(request);
      if (disposed) return;
      const task = confirmedQuickTask(result?.entity, request);
      if (!task) throw new RpcError('outcome_unknown', QUICK_TASK_UNCONFIRMED);
      confirmTaskSave(draft, task);
    } catch (cause) {
      if (disposed) return;
      const failure = quickTaskFailure(cause);
      const uncertain = previous?.phase === 'checked' || failure.uncertain;
      const saved: QuickTaskDraft = { ...draft, phase: uncertain ? 'unconfirmed' : 'retry' };
      keepTaskDraft(saved);
      const message = failure.uncertain ? QUICK_TASK_UNCONFIRMED
        : uncertain ? `${failure.message} The earlier save is still unconfirmed.` : failure.message;
      emit(taskRecoveryState(saved, message));
    }
  };

  const commitDraft = async (): Promise<void> => {
    if (state.stage === 'committing') return;
    const values = syncValuesFromDom();
    const captureText = capture.value;
    const target = state.target;
    targetDrafts.set(target, { ...values });
    try {
      if (target === 'contact') {
        if (opts.contactUpsertCaller === undefined) {
          throw new Error('This server cannot save contacts yet.');
        }
        const args = contactUpsertArgs(values);
        emit({
          ...state,
          stage: 'committing',
          capture_text: captureText,
          values,
          confirmation: null,
          error: null,
        });
        const result = await opts.contactUpsertCaller(args);
        if (disposed) return;
        const resetValues = seededValues(target, '');
        targetDrafts.set(target, { ...resetValues });
        emit({
          stage: 'committed',
          target,
          capture_text: '',
          values: resetValues,
          confirmation: {
            target,
            rpc: 'contact.upsert',
            label: result.contact.name ?? result.contact.email,
            entity_id: result.contact.email,
          },
          error: null,
        });
        return;
      }
      if (target === 'task' && taskCallers) {
        await saveTask(taskCallers, captureText, values);
        return;
      }
      if (opts.workEntityUpsertCaller === undefined) {
        throw new Error('This server cannot save this yet.');
      }
      const args = workEntityUpsertArgs(target, captureText, values);
      emit({
        ...state,
        stage: 'committing',
        capture_text: captureText,
        values,
        confirmation: null,
        error: null,
      });
      const result = await opts.workEntityUpsertCaller(args);
      if (disposed) return;
      confirmWorkEntity(target, result.entity);
    } catch (err) {
      if (disposed) return;
      emit({
        ...state,
        stage: 'error',
        capture_text: captureText,
        values,
        confirmation: null,
        error: errMessage(err),
      });
    }
  };

  const renderField = (
    field: ComposeFieldModel,
    values: Readonly<Record<string, string>>,
    disabled: boolean,
    readOnly: boolean,
  ): HTMLElement => {
    const label = doc.createElement('label');
    label.className =
      field.type === 'textarea' ? 'compose-label compose-field-wide' : 'compose-label';
    label.textContent = `${field.label}${field.required === true ? ' *' : ''}`;
    let control: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;
    if (field.type === 'textarea') {
      control = doc.createElement('textarea') as HTMLTextAreaElement;
    } else if (field.type === 'select') {
      const select = doc.createElement('select') as HTMLSelectElement;
      for (const option of field.options ?? []) {
        const optionEl = doc.createElement('option') as HTMLOptionElement;
        optionEl.value = option.value;
        optionEl.textContent = option.label;
        select.appendChild(optionEl);
      }
      control = select;
    } else {
      const input = doc.createElement('input') as HTMLInputElement;
      input.setAttribute('type', field.type);
      control = input;
    }
    control.setAttribute(COMPOSE_ROUTE_FIELD_ATTR, field.key);
    control.setAttribute('aria-label', field.label);
    if (field.required === true) {
      // Compose owns custom cross-field validation (Capture can seed several
      // targets), so expose the requirement to assistive technology without
      // opting the control into an unrelated native form-submit lifecycle.
      control.setAttribute('aria-required', 'true');
    }
    control.value = values[field.key] ?? '';
    control.disabled = disabled || readOnly && field.type === 'select';
    if (readOnly && field.type !== 'select') control.setAttribute('readonly', '');
    control.addEventListener('input', () => {
      setFieldValue(field.key, control.value);
    });
    control.addEventListener('change', () => {
      setFieldValue(field.key, control.value);
    });
    label.appendChild(control);
    return label;
  };

  const render = (): void => {
    const activeBeforeRender = doc.activeElement as
      | HTMLElement
      | null
      | undefined;
    if (activeBeforeRender === renderedCommit) {
      pendingCommitFocus = true;
    } else if (
      activeBeforeRender !== null
      && activeBeforeRender !== undefined
      && activeBeforeRender !== doc.body
      && activeBeforeRender.isConnected
    ) {
      pendingCommitFocus = false;
    }
    const busy = state.stage === 'committing';
    capture.value = state.capture_text;
    capture.disabled = busy;
    capture.readOnly = taskFieldsLocked();
    for (const [kind, button] of targetButtons) {
      button.disabled = busy;
      button.setAttribute('data-active', kind === state.target ? 'true' : 'false');
      button.setAttribute(
        'aria-pressed',
        kind === state.target ? 'true' : 'false',
      );
    }
    status.textContent = taskStatus();
    error.textContent = state.error ?? '';
    error.setAttribute('data-active', state.error ? 'true' : 'false');

    renderedConfirmation = null;
    renderedCommit = null;
    removeChildren(draftHost);
    const target = targetFor(state.target);
    const fields = doc.createElement('div');
    fields.className = 'compose-fields';
    for (const field of target.fields) {
      fields.appendChild(renderField(field, state.values, busy, taskFieldsLocked()));
    }
    draftHost.appendChild(fields);

    const commit = doc.createElement('button') as HTMLButtonElement;
    commit.setAttribute('type', 'button');
    commit.setAttribute(COMPOSE_ROUTE_COMMIT_ATTR, '');
    const currentTask = activeTaskSave();
    commit.textContent = busy ? checkingTaskSave ? 'Checking…' : 'Committing…'
      : currentTask?.phase === 'unconfirmed' ? 'Check save' : currentTask ? 'Retry save' : `Commit ${target.label}`;
    if (busy) {
      commit.setAttribute('aria-disabled', 'true');
      commit.setAttribute('aria-busy', 'true');
    }
    commit.addEventListener('click', () => {
      void commitDraft();
    });
    renderedCommit = commit;
    if (currentTask && !busy) {
      const actions = doc.createElement('div');
      actions.className = 'compose-save-actions';
      actions.appendChild(commit);
      const discard = doc.createElement('button') as HTMLButtonElement;
      discard.setAttribute('type', 'button');
      discard.setAttribute(COMPOSE_ROUTE_TASK_DISCARD_ATTR, '');
      discard.textContent = 'Discard draft';
      discard.addEventListener('click', () => {
        if (discardTaskRecovery()) draftHost.querySelector<HTMLElement>(`[${COMPOSE_ROUTE_FIELD_ATTR}="title"]`)?.focus();
      });
      actions.appendChild(discard);
      draftHost.appendChild(actions);
    } else draftHost.appendChild(commit);

    if (state.confirmation !== null) {
      const confirmation = doc.createElement('section');
      confirmation.setAttribute(COMPOSE_ROUTE_CONFIRMATION_ATTR, '');
      const title = doc.createElement('strong');
      title.textContent = `Committed ${targetFor(state.confirmation.target).label}`;
      confirmation.appendChild(title);
      const detail = doc.createElement('span');
      detail.textContent = state.confirmation.label;
      confirmation.appendChild(detail);
      if (state.confirmation.entity_id !== undefined) {
        const id = doc.createElement('span');
        id.textContent = state.confirmation.entity_id;
        confirmation.appendChild(id);
      }
      draftHost.appendChild(confirmation);
      renderedConfirmation = confirmation;
    }
    if (pendingCommitFocus && !commit.disabled) {
      pendingCommitFocus = false;
      commit.focus({ preventScroll: true });
    }
    opts.onStateChange?.(state);
  };

  capture.addEventListener('input', () => {
    setCaptureText(capture.value);
  });
  for (const [kind, button] of targetButtons) {
    button.addEventListener('click', () => {
      selectTarget(kind);
    });
  }

  render();

  return {
    getState: () => state,
    hasUnsavedChanges,
    selectTarget,
    setCaptureText,
    setFieldValues,
    commitDraft,
    discardTaskRecovery,
    hasUnconfirmedTaskSave: () => taskSave !== null && taskSave.phase !== 'retry',
    dispose: () => {
      if (disposed) return;
      disposed = true;
      try {
        opts.root.removeChild(routeRoot);
      } catch {
        /* detached fake roots can throw; route state is already inert */
      }
    },
  };
};
