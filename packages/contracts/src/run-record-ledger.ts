/** D-410 slice 2 — the ledger of which records each run nobody watched made or changed (§8, §15.6; §3.4, 12).
 *
 *  Settles must tell a bill the owner made from one a run nobody watched made or changed (§3.6): a record such a run
 *  made vouches for nothing, so a run that was refused cannot raise a bill and then pay it. Nothing kept that: D-120
 *  links a write only for kernel ops that declare one, never inside a `foreach` or for a vendor's record; Records counts
 *  an automation's write as the owner's; a run's commits go when its history is purged (D-403). So the gate stamps it,
 *  per call, from what the op says it touches: a Records op from its binding (a create's new row, an update's or a
 *  delete's `id`, each write of a batch), any other op from its Record piece. It has history before Settles reads it
 *  (slice 8), and the record's page lists it now (§17), each entry with its run.
 *
 *  Kept while a record it names exists (§15.6): a record's entries go when the record is deleted. */
import type { UnconfirmedSender } from './ai-decided-writes.js';
import type { ExecutionSource } from './commits.js';
import type { IngredientManifest } from './ingredient.js';
import type { OperationSpec } from './ingredient-catalog.js';
import type { OpTermDeclaration } from './op-terms.js';
import { argAtPath, valueAtPath } from './op-term-checks.js';
import { WORK_ENTITY_BUS_PLATFORM, WORK_ENTITY_KINDS, type WorkEntityKind } from './work-entities.js';

/** A record a run made or changed: one of Recued's own Records rows, or a record an op names by an argument. D-410
 *  slice 4b — or one of Recued's own work records (a task, note, commitment, project, booking or asset), as an AI
 *  automation's turn makes one (`work.create`): the record the store keeps, never a read-through Source's. */
export type LedgerRecordRef =
  | { readonly kind: 'records'; readonly publisher: string; readonly pack_slug: string; readonly entity: string; readonly id: string }
  | { readonly kind: 'work'; readonly entity: WorkEntityKind; readonly id: string }
  | {
      readonly kind: 'op'; readonly catalog_slug: string;
      /** What kind of record it is, from the op's name (`bill` for `bill.update`): vendors number each kind apart. */
      readonly resource: string;
      readonly connection?: string; readonly id: string;
    };

export const LEDGER_ACTIONS = ['made', 'changed', 'deleted'] as const;
export type LedgerAction = typeof LEDGER_ACTIONS[number];

/** What one call made or changed, as the gate stamps it. */
export interface LedgerStamp {
  readonly action: LedgerAction;
  readonly record: LedgerRecordRef;
  /** The op that did it, by its qualified id. */
  readonly operation_id: string;
}

/** What started a run nobody watched (§3.4, 6). */
export const LEDGER_RUN_KINDS = ['schedule', 'scheduled_prompt', 'rule', 'ai_automation', 'goal', 'webhook', 'form'] as const;
export type LedgerRunKind = typeof LEDGER_RUN_KINDS[number];

export const ledgerRunKindOf = (source: ExecutionSource | undefined): LedgerRunKind | undefined => {
  if (source === undefined) return undefined;
  switch (source.channel) {
    case 'schedule': return (source as { prompt_schedule?: unknown }).prompt_schedule !== undefined ? 'scheduled_prompt' : 'schedule';
    case 'reactive': return source.goal !== undefined ? 'goal' : source.ai_automation !== undefined ? 'ai_automation' : 'rule';
    case 'webhook': return 'webhook';
    case 'reception': return 'form';
    default: return undefined;
  }
};

/** One ledger entry, as a record's page and a run's page read it. */
export interface RunLedgerEntry {
  readonly action: LedgerAction;
  readonly record: LedgerRecordRef;
  readonly operation_id: string;
  /** The run. D-410 slice 4b — an AI automation's turn (`run_kind: 'ai_automation'`) is no run of its own: its entry
   *  names its case, whose turns did it (the automation's own id when its source names no case), with the
   *  automation as `dish_id` and its recipe as `recipe_id`. */
  readonly run_id: string;
  readonly run_kind: LedgerRunKind;
  readonly at: number;
  readonly recipe_id?: string;
  /** The recipe's name when the entry was read, for "made by Invoice intake". */
  readonly recipe_name?: string;
  /** The automation it ran for, when one did. */
  readonly dish_id?: string;
  readonly trigger_id?: string;
  readonly schedule_id?: string;
  /** D-428 §5.3 — why nothing confirms the sender of the email the run went back to, when nothing did: no standing yes
   *  counts in a run that this record starts. */
  readonly starting_email?: UnconfirmedSender;
}

