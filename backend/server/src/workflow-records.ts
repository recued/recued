/** D-410 ruling 23, step 23c — WHERE A WORKFLOW'S RECORD STANDS (spec §20.2, §20.7 need 4).
 *
 *  A record's workflow ends when its record reaches a final state of its kind, or goes. Each kind says it its own way:
 *  - a work record: a task done; a commitment fulfilled, cancelled or expired; a project completed or archived; a
 *    booking completed, cancelled or a no-show; an asset sold, lost or retired. A note ends only by going. A row the
 *    work store keeps tombstoned (`deleted_at`) is gone.
 *  - a pack's Records row: no Records kind declares a final state, so only its going ends it.
 *  - a vendor's record: a deal won or lost (`close_state`, or a raw `status`), an invoice or bill paid or voided
 *    (`status`), from the canonical copy its reconciler keeps (the CRM mirror) or the event that changed it. A record
 *    with no copy here (an invoice, which a watch polls) is not known until its event says.
 *  - a mail fact's thing: one of the mail facts' closed states (paid, delivered, returned, refunded, cancelled), or
 *    closed from the owner's chat, which makes a closed work record for it. One of a kind the owner made with no states
 *    (a colleague's yes) reaches none, ever: what it starts is over once its knots went through (`one_off`, D-444).
 *  Every final state can be undone by a later change: a workflow that ended opens again on its record's next event
 *  (`workflow-store.ts`, `join`). */
import { workflowRecordOfEvent, type WorkEntityKind, type WorkflowRecordRef } from '@recued/contracts';

export type WorkflowRecordStanding =
  /** `one_off`: its kind has no states, so nothing that comes later could say that it is over. */
  | { readonly status: 'open'; readonly title?: string; readonly one_off?: true }
  | { readonly status: 'final'; readonly state: string; readonly title?: string }
  | { readonly status: 'gone'; readonly title?: string }
  /** Nothing here can read it (no store, a Records migration, a vendor's record with no copy). */
  | { readonly status: 'unknown' };

/** The stores each kind is read from; one absent reads as not known. */
export interface WorkflowRecordReaders {
  readonly work?: { readByKind(kind: WorkEntityKind, id: string): object | null };
  readonly records?: {
    ownerGet(owner: { publisher: string; pack_slug: string }, entity: string, id: string): Record<string, unknown> | null;
  };
  readonly vendorMirror?: { list(scope: never, opts: { target_id: string; limit: number }): ReadonlyArray<{ meta: unknown }> };
  /** The mail facts' own read of a thing: its title, whether it is closed, and the work record a chat close made. */
  readonly mailFacts?: { read(thing_id: string): { title?: string; closed: boolean; record?: unknown } | null };
  readonly mailFactThings?: {
    getThing(thing_id: string): { variables: Readonly<Record<string, unknown>> } | null;
    /** A kind the owner made. */
    getCustomType?(type_id: string): { readonly states: readonly string[] } | null;
  };
}

const UNKNOWN: WorkflowRecordStanding = { status: 'unknown' };
const text = (value: unknown): string | undefined =>
  typeof value === 'string' && value.trim().length > 0 ? value.trim() : undefined;
const oneOf = (value: unknown, states: readonly string[]): string | undefined =>
  typeof value === 'string' && states.includes(value) ? value : undefined;
const titled = (value: unknown): { title?: string } => {
  if (value === null || typeof value !== 'object') return {};
  const title = text((value as { title?: unknown }).title) ?? text((value as { name?: unknown }).name);
  return title !== undefined ? { title } : {};
};

/** A work record's final state, by its kind's own field. */
const WORK_FINAL: { readonly [K in WorkEntityKind]?: (row: Readonly<Record<string, unknown>>) => string | undefined } = {
  task: (row) => (row.done === true ? 'done' : undefined),
  commitment: (row) => oneOf(row.lifecycle_state, ['fulfilled', 'cancelled', 'expired']),
  project: (row) => oneOf(row.state, ['completed', 'archived']),
  booking: (row) => oneOf(row.lifecycle_state, ['completed', 'cancelled', 'no_show']),
  asset: (row) => oneOf(row.status, ['sold', 'lost', 'retired']),
};

