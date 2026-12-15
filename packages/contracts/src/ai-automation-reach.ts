/** D-410 slice 6 — reach at the gate: what an AI automation's AI may read (spec §6, §15.1, §15.4).
 *
 *  An automation reads its case's own conversation, its knowledge set, the sender's own records through the lookups
 *  the owner allows on its source, and data the owner grants by name. Nothing else: not the owner's other mail,
 *  calendar or files, and not the owner's own lookups. The gate checks each read (`catalog-gateway.ts`), not the AI.
 *
 *  **The sender's own records.** A lookup takes a free query (Shopify's `query`), so Recued writes it from the case's
 *  authenticated sender, never from the model, and keeps only the records whose customer field, which Recued declares
 *  for the op, is that sender. Anyone else's record is never read, and a sender whose mail did not pass its sender
 *  check has none. That is a piece for reads, which §3.2's pieces, all about writes, lack (§15.4).
 *
 *  **Limited reach.** The conversation, the knowledge set and the sender's own records: a reply steered by a stranger's
 *  message has nothing private to carry beyond the case and the sender's own. Data granted by name is more, so a cell
 *  that sends to strangers on its own is offered only while there is none (§4's ⚠, `GridSendFacts.reachLimited`). */
import type { ExecutionSource } from './commits.js';
import type { ToolEntry } from './chat.js';
import { aiAutomationOf } from './ai-automation-grid.js';
import { AI_AUTOMATION_BOOKING_APPS, aiAutomationTurnBookingOf, type AiAutomationBookingSetting } from './ai-automation-booking.js';

/** What an automation may read beyond its case and its knowledge set, as the owner allows it on the dish, each by the
 *  op's operation id (`recued-core/shopify.order.search`). The host copies it to the turn's source as it starts the
 *  turn, as it does the grid, so a turn reads what the dish allowed when it began. */
export interface AiAutomationReach {
  /** The sender's own records: lookups Recued can point at a sender (`SENDER_LOOKUPS`). */
  readonly lookups?: readonly string[];
  /** Data the owner grants by name (its own bookings, an order list): read ops the AI reads as they are. Any of them
   *  makes the reach no longer limited. */
  readonly data?: readonly string[];
}

/** At most this many ops in each list: an automation that reads more than this is not one with a reach. */
export const AI_AUTOMATION_REACH_MAX = 20;

/** A lookup of the sender's own records, as Recued declares it for an op (§15.4). */
export interface SenderLookup {
  /** The name the turn asks for it by (`case.lookup`'s `lookup`). */
  readonly name: string;
  /** The op as the chat runs it, by its pack: `<publisher>.<pack>.<operation>`. */
  readonly raw_op_id: string;
  /** The catalog the op is installed in, whose connection it reads through. */
  readonly catalog_slug: string;
  /** The argument that takes the next page's cursor, which the turn may give (`case.lookup`'s `cursor`). */
  readonly cursor_arg: string;
  /** The argument that takes the lookup's free query, which Recued writes. */
  readonly query_arg: string;
  /** The query that finds a sender's records, in the vendor's own search syntax. */
  readonly query: (sender: string) => string;
  /** Where each record keeps its customer's address, from the record (one row of the op's results). A record is the
   *  sender's only when one of them is the sender's address. */
  readonly customer_fields: readonly string[];
}

/** Shopify's search syntax: a field and a quoted value. An address that cannot be quoted names no one. */
const shopifyEmailQuery = (sender: string): string => `email:"${sender}"`;

/** Recued's declarations, by operation id: the lookups an owner may allow today. Held here rather than in the packs,
 *  as slice 2's are, so no pack needs a newer server for them. Shopify's searches take 25 records, the most recently
 *  updated first, so "their most recent" is the first one kept when the customer names none (§6). An order is the
 *  sender's by its own address or by its customer's. */
export const SENDER_LOOKUPS: Readonly<Record<string, SenderLookup>> = {
  'recued-core/shopify.order.search': {
    name: 'shopify_orders', raw_op_id: 'recued-core.shopify.order.search', catalog_slug: 'shopify', cursor_arg: 'after',
    query_arg: 'query', query: shopifyEmailQuery, customer_fields: ['node.email', 'node.customer.email'],
  },
  'recued-core/shopify.customer.search': {
    name: 'shopify_customer', raw_op_id: 'recued-core.shopify.customer.search', catalog_slug: 'shopify', cursor_arg: 'after',
    query_arg: 'query', query: shopifyEmailQuery, customer_fields: ['node.email'],
  },
};

/** An address as the gate compares it: trimmed, lower case. Only an address Recued can quote is one. */
export const reachAddress = (value: unknown): string | undefined => {
  if (typeof value !== 'string') return undefined;
  const address = value.trim().toLowerCase();
  return /^[^\s"\\@]+@[^\s"\\@]+$/u.test(address) ? address : undefined;
};

/** Why a read inside an AI automation was not made, in words for the turn and the owner alike. None says how to get
 *  around it: only the owner widens a reach. */
