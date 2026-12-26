/** D-410 part 5c, step 3b — Make a booking through the grid (`case.book`; spec §7.5; the owner's ruling, 2026-12-08:
 *  *"Through the grid"*).
 *
 *  - **The turn gives what to do and when.** Book, move or cancel, and for a booking made or moved its start, as the
 *    turn's free times listed it. Recued fills in the rest from the case: whom it is for (the case's sender, by the
 *    address and name of their email), what is booked (the automation's setting), the zone (the owner's), and which
 *    booking (the one the case keeps, at the app it was made at).
 *  - **Decided once, where the case made it.** The chat's gate ranks the case's tool by Recued's declaration of the app's
 *    op, completed by the case (a booking made in a case settles its sender's request), so the automation's cell
 *    decides it with its rehearsal, its learning, its limits and its log, as it decides a reply. The time is read
 *    against the app's free times before anything is asked. A move or cancel of a booking for the same day is decided
 *    at Important at least (§2): the day is the app's, from the booking the case keeps.
 *  - **Run as decided.** The handler runs when its cell let it go, or once the owner said yes. It builds the call again
 *    from the case as it stands, and sends nothing when that is not the call decided: a booking that moved, or a
 *    setting that changed, meanwhile. The app's call goes through the catalog gate with Recued's mark for that exact
 *    call (`aiAutomationCaseBookingOptions`), so its cell is not asked twice; the gate still checks the time is free and
 *    the booking is the sender's, signs in, and audits it, and the owner's and the pack's own word for the app's op
 *    asks once more. What the app answered moves the case: booked, moved or cancelled, keeping the booking it names. A
 *    call held at the app's gate is kept by its run, and what its run answered moves the case when it settles.
 *  - **A move or cancel needs a checked sender.** A stranger writing as the sender could otherwise move or cancel their
 *    booking: only a turn whose sender passed its sender check changes one. */
import {
  AI_AUTOMATION_BOOK_WORDS,
  BOOKING_APP_NAMES,
  aiAutomationAddressOf,
  aiAutomationBookingCall,
  aiAutomationBookingMadeOf,
  aiAutomationBookingSameDay,
  aiAutomationOf,
  aiAutomationSourceRaisedTo,
  aiAutomationTurnBookingOf,
  bookingDays, bookingDayAllowed, bookingHourAllowed, bookingLocalDay, bookingInstant,
  bookingIsoInZone,
  isAiAutomationBookAction,
  type AiAutomationBookAction,
  type AiAutomationBookingCall,
  type AiAutomationBookingSetting,
  type AiAutomationCaseEvent,
  type ChatDispatchContext,
  type ChatDispatchResult,
  type ExecutionSource,
} from '@recued/contracts';
import { aiAutomationCaseBookingOptions } from '@recued/engine';

import { OP_TOOL_PREFIX } from '../raw-op-tool-catalog.js';
import type { AiAutomationCase } from './ai-automation-store.js';
import { caseLookupConnection, type CaseLookupDeps } from './case-lookup.js';

/** The case's side of a booking: its row, its sender, the asks that wait, and the clock and zone. */
export interface CaseBookingCaseDeps {
  readonly caseById: (case_id: string) => AiAutomationCase | null;
  readonly details: (case_id: string) => Promise<{ readonly sender: string } | null>;
  readonly waitingAskFor: (case_id: string, settles: string) => unknown;
  readonly availableAt?: (desk:string,at:number)=>boolean;
  readonly currentBooking?: (dish_id: string) => AiAutomationBookingSetting | undefined;
  readonly hiring?: (case_id: string, request: { readonly slug: string; readonly record_id: string }) =>
    import('@recued/contracts').AiAutomationHiringSetting | undefined;
  readonly timeZone: () => string;
  readonly now: () => number;
}

