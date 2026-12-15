import type { Middleware, TurnContext } from '@recued/middleware';
import { PROSE_FUNCTION_WORDS } from '@recued/middleware-prompt-cache';
import { SITUATION_CONTEXT_MAX_BYTES, type SituationItem, type SituationRef, type SituationResult } from '@recued/contracts';
import type { SituationAccess } from './access.js';
import { situationItemForModel } from './model-projection.js';
import { chatTurnTimeZoneOf } from '../chat-clock.js';
import { ASSET_PROJECTION_CITATION_GUIDANCE, ASSET_COMPARISON_READ_GUIDANCE } from '../chat-source-citations.js';
import { PEOPLE_HINT } from '../chat-people-hint.js';
import { situationPrefetchSourceCapture } from './prefetch-source-citations.js';
import { situationText } from './query.js';
import { isMessengerOwnerVerified } from '../messenger-owner-turn.js';

export const SITUATION_PREFETCH_MIDDLEWARE_ID = 'situation-prefetch';
/** A guard against a lookup that never ends, not a latency target: a missed lookup
 * leaves the model to look the same thing up with a tool, which takes longer than
 * the wait. Before occasions were indexed, a large warehouse missed the old 125 ms
 * on every turn at background priority (about 420 ms; 90 ms at normal priority). */
export const SITUATION_PREFETCH_BUDGET_MS = 2_000;
export const SITUATION_PREFETCH_MAX_BYTES = SITUATION_CONTEXT_MAX_BYTES;
/** 2026-11-30 — the most of the owner's pursuits a turn is shown (`renderPursuitsBlock`). */
export const PREFETCH_PURSUITS_SHOWN = 12;
/** 2026-11-30 (the owner: "a pursuit or any kind, is actually just a tool call away, from any where and whenever", then
 *  "go ahead and do all three") — the owner's pursuits, each with its ref, so a record of something they did toward one
 *  counts toward it. Measured before it (the anytime replay, 30 runs): what the message did not name ("Went for a 5k"
 *  for a half marathon, "scales" for the piano, "Duolingo" for Spanish) was recorded toward nothing 12 times in 12,
 *  even after the model searched; the lookup brings only what the words match. A private one is marked so.
 *  ⚠ Model-facing — `chat-prompt-optimization-log.md`. */
export const PURSUITS_BLOCK_HEADER = 'Their pursuits, each with its ref: when they say they did or skipped something toward one, '
  + 'its episode.record record gives that ref as `pursuit` (a 10 km ride for a cycling pursuit, an hour of flashcards for a language).';
export const renderPursuitsBlock = (rows: readonly Record<string, unknown>[], total: number): string => rows.length === 0 ? '' : [PURSUITS_BLOCK_HEADER,
  ...rows.map((row) => {
    const ref = row.ref as { collection?: unknown; id?: unknown } | undefined;
    return `- ${String((row.what as { value?: unknown } | undefined)?.value ?? '')} ${JSON.stringify({ collection: ref?.collection, id: ref?.id })}${row.private === true ? ' (private)' : ''}`;
  }),
  ...(total > rows.length ? [`And ${String(total - rows.length)} more: situation.query with close: true lists them all for a day.`] : [])].join('\n');
const stripMarkers = (value: unknown): unknown => Array.isArray(value) ? value.map(stripMarkers)
  : value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).filter(([key]) => key !== '__entity').map(([key, item]) => [key, stripMarkers(item)])) : value;
type PrefetchRow = SituationItem & { cluster_id: string; ambiguous?: boolean; citation_source?: Record<string, unknown> } & Record<string, unknown>;
/** A row without the contacts it names by id; `who.value` still names each person. */
const withoutContacts = (row: PrefetchRow): PrefetchRow => {
  const { contacts: _contacts, ...who } = row.who;
  return { ...row, who };
};
/** An asset's details give way before its item does: first to the names of
 * what they held, then entirely. The contacts an item names by id (`who.contacts`)
 * give way first at each step. A row is never dropped for its details or its contacts. */
