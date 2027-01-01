/** Shared Run | Schedule modal — public types.
 *
 *  ONE modal for launching an installed recipe, reused by the recipes
 *  library page and the chat-composer "Run a recipe" command-palette
 *  (webclient IA §D.L1). Two tabs:
 *   - Run      — variable widgets + raw-JSON config + the targeting guard
 *                (design § 8) + the `execute` rpc.
 *   - Schedule — a CRON-preset time picker + the recipe's existing
 *                schedule rows (pause / resume / remove / add).
 *
 *  The caller types mirror the recipes-route options verbatim so a host
 *  that already wires those rpcs can pass the same closures straight
 *  through. Every caller is optional: a missing one degrades that
 *  affordance to a "not wired" note instead of crashing the modal.
 *
 *  Layering (mirrors `ref-picker/`): `model.ts` = pure state + gate;
 *  `render.ts` = state → HTML string; `wire.ts` = the DOM glue.
 */

import type {
  DishListRow,
  EventTrigger,
  MailFactTypeSpec,
  PreparePreapproval,
  PreapprovalResult,
  RecipeInvocation,
  ServerExecuteResponse,
  ServerRecipeListEntry,
  ServerSchedule,
  MissedSchedulePolicy,
  WorkingDayCalendar,
  WorkingDayCalendarSelection,
} from '@recued/contracts';
import type { RefPickerSearchCaller } from '../ref-picker/types.js';
import type { ConnectionLineSlot } from '../connection-lines.js';
import type { RecordRefVariableSearch } from '../record-ref-variable.js';
import type { MailboxVariableCallers } from '../mailbox-variable.js';
import type { ProjectVariableCallers } from '../project-variable.js';

/** Which tab the modal opens on. A manual recipe's `[Run]` opens `run`;
 *  its `[Schedule]` opens `schedule`; R21's Automation "Add" opens
 *  `schedule` or `trigger`. */
export type RunModalTab = 'run' | 'schedule' | 'trigger';

/** Execute one recipe. Identical shape to the recipes-route
 *  `RecipeExecuteCaller`; `context` carries the filled targeting fields. */
export type RunModalExecuteCaller = (args: {
  recipe_id: string;
  config?: Record<string, unknown>;
  context?: Record<string, unknown>;
  /** D-222 — used by result-surface filters; the ordinary run modal never
   *  authors this member, but keeping the execute seam exact lets hosts share
   *  one caller without a narrowing adapter. */
  invocation?: RecipeInvocation;
  /** D-319 — run as this dish, with its settings; `config` changes them for
   *  this run alone. */
  dish_id?: string;
  /** D-320 §3.5 — the connection this run uses, by slot, where it moved a
   *  Connection line; this run only. */
  connections?: Record<string, string>;
  /** Expected source account revisions for page-prefilled arguments. */
  connection_revisions?: Record<string, string>;
}) => Promise<ServerExecuteResponse>;

/** Lists ALL schedules; the modal filters to this recipe's. */
export type RunModalSchedulesListCaller = () => Promise<{
  schedules: ServerSchedule[];
  mailbox_sync_available?: true;
  working_day_schedules_available?: true;
  working_day_calendars?: WorkingDayCalendar[];
}>;

export type RunModalWorkingDayPreviewCaller = (input: import('@recued/contracts').ScheduleWorkingDayPreviewRequest) =>
  Promise<import('@recued/contracts').ScheduleWorkingDayPreview>;

export type RunModalSchedulesCreateCaller = (args: {
  recipe_id: string;
  publisher_id?: string;
  /** D-215 slice 5 — absent ⇒ `'recurring'` (every pre-slice-5 caller). */
  mode?: 'recurring' | 'one_shot';
  /** Required for `recurring`; the server synthesizes it for `one_shot`. */
  cron_expression?: string;
  working_day_closed_dates?: string[];
  working_day_calendar?: WorkingDayCalendarSelection;
  /** D-215 slice 5 — the one-shot fire time, epoch ms. */
  run_at?: number;
  mailbox_sync?: import('@recued/contracts').ScheduleMailboxSyncRequirement;
  /** D-319 — the dish it runs as, with the dish's settings (a schedule has
   *  none of its own). Absent ⇒ the recipe's main dish. */
  dish_id?: string;
}) => Promise<{ schedule: ServerSchedule }>;

