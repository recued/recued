/** D-410 ruling 23, step 23b — WORKFLOWS: the entry the owner sets, the record a workflow is the life of, and the
 *  workflow's id carried from knot to knot (spec §20.1, §20.7).
 *
 *  A knot is one chain as Done shows it: a run, or a held call of the owner's conversation. A workflow ties knots on a
 *  string: a knot that one knot's end starts joins that knot's workflow, on its branch. Where a record's event starts
 *  a knot (a bill, a deal, an order), the workflow is the record's: one per record in each workflow it enters, reused
 *  for every later event on it, each such event starting a new branch of it. Anything else (a schedule, a run by hand,
 *  a call of a conversation, an event about no record) starts a workflow of its own, whose id is its first knot's.
 *
 *  The owner sets the entry on the workflow: its dish group, or a dish on its own (`workflow_entry`). Unset, it follows
 *  the trigger: a record's event makes the record's workflow. */
import { CRM_ALIAS_VALUES } from './connection-vendors.js';
import { MAIL_FACT_EVENT_ENTITY_TYPE, MAIL_FACT_EVENT_PLATFORM } from './mail-facts.js';
import type { RecipeEventTrigger } from './recipe.js';
import type { RunDecision, RunExitReason } from './run-decisions.js';
import { ledgerRecordKey, ledgerRecordOfEvent, type LedgerRecordRef } from './run-record-ledger.js';
import { WORK_ENTITY_KINDS } from './work-entities.js';

/** Where a workflow starts (§20.1): the life of a record, kept across its events; or one occurrence. */
export const WORKFLOW_ENTRIES = ['record', 'occurrence'] as const;
export type WorkflowEntry = typeof WORKFLOW_ENTRIES[number];
export const isWorkflowEntry = (value: unknown): value is WorkflowEntry =>
  (WORKFLOW_ENTRIES as readonly unknown[]).includes(value);

/** A record's workflow is minted with this prefix. An occurrence's id is its first knot's chain id. */
export const WORKFLOW_ID_PREFIX = 'wf_';

/** The record a workflow is the life of: one of Recued's own work records, a pack's Records row, a vendor's record, or
 *  a thing mail facts fold into. Work records and Records rows are named as the run ledger names them. */
export type WorkflowRecordRef =
  | Extract<LedgerRecordRef, { kind: 'work' }>
  | Extract<LedgerRecordRef, { kind: 'records' }>
  /** A vendor's record as its reconciler publishes it: an entity of `connection.api.<vendor>.<entity>` on one
   *  connection, by its full id (`<vendor>_<entity>_<connection>_<id>`, D-190). Not the ledger's `op` form, which names
   *  the catalog whose op changed it: a vendor's packs number in the several, and its event names none. */
  | { readonly kind: 'vendor'; readonly vendor: string; readonly entity: string; readonly connection: string; readonly id: string }
  /** A thing mail facts fold into (an order, a parcel, a bill: D-315), by its kind and id. */
  | { readonly kind: 'mail_fact'; readonly type: string; readonly id: string };

/** One string per record, whatever event named it. */
export const workflowRecordKey = (ref: WorkflowRecordRef): string => ref.kind === 'vendor'
  ? `vendor:${ref.vendor}:${ref.entity}:${ref.connection}:${ref.id}`
  : ref.kind === 'mail_fact' ? `mail_fact:${ref.type}:${ref.id}` : ledgerRecordKey(ref);

const text = (value: unknown): value is string => typeof value === 'string' && value.length > 0;
const VENDOR_PLATFORM = /^connection\.api\.([a-z][a-z0-9_]*)\.([a-z][a-z0-9_]*)$/u;

export const isWorkflowRecordRef = (value: unknown): value is WorkflowRecordRef => {
  if (value === null || typeof value !== 'object') return false;
  const ref = value as Record<string, unknown>;
  switch (ref.kind) {
    case 'work': return (WORK_ENTITY_KINDS as readonly unknown[]).includes(ref.entity) && text(ref.id);
    case 'records': return text(ref.publisher) && text(ref.pack_slug) && text(ref.entity) && text(ref.id);
    case 'vendor': return text(ref.vendor) && text(ref.entity) && text(ref.connection) && text(ref.id);
    case 'mail_fact': return text(ref.type) && text(ref.id);
    default: return false;
  }
};