const leaner = (row: PrefetchRow): PrefetchRow[] => {
  const shapes = (): PrefetchRow[] => {
    if (!row.details) return [row];
    const { details, ...bare } = row;
    const held = (['dates', 'readings', 'settings', 'attributes'] as const).filter(group => details[group] !== undefined);
    return [row, { ...bare, details: { ...(details.class_id ? { class_id: details.class_id } : {}), status: details.status,
      ...(held.length ? { left_out: held } : {}) } }, bare];
  };
  return row.who.contacts?.length ? shapes().flatMap(shape => [shape, withoutContacts(shape)]) : shapes();
};
/** What a capped block leaves out, as the tool's `omitted` and `partial` say it:
 * a model given a block stops looking (D-167), so three rows of seven would
 * otherwise read as all seven. It names the tool since the tool stopped capping:
 * a trip for a family of eight lists every passport there, where the block shows three. */
const coverage = (shown: number, matched: number, partial: boolean): string => {
  const missing = matched - shown;
  return (missing > 0 ? `Shown here: ${shown} of the ${matched} matching items on file. ${missing} ${missing === 1 ? 'is' : 'are'} not listed; situation.query returns every match.\n` : '')
    + (partial ? 'Some sources were too large to search in full, so more may match.\n' : '');
};
const PREFETCH_HEADER = 'Matching situations already on file, with values and source references. Reasons and verdicts explain relevance; set aside matches irrelevant to the request. '
  + 'An ambiguous name has several records: ask which one before acting. Unknown is not outside. '
  + 'A record’s holder does not identify the speaker. Apply personal travel-document constraints only when the traveller is established by the request or supplied context; otherwise ask who is travelling.\n';
/** Whether a row names one of the owner's contacts by id (`who.contacts`, `situationItemForModel`). */
const namesContacts = (row: Record<string, unknown>): boolean => ((row.who as { contacts?: unknown[] } | undefined)?.contacts?.length ?? 0) > 0;
/** 2026-11-27 — a block naming a contact by id says how to read them, as a `work.read` naming a person does
 * (`PEOPLE_HINT`): given only the name, the model searched it and beside a namesake asked which one. */
const headerFor = (rows: readonly Record<string, unknown>[]): string => PREFETCH_HEADER
  + (rows.some(row => row.citation_source) ? 'The citation_source in each JSON row covers only /details in that row. '
    + ASSET_COMPARISON_READ_GUIDANCE + ' ' + ASSET_PROJECTION_CITATION_GUIDANCE + '\n' : '')
  + (rows.some(namesContacts) ? `${PEOPLE_HINT}\n` : '');
const lineOf = (row: unknown): string => JSON.stringify(stripMarkers(row));
const rowsBytes = (rows: readonly Record<string, unknown>[]): number =>
  rows.reduce<number>((sum, row) => sum + Buffer.byteLength(lineOf(row), 'utf8') + 1, 0);
/** The bytes of a block showing every one of `rows`, counted as the renderer counts them. */
const blockBytes = (rows: readonly Record<string, unknown>[], matched: number, partial: boolean): number =>
  Buffer.byteLength(headerFor(rows) + coverage(rows.length, matched, partial), 'utf8') + rowsBytes(rows);
export const renderSituationPrefetch = (payload: readonly Record<string, unknown>[], matched: number, partial: boolean): string => {
  if (!payload.length) return '';
  // Keep the original data selection before spending bytes on source metadata.
  // Aliases can expand: repeat the calculation on the actual protected rows.
  // Each row is counted with the header it brings: a row naming a contact adds the people line.
  const kept: Array<{ row: Record<string, unknown>; source: unknown }> = [];
  for (const original of payload) {
    const { citation_source: source, ...row } = original;
    const candidate = [...kept.map(entry => entry.row), row];
    if (Buffer.byteLength(headerFor(candidate), 'utf8') + rowsBytes(candidate) > SITUATION_PREFETCH_MAX_BYTES) continue;
    kept.push({ row, source });
  }
  while (kept.length && blockBytes(kept.map(entry => entry.row), matched, partial) > SITUATION_PREFETCH_MAX_BYTES) kept.pop();
  const rows = kept.map(entry => entry.row);
  for (const [index, entry] of kept.entries()) {
    if (!entry.source) continue;
    const enriched = { ...entry.row, citation_source: entry.source };
    const candidate = rows.map((row, position) => position === index ? enriched : row);
    if (blockBytes(candidate, matched, partial) <= SITUATION_PREFETCH_MAX_BYTES) rows[index] = enriched;
  }
  return rows.length ? headerFor(rows) + coverage(rows.length, matched, partial) + rows.map(lineOf).join('\n') : '';
};
const refKeyOf = (ref: SituationRef): string => JSON.stringify([ref.collection, ref.id]);
const wordsOf = (value: string): string[] => value.toLocaleLowerCase('en').match(/[\p{L}\p{N}]+/gu) ?? [];
/** The work records "Add records" can add that are situation items, keyed by the id it sends. A project is none. */
const PICKED_WORK_COLLECTIONS: ReadonlySet<string> = new Set(['task', 'note', 'commitment', 'booking']);
/** Whether a message names a record as only a pick puts it there: by the id the lookup keys it by, as JSON strings.
 * "Add records" sends a task, note, commitment or booking as `{"kind":"task","id":"<id>"}`, and the lookup keys its
 * item `{"collection":"task","id":"<id>"}`. It sends an event as `{"kind":"calendar","slug":"<calendar>",
 * "record_id":"<id>"}` ("Chat about this" as `"calendar":"<calendar>"` and `"record_id":"<id>"`), and the lookup
 * keys its item `{"collection":"calendar","id":"<calendar>:<id>"}`, an id `cal:` and 32 hex digits. */