export type RunModalSchedulesUpdateCaller = (args: {
  schedule_id: string;
  cron_expression?: string;
  working_day_closed_dates?: string[];
  working_day_calendar?: WorkingDayCalendarSelection | null;
  /** D-266 — the owner's missed-run policy for this schedule. */
  missed_policy?: MissedSchedulePolicy;
  enabled?: boolean;
}) => Promise<{ schedule: ServerSchedule }>;

export type RunModalSchedulesDeleteCaller = (args: {
  schedule_id: string;
}) => Promise<{ deleted: true }>;

// ── R21 — the Trigger tab (warehouse event-triggers per recipe) ──

/** Lists ALL triggers; the modal filters to this recipe's. */
export type RunModalTriggersListCaller = () => Promise<{
  triggers: EventTrigger[];
}>;

export type RunModalTriggersCreateCaller = (args: {
  recipe_id: string;
  /** Required by the `triggers.create` rpc (the wire layer always sends
   *  `publisherId ?? recipe.publisher_id`). */
  publisher_id: string;
  /** A bus pattern — or the shorthand below (D-315 §5.1: "A mail fact"). */
  pattern?: string;
  /** With `pattern`: what the event must be, and the setting its file fills in (D-427 §3.5). */
  filter?: Record<string, string>;
  fills?: string;
  on?: string;
  fields?: string[];
  where?: Record<string, string | number | boolean>;
  /** D-319 — the dish it fires as, with the dish's settings. Absent ⇒ the
   *  recipe's main dish. */
  dish_id?: string;
}) => Promise<{ trigger: EventTrigger }>;

export type RunModalTriggersUpdateCaller = (args: {
  trigger_id: string;
  enabled?: boolean;
}) => Promise<{ trigger: EventTrigger }>;

export type RunModalTriggersDeleteCaller = (args: {
  trigger_id: string;
}) => Promise<{ ok: true }>;

/** D-315 §5.1 — a template the "A mail fact" form can narrow to. */
export interface RunModalMailFactTemplate {
  readonly template_id: string;
  readonly name: string;
  readonly type: string;
  /** Off: it reads nothing, so a trigger narrowed to it waits. */
  readonly active?: boolean;
}

export type RunModalMailFactTemplatesCaller = () => Promise<{
  templates: readonly RunModalMailFactTemplate[];
}>;

/** D-315 §4.5 — the kinds of email the owner made, beside the built-in ones. */
export type RunModalMailFactTypesCaller = () => Promise<{
  types: readonly MailFactTypeSpec[];
}>;

/** What sets the recipe off: a file that arrives (D-427 §3.5), an event pattern, or a mail fact (D-315 §5.1). */
export type RunModalTriggerKind = 'file' | 'pattern' | 'mail_fact';

/** D-427 §3.5 — the "A file that arrives" form: where (`fileSources`), a name to go by (`''`: every file), and the
 *  recipe's setting that takes it, asked for when the recipe has more than one. */
export interface RunModalFileDraft {
  readonly from: string;
  readonly named: string;
  readonly setting: string;
}

/** D-427 §3.5 — the names of the folders connected to this server. */
export type RunModalFileFoldersCaller = () => Promise<readonly string[]>;

/** The "A mail fact" form: the kind of email (`''`: any kind that has what it
 *  watches — rulings 42, 43), the values whose change wakes it (none = every
 *  change), one "only when" value, and the template it was read by. */
export interface RunModalMailFactDraft {
  readonly type: string;
  readonly fields: readonly string[];
  readonly where_variable: string;
  readonly where_value: string;
  readonly template_id: string;
}