/** The record an event that starts a run is about, as a workflow names it: a work record's event, a pack's Records row
 *  as its watcher hands it to the run (`record.created` with its pack as `pack_ref`, `wire-records-outbox.ts`), a
 *  vendor's record as its reconciler or webhook publishes it, a mail fact's thing. Undefined for anything else (mail,
 *  a file, a webhook's delivery, a run's outcome). */
export const workflowRecordOfEvent = (event: unknown): WorkflowRecordRef | undefined => {
  if (event === null || typeof event !== 'object') return undefined;
  const e = event as Record<string, unknown>;
  if (typeof e.type === 'string' && e.type.startsWith('record.') && typeof e.pack_ref === 'string') {
    const slash = e.pack_ref.indexOf('/');
    const publisher = e.pack_ref.slice(0, slash);
    const pack_slug = e.pack_ref.slice(slash + 1);
    return slash > 0 && text(pack_slug) && text(e.kind) && text(e.id)
      ? { kind: 'records', publisher, pack_slug, entity: e.kind, id: e.id } : undefined;
  }
  const work = ledgerRecordOfEvent(e);
  if (work?.kind === 'work') return work;
  if (typeof e.platform !== 'string' || !text(e.record_id) || !text(e.slug)) return undefined;
  if (e.platform === MAIL_FACT_EVENT_PLATFORM) {
    return e.entity_type === MAIL_FACT_EVENT_ENTITY_TYPE ? { kind: 'mail_fact', type: e.slug, id: e.record_id } : undefined;
  }
  const vendor = VENDOR_PLATFORM.exec(e.platform);
  return vendor !== null
    ? { kind: 'vendor', vendor: vendor[1]!, entity: vendor[2]!, connection: e.slug, id: e.record_id } : undefined;
};

/** The raw patterns of the events `workflowRecordOfEvent` names a record for. */
const RECORD_EVENT_PREFIXES = ['data.work.', 'data.connection.api.', `data.${MAIL_FACT_EVENT_PLATFORM}.`, 'record.'] as const;
const ENTITY_VERBS = new Set(['created', 'changed', 'removed']);

/** True when a recipe's trigger starts it on a record's event: a work record, a vendor's (`on: "deal.changed"`, `on:
 *  "hubspot.deal.changed"`), a mail fact's thing (`on: "mail_fact.order"`), or a pack's Records row (`record.*`). */
export const triggerStartsOnARecord = (entry: Pick<RecipeEventTrigger, 'event' | 'on'>): boolean => {
  if (typeof entry.event === 'string') return RECORD_EVENT_PREFIXES.some((prefix) => entry.event!.startsWith(prefix));
  if (typeof entry.on !== 'string') return false;
  if (entry.on === MAIL_FACT_EVENT_PLATFORM || entry.on.startsWith(`${MAIL_FACT_EVENT_PLATFORM}.`)) return true;
  const parts = entry.on.split('.');
  if (!ENTITY_VERBS.has(parts[parts.length - 1]!)) return false;
  return parts.length === 3 || (parts.length === 2 && (CRM_ALIAS_VALUES as readonly string[]).includes(parts[0]!));
};

/** A workflow's entry when the owner set none (§20.1): its first knot's trigger decides. A record's event makes a
 *  record's workflow, so a group of which a recipe starts on one is the life of the record; anything else is one per
 *  occurrence. */
export const defaultWorkflowEntry = (
  recipes: readonly ({ readonly event_triggers?: readonly Pick<RecipeEventTrigger, 'event' | 'on'>[] } | null | undefined)[],
): WorkflowEntry => recipes.some((recipe) => (recipe?.event_triggers ?? []).some(triggerStartsOnARecord))
  ? 'record' : 'occurrence';