const namesRecord = (message: string) => (ref: SituationRef): boolean => {
  if (PICKED_WORK_COLLECTIONS.has(ref.collection)) return message.includes(JSON.stringify(ref.id));
  if (ref.collection !== 'calendar') return false;
  const colon = ref.id.indexOf(':');
  return colon > 0 && message.includes(JSON.stringify(ref.id.slice(colon + 1))) && message.includes(JSON.stringify(ref.id.slice(0, colon)));
};
/** D-406 follow-up (2026-11-22; events, commitments and bookings 2026-11-27) — a task, note, commitment, booking or
 * event the owner picked settles its own name, as a picked contact does (`createSituationPickSettlement`). The message names the pick by its id (`namesRecord`).
 * Another record of the same title is its namesake, reached through the pick's own title. It is left out, unless the
 * owner's words reach it another way, by a word outside that title in the name of a person or place on it. One the
 * lookup did not bring, which shows nothing to check, is left out of its ambiguity and its count. Measured live:
 * beside a namesake, both rows `ambiguous` under "ask which one before acting" cost about 30% more reasoning and 3 s
 * a turn for a task or note, about 40% for an event, and once in 24 turns a read of the namesake too. */
const pickedRecordNamesakes = (message: string, result: Pick<SituationResult, 'clusters' | 'ambiguous'>,
  personName?: (id: string) => string | undefined): { picked: (ref: SituationRef) => boolean; namesakes: ReadonlySet<string> } => {
  const picked = namesRecord(message);
  const items = result.clusters.flatMap(cluster => cluster.items);
  const byKey = new Map(items.map(item => [refKeyOf(item.ref), item]));
  const titleOf = (item: SituationItem): string => (item.what.value ?? '').toLocaleLowerCase('en');
  // An `ambiguous` entry names a title in lower case, or the people a message named. It is a title's when a record
  // the lookup brought among its choices has that title. The chat's lookup brings two groups at most, so a pick it
  // did not bring is known by its title's entry.
  const titleEntry = (entry: SituationResult['ambiguous'][number]): boolean => entry.choices.some(choice => {
    const item = byKey.get(refKeyOf(choice)); return item !== undefined && titleOf(item) === entry.name;
  });
  const titles = new Set([...items.filter(item => picked(item.ref)).map(titleOf),
    ...result.ambiguous.filter(entry => entry.choices.some(picked) && titleEntry(entry)).map(entry => entry.name)].filter(Boolean));
  const namesakes = new Set<string>();
  if (!titles.size) return { picked, namesakes };
  const tokens = new Set(wordsOf(message).filter(word => [...word].length >= 2 && !PROSE_FUNCTION_WORDS.has(word)));
  for (const ref of [...items.filter(item => titles.has(titleOf(item))).map(item => item.ref),
    ...result.ambiguous.filter(entry => titles.has(entry.name)).flatMap(entry => entry.choices)]) {
    if (picked(ref)) continue;
    const item = byKey.get(refKeyOf(ref));
    const title = new Set(wordsOf(item === undefined ? '' : titleOf(item)));
    const anotherWay = [...(item?.who.value ?? []).flatMap(id => wordsOf(personName?.(id) ?? '')), ...wordsOf(item?.where.value?.name ?? '')]
      .some(word => tokens.has(word) && !title.has(word));
    if (!anotherWay) namesakes.add(refKeyOf(ref));
  }
  return { picked, namesakes };
};
export const createSituationPrefetch = (deps: {
  getAccess: () => SituationAccess | undefined;
  /** A contact's name by an id an item's `who` carries (`situationPersonName`). */
  personName?: (id: string) => string | undefined;
  /** D-406 follow-up (2026-11-20) — for a message carrying a contact the owner picked by its exact id, whether a
   *  person is that contact's namesake, reached only through its name's words (`createSituationPickSettlement`);
   *  null when it carries none. */
  settledByPick?: (message: string) => ((personId: string) => boolean) | null;
  measure?: (name: string, value: number, labels: Record<string, string>) => void;
  budget_ms?: number;
}): Middleware => ({
  id: SITUATION_PREFETCH_MIDDLEWARE_ID,
  async prompt(ctx: TurnContext): Promise<void> {
    // The app's chat, and since D-412 slice 3 a messenger turn whose message came from the connection's enrolled owner
    //   (the owner: "enrolled sender only for now"). 2026-11-30 this was tried for the owner's messenger chat and nothing
    //   arrived: a messenger turn was not aliased (D-213 §5), and the egress drops every lookup part on a turn it does not
    //   alias, on purpose. D-412 slice 2 aliased it.
    if (ctx.source?.channel !== 'chat' && !(ctx.source?.channel === 'messenger' && isMessengerOwnerVerified(ctx.state))) return;
    const access = deps.getAccess(); if (!access) return;
    const measure = deps.measure ?? access.measure;
    const message = [...ctx.history].reverse().find(entry => entry.role === 'user')?.text;
    if (!message?.trim()) return;
    // 2026-11-30 — the owner's pursuits, whatever the message matches: the owner's own sources only (`closingPursuits`).
    try {
      const pursuits = access.closingPursuits?.(ctx.source) ?? [];
      if (pursuits.length > 0) {
        // A situation item's closed shape (`chat-pii-source.ts`): the chat refuses a row that is not one.
        const rows = pursuits.slice(0, PREFETCH_PURSUITS_SHOWN).map(pursuit => ({ ref: pursuit.ref, kind: 'pursuit',
          what: { value: pursuit.title, verdict: 'unknown', basis: 'declared', evidence: [pursuit.ref] }, ...(pursuit.private ? { private: true } : {}) }));
        ctx.prompt.contribute({ role: 'entity', entity: 'situation_item', payload: rows, render: shown => renderPursuitsBlock(shown, pursuits.length) });
      }
    } catch { /* the turn goes on without them, as before */ }
    const controller = new AbortController();
    const started = performance.now();
    const budget = Math.max(1, Math.min(SITUATION_PREFETCH_BUDGET_MS, deps.budget_ms ?? SITUATION_PREFETCH_BUDGET_MS));
    let timer: ReturnType<typeof setTimeout> | undefined;
    let outcome = 'miss'; let hits = 0; let matchedTotal = 0;
    try {
      const timeout = new Promise<null>(resolve => { timer = setTimeout(() => { controller.abort(); resolve(null); }, budget); });
      const capture = situationPrefetchSourceCapture(ctx.state);
      const result = await Promise.race([access.prefetch(message, ctx.source, controller.signal, Boolean(capture)), timeout]);
      if (!result || controller.signal.aborted || performance.now() - started > budget) { outcome = 'timeout'; return; }
      // D-406 follow-up (2026-11-20) — a contact the owner picked settles its own name: a namesake's items are
      // left out, and an ambiguity only between them is none. Before, the pick's own title brought both people's
      // birthdays, each `ambiguous`, under "ask which one before acting" (`chat-picked-contacts.ts`).
      const settles = deps.settledByPick?.(message) ?? null;
      // D-406 follow-up (2026-11-22; events, commitments and bookings 2026-11-27) — so does a task, note,
      // commitment, booking or event the owner picked (`pickedRecordNamesakes`).
      const { picked, namesakes } = pickedRecordNamesakes(message, result, deps.personName);
      const settledAway = (item: SituationItem): boolean => namesakes.has(refKeyOf(item.ref))
        || settles !== null && Boolean(item.who.value?.length) && item.who.value!.every(settles);
      const clusters = settles === null && namesakes.size === 0 ? result.clusters
        : result.clusters.map(cluster => ({ ...cluster, items: cluster.items.filter(item => !settledAway(item)) })).filter(cluster => cluster.items.length > 0);
      const brought = new Set(result.clusters.flatMap(cluster => cluster.items.map(item => refKeyOf(item.ref))));
      const leftOut = new Set([...namesakes, ...result.clusters.flatMap(cluster => cluster.items.filter(settledAway).map(item => refKeyOf(item.ref)))]);
      // Everything the message matched, shown or not; the rows below are at most three of it. A namesake left out
      // that the lookup did not bring is among its `omitted`, and no longer a match.
      const matched = result.omitted - [...namesakes].filter(key => !brought.has(key)).length
        + clusters.reduce((sum, cluster) => sum + cluster.items.length, 0);
      const partial = Boolean(result.partial?.length);
      // Records the owner picked, every one of them, are no ambiguity: the owner said which.
      const ambiguous = new Set(result.ambiguous.flatMap(entry => {
        const choices = entry.choices.filter(choice => !leftOut.has(refKeyOf(choice)));
        return choices.length > 1 && !choices.every(picked) ? choices.map(refKeyOf) : [];
      }));
      const payload: Record<string, unknown>[] = [];
      // Keep the query's consequence/person/name priorities across groups, too.
      // Round-robin only inside each tier: weaker keyword hits must not push a
      // literal name or a named person's second item out of the three-row block.
      const text = situationText({ text: message, surface: 'prefetch' });
      // D-338 — each row says when it happens on the turn's clock, as the tool's items do.
      const zone = chatTurnTimeZoneOf(ctx.state);
      const queues = clusters.map(cluster => cluster.items.map(item => ({ cluster_id: cluster.id, floor: item.consequence === 'floor',
        person: ['match', 'near'].includes(item.who.verdict), direct: text.title(item.what.value ?? ''),
        item: situationItemForModel(item, deps.personName, { zone, isPrivate: access.isPrivate }) })));
      const tiers = [true, false].flatMap(floor => [true, false].flatMap(person => [true, false].map(direct =>
        queues.map(queue => queue.filter(entry => entry.floor === floor && entry.person === person && entry.direct === direct)))));
      for (const tier of tiers) for (let depth = 0; payload.length < 3 && tier.some(queue => depth < queue.length); depth += 1) for (const queue of tier) {
        const next = queue[depth]; if (!next || payload.length >= 3) continue;
        const { cluster_id, item } = next;
        const row: PrefetchRow = { ...item, cluster_id,
          what: { ...item.what, value: item.what.value?.slice(0, 240) ?? null },
          evidence: item.evidence.slice(0, 3),
          ...(ambiguous.has(refKeyOf(item.ref)) ? { ambiguous: true } : {}),
        };
        // A row fits when the block it renders into does, header and count line included.
        // Rows measured as a bare array fitted only because their markers, which rendering
        // strips, happened to leave about that much room.
        const fitting = leaner(row).find(candidate => blockBytes([...payload, candidate], matched, partial) <= SITUATION_PREFETCH_MAX_BYTES);
        if (!fitting) continue;
        payload.push(fitting as unknown as Record<string, unknown>);
      }
      if (!payload.length) return;
      for (const row of payload) {
        const hint = capture?.describe(row as unknown as SituationItem);
        if (hint) row.citation_source = hint;
      }
      // The rows go unmarked: the chat checks each contribution (`chat-pii-source.ts`)
      // and refuses a producer's own `__entity` marker, so the egress gather stamps
      // `situation_item` on each row, and that schema tags the ids of its refs.
      ctx.prompt.contribute({ role: 'entity', entity: 'situation_item', payload, render: rows => {
        const block = renderSituationPrefetch(rows, matched, partial);
        if (block) measure?.('prefetch.egress_bytes', Buffer.byteLength(block, 'utf8'), { outcome: 'injected' });
        return block;
      } });
      // Counted once the chat took the rows: a refused contribution showed nothing.
      hits = payload.length; matchedTotal = matched; outcome = 'hit';
    } catch { outcome = controller.signal.aborted ? 'timeout' : 'withheld'; }
    finally {
      if (timer) clearTimeout(timer);
      controller.abort();
      measure?.('prefetch.lookup_ms', performance.now() - started, { outcome });
      if (hits) {
        measure?.('prefetch.shown_items', hits, { outcome });
        measure?.('prefetch.matched_items', matchedTotal, { outcome });
      }
    }
  },
});