/** The mutable UI state for one open instance. */
export interface RunModalState {
  /** Untouched account-bound page values were cleared after a source change. */
  prefill_cleared?: boolean;
  /** Active tab. */
  tab: RunModalTab;
  /** D-319 — the dish a run goes as, and a new schedule or trigger is added
   *  to; `null` when the recipe has none (its main dish, once it has one). */
  dish_id: string | null;
  /** D-269 — the SERVER's resolved zone, so the one-shot field can say what the
   *  picked time means there.
   *
   *  ⚠ THE ONE-SHOT'S EXECUTION IS NOT WRONG — it stores an absolute instant and
   *  fires exactly when the owner meant. What was missing is the sentence saying
   *  which clock they were reading, which matters once the server may keep a
   *  different one. (The CRON case was a real defect, because a wall clock with
   *  no zone has no answer at all.) */
  server_time_zone?: string;
  // ── Run tab ──
  /** Raw-JSON config (advanced field + the variable-widget sync target). */
  config_text: string;
  /** Filled context-target inputs (design § 8), keyed by target name. */
  target_values: Record<string, string>;
  /** JSON-typed author context supplied by a result action. Kept separate
   *  from the string target inputs so numbers, booleans, arrays, and objects
   *  survive review and dispatch without coercion. */
  context_values: Record<string, unknown>;
  /** D-320 — the recipe's slots (`packs.connections.recipe`); null until read,
   *  or when the host cannot read them (no lines then). */
  connection_slots: ReadonlyArray<ConnectionLineSlot> | null;
  /** D-320 — the Connection lines this run moved, by slot; this run only. */
  connection_choice: Record<string, string>;
  /** A run is in flight (Run button → "Running...", disabled). */
  executing: boolean;
  /** Last run error, surfaced in the result block. */
  run_error: string | null;
  /** What the form still asked for as Run was pressed (a number box left empty, a cell of a table to fill). It is
   *  shown beside Run, not as a result, while `run_error` is still that text. */
  run_ask?: string;
  /** D-321 P2 — what the host read from that error to offer instead (a pack to
   *  install, a connection to set up), with the error it was read from: it is
   *  shown only while `run_error` is still that error, so a later problem never
   *  sits under an older one's links. */
  run_next_step: { readonly error: string; readonly step: RunModalNextStep } | null;
  /** D-321 P2 / C2 — what the host read from a run that returned errors, or went
   *  on past items that failed (a program to install or turn on, a connection to
   *  set up or reconnect), with the result it was read from: shown under that
   *  result's outcome only. */
  result_next_step: { readonly result: ServerExecuteResponse; readonly step: RunModalNextStep } | null;
  /** D-321 C2 — what the host found, as the dialog opened, that would stop a run
   *  (a program missing on the server), shown above Run. Null when nothing does,
   *  and once a run has said what it needed itself: one next step at a time. */
  before_run: RunModalNextStep | null;
  /** D-346 follow-up — where the shown next step's action stands: `idle` until its
   *  button is pressed, `running` while it works, then `done` or `failed` (with
   *  `next_action_error`). Back to `idle` whenever a new next step is shown. */
  next_action_status: 'idle' | 'running' | 'done' | 'failed';
  next_action_error: string | null;
  /** Last successful/failed run summary, or null before the first run. */
  result: ServerExecuteResponse | null;
  // ── Schedule tab ──
  /** Loaded schedules (already filtered to this recipe), or null when not
   *  yet loaded / the caller is absent (→ "not available" note). */
  schedules: readonly ServerSchedule[] | null;
  schedule_mailboxes?: readonly import('../mailbox-variable.js').MailboxChoice[];
  schedule_mailbox?: string;
  schedule_mailbox_age?: string;
  /** D-266 — the missed-run policy the next Add will arm the schedule
   *  with. Chosen WHEN THE SCHEDULE IS WRITTEN, which is the moment the
   *  owner actually knows whether a late run is worth having; editing it
   *  afterwards on the row is the same choice made later, not instead. */
  missed_policy: MissedSchedulePolicy;
  /** The selected "Add schedule" preset CRON expression. */
  preset_expression: string;
  working_day_available?: boolean;
  can_edit_working_day?: boolean;
  working_day_time?: string;
  working_day_dates?: string;
  working_day_calendars?: WorkingDayCalendar[];
  working_day_calendar_id?: string;
  editing_working_day?: string;
  working_day_preview?: import('@recued/contracts').ScheduleWorkingDayPreview | 'loading' | { error: string };
  /** D-215 slice 5 — the Repeat toggle. `true` (default) keeps the CRON
   *  preset picker; `false` swaps in the datetime control and creates a
   *  ONE-SHOT.
   *
   *  🔑 One-shot is not a second concept in the IA — it is this toggle off.
   *  The substrate already agrees: `createSchedule` SYNTHESIZES the cron
   *  expression from `run_at`, and `updateSchedule` refuses a cron change
   *  on a one-shot, so cadence is already meaningless there. */
  repeat: boolean;
  /** D-215 slice 5 — the one-shot fire time, as the datetime-local control
   *  reports it. Empty until the owner picks one. */
  run_at_local: string;
  /** A schedule mutation is in flight (disables the schedule controls). */
  mutating: boolean;
  /** Last schedule-tab error. */
  schedule_error: string | null;
  // ── Trigger tab (R21) ──
  /** Loaded triggers (already filtered to this recipe), or null when not
   *  yet loaded / the caller is absent. */
  triggers: readonly EventTrigger[] | null;
  /** The "Add trigger" bus-pattern input (server validates on create). */
  pattern_text: string;
  /** D-315 §5.1 — which kind of trigger the Add form makes. */
  trigger_kind: RunModalTriggerKind;
  file_start: RunModalFileDraft;
  /** The connected folders, loaded when the tab opens; null until then, or when they could not be read. */
  file_folders: readonly string[] | null;
  mail_fact: RunModalMailFactDraft;
  /** The owner's templates, loaded when the mail-fact form opens; null until then. */
  mail_fact_templates: readonly RunModalMailFactTemplate[] | null;
  /** The kinds of email the owner made (§4.5); none until loaded. */
  mail_fact_types: readonly MailFactTypeSpec[];
  /** A trigger mutation is in flight. */
  trigger_mutating: boolean;
  /** Last trigger-tab error. */
  trigger_error: string | null;
}