/** A booking call as Recued filled it from its case, or refused in words for the turn. */
export type CaseBookingPrepared =
  | { readonly refused: string }
  | {
    readonly case_id: string;
    readonly setting: AiAutomationBookingSetting;
    readonly action: AiAutomationBookAction;
    /** The start asked for, for a booking made or moved. */
    readonly start?: number;
    readonly sender: { readonly address: string; readonly name?: string };
    readonly call: AiAutomationBookingCall;
    /** What it settles, as the ask's key: the case's request, or the booking it keeps. */
    readonly settles: string;
    /** A move or cancel of a booking for today, in the owner's zone. */
    readonly same_day: boolean;
    readonly zone: string;
    /** The booking it acts on, for a move or cancel. */
    readonly kept_start?: number;
  };

/** A sender's name from a `From`-style value: `Ana Ortiz <ana@x>` → `Ana Ortiz`; none when it names none. */
const nameOf = (value: string): string | undefined => {
  const named = /^\s*"?([^"<>]*?)"?\s*<[^<>]+>\s*$/u.exec(value)?.[1]?.trim();
  return named !== undefined && named !== '' ? named : undefined;
};

/** Fill a booking call from its case. `forAsk`: before the gate, where a call that already waits for the owner refuses
 *  another; the handler, run after that very ask, builds it again without that check. */
export const prepareCaseBooking = async (
  deps: CaseBookingCaseDeps, source: ExecutionSource | undefined, args: unknown, forAsk: boolean,
): Promise<CaseBookingPrepared> => {
  const setting = aiAutomationTurnBookingOf(source);
  if (setting === undefined) return { refused: AI_AUTOMATION_BOOK_WORDS.not_booking };
  const raw = args !== null && typeof args === 'object' && !Array.isArray(args) ? args as Record<string, unknown> : {};
  const action = raw.action;
  if (!isAiAutomationBookAction(action)) return { refused: AI_AUTOMATION_BOOK_WORDS.bad_action };
  const now = deps.now();
  let start: number | undefined;
  if (action !== 'cancel') {
    if (raw.start === undefined || raw.start === null || raw.start === '') return { refused: AI_AUTOMATION_BOOK_WORDS.no_start };
    start = bookingInstant(raw.start);
    if (start === undefined) return { refused: AI_AUTOMATION_BOOK_WORDS.bad_start };
    if (start <= now) return { refused: AI_AUTOMATION_BOOK_WORDS.past };
  }
  const automation = aiAutomationOf(source);
  const case_id = automation?.case_id;
  const held = case_id === undefined ? null : deps.caseById(case_id);
  if (automation === undefined || case_id === undefined || held === null || held.dish_id !== automation.automation_id) {
    return { refused: AI_AUTOMATION_BOOK_WORDS.gone };
  }
  if (held.life.playbook === 'hiring') {
    const current = automation.interview_request && deps.hiring?.(case_id, automation.interview_request);
    if (current?.tracker !== held.life.tracker || current.interview?.app !== setting.app
      || current.interview.event_type !== setting.event_type || held.life.handed_over || held.life.closed) {
      return { refused: 'Check the current interview settings and the candidate’s case.' };
    }
    if (!automation.hiring || action === 'cancel' || held.forged || automation.sender_passed !== true) {
      return { refused: 'Only a verified candidate can book or move their interview.' };
    }
  } else if (held.life.playbook !== 'booking' || automation.hiring) return { refused: AI_AUTOMATION_BOOK_WORDS.not_booking };
  if (held.life.booking_run !== undefined) return { refused: AI_AUTOMATION_BOOK_WORDS.waiting };
  if (action !== 'book' && automation.sender_passed !== true) return { refused: AI_AUTOMATION_BOOK_WORDS.sender_not_checked };
  const details = await deps.details(case_id);
  const address = details === null ? '' : aiAutomationAddressOf(details.sender);
  if (!/^[^\s@<>]+@[^\s@<>]+$/u.test(address)) return { refused: AI_AUTOMATION_BOOK_WORDS.no_sender };
  const name = details === null ? undefined : nameOf(details.sender);
  const sender = { address, ...(name !== undefined ? { name } : {}) };
  // An outstanding turn or approval must not carry earlier permissions across a settings change.
  if (held.life.playbook === 'booking' && deps.currentBooking) {
    const current = deps.currentBooking(held.dish_id);
    if (!current || current.app !== setting.app || current.event_type !== setting.event_type
      || (action !== 'cancel' && current.afternoons_only && !setting.afternoons_only)
      || (action !== 'cancel' && bookingDays(setting).some(day => !bookingDays(current).includes(day)))
      || (action === 'book' && current.ask_first_booking && !setting.ask_first_booking)) {
      return { refused: 'Booking settings changed. Check the request again.' };
    }
  }
  const zone = deps.timeZone();
  if (start !== undefined && !bookingDayAllowed(setting, bookingLocalDay(start, zone))) {
    return { refused: setting.allowed_days ? 'That day is outside the selected booking days.' : 'This automation only books appointments Monday through Friday.' };
  }
  if (start!==undefined && !bookingHourAllowed(setting,start,zone)) {
    return {refused:'This automation only books starts from noon to before 5 pm in your time zone.'};
  }
  if (start !== undefined && deps.availableAt?.(held.dish_id,start) === false)
    return {refused:'That time is unavailable. Check the current openings.'};
  const kept = held.life.booking;
  const call = aiAutomationBookingCall({
    setting, action, ...(start !== undefined ? { start } : {}), sender, zone, ...(kept !== undefined ? { kept } : {}),
  });
  if ('refusal' in call) return { refused: call.refusal };
  const settles = action === 'book' ? `booking-request:${case_id}` : `booking:${case_id}:${kept!.id}`;
  if (forAsk && deps.waitingAskFor(case_id, settles) !== null) return { refused: AI_AUTOMATION_BOOK_WORDS.waiting };
  return {
    case_id, setting, action, ...(start !== undefined ? { start } : {}), sender, call, settles, zone,
    same_day: action !== 'book' && kept !== undefined && aiAutomationBookingSameDay(kept, { now, zone }),
    ...(action !== 'book' && kept !== undefined ? { kept_start: kept.start } : {}),
  };
};