export const AI_AUTOMATION_REACH_REFUSALS = {
  not_in_reach: 'This automation does not read that: the owner chooses what it may look up.',
  not_a_sender_lookup: 'Recued cannot point that lookup at the sender, so this automation does not read it.',
  sender_not_checked: 'The sender\'s own records are read only when their email passed its sender check, and this one did not.',
} as const;
export type AiAutomationReachRefusal = keyof typeof AI_AUTOMATION_REACH_REFUSALS;

const isOpId = (value: unknown): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= 256 && !/\s/u.test(value);

/** The owner's reach for a dish, checked (`dishes.create` / `dishes.update`): two closed lists of op ids, each without
 *  duplicates and at most `AI_AUTOMATION_REACH_MAX` long; a lookup Recued cannot point at a sender is refused, with
 *  the reason. */
export const parseAiAutomationReach = (value: unknown): { reach: AiAutomationReach } | { error: string } => {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return { error: 'reach must be an object' };
  const raw = value as Record<string, unknown>;
  const unknown = Object.keys(raw).filter((key) => key !== 'lookups' && key !== 'data');
  if (unknown.length > 0) return { error: `reach does not take ${unknown.join(', ')}` };
  const list = (key: 'lookups' | 'data'): readonly string[] | { error: string } | undefined => {
    const items = raw[key];
    if (items === undefined) return undefined;
    if (!Array.isArray(items) || !items.every(isOpId)) return { error: `reach.${key} must be a list of operation ids` };
    if (items.length > AI_AUTOMATION_REACH_MAX) return { error: `reach.${key} takes at most ${String(AI_AUTOMATION_REACH_MAX)}` };
    if (new Set(items).size !== items.length) return { error: `reach.${key} names an op twice` };
    return items;
  };
  const lookups = list('lookups');
  const data = list('data');
  for (const parsed of [lookups, data]) if (parsed !== undefined && 'error' in parsed) return parsed;
  const lookupIds = lookups as readonly string[] | undefined;
  const dataIds = data as readonly string[] | undefined;
  const undeclared = (lookupIds ?? []).filter((id) => SENDER_LOOKUPS[id] === undefined);
  if (undeclared.length > 0) {
    return { error: `Recued cannot point ${undeclared.join(', ')} at the sender, so it cannot be a lookup` };
  }
  const both = (lookupIds ?? []).filter((id) => (dataIds ?? []).includes(id));
  if (both.length > 0) return { error: `${both.join(', ')} is both a lookup and data` };
  return { reach: {
    ...(lookupIds !== undefined && lookupIds.length > 0 ? { lookups: lookupIds } : {}),
    ...(dataIds !== undefined && dataIds.length > 0 ? { data: dataIds } : {}),
  } };
};

/** A limited reach (§6): the conversation, the knowledge set and the sender's own records, and no data by name. */
export const aiAutomationReachLimited = (reach: AiAutomationReach | undefined): boolean => (reach?.data?.length ?? 0) === 0;

/** What the host put on an AI automation's turn for the gate (§15.1): the reach it started with, and whether the
 *  case's sender passed its sender check. Undefined outside an AI automation. A turn whose source carries no reach
 *  reads nothing but its case and its knowledge set. */
export const aiAutomationTurnReachOf = (
  source: ExecutionSource | undefined,
): {
  readonly reach: AiAutomationReach; readonly sender_passed: boolean; readonly case_id?: string;
  /** D-410 part 5c, step 3a — where it books, when it does. */
  readonly booking?: AiAutomationBookingSetting;
} | undefined => {
  const context = aiAutomationOf(source);
  if (context === undefined) return undefined;
  // Checked again here, as anything from a source is: a reach the host did not write as a reach reads as none.
  const parsed = context.reach === undefined ? undefined : parseAiAutomationReach(context.reach);
  const booking = aiAutomationTurnBookingOf(source);
  return {
    reach: parsed !== undefined && 'reach' in parsed ? parsed.reach : {},
    sender_passed: (context.sender_passed as unknown) === true,
    ...(context.case_id !== undefined ? { case_id: context.case_id } : {}),
    ...(booking !== undefined ? { booking } : {}),
  };
};

/** What the gate does with a read inside an AI automation: refuse it, read it as it is (data the owner granted by
 *  name), or read the sender's own records (a lookup, pointed at the sender). */
export type AiAutomationReadDecision =
  | { readonly verdict: 'refused'; readonly cause: AiAutomationReachRefusal }
  | { readonly verdict: 'data' }
  /** D-410 part 5c, step 3a — the owner's free times at the app the automation books on: no data by name. */
  | { readonly verdict: 'free_times' }
  | { readonly verdict: 'lookup'; readonly lookup: SenderLookup; readonly sender: string };

/** The gate's decision for one read inside an AI automation (§6). `sender` is the case's sender's address as the host
 *  keeps it; it counts only while the turn says the sender passed its sender check. */
