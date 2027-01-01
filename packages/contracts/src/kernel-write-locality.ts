/** Does a held write change ONLY what Recued itself stores?
 *
 *  The approval ask says why an action was held. For the write tier it said
 *  *"Write actions change data outside Recued"* on every write — including a
 *  booking, a commitment and an event on Recued's own local calendar, none of
 *  which leave the server. Found on a live drive of the Calendar Invites pack
 *  (2026-10-07): three approvals in a row told the owner something false about
 *  where their yes would land.
 *
 *  ⛔ A FALSE REASSURANCE IS WORSE THAN A FALSE WARNING. So this answers `true`
 *  only when the write is PROVABLY local, from facts that cannot be wrong:
 *
 *    - a store that has no outside half at all (`shared`, `memory`,
 *      `enrichment`);
 *    - a `booking` or `commitment`, which no pack may ever back with an outside
 *      Source (`WORK_ENTITY_SOURCE_LANDING_CONTRACTS` leaves them out on
 *      purpose, and the build fails if a declarable kind lacks a landing);
 *    - a task / note / project the call itself pins to Recued's built-in
 *      Source — a create naming no `source_id` (the built-in is the only
 *      fallback, D-187) or a qualified `we1:` id naming the built-in. A bare
 *      row id says nothing about which Source the row lives on, so it is not
 *      proof;
 *    - an event on the `local` calendar. That slug is RESERVED for the built-in
 *      calendar: the server refuses to enroll any outside calendar under it
 *      (`RESERVED_CALENDAR_SLUGS`, `collections/calendar/enroll.ts`);
 *    - a saved draft (`mail-draft-create` / `-update`), which the kernel
 *      manifest documents as touching nothing outside Recued.
 *
 *  Everything else answers `false`, and the ask keeps its outside wording. That
 *  is sometimes a false warning (a contact upsert, a local file); it is never a
 *  false reassurance.
 *
 *  Every call the approval covers must be local: a batch holding one event for
 *  the local calendar and one for Google is not a local write. An empty list
 *  means the calls' arguments are unknown, so only the kinds that are local
 *  whatever their arguments qualify. */

import { getKernelOp, kernelOpForBackingSlug } from './kernel-op-registry.js';
import { KITCHEN_DRAFT_FROM_JOB_OP, KITCHEN_DRAFT_IMPORT_OP, KITCHEN_DRAFT_UPDATE_OP } from './kitchen-drafts.js';
import type { IngredientManifest } from './ingredient.js';
import { isRecordsExecutionBinding } from './records.js';
import { RECUED_BUILTIN_SOURCE_ID } from './source-primitive.js';
import { isWorkEntityKind, type WorkEntityKind } from './work-entities.js';
import { parseQualifiedWorkEntityId } from './work-entity-qualified-id.js';
import { isWorkEntitySourceDeclarableKind } from './work-entity-sources.js';

/** The ask's write clause when this proof holds. Shared, not spelled twice: the
 *  composer writes it and the approval card recognises it to drop the warning
 *  colour the outside clause keeps. */
export const WRITE_STAYS_IN_RECUED_CLAUSE = 'Write actions change your data in Recued';

/** The built-in local calendar's reserved instance slug. Mirrors the server's
 *  `DEFAULT_LOCAL_CALENDAR_SLUG`; it is a proof of locality only because the
 *  server refuses to enroll any other calendar under it. */
export const RESERVED_LOCAL_CALENDAR_SLUG = 'local';

/** Kernel stores with no outside half. */
const ALWAYS_LOCAL_ENTITIES: ReadonlySet<string> = new Set(['shared', 'memory', 'enrichment']);

/** Calendar writes whose target is the named instance. `rsvp` is left out on
 *  purpose: a reply is addressed to the organizer. */
const CALENDAR_INSTANCE_WRITES: ReadonlySet<string> = new Set([
  'core.data.calendar.create',
  'core.data.calendar.update',
  'core.data.calendar.delete',
]);

/** Saved drafts. `save-to-mailbox` is not here: it writes into the mailbox. */
const LOCAL_MAIL_WRITES: ReadonlySet<string> = new Set([
  'core.mail.draft.create',
  'core.mail.draft.update',
]);