/** Whether two calls are the same call: op and arguments alike. */
const sameCall = (a: AiAutomationBookingCall, b: unknown): boolean => {
  if (b === null || typeof b !== 'object' || Array.isArray(b)) return false;
  const other = b as Record<string, unknown>;
  const canonical = (value: unknown): string => JSON.stringify(value, (_key, inner: unknown) => (
    inner !== null && typeof inner === 'object' && !Array.isArray(inner)
      ? Object.fromEntries(Object.entries(inner as Record<string, unknown>).sort(([x], [y]) => (x < y ? -1 : x > y ? 1 : 0)))
      : inner));
  return other.operation_id === a.operation_id && other.raw_op_id === a.raw_op_id && other.catalog_slug === a.catalog_slug
    && canonical(other.args) === canonical(a.args);
};

export interface CaseBookDeps extends Pick<CaseLookupDeps, 'manifestOf' | 'contractScan' | 'enrolled' | 'rawOpDispatch'> {
  readonly case: CaseBookingCaseDeps;
  /** Move the case by what its booking call came to. */
  readonly step: (case_id: string, event: AiAutomationCaseEvent) => void;
}

/** Whether the app's op is installed: its catalog holds it under Recued's own operation id. */
const opInstalled = (deps: CaseBookDeps, catalog_slug: string, operation_id: string): boolean => {
  const manifest = deps.manifestOf(catalog_slug);
  return manifest !== undefined && Object.values(manifest.operations ?? {}).some((operation) => operation?.operation_id === operation_id);
};

