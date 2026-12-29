import { aiAutomationOf, aiAutomationRunDecisionOf, assetDateAt, goalWakeOf, OWNER_CONTRACT_ID, parseAssetFactContextRequest, parseSituationQueryInput, refusedInput, situationDay, type AssetFactContext, type AssetFactContextRequest, type ExecutionSource, type SituationItem, type SituationQueryInput, type SituationRef, type SituationResult } from '@recued/contracts';
import { resolveGrantGoverningContractId } from '../grant-governing-contract.js';
import { withContractDispatchReservation } from '../contract-dispatch-reservation.js';
import { createGatedReadGrantResolver, type ReadGrantChecker } from '../read-grant-checker.js';
import { createContractDefinitionStore } from '../storage/contract-definition-store.js';
import type { ContractStore } from '../storage/contract-store.js';
import type { SphereStore } from '../storage/sphere-store.js';
import type { createSituationQuery, SituationDays, SituationReadContext } from './query.js';
import { utcOffsetLabel, withWeekdays } from '../chat-clock.js';
import { SERVER_CALENDAR_ONLY_NOTE, situationCalendars, type CalendarRead } from './calendars-read.js';
import { withSituationDue } from './due-list.js';
import { situationSourceAccess } from './sources.js';
import { withholdFactContextValues, withholdSituationValues, type WithheldValues } from './values-on-request.js';

export const SITUATION_READ_OP = 'core.situation.read';
export const SITUATION_PREFETCH_OP = 'core.situation.prefetch';
/** 2026-12-25 — with the codes a recipe step reads: until then each came out of a step as a network error. */
export class SituationAccessError extends Error { readonly code = 'NOT_AUTHORIZED'; }

/** 2026-12-25 — the day or days a caller named, as a read of them says it: each with its weekday, and the clock's offset
 *  where the whole span keeps one. Undefined for a time given as an instant. */
const daysRead = (time: unknown, window: SituationQueryInput['time'], now: number, zone: string): string | undefined => {
  const { first_day, last_day } = typeof time === 'string' ? { first_day: time, last_day: time }
    : (time ?? {}) as { first_day?: unknown; last_day?: unknown };
  if (typeof first_day !== 'string' || typeof last_day !== 'string' || typeof window === 'number') return undefined;
  const [first, last] = [first_day, last_day].map(day => situationDay(day, now, zone));
  const [starts, ends] = [window.from, window.to].map(at => utcOffsetLabel(at, zone));
  return `${withWeekdays(first === last ? first! : `${first!} – ${last!}`)}${starts && starts === ends ? ` (${starts})` : ''}`;
};
/** 2026-12-25 — the first and the last day a time covers on that clock. A span that ends at midnight ends with the day before,
 *  and one past the years a date is written in, with them. */
const daysCovered = (window: SituationQueryInput['time'], zone: string): SituationDays => {
  const { from, to } = typeof window === 'number' ? { from: window, to: window } : window;
  const day = (at: number): string => assetDateAt(Math.min(Math.max(at, Date.parse('0001-01-02')), Date.parse('9999-12-30')), zone);
  return { first: day(from), last: day(Math.max(from, to - 1)) };
};

/** Resolve once per dispatch from the channel-minted source. A dead explicit
 * contract never falls back to permissive author defaults. Owner is derived,
 * never inferred from a caller's actor field or a bound owner-sentinel string. */