/** The ledger's key for a record: one string per record, whatever stamped it. */
export const ledgerRecordKey = (ref: LedgerRecordRef): string => ref.kind === 'records'
  ? `records:${ref.publisher}/${ref.pack_slug}/${ref.entity}/${ref.id}`
  : ref.kind === 'work' ? `${ledgerWorkKeyPrefix(ref.entity)}${ref.id}`
    : `op:${ref.catalog_slug}:${ref.connection ?? ''}:${ref.resource}:${ref.id}`;

/** D-410 slice 4b — the start of every key of one kind of work record, the id following it: the work store's own
 *  trigger forgets a record's entries by it when the record's row is deleted, whoever deletes it (§15.6). */
export const ledgerWorkKeyPrefix = (entity: WorkEntityKind): string => `work:${entity}:`;

/** D-410 slice 4b — the work record an event is about, as this ledger names it: a rule's run keeps the record whose
 *  event started it, so the run's page can name the record and, when an AI automation made it, the automation
 *  (§17.1). Undefined for an event about anything else. */
export const ledgerRecordOfEvent = (event: {
  readonly platform?: unknown; readonly slug?: unknown; readonly record_id?: unknown;
} | null | undefined): LedgerRecordRef | undefined => {
  if (event === null || event === undefined || event.platform !== WORK_ENTITY_BUS_PLATFORM) return undefined;
  const { slug: entity, record_id: id } = event;
  return (WORK_ENTITY_KINDS as readonly unknown[]).includes(entity) && typeof id === 'string' && id.length > 0
    ? { kind: 'work', entity: entity as WorkEntityKind, id }
    : undefined;
};

/** D-410 slice 4b — what started a run, when an AI automation made it (§17.1): the record whose event started the
 *  owner's rule, and the entry of the automation that made the record, whose `dish_id` is the automation and whose
 *  `run_id` is its case. */
export interface RunStartedBy {
  readonly record: LedgerRecordRef;
  readonly made: RunLedgerEntry;
  /** The record as its owner reads it (a task's title), while it is kept here. */
  readonly title?: string;
  /** The automation as its owner knows it (its dish's name, else its recipe's), while it exists. */
  readonly automation_name?: string;
  /** D-410 slice 4b — the record is deleted since: in Recently deleted, or gone from its source, so Data would not open
   *  it. A record deleted outright is not kept at all, so its run names nothing. */
  readonly deleted?: true;
}

export const isLedgerRecordRef = (value: unknown): value is LedgerRecordRef => {
  if (value === null || typeof value !== 'object') return false;
  const ref = value as Record<string, unknown>;
  const text = (key: string): boolean => typeof ref[key] === 'string' && (ref[key] as string).length > 0;
  return ref.kind === 'records' ? text('publisher') && text('pack_slug') && text('entity') && text('id')
    : ref.kind === 'op' ? text('catalog_slug') && text('resource') && text('id')
      && (ref.connection === undefined || typeof ref.connection === 'string')
      : ref.kind === 'work' ? (WORK_ENTITY_KINDS as readonly unknown[]).includes(ref.entity) && text('id')
        : false;
};

const idOf = (value: unknown): string | undefined =>
  typeof value === 'string' && value.length > 0 ? value
    : typeof value === 'number' && Number.isFinite(value) ? String(value) : undefined;
const recordIdOf = (result: unknown): string | undefined =>
  idOf((valueAtPath(result, 'record') as { id?: unknown } | undefined)?.id);

const recordsAction = (
  action: unknown, args: unknown, result: unknown,
): { readonly action: LedgerAction; readonly id: string } | undefined => {
  if (action === 'create') {
    const id = recordIdOf(result);
    return id === undefined ? undefined : { action: 'made', id };
  }
  if (action === 'update' || action === 'upsert') {
    const id = recordIdOf(result) ?? idOf(valueAtPath(args, 'id'));
    return id === undefined ? undefined : { action: 'changed', id };
  }
  if (action === 'delete') {
    const id = idOf(valueAtPath(args, 'id')) ?? idOf(valueAtPath(result, 'id'));
    return id === undefined ? undefined : { action: 'deleted', id };
  }
  // A read touches nothing; an import names no row it wrote (`RecordsImportResult` counts them).
  return undefined;
};

/** What one successful call made or changed, read from the op as the gate holds it. `terms` are the op's as the gate
 *  reads them (`operationTermsOf`). Empty when it names no record: a read, an import, a vendor's create (whose new id
 *  no declaration points at), or an op whose terms carry no Record piece. */