/** Run a case's booking call, as its automation's grid decided it (`args`: the call its preparation made). */
export const runCaseBook = async (deps: CaseBookDeps, args: unknown, ctx: ChatDispatchContext): Promise<ChatDispatchResult> => {
  const raw = args !== null && typeof args === 'object' && !Array.isArray(args) ? args as Record<string, unknown> : {};
  const prepared = await prepareCaseBooking(deps.case, ctx.execution_source, { action: raw.action, start: raw.start }, false);
  if ('refused' in prepared) return { ok: false, reason: 'classification_blocked', detail: prepared.refused };
  if (!sameCall(prepared.call, raw.call)) return { ok: false, reason: 'classification_blocked', detail: AI_AUTOMATION_BOOK_WORDS.changed };
  const { call, action, case_id, setting, zone } = prepared;
  if (!opInstalled(deps, call.catalog_slug, call.operation_id)) {
    return { ok: false, reason: 'connection_unavailable', detail: AI_AUTOMATION_BOOK_WORDS.no_app };
  }
  const connection = caseLookupConnection(deps, call.catalog_slug);
  if (connection === undefined) return { ok: false, reason: 'connection_unavailable', detail: AI_AUTOMATION_BOOK_WORDS.no_account };
  // §2 — a change for the same day is decided at Important at least, at the app's gate as it was at the case's.
  const source = ctx.execution_source!;
  const gateSource = prepared.same_day ? aiAutomationSourceRaisedTo(source, 'important') : source;
  const sent = { ...call.args };
  const out = await deps.rawOpDispatch(`${OP_TOOL_PREFIX}${call.raw_op_id}`, { connection, ...sent }, { ...ctx, execution_source: gateSource }, {
    stepOptions: aiAutomationCaseBookingOptions({ operation_id: call.operation_id, args: sent }),
  });
  if (!out.ok) return out;
  const now = deps.case.now();
  if (out.run_held !== undefined) {
    if (out.run_id !== undefined) {
      deps.step(case_id, {
        kind: 'booking_held', at: now,
        run: { run_id: out.run_id, action, app: setting.app, ...(prepared.start !== undefined ? { start: prepared.start } : {}) },
      });
    }
    return out;
  }
  const made = aiAutomationBookingMadeOf({ app: setting.app, action, returned: out.result, ...(prepared.start !== undefined ? { asked: prepared.start } : {}) });
  deps.step(case_id, { kind: 'booking_made', at: now, action, ...(made !== undefined ? { booking: { app: setting.app, ...made } } : {}) });
  return {
    ok: true,
    result: {
      status: action === 'book' ? 'booked' : action === 'move' ? 'moved' : 'cancelled',
      app: BOOKING_APP_NAMES[setting.app],
      time_zone: zone,
      ...(made !== undefined ? { start: bookingIsoInZone(made.start, zone) } : {}),
      ...(action !== 'cancel' && made === undefined ? { booking: 'The app answered without naming the booking, so this case keeps none.' } : {}),
    },
  };
};

/** A booking call held at its app's gate settled (heard where every run that waited for the owner settles): the case
 *  that keeps its run moves by what the app answered, or lets the run go when it booked nothing. */
export const caseBookingRunSettled = (
  deps: { readonly caseIdByBookingRun: (run_id: string) => string | undefined; readonly caseById: CaseBookingCaseDeps['caseById'];
    readonly step: CaseBookDeps['step']; readonly now: () => number },
  settled: { readonly run_id: string; readonly result: unknown; readonly state?: 'succeeded' | 'failed' | 'interrupted' },
): void => {
  const case_id = deps.caseIdByBookingRun(settled.run_id);
  const run = case_id === undefined ? undefined : deps.caseById(case_id)?.life.booking_run;
  if (case_id === undefined || run === undefined) return;
  // A raw op's resume settles as `{ success, kind, result }`, its result what the app answered.
  const response = settled.result as { readonly success?: unknown; readonly kind?: unknown; readonly result?: unknown } | null | undefined;
  // ⛔ NEVER TWICE. A call whose end was not seen may have booked: the case keeps its run, so no other is made for it.
  if (settled.state === 'interrupted' || response?.kind === 'in_doubt') return;
  if (response?.success !== true) {
    deps.step(case_id, { kind: 'booking_ended', at: deps.now(), run_id: settled.run_id });
    return;
  }
  const made = aiAutomationBookingMadeOf({
    app: run.app, action: run.action, returned: response.result, ...(run.start !== undefined ? { asked: run.start } : {}),
  });
  deps.step(case_id, {
    kind: 'booking_made', at: deps.now(), action: run.action, run_id: settled.run_id,
    ...(made !== undefined ? { booking: { app: run.app, ...made } } : {}),
  });
};