export const createSituationAccess = (deps: {
  contracts: ContractStore;
  query: ReturnType<typeof createSituationQuery>;
  spheres?: SphereStore;
  now?: () => number;
  isVaultUnlocked: () => boolean;
  measure?: (name: string, value: number, labels: Record<string, string>) => void;
  memoryAllowed?: SituationReadContext['memoryAllowed'];
  factContext?(input: AssetFactContextRequest, context: SituationReadContext): AssetFactContext | Promise<AssetFactContext>;
  fieldVersion?(input: AssetFactContextRequest, context: SituationReadContext): string | undefined | Promise<string | undefined>;
  /** D-338 — the server's zone: the clock a day a caller names is read on when the caller has
   *  none of its own (an MCP agent, a recipe). Chat passes its turn's (`read`). */
  timeZone?: () => string | undefined;
  /** 2026-12-25 — every connected calendar and whether it is up to date (`calendarsRead`), for a read of a time to say. */
  calendars?: () => readonly CalendarRead[];
  /** D-338 — the Agenda's rule for what the owner's notifications call only "a private
   *  reminder" (`ScheduledSituations.isPrivateItem`), so a model is told which items those are. */
  isPrivate?: (item: Pick<SituationItem, 'ref' | 'evidence'>) => boolean;
  /** D-342 §5 — whether a read is the Agenda suggestions' own run, which reads the owner's active
   *  pursuits beside the day (`include_pursuits`). The host decides it; a model cannot ask for it. */
  readsPursuits?: (source: ExecutionSource | undefined) => boolean;
  /** D-343 slice 4 — the owner's active pursuits marked "Ask me in the evening", which the evening
   *  notice lists (`ScheduledSituations.eveningPursuits`). */
  eveningPursuits?: () => ReadonlyArray<{ id: string; name: string; private: boolean }>;
  /** 2026-12-27 (D-343 §10.67) — when an evening asks, `HH:MM`, while Close the day is on (`ScheduledSituations.closeDayAt`):
   *  until then the day of the morning's notice goes on. */
  closeDayAt?: () => string | undefined;
  /** D-340 slice 5 — whether the notice a reply quotes names private items
   *  (`ScheduledSituations.namesPrivateIn`). */
  namesPrivateIn?: (title: string) => boolean;
  /** D-340 slice 4 — a managed run's own tool rounds: the streams' AI suggestions
   *  (`ScheduledSituations.suggestionsToolRounds`). */
  toolRoundCap?: (source: ExecutionSource | undefined) => number | undefined;
  /** 2026-11-30 — every pursuit still worked toward, for a close (`ScheduledSituations.closingPursuits`). */
  closingPursuits?: (day?: string) => ReadonlyArray<{ id: string; name: string; private: boolean; evening: boolean; progress?: string; past_date?: string;
    has_target?: true; early_target?: true; milestone_of?: { name: string; private: boolean }; date_asked?: string;
    rhythm_asked?: 'weekly' | 'slowly'; morning_step?: string }>;
  /** 2026-12-13 (D-342 §77) — how those of these pursuits that ended were ended (`ScheduledSituations.endedPursuits`). */
  endedPursuits?: (ids: readonly string[]) => ReadonlyArray<{ id: string; ended_as: 'reached' | 'let_go' }>;
  /** 2026-12-07 (D-343 §10.43) — the owner's open tasks a close's record may cite (`ScheduledSituations.closingTasks`). */
  closingTasks?: (day?: string) => ReadonlyArray<{ id: string; name: string; private: boolean; due?: string }>;
  /** 2026-11-30 — whether a turn from this source opens with nothing its conversation carried: the
   *  streams' AI suggestions (`ScheduledSituations.suggestionsStartFresh`). */
  runStartsFresh?: (source: ExecutionSource | undefined) => boolean;
  /** 2026-11-30 — the only tools a managed run lists, when it names them: the streams' AI suggestions
   *  (`ScheduledSituations.suggestionsRunTools`). */
  runTools?: (source: ExecutionSource | undefined) => ReadonlySet<string> | undefined;
  /** 2026-11-30 — for a managed run nobody is there to try again, which waits out a short pause of its
   *  AI source, where it says when the wait ends: the streams' AI suggestions
   *  (`ScheduledSituations.suggestionsPauseWait`). */
  runPauseWait?: (source: ExecutionSource | undefined) => ((turn_id: string, until: number) => void) | undefined;
  /** 2026-12-12 (D-342 §68) — for the same runs, where they say when each model call starts: a call writes no row until
   *  it answers, and the stream waiting for them counts one in progress (`ScheduledSituations.suggestionsModelCall`). */
  runModelCall?: (source: ExecutionSource | undefined) => ((turn_id: string, started: number) => void) | undefined;
  /** D-339 slice 6 (§5.3) — the names an asset keeps when it withholds its values from a model's
   *  general reads (`values_on_request`, a Body), or undefined. Absent ⇒ nothing is withheld. Slice 12a:
   *  given the reader, so the owner's chats are told their switch for a Body's numbers. */
  withheldValues?: (assetId: string, source: ExecutionSource | undefined) => WithheldValues | undefined;
  /** D-339 slice 6 — whether a read sees those values all the same: only a stream's own AI
   *  suggestions while that stream's Include private items is on (D-340 §3.4). */
  showsWithheldValues?: (source: ExecutionSource | undefined) => boolean;
}) => {
  const now = deps.now ?? Date.now;
  const definitions = createContractDefinitionStore(deps.contracts, { now });
  const grants = createGatedReadGrantResolver(deps.contracts, now);
  const authority = (source: ExecutionSource | undefined, operation: string, collections: readonly string[] =
    ['asset', 'task', 'note', 'commitment', 'booking', 'project', 'contact', 'calendar', 'reminder', 'mail', 'mail_fact', 'memory', 'file', 'episode', 'occasion', 'history_trace']): string => {
    const current = context(source, operation);
    return JSON.stringify([current.owner, current.all_spheres, current.spheres,
      collections.map(collection => { const access = situationSourceAccess(collection)!; return [collection,
          current.grants.isVerbOpGranted(access.verb_op), current.grants.isCollectionReadGranted(access.collection)]; })]);
  };
  /** D-339 slice 6 — a model's general read: an asset that withholds its values keeps their names. */
  const withheld = (source: ExecutionSource | undefined) => {
    const of = deps.withheldValues;
    return of !== undefined && deps.showsWithheldValues?.(source) !== true ? (assetId: string) => of(assetId, source) : undefined;
  };
  /** 2026-12-25 — what a read of a time says of the calendars behind it, for a reader who may read calendars. One held to
   *  spheres is told of an account in them only, whole or by one calendar in it (`calendar:<slug>`, `calendar:<slug>:<id>`):
   *  another's name, and that it is behind, are not its to know. */
  const calendarsFor = (access: SituationReadContext, zone: string): Pick<SituationResult, 'calendars' | 'note'> => {
    const reads = situationSourceAccess('calendar')!;
    if (!deps.calendars || !access.grants.isVerbOpGranted(reads.verb_op) || !access.grants.isCollectionReadGranted(reads.collection)) return {};
    const all = deps.calendars();
    const placed = access.owner || access.all_spheres ? undefined
      : (deps.spheres?.sources() ?? []).flatMap(({ source: of, sphere }) => access.spheres?.includes(sphere) ? [`${of}:`] : []);
    const named = placed ? all.filter(({ slug }) => placed.some(of => of.startsWith(`calendar:${slug}:`))) : all;
    return { calendars: situationCalendars(named, zone),
      ...(named.length > 0 && all.every(calendar => calendar.servers_own) ? { note: SERVER_CALENDAR_ONLY_NOTE } : {}) };
  };
  const ownerHost: ExecutionSource = { channel: 'chat', actor: 'user_self', user_id: 'owner', chat_session_id: 'situation-host-read' };
  const noReads: ReadGrantChecker = { isTopicReadGranted: () => false, isCollectionReadGranted: () => false, isVerbOpGranted: () => false };
  const resolve = (source: ExecutionSource | undefined) => {
    // ⛔ D-410 slice 3 — an AI automation's turn is a `reactive` `system` source, the shape the owner's own automation
    // takes just below, and it is never the owner's (§15.1): it reads nothing of theirs, the situations, the pursuits
    // and the contact lookup included, and is no live reader, so every read that asks for one refuses it.
    // D-410 slice 11 — a run its automation decided at its case is no turn: D-200's own recipe, its steps the recipe's
    // and its files the ones its dish's settings name, run on the owner's yes or the grid's. No model picks what it
    // reads, and a visitor's answers reach it only as values. So it reads as the owner's own run of that dish (§7.6:
    // "D-200's steps accept the automation's source alongside the owner's own run"), as D-200's run did before D-410;
    // its writes are still held to what the case decided (`aiAutomationRunDecisionCovers`). Read as a turn, it could
    // not read the template its dish names, and no paid document was ever made (found by slice 11, driven live).
    if (aiAutomationOf(source) !== undefined && aiAutomationRunDecisionOf(source) === undefined) {
      const none: SituationReadContext = { owner: false, grants: noReads, spheres: [] };
      return { context: none, live: false };
    }
    // D-419 slice 3 — a goal's own turn has that shape too, and is never the owner's either: no live reader, so the
    // situations, the pursuits and the contact lookup refuse it. What its owner let it use it reads through its own list
    // (`goalTurnAdmitsTool`), in every sphere: a goal is no contract, so it has none of its own to be held to.
    if (goalWakeOf(source) !== undefined) {
      return { context: { owner: false, grants: grants.resolveForSource(source!), all_spheres: true }, live: false };
    }
    // Direct HID and the engine's authenticated owner automation have no door
    // definition. D-209 stamps the owner sentinel on schedule/reactive sources;
    // only these system variants may carry it. An MCP/chat bound id never can.
    // A run with no source is the host's own (an internal or resumed run).
    const explicit = source && 'contract_id' in source ? source.contract_id : undefined;
    const ownAutomation = source?.actor === 'system' && (source.channel === 'schedule' || source.channel === 'reactive')
      && (explicit === undefined || explicit === OWNER_CONTRACT_ID);
    const ownHid = source?.channel === 'user' && source.actor === 'user_self' && explicit === undefined;
    const effective = !source || ownAutomation || ownHid ? ownerHost : source;
    const id = resolveGrantGoverningContractId(effective, definitions, now);
    const owner = id === OWNER_CONTRACT_ID;
    const bound = effective === source ? explicit : undefined;
    const def = (owner ? undefined : id !== undefined ? definitions.get(id) : bound !== undefined ? definitions.get(bound) : undefined) ?? undefined;
    // An unbound MCP token (the owner's CLI bearer) carries its own token id as a
    // synthetic contract id with no definition (mcp-server.ts): no contract
    // governs it, as for every other read. Any other dead or deleted explicit
    // contract keeps its spheres and never falls back to permissive defaults.
    const unbound = id === undefined && def === undefined && effective.channel === 'mcp' && effective.contract_id === effective.mcp_token_id;
    const dead = id === undefined && bound !== undefined && !unbound;
    const deleted = dead && def === undefined;
    const context: SituationReadContext = { owner, grants: dead ? noReads : grants.resolveForSource(effective),
      ...(!owner && !deleted && def?.read_spheres === undefined ? { all_spheres: true } : {}),
      ...(def?.read_spheres ? { spheres: def.read_spheres } : deleted ? { spheres: [] } : {}),
      ...(deps.spheres ? { referenceSphere: ref => deps.spheres!.resolve(ref).sphere } : {}),
      ...(deps.memoryAllowed ? { memoryAllowed: deps.memoryAllowed } : {}),
    };
    return { context, live: owner || (id !== undefined && def !== undefined) || unbound };
  };
  const context = (source: ExecutionSource | undefined, operation: string | null = SITUATION_READ_OP): SituationReadContext => {
    if (!deps.isVaultUnlocked()) throw new SituationAccessError('Unlock Recued to read situations');
    if (!source) throw new SituationAccessError('Situation reads require an authenticated execution source');
    const current = resolve(source);
    if (!current.live) throw new SituationAccessError('Situation reads require a live governing contract');
    if (operation !== null && !current.context.grants.isVerbOpGranted(operation)) throw new SituationAccessError(`This contract does not grant ${operation}. This is a permission refusal, not an empty result. Tell the user and do not retry.`);
    return current.context;
  };
  return {
    context,
    /** The grants and sphere fence a run's raw reads apply. It never refuses:
     * the vault, liveness and the operation grant belong to the dispatch gates,
     * so a run or read this cannot fence is never stopped here. */
    fence: (source: ExecutionSource | undefined): SituationReadContext => resolve(source).context,
    ...(deps.measure ? { measure: deps.measure } : {}),
    /** The field reader returns no graph or evidence, so its authority snapshot
     * depends only on asset access. Context still rechecks the vault, live
     * governing contract, situation operation and sphere scope on both sides.
     * Absence is not a successful validation; callers dispatch normally. */
    async fieldVersion(raw: unknown, source: ExecutionSource | undefined, signal?: AbortSignal): Promise<string | undefined> {
      const access = context(source);
      const before = authority(source, SITUATION_READ_OP, ['asset']);
      if (!deps.fieldVersion) return undefined;
      const version = await deps.fieldVersion(parseAssetFactContextRequest(raw), { ...access, ...(signal ? { signal } : {}) });
      if (signal?.aborted || before !== authority(source, SITUATION_READ_OP, ['asset'])) throw new SituationAccessError('Permissions changed during the context read. Refresh before relying on it.');
      return version;
    },
    /** 2026-12-25 — the date a day names ("today", "tomorrow", or a date as it is) on the caller's clock, else the server's. */
    dayOf: (day: string, time_zone?: string): string => situationDay(day, now(), time_zone ?? deps.timeZone?.()),
    /** True for an item the owner's notifications name only as "a reminder in Yours". */
    isPrivate: (item: Pick<SituationItem, 'ref' | 'evidence'>): boolean => deps.isPrivate?.(item) === true,
    /** D-340 slice 5 — whether a notice, by its title, names private items: the stream it came from
     *  includes them. A closing note names them as the notice did. */
    namesPrivateIn: (title: string): boolean => deps.namesPrivateIn?.(title) === true,
    /** D-340 slice 4 — the tool rounds a turn from this source may take, when it is a managed run
     *  with a budget of its own; otherwise the chat's. */
    toolRoundCap: (source: ExecutionSource | undefined): number | undefined => deps.toolRoundCap?.(source),
    /** 2026-11-30 — a managed run that opens with no tail, brief, results kept raw or waiting statements:
     *  the streams' AI suggestions, a daily read whose request holds what it needs. */
    runStartsFresh: (source: ExecutionSource | undefined): boolean => deps.runStartsFresh?.(source) === true,
    /** 2026-11-30 — the tools a managed run lists, when it names its own; otherwise the turn's catalog. */
    runTools: (source: ExecutionSource | undefined): ReadonlySet<string> | undefined => deps.runTools?.(source),
    /** 2026-11-30 — a managed run that waits out a short pause of its AI source, and where it says when
     *  that wait ends; `undefined` for every other turn, which ends on the pause. */
    runPauseWait: (source: ExecutionSource | undefined): ((turn_id: string, until: number) => void) | undefined => deps.runPauseWait?.(source),
    /** 2026-12-12 (D-342 §68) — and where it says when each model call starts; `undefined` for every other turn. */
    runModelCall: (source: ExecutionSource | undefined): ((turn_id: string, started: number) => void) | undefined => deps.runModelCall?.(source),
    closeDayAt: (): string | undefined => deps.closeDayAt?.(),
    /** D-343 slice 4 — the pursuits the evening notice asks about, each with the ref a record cites,
     *  for the owner's own reads only: the evening notice is theirs alone, and an AI app reads none,
     *  whatever it may read of assets. */
    eveningPursuits(source: ExecutionSource | undefined): Array<{ title: string; ref: SituationRef; private: boolean }> {
      if (!context(source).owner) return [];
      return (deps.eveningPursuits?.() ?? []).map(pursuit => ({ title: pursuit.name, ref: { collection: 'asset', id: pursuit.id }, private: pursuit.private }));
    },
    /** 2026-11-30 — every pursuit still worked toward, for a close: the evening ones it asks about, and
     *  the others a record may cite, each with its progress as it stands. The owner's own reads only, as
     *  `eveningPursuits`. */
    closingPursuits(source: ExecutionSource | undefined, day?: string): Array<{ title: string; ref: SituationRef; private: boolean; evening: boolean;
      progress?: string; past_date?: string; has_target?: true; early_target?: true; milestone_of?: { name: string; private: boolean };
      date_asked?: string; rhythm_asked?: 'weekly' | 'slowly'; morning_step?: string }> {
      if (!context(source).owner) return [];
      // 2026-11-30 — `day`: the close's own, whose evening asked about a weekly pursuit or did not (How often).
      // 2026-12-02 — and the target date that evening asked how one went by.
      return (deps.closingPursuits?.(day) ?? []).map(pursuit => ({ title: pursuit.name, ref: { collection: 'asset', id: pursuit.id }, private: pursuit.private,
        evening: pursuit.evening, ...(pursuit.progress !== undefined ? { progress: pursuit.progress } : {}),
        ...(pursuit.past_date !== undefined ? { past_date: pursuit.past_date } : {}), ...(pursuit.has_target ? { has_target: true as const } : {}),
        // 2026-12-20 (D-342 §92) — and a number its date is still to come for.
        ...(pursuit.early_target ? { early_target: true as const } : {}),
        // 2026-12-15 (D-342 §80) — and a milestone's pursuit.
        ...(pursuit.milestone_of !== undefined ? { milestone_of: pursuit.milestone_of } : {}),
        // 2026-12-16 (D-342 §84 slice 4) — and the date the notice asked whether it still stands.
        ...(pursuit.date_asked !== undefined ? { date_asked: pursuit.date_asked } : {}),
        ...(pursuit.rhythm_asked !== undefined ? { rhythm_asked: pursuit.rhythm_asked } : {}),
        // 2026-12-22 (D-343 §10.54) — and the step this morning gave it.
        ...(pursuit.morning_step !== undefined ? { morning_step: pursuit.morning_step } : {}) }));
    },
    /** 2026-12-13 (D-342 §77) — how those of these pursuits that ended were ended, for a close that listed them while they
     *  were worked toward: it keeps one, marked ended, once it ends while the close is open. The owner's own reads only, as
     *  `closingPursuits`. */
    endedPursuits(source: ExecutionSource | undefined, ids: readonly string[]): Array<{ ref: SituationRef; ended_as: 'reached' | 'let_go' }> {
      if (!context(source).owner || ids.length === 0) return [];
      return (deps.endedPursuits?.(ids) ?? []).map(pursuit => ({ ref: { collection: 'asset', id: pursuit.id }, ended_as: pursuit.ended_as }));
    },
    /** 2026-12-07 (D-343 §10.43) — the owner's open tasks a close's record may cite, beside the day's own: each with the
     *  ref a record cites (its record as done ticks it off) and the day it is due. The owner's own reads only, as
     *  `closingPursuits`, and none while their switch for reading tasks is off: a record citing one would be refused. */
    closingTasks(source: ExecutionSource | undefined, day?: string): Array<{ title: string; ref: SituationRef; private: boolean; due?: string }> {
      const current = context(source);
      const reads = situationSourceAccess('task');
      if (!current.owner || reads === undefined || !current.grants.isVerbOpGranted(reads.verb_op) || !current.grants.isCollectionReadGranted(reads.collection)) return [];
      return (deps.closingTasks?.(day) ?? []).map(task => ({ title: task.name, ref: { collection: 'task', id: task.id }, private: task.private,
        ...(task.due !== undefined ? { due: task.due } : {}) }));
    },
    /** `time_zone` is the clock a named day is read on: the chat turn's. Without it, the server's. */
    async read(raw: unknown, source: ExecutionSource | undefined, signal?: AbortSignal, time_zone?: string,
      dispatch?: { reservation?: object }): Promise<SituationResult> {
      // Only kernel dispatches supply this host context. Even an unmetered
      // dispatch clears inherited authority; a reserved use credits its own
      // synchronous checks, never the query, fact reader or nested execution.
      const check = <T>(read: () => T): T => dispatch
        ? withContractDispatchReservation(dispatch.reservation, read) : read();
      const snapshot = () => check(() => authority(source, SITUATION_READ_OP));
      const access = check(() => context(source));
      const before = snapshot();
      if (raw && typeof raw === 'object' && !Array.isArray(raw) && 'context' in raw) {
        if (Object.keys(raw).some(key => key !== 'context')) throw refusedInput('Use context by itself to inspect a fact or rule, or time and filters for a situation query.');
        if (!deps.factContext) throw new Error('Fact context is unavailable on this server');
        const request = parseAssetFactContextRequest(raw.context);
        const packet = await deps.factContext(request, { ...access, ...(signal ? { signal } : {}) });
        if (signal?.aborted || before !== snapshot()) throw new SituationAccessError('Permissions changed during the context read. Refresh before relying on it.');
        const names = withheld(source);
        return { clusters: [], omitted: 0, ambiguous: [], fact_context: names ? withholdFactContextValues(packet, names) : packet };
      }
      const at = now(); const zone = time_zone ?? deps.timeZone?.();
      const input: SituationQueryInput = parseSituationQueryInput(raw, zone, at);
      const suggestions = deps.readsPursuits?.(source) === true;
      const calendars = suggestions ? {} : calendarsFor(access, zone ?? 'UTC');
      // 2026-11-30 — and whether the run names private items (its stream's Include private items, as for a Body's values),
      //   so a private pursuit may be offered a step or a milestone too.
      const result = await deps.query({ ...input, surface: 'tool', ...(suggestions ? { include_pursuits: true,
        ...(deps.showsWithheldValues?.(source) === true ? { pursuits_name_private: true } : {}) } : {}) },
        { ...access, ...(signal ? { signal } : {}), 
          // Calendar events are not looked at by a caller with no calendar in its reach.
          ...(suggestions ? {} : { names_as_read: (collection: string) => collection !== 'calendar' || calendars.calendars?.length !== 0,
            days_read: daysCovered(input.time, zone ?? 'UTC') }) });
      if (before !== snapshot()) throw new SituationAccessError('Permissions changed during the situation read. Ask the owner to refresh before relying on it.');
      const names = withheld(source);
      const read = names ? withholdSituationValues(result, names) : result;
      // 2026-12-19 (D-342 §88) — the suggestions' own read: each line their answer is due, first, from the items it keeps.
      if (suggestions) return withSituationDue(read);
      // 2026-12-25 — any other read says first which day it read, what for, and how current each calendar is: a result cut to
      //   fit still says so, and an empty one is not taken for more than it is.
      const day = daysRead((raw as { time?: unknown }).time, input.time, at, zone ?? 'UTC');
      const { looked_at, ...rest } = read;
      return { ...(day !== undefined ? { day } : {}), ...(looked_at ? { looked_at } : {}), ...calendars, ...rest };
    },
    async prefetch(text: string, source: ExecutionSource | undefined, signal: AbortSignal, citeSavedDetails = false): Promise<SituationResult> {
      // The alias is independently grantable. It confers no tool grant and
      // the explicit tool confers no speculative-prefetch grant.
      const access = context(source, SITUATION_PREFETCH_OP);
      const before = authority(source, SITUATION_PREFETCH_OP);
      const at = now();
      const result = await deps.query({ time: { from: at, to: Math.min(8.64e15, at + 14 * 86_400_000) }, text: text.slice(0, 2048),
        surface: 'prefetch', limit_clusters: 2, limit_items: 3 }, { ...access, signal,
          ...(citeSavedDetails && access.owner && source?.channel === 'chat' && source.actor === 'user_self'
            && !('contract_id' in source) ? { citeAssetDetails: true as const } : {}) });
      if (before !== authority(source, SITUATION_PREFETCH_OP)) throw new SituationAccessError('Prefetch permissions changed');
      const names = withheld(source);
      return names ? withholdSituationValues(result, names) : result;
    },
  };
};
export type SituationAccess = ReturnType<typeof createSituationAccess>;
