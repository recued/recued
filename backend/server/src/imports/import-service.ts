/** D-437 §4 — imports: a vendor's list of any length, read part by part, looked at by a person, then saved.
 *
 *  The recipe reads one part and shapes it. Everything else is here: running it again from the next place, the vendor's limits,
 *  what went wrong, the review, saving. All an import knows is in the database, so a restart goes on where it was.
 *
 *  §5 — a list can also be handed in by an app, a part with each run of a recipe. From its last part on it is like any other.
 *
 *  ⛔ One step at a time, for all imports together: a vendor never gets two requests at once from them, and everybody else gets
 *  a turn between two steps. */
import { createHash, randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import {
  canonicalJSONStringify, IMPORT_APP_LIST_DAYS, RECORDS_MAX_QUERY_ROWS, recordsPrincipalFromExecutionSource, RpcError,
  type ExecutionSource, type ImportAct, type ImportListRequest, type ImportRecordsPage, type ImportStart, type ImportView, type RecipeDefinition,
  type RecordsExecutionBinding,
} from '@recued/contracts';
import { canonicalRecipeDefinition, hashRecipe } from '@recued/recipes';
import { newRunId } from '@recued/storage';
import type { AgentStopResult } from '../execution/in-flight-registry.js';
import { releasedAtStop, settleWithin, STOP_GRACE_MS } from '../lifecycle/settle-within.js';
import { listPositions } from '../list-positions.js';
import type { RecipeStore } from '../recipe-store.js';
import type { RecordsStore } from '../records/store.js';
import type { ExecuteResponse, ImportRunSettled } from '../types.js';
import { vendorWaits } from '../vendor-waits.js';
import { holdsOf, ONLY_THEIRS, readPart, type ImportSource, type PartDeps, type PartResult } from './import-part.js';
import { createImportSaving, savingProblem } from './import-saving.js';
import { connectionsOf, createImportStore, examplesOf, NO_NUMBERS, numbersOf, type ImportNumbers, type ImportRow } from './import-store.js';
import type { SaveTarget } from './import-target.js';
import { importProgress } from './import-words.js';
import type { ImportYes } from './import-yes.js';

const MINUTE_MS = 60_000;
/** After a failure: five more tries over half an hour. */
const TRY_AGAIN_AFTER_MIN = [1, 2, 4, 8, 15];
/** So many times a vendor may refuse a place before the list is begun again. */
const REFUSALS_OF_A_PLACE = 3;
/** So many parts in a row may bring nothing new, before the list counts as one that does not end. An empty part is ordinary
 *  where a vendor filters its pages, so more of those are let through. */
const PARTS_WITHOUT_NEWS = 25, EMPTY_PARTS = 500;
const CLEARED_AT_ONCE = 2_000;
const TOLD_EVERY_MS = 1_000;
const DAY_MS = 86_400_000;
/** An app that only asks how far its list is, asks for it: said this often, so that asking every second costs nothing. */
const ASKED_FOR_EVERY_MS = 60 * MINUTE_MS;
/** One page of a list for an app: an answer that every app can take. */
const PAGE_BYTES = 1024 * 1024;

/** What the owner is told, at most once for each: it waits for a yes, it stopped, it is finished. */
export type ImportNews = { kind: 'review' | 'stopped' | 'finished'; import: ImportView };

export interface ImportsDeps extends PartDeps {
  db: Database.Database;
  recipes: Pick<RecipeStore, 'get'>;
  records: Pick<RecordsStore, 'compareImport' | 'execute' | 'announceImported' | 'getNamespace'>;
  /** The server's proof that a recipe only reads, and that a run of it costs nothing (`records-usage.ts`). */
  onlyReads(recipe: RecipeDefinition): Promise<boolean>;
  targetOf(op: string): SaveTarget | { refused: string };
  /** Why whoever began it may not save with this now, through this recipe. */
  refusalOf(target: SaveTarget, source: ImportSource, recipe_id: string): { said: string; for_now: boolean } | undefined;
  /** Whether it is one of the owner's own apps, not a customer of theirs; and what the owner calls it. */
  isOwnApp(source: ExecutionSource): boolean;
  appName(source: ExecutionSource): string;
  /** Whose account a connection is (`connection-revision.ts`), and what its owner calls it. */
  accountOf(connection: string): string | undefined;
  connectionName(connection: string): string | undefined;
  /** Open pages read this import again. */
  changed(row: { import_id: string; recipe_id: string }): void;
  tell(news: ImportNews): void;
  /** The one entry in the history, when it is over. */
  record(row: ImportRow, view: ImportView): Promise<void>;
  now?: () => number;
}

const digest = (value: unknown): string => createHash('sha256').update(canonicalJSONStringify(value)).digest('hex');
const conflict = (said: string): RpcError => new RpcError('conflict', said, 409);
const breathe = (): Promise<void> => new Promise((resolve) => { setImmediate(resolve); });
const OWNER = 'user_self';
const whoIs = (source: ExecutionSource): string | null => recordsPrincipalFromExecutionSource(source);
const principalOf = (source: ImportSource): string | null => whoIs(source.execution_source);
const wordsOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

export const createImports = (deps: ImportsDeps) => {
  const now = deps.now ?? Date.now;
  const waits = vendorWaits(deps.db, now), places = listPositions(deps.db, now);
  const store = createImportStore(deps.db, now);
  const saving = createImportSaving({ db: deps.db, store, records: deps.records });
  const stopping = new AbortController();
  const canRun = (): boolean => !stopping.signal.aborted && deps.canRun();

  const targetOf = (row: Pick<ImportRow, 'save'>): SaveTarget | { refused: string } | undefined => (row.save === null ? undefined : deps.targetOf(row.save));
  const sourceOf = (row: ImportRow): ImportSource => JSON.parse(row.source) as ImportSource;
  const isOwners = (row: ImportRow): boolean => principalOf(sourceOf(row)) === OWNER;

  // ── What people see ──
  const view = (row: ImportRow): ImportView => {
    const counted = numbersOf(row), target = targetOf(row), connections = connectionsOf(row);
    const saved = target === undefined || 'refused' in target ? undefined : target;
    const from = connections.map((name) => deps.connectionName(name) ?? name).join(', ');
    const until = Math.max(row.not_before, row.phase === 'reading' ? waits.until(connections) ?? 0 : 0);
    const warnings: string[] = [];
    if (row.phase === 'review' && saved !== undefined) {
      if (row.total !== null && counted.read < row.total) {
        warnings.push(row.handed_in ? `There should be ${row.total}, and ${counted.read} came.`
          : `${from || 'The vendor'} says there are ${row.total}, and ${counted.read} came. One can be missed when another is deleted there meanwhile. Starting over picks it up.`);
      }
      const after = (deps.records.getNamespace(saved.owner)?.quota.row_count ?? 0) + counted.new;
      if (after > RECORDS_MAX_QUERY_ROWS) {
        warnings.push(`${saved.name} would then hold ${after} records. Above ${RECORDS_MAX_QUERY_ROWS} its lists open only with a filter.`);
      }
    }
    return {
      import_id: row.import_id, recipe_id: row.recipe_id, recipe_name: row.recipe_name,
      ...(from !== '' ? { from } : {}), ...(saved !== undefined ? { into: saved.name } : {}),
      ...(isOwners(row) ? {} : { app: deps.appName(sourceOf(row).execution_source) }), ...(row.handed_in ? { handed_in: true as const } : {}),
      phase: row.phase,
      ...(row.halt !== null ? { halted: { by: row.halt, ...(row.reason !== null ? { reason: row.reason } : {}) } } : {}),
      ...(row.halt === null && row.ended_at === null && until > now()
        ? { waiting: { until, reason: row.reason ?? `${from || 'The vendor'} asked Recued to wait.` } } : {}),
      read: counted.read, ...(row.total !== null ? { total: row.total } : {}),
      ...(row.phase === 'review' ? { review: {
        review_id: row.review_id!, new: counted.new, changed: counted.changed, same: counted.same_now, refused: counted.refused_now,
        can_take: (saved?.changes.size ?? 0) > 0, ...(counted.looks > 1 ? { again: true as const } : {}),
        examples: examplesOf(row.examples), warnings,
      } } : {}),
      done: counted.done, to_save: counted.new + counted.changed,
      saved: counted.saved, updated: counted.updated, same: counted.same, left: counted.left, refused: counted.refused,
      problems: examplesOf(row.problems),
      created_at: row.created_at, updated_at: row.updated_at,
      ...(row.ended_at !== null ? { ended_at: row.ended_at, ...(row.reason !== null ? { ended_because: row.reason } : {}) } : {}),
    };
  };

  // Open pages read again at most once a second, and always after the last change.
  const unsaid = new Map<string, string>();
  let toldAt = 0;
  const sayChanged = (atOnce = false): void => {
    if (unsaid.size === 0 || (!atOnce && now() - toldAt < TOLD_EVERY_MS)) return;
    toldAt = now();
    const all = [...unsaid];
    unsaid.clear();
    for (const [import_id, recipe_id] of all) deps.changed({ import_id, recipe_id });
  };
  const update = (row: ImportRow, fields: Parameters<typeof store.update>[1]): void => {
    store.update(row.import_id, { turn: store.nextTurn(), ...fields });
    unsaid.set(row.import_id, row.recipe_id);
  };
  /** ⛔ Not the owner's to look after: an app handed it in, and its user is told there. Once it saves, or they said yes to it, it is. */
  const isTheApps = (row: ImportRow): boolean => row.handed_in === 1 && !isOwners(row) && row.phase !== 'saving' && row.yes_by !== OWNER;
  const tell = (row: ImportRow, kind: ImportNews['kind']): void => { deps.tell({ kind, import: view(store.get(row.import_id)!) }); };

  // ── Steps ──
  const stop = (row: ImportRow, reason: string): void => {
    update(row, { halt: 'problem', reason, not_before: 0 });
    showSaved(row);
    if (!isTheApps(row)) tell(row, 'stopped');
  };
  const tryAgain = (row: ImportRow, reason: string): void => {
    const minutes = TRY_AGAIN_AFTER_MIN[row.tries];
    if (minutes === undefined) stop(row, reason);
    else update(row, { tries: row.tries + 1, not_before: now() + minutes * MINUTE_MS, reason });
  };
  /** The records an import saved show in open pages when it stops saving, not with each batch. */
  const showSaved = (row: ImportRow): void => {
    if (row.phase !== 'saving') return;
    const target = targetOf(row);
    if (target !== undefined && !('refused' in target)) for (const kind of target.kinds) deps.records.announceImported(target.owner, kind);
  };
  /** Its list is not needed any more. The rows go a few at a time (`store.clear`). `because`: nobody ended it. */
  const end = (row: ImportRow, phase: 'finished' | 'cancelled', because?: string): void => {
    places.release(row.import_id);
    update(row, { phase, halt: null, reason: because ?? null, not_before: 0, list: null, position: null, review_id: null, examples: '[]', ended_at: now() });
    showSaved(row);
    const over = store.get(row.import_id)!;
    void deps.record(over, view(over)).catch(() => { /* the import itself keeps its numbers */ });
    // What an app began and the owner never said yes to asked them nothing, and is nothing to tell them.
    if (phase === 'finished' && because === undefined && (isOwners(row) || row.yes_by === OWNER)) tell(row, 'finished');
  };
  const fromTheStart = (row: ImportRow, begun_again: number): void => {
    places.release(row.import_id);
    // What was saved already stays saved, and stays counted.
    const { saved, updated, left, refused } = numbersOf(row);
    update(row, { phase: 'reading', halt: null, reason: null, not_before: 0, tries: 0, refused_places: 0, nothing_new: 0, begun_again,
      list: store.newList(), position: null, place: 0, total: null, account: null, review_id: null, on_changed: null, examples: '[]',
      numbers: JSON.stringify({ ...NO_NUMBERS, saved, updated, left, refused }) });
  };
  const look = (row: ImportRow): void => {
    const counted = numbersOf(row);
    update(row, { phase: 'comparing', place: 0, review_id: null, on_changed: null, examples: '[]', tries: 0,
      numbers: JSON.stringify({ ...counted, new: 0, changed: 0, same_now: 0, refused_now: 0, aside: 0, done: 0, looks: counted.looks + 1 }) });
  };

  const hasRoom = (target: SaveTarget | undefined, { read, bytes }: ImportNumbers): boolean => {
    const quota = target && deps.records.getNamespace(target.owner)?.quota;
    return !quota || (read <= quota.row_limit - quota.row_count && bytes <= quota.byte_limit - quota.payload_bytes);
  };
  /** Keep what a part gave, or decide what its failure means. */
  const settle = (row: ImportRow, result: PartResult, target: SaveTarget | undefined): void => {
    const connections = connectionsOf(row);
    switch (result.kind) {
      case 'not_now': return;
      case 'handed_in': return stop(row, 'The recipe was changed, and no longer reads a list.');
      case 'by_hand': return update(row, { halt: 'pause', reason: null });
      case 'stop': return stop(row, result.said);
      case 'failed': return tryAgain(row, result.said);
      case 'limit':
        // Being told to wait is no failure, however often it happens.
        waits.put(connections, result.wait_ms);
        return update(row, { reason: result.said, tries: 0, ...(connections.length === 0 ? { not_before: now() + (result.wait_ms ?? MINUTE_MS) } : {}) });
      case 'place_lost': {
        if (!result.for_good && row.refused_places + 1 < REFUSALS_OF_A_PLACE) {
          return update(row, { refused_places: row.refused_places + 1, not_before: now() + MINUTE_MS, reason: result.said });
        }
        // Once. A second time it would use up the vendor's allowance day after day.
        return row.begun_again === 0 ? fromTheStart(row, 1)
          : stop(row, `The list was read from the start once more, and its place was lost again: ${result.said}`);
      }
      case 'part': return keep(row, result, target);
    }
  };
  const keep = (row: ImportRow, part: Extract<PartResult, { kind: 'part' }>, target: SaveTarget | undefined): void => {
    if (part.account !== undefined && row.account !== null && part.account !== row.account) {
      return stop(row, `This part came from another account (${part.account}) than the ones before (${row.account}).`);
    }
    if (part.next !== null && row.position !== null && places.placeOf(part.next) === places.placeOf(row.position)) {
      return stop(row, 'The list does not move on: it gave the same place twice.');
    }
    const problem = deps.db.transaction((): string | undefined => {
      const list = row.list ?? store.newList();
      const { added, bytes } = store.keep(list, part.records);
      const counted = numbersOf(row);
      counted.read += added; counted.bytes += bytes;
      const nothing_new = added > 0 ? 0 : row.nothing_new + 1;
      if (part.next === null) places.release(row.import_id); else places.hold(part.next, row.import_id);
      const connections = connectionsOf(row), day_from = now() - row.day_from < DAY_MS ? row.day_from : now();
      waits.answered(connections);
      // The rest of a day's calls is for the owner's other programs. "Try now" reads one part more, and the wait ends when it would have.
      const full = part.next === null ? undefined : waits.nearlyUsedUp(connections);
      update(row, { list, position: part.next, numbers: JSON.stringify(counted), nothing_new, tries: 0, refused_places: 0, day_from,
        not_before: full === undefined ? 0 : day_from + DAY_MS,
        reason: full === undefined ? null : `Most of the calls that ${deps.connectionName(full) ?? full} allows in a day are used. The rest is left to your other programs.`,
        total: part.total ?? row.total, account: part.account ?? row.account });
      if (!hasRoom(target, counted)) return `${target!.name} has no room for this list.`;
      if (part.next !== null && nothing_new >= (part.records.length > 0 ? PARTS_WITHOUT_NEWS : EMPTY_PARTS)) {
        return `The list does not end: its last ${nothing_new} parts had no record that was not there already.`;
      }
      return undefined;
    })();
    const kept = store.get(row.import_id)!;
    if (problem !== undefined) return stop(kept, problem);
    if (part.next !== null) return;
    if (kept.save === null) update(kept, { phase: 'kept' }); else look(kept);
  };

  const recipeNow = (recipe_id: string): { recipe: RecipeDefinition; recipe_digest: string } | undefined => {
    const recipe = deps.recipes.get(recipe_id);
    return recipe === null || recipe.output?.import === undefined ? undefined : { recipe, recipe_digest: hashRecipe(canonicalRecipeDefinition(recipe)) };
  };
  const step = async (row: ImportRow): Promise<void> => {
    const target = targetOf(row);
    if (target !== undefined && 'refused' in target) return stop(row, target.refused);
    if (row.phase === 'reading') {
      const current = recipeNow(row.recipe_id);
      if (current === undefined) return stop(row, 'The recipe that reads this list is gone, or no longer reads one.');
      if (current.recipe_digest !== row.recipe_digest) return stop(row, 'The recipe was changed. Resume reads the list again from the start.');
      const result = await readPart(deps, { request: JSON.parse(row.request) as ImportStart, source: sourceOf(row),
        revisions: JSON.parse(row.revisions) as Record<string, string>, position: row.position, kinds: target?.kinds ?? [] });
      // The owner may have cancelled it or begun again while the vendor answered: then this part belongs to nothing.
      const still = store.get(row.import_id);
      if (stopping.signal.aborted || still?.phase !== 'reading' || still.list !== row.list || still.position !== row.position) return;
      return settle(still, result, target);
    }
    const refusal = deps.refusalOf(target!, sourceOf(row), row.recipe_id);
    if (refusal !== undefined) return refusal.for_now ? update(row, { not_before: now() + MINUTE_MS, reason: refusal.said }) : stop(row, refusal.said);
    if (row.phase === 'comparing') {
      if (saving.compare(row, target!)) return;
      const { new: added, changed } = numbersOf(row);
      if (added + changed === 0) return end(row, 'finished');
      update(row, { phase: 'review', place: 0, review_id: randomUUID() });
      if (!isTheApps(row)) tell(row, 'review');
      return;
    }
    if (saving.save(row, target!, principalOf(sourceOf(row))!)) return;
    // What was not as it had been in the review is still in the list: a look of its own.
    if (numbersOf(row).aside === 0) return end(row, 'finished');
    showSaved(row);
    look(row);
  };
  const work = async (): Promise<void> => {
    for (const row of store.untouched(now() - IMPORT_APP_LIST_DAYS * DAY_MS)) {
      end(row, row.phase === 'kept' ? 'finished' : 'cancelled', `Nobody asked for it for ${IMPORT_APP_LIST_DAYS} days.`);
    }
    while (canRun()) {
      const row = store.next(now());
      if (row === undefined) { if (!store.clear(CLEARED_AT_ONCE)) break; } else {
        try { await step(row); if (row.phase !== 'reading') unsaid.set(row.import_id, row.recipe_id); } catch (error) {
          if (stopping.signal.aborted) return;
          const problem = savingProblem(error), still = store.get(row.import_id);
          if (still === undefined || still.phase !== row.phase) continue;
          if (problem?.for_now) update(still, { not_before: now() + MINUTE_MS, reason: problem.said });
          else if (problem !== undefined || error instanceof RpcError) stop(still, wordsOf(error));
          else tryAgain(still, wordsOf(error));
        }
        sayChanged();
      }
      await breathe();
    }
    sayChanged(true);
  };

  // ── What people do ──
  /** An app sees its own imports, the owner every one. */
  const theirs = (import_id: string, source: ExecutionSource): ImportRow | undefined => {
    const row = store.get(import_id), who = whoIs(source);
    return row !== undefined && who !== null && (who === OWNER || who === principalOf(sourceOf(row))) ? row : undefined;
  };
  const listFor = (source: ExecutionSource, recipe_id?: string): ImportRow[] => {
    const who = whoIs(source);
    return who === null ? [] : store.list(recipe_id, who === OWNER ? undefined : who);
  };
  const resume = (row: ImportRow, own: { source?: string }): void => {
    const revisions = JSON.stringify(accountsOf(connectionsOf(row)));
    const digestNow = recipeNow(row.recipe_id)?.recipe_digest ?? row.recipe_digest;
    // Records shaped by another version of the recipe, or that may be another account's, don't belong in one list.
    const again = row.phase === 'reading' && row.position !== null
      && (digestNow !== row.recipe_digest || (revisions !== row.revisions && row.account === null));
    if (again) fromTheStart(row, 0);
    update(row, { ...own, halt: null, reason: null, not_before: 0, tries: 0, refused_places: 0, nothing_new: 0, begun_again: 0,
      revisions, recipe_digest: digestNow });
    waits.clear(connectionsOf(row));
  };

  type Recipe = NonNullable<ReturnType<typeof recipeNow>>;
  const begin = (request: ImportStart, source: ImportSource, { recipe, recipe_digest }: Recipe, more: Pick<ImportRow, 'same_as'> & Partial<ImportRow>): ImportRow => {
    const at = now();
    return {
      import_id: newRunId(at), recipe_id: request.recipe_id, recipe_name: recipe.metadata.name, request: JSON.stringify(request), source: JSON.stringify(source),
      recipe_digest, save: recipe.output.import?.save ?? null, phase: 'reading', halt: null, reason: null, not_before: 0, day_from: 0,
      tries: 0, refused_places: 0, begun_again: 0, nothing_new: 0, list: null, position: null, place: 0, connections: '[]', revisions: '{}',
      account: null, total: null, handed_in: 0, last_part: null, yes_by: null, numbers: JSON.stringify(NO_NUMBERS), review_id: null, on_changed: null,
      examples: '[]', problems: '[]', turn: store.nextTurn(), created_at: at, updated_at: at, ended_at: null, ...more,
    };
  };
  /** The first part did not come, so nothing was begun: whoever started it reads that run like any other. */
  const notBegun = (first: Exclude<PartResult, { kind: 'part' }>): { answer: ExecuteResponse } => {
    if (first.kind === 'not_now') throw new RpcError('draining', 'The server is not ready. Try again in a moment.', 503);
    if (first.kind === 'handed_in') throw conflict('The recipe was changed just now. Run it again.');
    if ('answer' in first && first.answer !== undefined) return { answer: first.answer };
    throw new RpcError('import_failed', first.said, 502);
  };
  /** §5 — one part of the list an app hands in. The recipe runs for each, so what its steps check holds for every record.
   *  ⛔ Of a part that is refused here nothing is kept, so the app can put it right and hand it in again. */
  const handIn = async (request: ImportStart, source: ImportSource, who: string, current: Recipe, target: SaveTarget | undefined): Promise<{ import: ImportView } | { answer: ExecuteResponse }> => {
    const part = await readPart(deps, { request, source, position: null, kinds: target?.kinds ?? [] });
    if (part.kind === 'part') throw conflict('The recipe was changed just now. Run it again.');
    if (part.kind !== 'handed_in') return notBegun(part);
    const { recipe_id, dish_id } = request, same_as = digest([who, recipe_id, 'list', part.name]), last_part = part.last ? digest(part.records) : null;
    return { import: deps.db.transaction((): ImportView => {
      const before = store.latest(same_as);
      if (before !== undefined && before.phase !== 'adding') {
        if (last_part === null || last_part !== before.last_part) {
          throw conflict(`${before.ended_at === null ? 'This list is closed: its last part has come.' : 'This list is over.'} Hand these records in as another list, under another name.`);
        }
        // Its last part once more: the answer to it was lost. One that something stopped goes on.
        if (before.halt === 'problem') resume(before, { source: JSON.stringify(source) });
        return view(store.get(before.import_id)!);
      }
      if (before !== undefined && before.recipe_digest !== current.recipe_digest) {
        throw conflict('The recipe was changed since this list was begun. Hand its records in again as another list, under another name.');
      }
      if (part.account !== undefined && (before?.account ?? part.account) !== part.account) {
        throw conflict(`This part is from another account (${part.account}) than the ones before (${before!.account}).`);
      }
      // Its settings are the records themselves, and are not kept twice.
      const row = before ?? begin({ recipe_id, ...(dish_id !== undefined ? { dish_id } : {}) }, source, current, { same_as, phase: 'adding', handed_in: 1, list: store.newList() });
      if (before === undefined) store.insert(row);
      const { added, bytes } = store.keep(row.list!, part.records), counted = numbersOf(row);
      counted.read += added; counted.bytes += bytes;
      if (!hasRoom(target, counted)) throw new RpcError('import_cannot_save', `${target!.name} has no room for this list.`, 409);
      update(row, { source: JSON.stringify(source), numbers: JSON.stringify(counted), last_part, total: part.total ?? row.total, account: part.account ?? row.account });
      if (part.last) look(store.get(row.import_id)!);
      return view(store.get(row.import_id)!);
    })() };
  };

  const act = (request: ImportAct, source: ImportSource): ImportView => {
    const row = theirs(request.import_id, source.execution_source);
    if (row === undefined) throw new RpcError('not_found', 'There is no such import.', 404);
    const refuse = (): never => { throw conflict('This import is somewhere else by now. Look at it again.'); };
    if (row.ended_at !== null) return refuse();
    // It goes on for whichever browser, or key, of the same one acted last. When the owner acts, an app's stays the app's.
    const who = principalOf(source), own = who === principalOf(sourceOf(row)) ? { source: JSON.stringify(source) } : {};
    switch (request.do) {
      case 'pause':
        if (row.halt !== null || row.phase === 'review' || row.phase === 'kept' || row.phase === 'adding') return refuse();
        update(row, { halt: 'pause', reason: null });
        showSaved(row);
        break;
      case 'resume':
        if (row.halt === null) return refuse();
        resume(row, own);
        break;
      case 'try_now':
        if (row.halt !== null) return refuse();
        waits.clear(connectionsOf(row));
        update(row, { not_before: 0 });
        break;
      case 'start_over':
        if (row.handed_in) return refuse();   // there is nothing to read again
        fromTheStart(row, 0);
        update(row, { ...own, revisions: JSON.stringify(accountsOf(connectionsOf(row))), recipe_digest: recipeNow(row.recipe_id)?.recipe_digest ?? row.recipe_digest });
        break;
      case 'cancel': end(row, 'cancelled'); break;
      case 'save': {
        // ⛔ The yes is for exactly the list that was shown.
        if (row.phase !== 'review' || row.review_id !== request.review_id) return refuse();
        const target = targetOf(row);
        if (target === undefined || 'refused' in target) throw new RpcError('import_cannot_save', target?.refused ?? 'This import has nowhere to save its records.', 409);
        update(row, { ...own, phase: 'saving', place: 0, tries: 0, review_id: null, yes_by: who,
          on_changed: request.on_changed === 'take' && target.changes.size > 0 ? 'take' : 'keep' });
        break;
      }
      default: return refuse();
    }
    sayChanged(true);
    return view(store.get(row.import_id)!);
  };
  let working: Promise<void> | undefined;

  return {
    /** Read the first part, and go on from there by itself. One that is under way already is given back instead of a second.
     *  `answer`: the first part failed, so nothing was begun, and whoever started it reads that run like any other. */
    async start(request: ImportStart, source: ImportSource): Promise<{ import: ImportView } | { answer: ExecuteResponse }> {
      const current = recipeNow(request.recipe_id), wants = current?.recipe.output.import;
      if (current === undefined || wants === undefined) throw new RpcError('bad_request', 'This recipe does not read a list to import.');
      const who = principalOf(source), held = holdsOf(deps, source);
      if (who === null || (who !== OWNER && !deps.isOwnApp(source.execution_source))) throw new RpcError('forbidden', ONLY_THEIRS, 403);
      if ('refused' in held) throw new RpcError('forbidden', held.refused, 403);
      if (!(await deps.onlyReads(current.recipe))) {
        throw new RpcError('import_does_more', 'A recipe that imports only reads. One of the steps of this one does more, or Recued cannot tell.', 400);
      }
      const target = targetOf({ save: wants.save ?? null });
      if (target !== undefined && 'refused' in target) throw new RpcError('import_cannot_save', target.refused, 409);
      const refusal = target && deps.refusalOf(target, source, request.recipe_id);
      if (refusal !== undefined) throw new RpcError('import_cannot_save', refusal.said, 403);
      const { recipe_id, config = {}, connections = {}, dish_id } = request, dish = dish_id !== undefined ? { dish_id } : {};
      if (wants.list !== undefined) return handIn({ recipe_id, config, connections, ...dish }, source, who, current, target);
      const same_as = digest([who, recipe_id, config, connections, dish_id ?? null]);
      const open = store.open(same_as);
      if (open !== undefined) {
        // Run again, one that something stopped goes on. What the owner paused stays paused.
        if (open.halt === 'problem') { resume(open, { source: JSON.stringify(source) }); sayChanged(true); }
        return { import: view(store.get(open.import_id)!) };
      }

      let run: ImportRunSettled | undefined;
      const first = await readPart(deps, { request: { recipe_id, config, connections, ...dish }, source,
        position: null, kinds: target?.kinds ?? [], settled: (settled) => { run = settled; } });
      if (first.kind !== 'part' && first.kind !== 'limit') return notBegun(first);

      const used = run?.connections ?? [], names = [...new Set(used.map(({ connection_name }) => connection_name))];
      const chosen = Object.fromEntries(used.filter(({ slot }) => used.filter((other) => other.slot === slot).length === 1)
        .map(({ slot, connection_name }) => [slot, connection_name]));
      const row = begin({ recipe_id, config: run?.config ?? config, connections: { ...connections, ...chosen }, ...dish }, source, current,
        { same_as, connections: JSON.stringify(names), revisions: JSON.stringify(accountsOf(names)) });
      return { import: deps.db.transaction(() => {
        const other = store.open(same_as);   // the same one, started while the vendor answered this one
        if (other !== undefined) return view(other);
        store.insert(row);
        settle(row, first, target);
        return view(store.get(row.import_id)!);
      })() };
    },

    list: ({ recipe_id }: ImportListRequest, source: ImportSource): ImportView[] => listFor(source.execution_source, recipe_id).map(view),
    one(import_id: string, source: ExecutionSource): ImportView | undefined {
      const row = theirs(import_id, source);
      if (row === undefined) return undefined;
      if (row.ended_at === null && row.updated_at < now() - ASKED_FOR_EVERY_MS) store.update(import_id, {});   // `store.untouched`
      return view(row);
    },
    /** §5 — a page of a list that was only read, for the app that had it read. `after`: what the page before gave as `next`. */
    page(import_id: string, { after, limit }: { after: string; limit: number }, source: ExecutionSource): ImportRecordsPage | undefined {
      const row = theirs(import_id, source);
      if (row === undefined) return undefined;
      if (!/^\d{0,15}$/.test(after)) throw new RpcError('bad_request', 'after takes what the page before gave as next, or "" for the first page.', 400);
      if (row.phase !== 'kept') {
        throw conflict(row.ended_at !== null ? 'This import is over, and what it read is gone.'
          : row.save !== null ? 'These records are there to be saved, not to be read.' : 'The list is still being read.');
      }
      // The owner may have taken the recipe from the app since.
      const held = holdsOf(deps, { ...sourceOf(row), execution_source: source });
      if ('refused' in held) throw new RpcError('forbidden', held.refused, 403);
      const records = store.take(row.list!, Number(after), limit, PAGE_BYTES), last = records.at(-1)?.seq;
      store.update(import_id, {});
      return { records: records.map(({ id, entity, values }) => ({ id, ...(entity !== '' ? { entity } : {}), values })),
        next: last !== undefined && store.take(row.list!, last, 1).length > 0 ? String(last) : null,
        ...(row.account !== null ? { account: row.account } : {}) };
    },
    /** §5 — the yes through the pack's operation. ⛔ Whether the caller may use that one, and whether it asks, was decided before
     *  this. Here the import is held to be theirs, and to be saved with this one. */
    yes({ import_id, review_id, on_changed }: ImportYes, binding: RecordsExecutionBinding, source: ExecutionSource): ImportView {
      const row = theirs(import_id, source), target = row && targetOf(row);
      if (row !== undefined && (target === undefined || 'refused' in target || canonicalJSONStringify(target.binding) !== canonicalJSONStringify(binding))) {
        throw conflict('This import is not saved with this action.');
      }
      // The next batches ask whether the import's own recipe is still theirs, not the one that said yes.
      return act({ import_id, do: 'save', review_id, on_changed }, { ...(row === undefined ? { tool_names: [] } : sourceOf(row)), execution_source: source });
    },

    /** Ends one of theirs, named by its ID or its recipe, with the answers there are for a run (`stopOwnRun`). Undefined: none
     *  of theirs goes by that. */
    stopOwn(what: { run_id: string } | { recipe_id: string }, source: ExecutionSource): (AgentStopResult & { message?: string }) | undefined {
      const rows = 'run_id' in what ? [theirs(what.run_id, source)].filter((row) => row !== undefined)
        : listFor(source, what.recipe_id).filter(({ ended_at }) => ended_at === null);
      const [row] = rows;
      if (row === undefined) return undefined;
      const named = ({ import_id, recipe_id, created_at }: ImportRow) => ({ run_id: import_id, recipe_id, started_at: created_at });
      if (rows.length > 1) return { status: 'ambiguous', candidates: rows.map(named).sort((a, b) => a.started_at - b.started_at) };
      if (row.ended_at !== null) return { status: 'already_terminal', run_id: row.import_id };
      // A list that was only read has done what it was for.
      end(row, row.phase === 'kept' ? 'finished' : 'cancelled');
      sayChanged(true);
      return { status: 'stopped', ...named(row), message: importProgress(view(store.get(row.import_id)!), 'ai') };
    },

    act,

    tick(): Promise<void> {
      if (working !== undefined || !canRun()) return Promise.resolve();
      working = work().finally(() => { working = undefined; });
      return releasedAtStop(working, stopping.signal, undefined);
    },
    async stop(): Promise<void> {
      stopping.abort();
      if (working !== undefined) await settleWithin(working, STOP_GRACE_MS);
    },
  };

  function accountsOf(names: readonly string[]): Record<string, string> {
    return Object.fromEntries(names.flatMap((name) => { const account = deps.accountOf(name); return account === undefined ? [] : [[name, account]]; }));
  }
};

export type Imports = ReturnType<typeof createImports>;