/** 2026-12-24 — a quote's two reviewed writes. Releasing an accepted quote makes its task and its invoice and marks the
 *  quote won; reviewing its completion closes or reopens that task. Each is one transaction over Recued's own task and
 *  the two books' own records, and sends nothing (`quote-signoff-service.ts`, `quote-completion-service.ts`). ⛔ Not
 *  `approval-workflow.continue` beside them: it can start a recipe, which may reach anywhere. */
const LOCAL_QUOTE_WRITES: ReadonlySet<string> = new Set([
  'core.work-entity.quote-signoff.release',
  'core.work-entity.quote-completion.review',
]);

/** 2026-12-25 — the reviewed changes of the money a customer's invoices record: one payment for several invoices, a
 *  credit, a refund, and the correction of each. Each is one transaction over the books' own records: it adds to their
 *  history, takes nothing out of it, and sends nothing (`customer-*-service.ts`). */
const LOCAL_MONEY_WRITES: ReadonlySet<string> = new Set([
  'core.work-entity.customer-account-payment.apply',
  'core.work-entity.customer-account-payment.correct',
  'core.work-entity.customer-payment.correct',
  'core.work-entity.customer-invoice.credit',
  'core.work-entity.customer-invoice.credit.correct',
  'core.work-entity.customer-refund.apply',
  'core.work-entity.customer-refund.correct',
]);

const nonBlankString = (v: unknown): v is string => typeof v === 'string' && v.trim() !== '';

/** One task / note / project call pinned to the built-in Source by its own args. */
const pinnedToBuiltinSource = (
  kind: WorkEntityKind,
  verb: string,
  args: Readonly<Record<string, unknown>>,
): boolean => {
  const builtin = RECUED_BUILTIN_SOURCE_ID(kind);
  if (verb === 'create') {
    const source = args.source_id;
    return source === undefined || source === null || source === '' || source === builtin;
  }
  const id = args.id;
  if (!nonBlankString(id)) return false;
  try {
    const qualified = parseQualifiedWorkEntityId(id);
    return qualified !== null && qualified.kind === kind && qualified.source_id === builtin;
  } catch {
    return false;
  }
};

/** `idOrSlug` is a `core.*` op id or its backing ingredient slug (a simple-form
 *  kernel step is held under the slug). `calls` holds each covered call's
 *  arguments. */
export const kernelWriteStaysInRecued = (
  idOrSlug: string,
  calls: ReadonlyArray<Readonly<Record<string, unknown>>>,
): boolean => {
  const opId = getKernelOp(idOrSlug) !== undefined ? idOrSlug : kernelOpForBackingSlug(idOrSlug);
  const entry = opId === undefined ? undefined : getKernelOp(opId);
  if (entry === undefined || opId === undefined) return false;

  if (ALWAYS_LOCAL_ENTITIES.has(entry.entity)) return true;
  // This updates the private review from an accepted delivery. It never writes to GitHub.
  if (opId === 'core.webhook.conversation.track') return true;
  // Keeping or dismissing a find only changes the saved campaign.
  if (opId === 'core.work-entity.campaign.decide') return true;
  if (LOCAL_MAIL_WRITES.has(opId) || LOCAL_QUOTE_WRITES.has(opId) || LOCAL_MONEY_WRITES.has(opId)) return true;
  if (opId === KITCHEN_DRAFT_IMPORT_OP || opId === KITCHEN_DRAFT_UPDATE_OP || opId === KITCHEN_DRAFT_FROM_JOB_OP) return true;

  if (entry.entity === 'work') {
    // `core.work-entity.<kind>.<verb>`; `list` / `get` / `read` name no kind.
    const [, , kind, verb] = opId.split('.');
    if (kind === undefined || verb === undefined || !isWorkEntityKind(kind)) return false;
    if (!isWorkEntitySourceDeclarableKind(kind)) return true;
    return calls.length > 0 && calls.every((args) => pinnedToBuiltinSource(kind, verb, args));
  }

  if (CALENDAR_INSTANCE_WRITES.has(opId)) {
    return calls.length > 0
      && calls.every((args) => args.slug === RESERVED_LOCAL_CALENDAR_SLUG);
  }

  return false;
};