/** D-410 ruling 23, step 23c — a workflow is always in one of four states (§20.2): a knot of it runs; one is held, for
 *  the owner or a colleague; it ended (its record reached a final state of its kind, or went, or the owner closed it; a
 *  workflow with no record, or of an email whose kind has no states, once its last knot ended with nothing after it);
 *  or it stalled: not ended, with nothing moving or waiting. Only a record's workflow stalls, as only a record outlives
 *  its knots. */
export const WORKFLOW_STATES = ['moving', 'waiting', 'stalled', 'ended'] as const;
export type WorkflowState = typeof WORKFLOW_STATES[number];
export const isWorkflowState = (value: unknown): value is WorkflowState =>
  (WORKFLOW_STATES as readonly unknown[]).includes(value);

/** D-410 ruling 23, step 23c — the server setting (`RUNTIME_SCHEMA`) for how long a workflow whose knots all went
 *  through, its record still open, stays quiet before it shows in Needs you; the owner can change it (§20.8). */
export const WORKFLOW_QUIET_SETTING = 'workflows.quiet_after_hours';
export const WORKFLOW_QUIET_DEFAULT_HOURS = 24;

/** How a workflow ended. */
export interface WorkflowEnd {
  readonly at: number;
  /** `record`: its record reached a final state of its kind, or went; `owner`: the owner closed it; `knots`: a workflow
   *  with no record, or of an email whose kind has no states, whose last knot ended with nothing after it. */
  readonly by: 'record' | 'owner' | 'knots';
  /** The record's state that ended it, in its kind's words (`done`, `paid`, `won`, `cancelled`, `deleted`). */
  readonly state?: string;
}

/** Why a workflow stalled: the knot whose exit left it with nothing moving or waiting, and that exit. */
export interface WorkflowStall {
  /** When nothing was left moving or waiting. */
  readonly at: number;
  readonly reason: RunExitReason;
  readonly chain_id: string;
  readonly recipe_id?: string;
  readonly dish_id?: string;
}

/** When a stalled workflow shows in Needs you: one a refusal, a failure or an approval nobody answered left, at once;
 *  one whose knots all went through, once it has been quiet `quiet_after_ms` (§20.2, §20.8). */
export const stallDueAt = (stall: Pick<WorkflowStall, 'at' | 'reason'>, quiet_after_ms: number): number =>
  stall.reason === 'done' ? stall.at + quiet_after_ms : stall.at;

/** What left a workflow with nothing moving, in the owner's words: how its last step, named by its recipe, ended. */
export const stallReasonWords = (reason: RunExitReason, recipe: string): string => {
  switch (reason) {
    case 'refused_by_owner': return `You declined ${recipe}`;
    case 'refused_by_colleague': return `A colleague said no to ${recipe}`;
    case 'refused_by_check': return `One of your checks refused ${recipe}`;
    case 'nobody_answered': return `Nobody answered in time for ${recipe}`;
    case 'failed': return `${recipe} failed`;
    case 'replaced': return `A newer version replaced ${recipe}`;
    case 'done': return `Nothing since ${recipe}`;
    default: return `Stopped after ${recipe}`;
  }
};

/** A workflow, as the server keeps it once it is a record's or has more than one knot. */
export interface Workflow {
  readonly workflow_id: string;
  readonly entry: WorkflowEntry;
  /** Where it lives: `group:<group_id>`, `dish:<dish_id>`, or `recipe:<recipe_id>` for a recipe with no dish. */
  readonly container: string;
  /** The record it is the life of (a record's workflow). */
  readonly record?: WorkflowRecordRef;
  readonly opened_at: number;
  /** When its newest knot joined it. */
  readonly last_at: number;
  /** D-410 ruling 23, step 23c — its state, as last checked: when a knot joins or ends, its record changes, the owner
   *  closes it, or the sweep passes. Absent until first checked. */
  readonly state?: WorkflowState;
  /** When it came to that state. */
  readonly state_at?: number;
  /** When its state was last checked: the sweep takes the longest unchecked first. */
  readonly checked_at?: number;
  /** How it ended, while it is ended. */
  readonly end?: WorkflowEnd;
  /** Why it stalled, while it is stalled. */
  readonly stall?: WorkflowStall;
}