/** Options for `wireRunModal`. */
/** D-321 P2 — a refused run's next step, which the host reads from the error:
 *  one sentence, and where to go. Data, not markup, so the dialog draws it in its
 *  own look. Each link is an address in the app (`#…`); one that is not is left
 *  out. Following one closes the dialog, as the page it sat over is left. */
export interface RunModalNextStep {
  readonly lead: string;
  readonly links: ReadonlyArray<{ readonly text: string; readonly href: string }>;
  /** D-346 follow-up (2026-11-08) — a fix the dialog makes itself, in one click, where
   *  the fix is a switch the owner turns on (the owner's ruling: "Turn it on"). `run`
   *  makes it; `done` is said once it has, in place of the button. Absent: links only. */
  readonly action?: {
    readonly text: string;
    readonly run: () => Promise<void>;
    readonly done: string;
  };
}

export interface WireRunModalOptions {
  /** Human-readable source of the opener's argument prefill. */
  prefillSource?: string;
  /** Initial Run arguments, including which fields depend on each source account. */
  pagePrefill?: {
    config: Readonly<Record<string, unknown>>;
    context: Readonly<Record<string, unknown>>;
    connections?: Readonly<Record<string, string>>;
    /** Source account revisions, by connection slot. */
    connectionRevisions?: Readonly<Record<string, string>>;
    connectionFields?: Readonly<Record<string, { config: readonly string[]; context: readonly string[] }>>;
  };
  /** D-269 step 1 — the server's resolved IANA zone, for the scheduled-run
   *  activation stamp. A thunk because the host fetches it once, asynchronously.
   *  ⚠ Absent ⇒ falls back to THIS browser's zone, which is what every caller
   *  did before — so an unwired caller keeps working rather than writing an
   *  empty zone into a durable row. */
  serverTimeZone?: () => string | undefined;
  /** The recipe to run — needs `recipe_id` + `recipe` (for variable
   *  widgets + targeting derivation + the display name). */
  recipe: ServerRecipeListEntry;
  /** D-319 — this recipe's dishes. With more than one, the Run tab asks which
   *  to run as (its fields show that dish's settings; a change applies to
   *  this run alone) and the Schedule and Trigger tabs which to add to.
   *  Absent ⇒ runs and new rows are the main dish's. */
  dishes?: readonly DishListRow[];
  /** D-319 — the dish it was opened from. Absent ⇒ the main dish. */
  dish_id?: string;
  /** D-320 §4 — the recipe's slots (`packs.connections.recipe`), read when the
   *  dialog opens and before submitting page arguments: the Run tab's Connection
   *  lines, preselected from the dish it
   *  runs as. Absent, or a read that fails ⇒ no lines. */
  connectionSlots?: () => Promise<{ slots: ReadonlyArray<ConnectionLineSlot> }>;
  /** DOM factory — pass for non-browser (test) environments. */
  document?: Document;
  /** Tab to open on. Default `'run'`. */
  initialTab?: RunModalTab;
  /** Pair adjacent short Run fields when the viewport has desktop room. */
  desktopFieldGrid?: boolean;
  /** A form label. Completed runs return to the host result when onRan is supplied. */
  submitLabel?: string;
  /** `execute` rpc. Absent → Run shows a "not wired" note. */
  execute?: RunModalExecuteCaller;
  /** D-321 P2 — read a refused run's error for a next step to show in place of
   *  its message. Absent, or null for this error: the message, as before. */
  nextStepFor?: (err: unknown) => RunModalNextStep | null;
  /** D-321 P2 / C2 — read a run that returned errors, or went on past items that
   *  failed (`incompleteRunLabel`), for a next step to show under its outcome.
   *  `config` is the settings it ran with. Absent, or null for this result: the
   *  outcome alone. */
  nextStepForResult?: (result: ServerExecuteResponse, config: Readonly<Record<string, unknown>>) => RunModalNextStep | null;
  /** D-321 C2 — what would stop a run before it starts, to say above Run: read as
   *  the dialog opens, with the settings it shows, and again once they have changed
   *  (2026-12-24: the coding tool the owner chooses decides which program a run
   *  needs). It does not hold Run: a run still reports its own outcome. Absent,
   *  null, or a failed read: nothing is said. */
  beforeRun?: (config: Readonly<Record<string, unknown>>) => Promise<RunModalNextStep | null>;
  /** D-200 — owner-file inventory search for `type:'file_ref'` variables.
   * Absent keeps a pasteable durable-ref input. */
  fileRefSearch?: RefPickerSearchCaller;
  /** Pack-owned Records inventory for `type:'record_ref'` variables. The
   *  caller is already bound to the recipe's owner and receives the variable's
   *  entity plus its optional equality scope. Absent keeps a raw-id input. */
  recordRefSearch?: RecordRefVariableSearch;
  /** The owner's mailboxes and calendars, for the settings that name one
   *  (`ServerRecipeListEntry.mailbox_settings`): a list of them, starting on
   *  the only one that fits a setting that must be set. Absent keeps a text
   *  box. */
  mailboxes?: MailboxVariableCallers;
  /** The owner's projects, for the settings that hold one or several
   *  (`ServerRecipeListEntry.project_settings`): chosen by title. Absent keeps
   *  a text box for their ids. */
  projects?: ProjectVariableCallers;
  /** `schedules.list` rpc. Absent → the Schedule tab shows a
   *  "not available" note (and the modal hides the Schedule tab unless
   *  it opened on it). */
  schedulesList?: RunModalSchedulesListCaller;
  schedulesCreate?: RunModalSchedulesCreateCaller;
  workingDaySchedulePreview?: RunModalWorkingDayPreviewCaller;
  initialWorkingDayScheduleId?: string;
  schedulesUpdate?: RunModalSchedulesUpdateCaller;
  schedulesDelete?: RunModalSchedulesDeleteCaller;
  /** Prepare one future execution for owner review. This does not activate
   * a schedule or approve anything; the host opens the returned review. */
  preapprovalPrepare?: (request: PreparePreapproval) => Promise<PreapprovalResult>;
  onPreapprovalPrepared?: (result: PreapprovalResult) => void;
  /** `triggers.list` rpc. Absent → the Trigger tab hides (unless the
   *  modal opened on it — then a "not available" note). R21. */
  triggersList?: RunModalTriggersListCaller;
  triggersCreate?: RunModalTriggersCreateCaller;
  triggersUpdate?: RunModalTriggersUpdateCaller;
  triggersDelete?: RunModalTriggersDeleteCaller;
  /** D-427 §3.5 — the connected folders, for the "A file that arrives" form. Absent ⇒ email and messengers only. */
  fileFolders?: RunModalFileFoldersCaller;
  /** D-315 §5.1 — the owner's mail templates, for the "A mail fact" form's
   *  "Read by" picker. Absent ⇒ no template narrowing is offered. */
  mailFactTemplates?: RunModalMailFactTemplatesCaller;
  /** D-315 §4.5 — the owner's kinds of email, offered with the built-in ones.
   *  Absent ⇒ the built-in kinds only. */
  mailFactTypes?: RunModalMailFactTypesCaller;
  /** Overrides the publisher threaded into `schedules.create`. Defaults
   *  to the recipe entry's `publisher_id` (recipes-route parity). */
  publisherId?: string;
  /** Fired when the modal closes (Close button / Escape). The host owns
   *  the DOM lifecycle — call the handle's `destroy()` in response. */
  onClose?: () => void;
  /** Fired after a successful run, so the host can route to the Log /
   *  surface the live-control bubble. */
  onRan?: (result: ServerExecuteResponse) => void;
  /** The page behind the window shows the whole result: "View result" closes the window, then this leads the owner to
   *  it there. Absent: the window's own line is all there is, and "View result" scrolls to it. */
  onViewResult?: () => void;
}