export const decideAiAutomationRead = (input: {
  readonly operation_id: string;
  readonly reach: AiAutomationReach;
  readonly sender_passed: boolean;
  readonly sender?: string;
  /** D-410 part 5c, step 3a — where the automation books, when it does: its app's read of free times is let through. */
  readonly booking?: AiAutomationBookingSetting;
}): AiAutomationReadDecision => {
  if (input.booking !== undefined && AI_AUTOMATION_BOOKING_APPS[input.booking.app].free_times.operation_id === input.operation_id) {
    return { verdict: 'free_times' };
  }
  if (input.reach.data?.includes(input.operation_id) === true) return { verdict: 'data' };
  if (input.reach.lookups?.includes(input.operation_id) !== true) return { verdict: 'refused', cause: 'not_in_reach' };
  const lookup = SENDER_LOOKUPS[input.operation_id];
  if (lookup === undefined) return { verdict: 'refused', cause: 'not_a_sender_lookup' };
  const sender = input.sender_passed ? reachAddress(input.sender) : undefined;
  if (sender === undefined) return { verdict: 'refused', cause: 'sender_not_checked' };
  return { verdict: 'lookup', lookup, sender };
};

const valueAt = (record: unknown, path: string): unknown => path.split('.').reduce<unknown>(
  (node, segment) => (node !== null && typeof node === 'object' && !Array.isArray(node)
    ? (node as Record<string, unknown>)[segment] : undefined), record);

/** The records a lookup found that are the sender's: one of the declared customer fields holds the sender's address.
 *  A record that names no customer is not the sender's. */
export const senderRecordsOnly = (records: readonly unknown[], lookup: SenderLookup, sender: string): unknown[] => {
  const address = reachAddress(sender);
  if (address === undefined) return [];
  return records.filter((record) => lookup.customer_fields.some((field) => reachAddress(valueAt(record, field)) === address));
};

// ────────────────────────────────────────────────────────────────
// The turn's lookup tool (part 2)
// ────────────────────────────────────────────────────────────────

/** D-410 slice 6 — how a case's turn reads the sender's own records: it names a lookup its reach allows, and nothing
 *  else. It writes no query: the gate writes it from the sender and keeps only the sender's records. An AI automation's
 *  own tool, as `case.reply` is: not a Tier-1 name, so no door, grant switch or MCP list ever has it. */
export const AI_AUTOMATION_LOOKUP_TOOL = 'case.lookup';

/** The lookups a turn may call, by their names, in its reach's order. */
export const aiAutomationLookupNames = (reach: AiAutomationReach | undefined): string[] =>
  (reach?.lookups ?? []).flatMap((id) => { const lookup = SENDER_LOOKUPS[id]; return lookup === undefined ? [] : [lookup.name]; });

/** The lookup a turn named, when its reach holds it: its op id and Recued's declaration. */
export const aiAutomationLookupNamed = (
  reach: AiAutomationReach | undefined, name: unknown,
): { readonly operation_id: string; readonly lookup: SenderLookup } | undefined => {
  if (typeof name !== 'string') return undefined;
  for (const id of reach?.lookups ?? []) {
    const lookup = SENDER_LOOKUPS[id];
    if (lookup !== undefined && lookup.name === name) return { operation_id: id, lookup };
  }
  return undefined;
};

/** ⚠ Model-facing (internal design notes): the lookup tool as a turn sees it, its names the ones its
 *  reach allows. Without names it is the registry's entry, which no turn is offered. Its fields are not identifiers the
 *  turn must have read (`lookup`, `cursor`), so the argument check leaves them be. */
export const aiAutomationLookupToolEntry = (names: readonly string[]): ToolEntry => ({
  name: AI_AUTOMATION_LOOKUP_TOOL,
  tier: 1,
  description: 'Look up the records this case\'s sender has at a connected app, such as their orders. Name the lookup;'
    + ' there is no query to write. Recued finds the records by the sender\'s own address and returns only theirs, the'
    + ' most recently updated first, so it can never show you anyone else\'s.',
  arg_schema: {
    type: 'object',
    required: ['lookup'],
    properties: {
      lookup: { type: 'string', ...(names.length > 0 ? { enum: [...names] } : {}), description: 'Which lookup.' },
      cursor: { type: 'string', description: 'For the next page only: the cursor the previous page of results gave.' },
    },
  },
  topic_tags: ['lookup'],
  classification: 'read',
  concurrency_safe: true,
  risk_tier: 'read',
});

/** The registry's entry: reachable by name, so a call to it is refused or run, never unknown. */
export const AI_AUTOMATION_LOOKUP_TOOL_ENTRY: ToolEntry = aiAutomationLookupToolEntry([]);

/** Why a lookup call was not made, before the gate (the gate's own refusals are `AI_AUTOMATION_REACH_REFUSALS`). */
export const AI_AUTOMATION_LOOKUP_WORDS = {
  unknown: 'This automation has no such lookup. Name one of its lookups.',
  bad_cursor: 'The cursor must be the one a previous page of results gave.',
  no_app: 'The app this lookup reads is not installed, so it was not read.',
  no_account: 'This lookup has no connected account to read through, or more than one and none chosen as the default,'
    + ' so it was not read. The owner chooses it.',
} as const;