/** D-410 ruling 23, step 23c — a stalled workflow as Needs you lists it, due now. */
export interface StalledWorkflow {
  readonly workflow_id: string;
  readonly record: WorkflowRecordRef;
  /** The record's name as its owner reads it (a task's title, a deal's name), while it can be read. */
  readonly title?: string;
  readonly stall: WorkflowStall;
}

/** One knot of a workflow. */
export interface WorkflowKnot {
  /** The run's id, or a held call's hold id. */
  readonly chain_id: string;
  readonly workflow_id: string;
  /** The branch it is on, by its first knot's chain id: each event on a record starts a new branch of its workflow. */
  readonly branch_id: string;
  /** The knot whose end started this one; absent on a branch's first knot. */
  readonly started_by?: string;
  readonly at: number;
  readonly recipe_id?: string;
  readonly dish_id?: string;
  /** D-410 ruling 23, step 23c — when it ended, and why (its exit, §20.3). Absent while it runs or is held. */
  readonly ended_at?: number;
  readonly reason?: RunExitReason;
  /** D-410 ruling 23, step 23d — the knot of a newer version that replaced this one while it was held (§20.4). */
  readonly replaced_by?: string;
  /** D-410 ruling 23, step 23d — a branch's first knot keeps what it was given (the event that started it, as its run
   *  was handed it), so the owner can replay the branch from it (§20.5). Absent on a later knot of a branch, and where
   *  the event was too large to keep (`WORKFLOW_GIVEN_MAX_CHARS`). */
  readonly given?: { readonly event: unknown };
  /** D-410 ruling 23, step 23d — the branch this one replays (§20.5). */
  readonly replay_of?: string;
}

/** D-410 ruling 23, step 23d — the most of a branch's event kept for its replay, as JSON text. */
export const WORKFLOW_GIVEN_MAX_CHARS = 64_000;

/** D-410 ruling 23, step 23e — a knot as the workflow's page shows it: what it was given stays on the server. */
export interface WorkflowKnotView extends Omit<WorkflowKnot, 'given'> {
  /** While it is held: for the owner's approval, or a colleague's yes. */
  readonly held?: 'owner' | 'colleague';
  /** While it waits for a colleague: the check that asked them, by its name ("Ask the boss"). */
  readonly waiting_on?: string;
  /** Who let its held actions through (ruling 22), oldest first. */
  readonly decisions: readonly RunDecision[];
}

/** D-410 ruling 23, step 23e — one branch: an event on the record and what it started, oldest knot first. */
export interface WorkflowBranchView {
  readonly branch_id: string;
  readonly replay_of?: string;
  /** Its first knot kept what it was given, and its record is there: it can be replayed ("Use this version"). */
  readonly replayable: boolean;
  readonly knots: readonly WorkflowKnotView[];
}

/** D-410 ruling 23, step 23e — a workflow's own page: its record, its state, its branches in order (§20.7). */
export interface WorkflowView {
  readonly workflow: Workflow;
  /** The record's name as its owner reads it, while it can be read. */
  readonly title?: string;
  readonly branches: readonly WorkflowBranchView[];
}

/** D-410 ruling 23, step 23e — a record's workflow not ended, as the overview lists it (moving, waiting or stalled),
 *  with its newest knot ("Pay the bill, waiting for the boss"). */
export interface WorkflowSummary {
  readonly workflow: Workflow;
  readonly title?: string;
  readonly last?: Omit<WorkflowKnotView, 'decisions'>;
}

/** What a run-outcome event says of its knot's workflow (`record.workflow_id`, `record.branch_id`), so the knot it
 *  starts joins it. */
export interface KnotWorkflowRef {
  readonly workflow_id: string;
  readonly branch_id: string;
}