/** Imperative handle returned by `wireRunModal`.
 *
 *  Beyond the DOM lifecycle (`element` / `destroy`), the action methods
 *  mirror the user-facing controls so a host can drive the modal
 *  programmatically (e.g. open on the Schedule tab) AND so the flow is
 *  testable without a real DOM — the codebase's fake-document tests can't
 *  dispatch clicks, so they call these directly (same pattern as the
 *  recipes route's `openRunModal` / `confirmRun`). */
export interface RunModalHandle {
  /** The overlay root (backdrop + panel). The host appends it to
   *  `document.body` (or its own portal) and removes it on `destroy`. */
  readonly element: HTMLElement;
  /** Current state snapshot (read-only; for tests/inspection). */
  getState(): Readonly<RunModalState>;
  /** Switch the active tab (re-paints). */
  setTab(tab: RunModalTab): void;
  /** D-319 — pick the dish a run goes as / a new row is added to. Changes
   *  typed for a run are that dish's run's alone, so they are cleared. */
  setDish(dish_id: string | null): void;
  /** Set the raw-JSON config (mirrors a textarea edit). */
  setConfigText(text: string): void;
  /** D-320 — move one Connection line (mirrors its select); this run only. */
  setConnection(slot: string, connection_name: string): void;
  /** Set one context-target value (mirrors a target-input edit). */
  setTargetValue(key: string, value: string): void;
  /** Set the JSON-typed author context prefilled by a result action. */
  setContextValues(context: Record<string, unknown>): void;
  /** Set the selected "Add schedule" preset CRON expression. */
  setPreset(expression: string): void;
  /** D-266 — set the policy the next Add arms the schedule with. */
  setNewMissedPolicy(policy: MissedSchedulePolicy): void;
  /** D-215 slice 5 — flip Repeat. Off ⇒ the next Add creates a one-shot. */
  setRepeat(repeat: boolean): void;
  /** D-215 slice 5 — the one-shot fire time (datetime-local wall clock). */
  setRunAtLocal(value: string): void;
  /** Run the recipe (the `execute` rpc + gate/parse guards). */
  confirmRun(): Promise<void>;
  /** Create a schedule from the selected preset. */
  addSchedule(): Promise<void>;
  /** Prepare the configured one-shot execution without creating a schedule. */
  reviewSchedule(): Promise<void>;
  /** Pause / resume one schedule. */
  toggleSchedule(scheduleId: string, enabled: boolean): Promise<void>;
  /** D-266 — set one schedule's missed-run policy. */
  setMissedPolicy(scheduleId: string, policy: MissedSchedulePolicy): Promise<void>;
  /** Delete one schedule. */
  removeSchedule(scheduleId: string): Promise<void>;
  /** Set the "Add trigger" pattern text (mirrors the input). R21. */
  setPatternText(text: string): void;
  /** D-315 §5.1 — switch the Add form between a pattern and a mail fact. */
  setTriggerKind(kind: RunModalTriggerKind): void;
  /** D-315 §5.1 — set the "A mail fact" form (merged over what it holds). */
  setMailFact(draft: Partial<RunModalMailFactDraft>): void;
  setFileStart(draft: Partial<RunModalFileDraft>): void;
  /** Create a trigger from the pattern text. R21. */
  addTrigger(): Promise<void>;
  /** Pause / resume one trigger. R21. */
  toggleTrigger(triggerId: string, enabled: boolean): Promise<void>;
  /** Delete one trigger. R21. */
  removeTrigger(triggerId: string): Promise<void>;
  /** True while a run, schedule mutation, or trigger mutation has no terminal
   *  result yet. Hosts use this to retain the modal across route navigation. */
  hasInFlightWork(): boolean;
  /** Remove listeners + detach the overlay. Idempotent. */
  destroy(): void;
}