export const ledgerStampsFor = (input: {
  readonly manifest: IngredientManifest;
  readonly operation: string;
  readonly args: unknown;
  readonly result: unknown;
  readonly terms?: readonly OpTermDeclaration[];
  readonly connection?: string;
}): readonly LedgerStamp[] => {
  const spec = (input.manifest.operations as Record<string, OperationSpec> | undefined)?.[input.operation];
  const operation_id = spec?.operation_id ?? input.operation;
  const binding = (input.manifest.surfaces as { records?: { executes?: Record<string, unknown> } } | undefined)
    ?.records?.executes?.[input.operation] as {
      action?: unknown; entity?: unknown; owner?: { publisher?: unknown; pack_slug?: unknown };
    } | undefined;
  if (binding !== undefined && binding !== null && typeof binding === 'object') {
    const owner = binding.owner;
    if (typeof owner?.publisher !== 'string' || typeof owner.pack_slug !== 'string') return [];
    const place = { kind: 'records' as const, publisher: owner.publisher, pack_slug: owner.pack_slug };
    if (binding.action === 'batch') {
      const ops = valueAtPath(input.args, 'ops');
      const results = valueAtPath(input.result, 'results');
      if (!Array.isArray(ops) || !Array.isArray(results)) return [];
      return ops.flatMap((op, index): LedgerStamp[] => {
        const entity = (op as { entity?: unknown } | null)?.entity;
        if (typeof entity !== 'string') return [];
        const done = recordsAction((op as { action?: unknown }).action, (op as { args?: unknown }).args, results[index]);
        return done === undefined ? [] : [{ action: done.action, record: { ...place, entity, id: done.id }, operation_id }];
      });
    }
    if (typeof binding.entity !== 'string') return [];
    const done = recordsAction(binding.action, input.args, input.result);
    return done === undefined ? [] : [{ action: done.action, record: { ...place, entity: binding.entity, id: done.id }, operation_id }];
  }
  // Any other op: what its Record piece points at, which the call names by argument; once per record.
  const resource = input.operation.includes('.') ? input.operation.slice(0, input.operation.lastIndexOf('.')) : input.operation;
  const seen = new Set<string>();
  return (input.terms ?? []).flatMap((term): LedgerStamp[] => (term.record?.from ?? []).flatMap((source): LedgerStamp[] => {
    if (!('arg' in source)) return [];
    const id = idOf(argAtPath(input.args, source.arg));
    if (id === undefined) return [];
    const record: LedgerRecordRef = {
      kind: 'op', catalog_slug: input.manifest.slug, resource, id,
      ...(input.connection !== undefined && input.connection.length > 0 ? { connection: input.connection } : {}),
    };
    if (seen.has(ledgerRecordKey(record))) return [];
    seen.add(ledgerRecordKey(record));
    return [{
      action: term.term === 'delete' ? 'deleted' : term.term === 'create_inside' ? 'made' : 'changed',
      record, operation_id,
    }];
  }));
};

/** D-410 slice 9 — the record a term's Settles read reads, as this ledger keys it, so a lift can tell a record the owner
 *  made from one a run nobody watched made or changed (§3.6; §3.4, 12): a Records row by its read's binding, any other
 *  record by the read's resource (`bill` for `bill.get`), as `ledgerStampsFor` keys what a call changed. Undefined when
 *  the term reads no record, or its read names no place. */
export const settlesLedgerRefOf = (input: {
  readonly manifest: IngredientManifest;
  readonly declaration: OpTermDeclaration;
  readonly id: string;
  readonly connection?: string;
}): LedgerRecordRef | undefined => {
  const readOp = input.declaration.settles?.read?.op;
  if (readOp === undefined) return undefined;
  return readLedgerRefOf({ manifest: input.manifest, readOp, id: input.id,
    ...(input.connection !== undefined ? { connection: input.connection } : {}) });
};

/** D-410 ruling 16 — the record one of a pack's reads returned, as this ledger keys it (`settlesLedgerRefOf`'s rule):
 *  for a check of the owner's own, whose evidence a run nobody watched must not have made or changed (§3.8). */
export const readLedgerRefOf = (input: {
  readonly manifest: IngredientManifest;
  readonly readOp: string;
  readonly id: string;
  readonly connection?: string;
}): LedgerRecordRef | undefined => {
  const readOp = input.readOp;
  if (input.id.length === 0) return undefined;
  const binding = (input.manifest.surfaces as { records?: { executes?: Record<string, unknown> } } | undefined)
    ?.records?.executes?.[readOp] as { entity?: unknown; owner?: { publisher?: unknown; pack_slug?: unknown } } | undefined;
  if (binding !== undefined && binding !== null && typeof binding === 'object') {
    const owner = binding.owner;
    if (typeof owner?.publisher !== 'string' || typeof owner.pack_slug !== 'string' || typeof binding.entity !== 'string') {
      return undefined;
    }
    return { kind: 'records', publisher: owner.publisher, pack_slug: owner.pack_slug, entity: binding.entity, id: input.id };
  }
  const resource = readOp.includes('.') ? readOp.slice(0, readOp.lastIndexOf('.')) : readOp;
  return {
    kind: 'op', catalog_slug: input.manifest.slug, resource, id: input.id,
    ...(input.connection !== undefined && input.connection.length > 0 ? { connection: input.connection } : {}),
  };
};