/** Whether a write of the `destructive` tier removes nothing all the same: what was recorded before stays in the books'
 *  history, and a later correction puts a mistake right. Its question said "This permanently removes data and cannot be
 *  undone" above its own "What was recorded before stays in the history". ⛔ For the question's words alone: the tier
 *  stays, and with it who may do this and that it asks every time. */
export const kernelWriteKeepsHistory = (idOrSlug: string): boolean => {
  const opId = getKernelOp(idOrSlug) !== undefined ? idOrSlug : kernelOpForBackingSlug(idOrSlug);
  return opId !== undefined && LOCAL_MONEY_WRITES.has(opId);
};

/** The same proof for a pack's own operation, from its installed manifest: it writes the pack's Records, which this
 *  server keeps and nothing sends on (Invoice Book's payment, its invoice's balance). ⛔ Only a binding the installer
 *  stamped counts, never an authored one, and never an operation that also has a vendor's API or a connector: the
 *  engine runs one of those first (`surfaceKindForOperation`). `operation` is the operation's key in the manifest or
 *  its full id, whichever the held call carries; if it names two, both must be proven. */
export const packWriteStaysInRecued = (
  manifest: Pick<IngredientManifest, 'operations' | 'surfaces'> | null | undefined,
  operation: string | undefined,
): boolean => {
  if (operation === undefined) return false;
  const { api, connector, records } = manifest?.surfaces ?? {};
  const keys = Object.entries(manifest?.operations ?? {})
    .filter(([key, spec]) => key === operation || spec.operation_id === operation).map(([key]) => key);
  return keys.length > 0 && keys.every((key) => api?.executes?.[key] === undefined && connector?.executes?.[key] === undefined
    && isRecordsExecutionBinding(records?.executes?.[key]));
};

/** D-329 — the same proof for a held Tier-1 tool call, through the kernel op the tool
 *  writes with: `work.create` its kind's create (it never names a Source), `work.update` its
 *  kind's update or a task's mark-done (by the id it names), a calendar tool its calendar
 *  (absent = the local one), the memory tools the memory store (a forget is an overlay mark
 *  in it), `contact.write` the address book. Any other tool, or arguments that do not say,
 *  answers `false` — `recipe.schedule` among them: its row is local, but the runs it starts
 *  act on their own. */
export const tier1WriteStaysInRecued = (
  tool: string,
  args: Readonly<Record<string, unknown>>,
): boolean => {
  const kind = typeof args.kind === 'string' && isWorkEntityKind(args.kind) ? args.kind : undefined;
  const calendar = { slug: nonBlankString(args.calendar_id) ? args.calendar_id.trim() : RESERVED_LOCAL_CALENDAR_SLUG };
  switch (tool) {
    case 'work.create':
      return kind !== undefined && kernelWriteStaysInRecued(`core.work-entity.${kind}.create`, [{}]);
    case 'work.update':
      return kind !== undefined && kernelWriteStaysInRecued(
        kind === 'task' && args.done !== undefined ? 'core.work-entity.task.mark-done' : `core.work-entity.${kind}.update`,
        [{ id: args.id }],
      );
    case 'calendar.create':
      return kernelWriteStaysInRecued('core.data.calendar.create', [calendar]);
    case 'calendar.update':
      return kernelWriteStaysInRecued('core.data.calendar.update', [calendar]);
    case 'memory.write':
    case 'memory.forget':
      return kernelWriteStaysInRecued('core.memory.write', [{}]);
    // D-336 slice F — the address book has no outside half: its sources (a CRM, a contact
    // book, mail and calendar) sync into it and nothing writes back to them, so a contact an
    // AI adds or changes stays on the server. ⚠ A contact write-back to a Source would make
    // this false; it would then have to name the contact's Source, as a task's does.
    case 'contact.write':
      return true;
    // D-343 slice 2 — the owner's closing records are episodes, kept on the server and written
    // nowhere else.
    case 'episode.record':
      return true;
    // D-419 slice 2 — a goal is a record of the server's own, and running it only reads. What its automations do asks for
    // itself.
    case 'goal.start':
      return true;
    // What the owner has a goal told is kept in that record.
    case 'goal.tell':
      return true;
    default:
      return false;
  }
};