/** A vendor's record's final state, from its canonical copy: a deal won or lost, an invoice or bill paid or voided. */
export const vendorFinalState = (meta: unknown): string | undefined => {
  if (meta === null || typeof meta !== 'object') return undefined;
  const { close_state, status } = meta as { close_state?: unknown; status?: unknown };
  const closed = text(close_state)?.toLowerCase();
  if (closed === 'won' || closed === 'lost') return closed;
  const said = text(status)?.toLowerCase();
  if (said === 'won' || said === 'lost' || said === 'paid' || said === 'deleted') return said;
  return said === 'voided' || said === 'void' ? 'void' : undefined;
};

/** Where `ref` stands now, read from its kind's store. Never throws: a store that cannot answer says not known. */
export const readWorkflowRecord = (readers: WorkflowRecordReaders, ref: WorkflowRecordRef): WorkflowRecordStanding => {
  try {
    switch (ref.kind) {
      case 'work': {
        if (readers.work === undefined) return UNKNOWN;
        const row = readers.work.readByKind(ref.entity, ref.id) as Readonly<Record<string, unknown>> | null;
        if (row === null) return { status: 'gone' };
        if (typeof row.deleted_at === 'number') return { status: 'gone', ...titled(row) };
        const state = WORK_FINAL[ref.entity]?.(row);
        return state !== undefined ? { status: 'final', state, ...titled(row) } : { status: 'open', ...titled(row) };
      }
      case 'records': {
        if (readers.records === undefined) return UNKNOWN;
        const row = readers.records.ownerGet({ publisher: ref.publisher, pack_slug: ref.pack_slug }, ref.entity, ref.id);
        return row === null ? { status: 'gone' } : { status: 'open', ...titled(row) };
      }
      case 'vendor': {
        const rows = readers.vendorMirror?.list(`connection.api.${ref.vendor}.${ref.entity}` as never, { target_id: ref.id, limit: 1 });
        const meta = rows?.[0]?.meta;
        if (meta === undefined || meta === null) return UNKNOWN;
        const state = vendorFinalState(meta);
        return state !== undefined ? { status: 'final', state, ...titled(meta) } : { status: 'open', ...titled(meta) };
      }
      case 'mail_fact': {
        if (readers.mailFacts === undefined) return UNKNOWN;
        const thing = readers.mailFacts.read(ref.id);
        if (thing === null) return { status: 'gone' };
        const title = text(thing.title) !== undefined ? { title: text(thing.title)! } : {};
        if (thing.closed) {
          return { status: 'final', state: text(readers.mailFactThings?.getThing(ref.id)?.variables.state) ?? 'closed', ...title };
        }
        // Closed from the owner's chat: a closed work record made for it, the thing itself unchanged.
        if (thing.record !== undefined && thing.record !== null) return { status: 'final', state: 'done', ...title };
        const one_off = readers.mailFactThings?.getCustomType?.(ref.type)?.states.length === 0;
        return { status: 'open', ...title, ...(one_off ? { one_off } : {}) };
      }
      default: return UNKNOWN;
    }
  } catch {
    // A store not ready (a Records migration) says nothing yet; the sweep asks again.
    return UNKNOWN;
  }
};

/** What an event says of its record's standing without a read, where it says it: the record's going (`deleted`), or a
 *  vendor's final state on the canonical copy its event carries (whose mirror row a deletion drops). Undefined where
 *  the event does not say, or names no record. */
export const standingOfEvent = (event: unknown): WorkflowRecordStanding | undefined => {
  const ref = workflowRecordOfEvent(event);
  if (ref === undefined) return undefined;
  const e = event as { event_kind?: unknown; type?: unknown; record?: unknown };
  if (e.event_kind === 'deleted' || e.type === 'record.deleted') return { status: 'gone' };
  if (ref.kind !== 'vendor') return undefined;
  const state = vendorFinalState(e.record);
  return state !== undefined ? { status: 'final', state, ...titled(e.record) } : undefined;
};
