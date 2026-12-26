import {
  allDayEventDays, calendarAlertReminders, calendarDayMs, calendarEventAlerts, calendarLaterDatesWords, DAY_MS, eventSpanIn, localCalendarWeeklySpansForWeeks,
  CALENDAR_EVENT_EDIT_LIMITS,
  type CalendarEventAlertSetting, type CalendarEventDetails, type CalendarEventPatch, type CalendarEventRef,
  type CalendarEventSnapshot, type CalendarEventUpdateRequest,
  type CalendarEventRespondRequest, type CalendarEventRespondResult, type CalendarEventTimeProposal, type CalendarInvitationResponse,
  type CalendarEventDeleteRequest, type CalendarEventDeleteResult,
  type CalendarEventDeletionCheckRequest, type CalendarEventDeletionState,
  type CalendarLocalSeriesChangeRequest, type CalendarLocalSeriesChangeResult,
  type CalendarEventOccasion, type YoursCommand, type CalendarTimeBlockAddress, type CalendarTimeBlockSide,
  isReminderEventLead, reminderDetailLink, REMINDER_TEXT_MAX, RpcError,
  type ReminderEventReference, type ReminderEventCreateRequest, type ReminderCreateResult,
} from '@recued/contracts';
import { e, renderActionLabel, type IconName } from '@recued/ui-shared';
import { createCalendarOverlapPreview, CALENDAR_OVERLAP_STYLES, type CalendarOverlapCaller } from './calendar-overlap-preview.js';
import { classifyRpcError, humanizeRpcError } from '../shell/rpc-error-copy.js';
import { copyText } from '../shell/copy-text.js';
import { selectedCalendarEventContext, type SelectedCalendarEventContext } from '../calendar/event-context.js';
import { calendarEventChatRecord, createRecordChatContinuation, type RecordChatStatusCaller } from '../chat/record-chat-continues.js';
import { calendarMeetingHref, calendarEventCopyText, calendarTimeLabel as timeLabel, calendarDayLabel as dayLabel } from './calendar-event-actions.js';
import { calendarEmailLinks } from './calendar-email-links.js';
import type { TaskNoteSource } from './task-note-source.js';
import { calendarWallClockCandidates, calendarWallClockValue } from './calendar-wall-clock.js';
export { calendarWallClockCandidates, calendarWallClockValue } from './calendar-wall-clock.js';
import { createCalendarEditCheckpoint, calendarEditOriginal, type CalendarEditRecoveryStore, type CalendarEditEntry } from './calendar-edit-recovery.js';
import { renderCalendarEditRecoveries, CALENDAR_EDIT_RECOVERY_STYLES } from './calendar-edit-recovery-ui.js';
import { compareCalendarEdits, mergeCalendarEdits, calendarConflictStatus, unresolvedCalendarConflicts, CALENDAR_CONFLICT_FIELD, CALENDAR_CONFLICT_TOKEN, CALENDAR_EDIT_CONFLICT_STYLES, type CalendarEditComparison, type CalendarConflictField } from './calendar-edit-conflicts.js';
import { createCalendarTimeFinder, CALENDAR_TIME_FIELD, CALENDAR_TIME_FINDER_STYLES, type CalendarAvailabilityCaller } from './calendar-time-finder.js';
import { openCalendarFollowUpPromptDialog, type CalendarFollowUpPromptCaller } from './calendar-follow-up-prompt-dialog.js';
import { calendarTimeBlockLabel, openCalendarTimeBlockDialog, type CalendarTimeBlockCallers } from './calendar-time-block-dialog.js';
import { openCalendarTimeProposalDialog } from './calendar-time-proposal-dialog.js';
import { reviewCalendarInvitationConflicts } from './calendar-invitation-conflicts.js';
import { CALENDAR_EDITOR_DESKTOP_MEDIA, createCalendarEditorFocus } from './calendar-editor-focus.js';

export const CALENDAR_EVENT_ACTION_PREFIX = 'calendar-event-';
export const CALENDAR_EVENT_FIELD = 'data-calendar-event-field';
const FOCUS = 'data-calendar-event-focus';
const REPEAT = 'data-calendar-event-repeat';
const SERIES_FIELD = 'data-calendar-series-field';
type SeriesReschedule = Extract<CalendarLocalSeriesChangeRequest, { action: 'reschedule' }>;
type SeriesMoveDraft = { target: Omit<SeriesReschedule, 'dates'>; start: string; startChoice: string };
/** 2026-12-24 — an alert being chosen for one date, or for it and every later one (`following`). */
type SeriesAlertDraft = { target: Omit<Extract<CalendarLocalSeriesChangeRequest, { action: 'alert' }>, 'alert_minutes' | 'following'>;
  choice: string; following: boolean };
import { calendarAlertChoice, calendarAlertComes, calendarAlertHint, calendarAlertOptions, calendarAlertSetting, type CalendarAlertEvent } from './calendar-alert-choice.js';
import { calendarEventDraft, calendarEventPatch, calendarPatchKey, type CalendarEventDraft, type Field } from './calendar-event-draft.js';
export { calendarEventDraft, calendarEventPatch, type CalendarEventDraft } from './calendar-event-draft.js';
export interface CalendarEventCallers {
  overlaps?: CalendarOverlapCaller;
  availability?: CalendarAvailabilityCaller;
  get?: (ref: CalendarEventRef) => Promise<CalendarEventSnapshot>;
  update?: (request: CalendarEventUpdateRequest) => Promise<CalendarEventSnapshot>;
  respond?: (request: CalendarEventRespondRequest) => Promise<CalendarEventRespondResult>;
  delete?: (request: CalendarEventDeleteRequest) => Promise<CalendarEventDeleteResult>;
  checkDeletion?: (request: CalendarEventDeletionCheckRequest) => Promise<CalendarEventDeletionState>;
  changeLocalSeries?: (request: CalendarLocalSeriesChangeRequest) => Promise<CalendarLocalSeriesChangeResult>;
  followUpPrompt?: CalendarFollowUpPromptCaller;
  timeBlocks?: CalendarTimeBlockCallers;
  remindBefore?: (request: ReminderEventCreateRequest) => Promise<ReminderCreateResult>;
  /** D-407 slice 5 — the Occasion tick, sent as the owner's Yours change. */
  occasion?: (change: CalendarEventOccasionChange) => Promise<{ message: string }>;
}
/** D-407 slice 5 — the two Yours changes the Occasion tick sends. */
export type CalendarEventOccasionChange = Extract<YoursCommand, { action: 'occasion.adopt_event' | 'occasion.release_event' }>;
/** D-407 slice 5 — the tick's controls, by what each does. */
export const CALENDAR_EVENT_OCCASION = 'data-calendar-event-occasion';
export interface CalendarEventFocus { key: string; start?: number | null; end?: number | null; preventScroll?: true; }

const deletionRangeLabel = (event: CalendarEventDetails): string => {
  const days = event.is_all_day ? allDayEventDays(event) : null;
  if (days) return dayLabel(days.first) + (days.last !== days.first ? ' – ' + dayLabel(days.last) : '');
  try {
    const date = new Intl.DateTimeFormat(undefined, { timeZone: event.timezone, dateStyle: 'short' });
    const sameDay = date.format(event.start_at) === date.format(event.end_at);
    const label = (at: number, day: boolean) => new Intl.DateTimeFormat(undefined, { timeZone: event.timezone,
      ...(day ? { year: 'numeric', month: 'short', day: 'numeric' } as const : {}), hour: 'numeric', minute: '2-digit',
      ...(at % 60_000 ? { second: '2-digit' } as const : {}), timeZoneName: 'short' }).format(at);
    // Keep both offsets when a range crosses a repeated daylight-saving hour.
    return label(event.start_at, true) + ' – ' + label(event.end_at, !sameDay);
  } catch { return timeLabel(event.start_at, event.timezone) + ' – ' + timeLabel(event.end_at, event.timezone); }
};
const durationLabel = (event: CalendarEventDetails): string => {
  if (event.is_all_day) { const n = (event.end_at - event.start_at) / DAY_MS; return `${n} ${n === 1 ? 'day' : 'days'}`; }
  const totalSeconds = Math.round((event.end_at - event.start_at) / 1000);
  if (totalSeconds === 0 && event.end_at > event.start_at) return 'Less than a second';
  const hours = Math.floor(totalSeconds / 3600); const rest = Math.floor(totalSeconds % 3600 / 60);
  const seconds = totalSeconds % 60;
  return [hours ? `${hours} ${hours === 1 ? 'hour' : 'hours'}` : '', rest ? `${rest} ${rest === 1 ? 'minute' : 'minutes'}` : '', seconds ? `${seconds} ${seconds === 1 ? 'second' : 'seconds'}` : ''].filter(Boolean).join(' ') || '0 minutes';
};
const identityMatches = (ref: CalendarEventRef, recordId: string, value: CalendarEventSnapshot): boolean =>
  value?.event?.source_id === ref.source_id && value.event.record_id === recordId
  && value.record?.source_id === ref.source_id && value.record.record_id === recordId;
/** Whether an event has the alert asked for, and no other. */
const hasAlert = (event: CalendarEventDetails, setting: CalendarEventAlertSetting): boolean =>
  calendarAlertChoice(event.alerts) === calendarAlertChoice(calendarEventAlerts({ reminders: calendarAlertReminders(setting) }));
const confirmsDraft = (before: Pick<CalendarEventSnapshot, 'event' | 'incarnation' | 'occurrence_edit'>, patch: CalendarEventPatch, after: CalendarEventSnapshot): boolean => {
  const wanted = { ...before.event, ...patch };
  return after.incarnation === before.incarnation
    && (patch.alert_minutes === undefined || hasAlert(after.event, patch.alert_minutes))
    && Boolean(after.occurrence_edit) === Boolean(before.occurrence_edit)
    && (!before.occurrence_edit || after.provider_verified === true)
    && (['calendar_id', 'summary', 'description', 'location', 'start_at', 'end_at', 'timezone', 'is_all_day', 'status', 'is_recurring'] as const)
    .every(key => after.event[key] === wanted[key]);
};

export const createCalendarEventSurface = (deps: {
  callers: CalendarEventCallers; actionAttr: string; render: () => void;
  onSaved: (snapshot: CalendarEventSnapshot, cancelled?: readonly string[]) => void;
  onRemoved?: (recordId: string, returnToAgenda?: boolean, notice?: string) => void;
  document?: Document;
  now?: () => number;
  recovery?: CalendarEditRecoveryStore;
  copyBlocked?: () => boolean;
  onAsk?: (context: SelectedCalendarEventContext, question: string) => void;
  /** D-408 — whether the event's Chat has history (`record_chat.status`): "Chat about this" then reads "Continue in Chat". */
  chatStatus?: RecordChatStatusCaller;
  onCreateTask?: (ref: CalendarEventRef, snapshot: CalendarEventSnapshot, isCurrent: () => boolean) => Promise<void>;
  onCreateNote?: (ref: CalendarEventRef, snapshot: CalendarEventSnapshot, isCurrent: () => boolean) => Promise<void>;
  onRescheduleWithPoll?: (ref: CalendarEventRef, snapshot: CalendarEventSnapshot) => void;
  onDuplicate?: (ref: CalendarEventRef, snapshot: CalendarEventSnapshot, isCurrent: () => boolean) => void;
  onSaveOffline?: (ref: CalendarEventRef, snapshot: CalendarEventSnapshot, signal: AbortSignal) => Promise<void>;
  onExistingDuplicate?: () => boolean;
  onOpenTimeBlockEvent?: (target: CalendarTimeBlockAddress, focusKey: string, current: () => boolean) => Promise<void>;
  onOpenEmail?: (source: TaskNoteSource, ref: CalendarEventRef, snapshot: CalendarEventSnapshot, isCurrent: () => boolean) => Promise<void>;
}) => {
  let ref: CalendarEventRef | null = null;
  let recordId = '';
  let snapshot: CalendarEventSnapshot | null = null;
  let draft: CalendarEventDraft | null = null;
  let busy: 'read' | 'save' | 'respond' | 'accept-check' | 'delete' | 'delete-check' | 'series' | null = null;
  let deleteReview = false;
  let deleteNeedsCheck = false;
  let seriesReview: {
    request?: CalendarLocalSeriesChangeRequest;
    move?: SeriesMoveDraft;
    alert?: SeriesAlertDraft;
    datesExpanded?: boolean;
    count: number;
    status: 'review' | 'unconfirmed' | 'refresh';
  } | null = null;
  let responseNeedsCheck = false;
  let saveNeedsCheck = false, recoveredUncertain = false;
  let comparison: CalendarEditComparison | null = null;
  let recoveryNotice = '', recoveryDiscard: string | null = null, recoveryRoot: ParentNode | null = null;
  const checkpoint = createCalendarEditCheckpoint({ store: deps.recovery, now: deps.now, changed: () => {
    const status = recoveryRoot?.querySelector('[data-calendar-edit-recovery-status]');
    if (status) status.textContent = checkpoint.message();
  } });
  const captureDraft = () => { if (draft) checkpoint.capture(draft); };
  const recoveryEntries = (current = false) => {
    const read = deps.recovery?.inspect?.() ?? { entries: deps.recovery?.list() ?? [], unavailable: false };
    return { ...read, entries: read.entries.filter((row): row is CalendarEditEntry => row.original !== null && (!draft || row.id !== checkpoint.id())
      && (!current || row.original.slug === ref?.slug && row.original.event.source_id === ref.source_id)) };
  };
  const recoveryMarkup = (current = false) => renderCalendarEditRecoveries({ ...recoveryEntries(current), actionAttr: deps.actionAttr,
    focusAttr: FOCUS, current: ref, comparison: current ? comparison : null, busy: busy !== null, discard: recoveryDiscard, notice: recoveryNotice });
  let pendingResponse: CalendarInvitationResponse | null = null;
  /** The decline in flight is one without a reply (`send_reply: false`). */
  let pendingQuiet = false;
  let pendingProposal = false;
  let proposalDialog: AbortController | undefined;
  let acceptanceCheck: AbortController | undefined;
  const responseAction = () => pendingProposal ? 'respond-propose' : pendingQuiet ? 'respond-quiet' : `respond-${pendingResponse}`;
  let removed = false;
  // D-407 slice 5 (§4.1, Q4, Q5) — the Occasion tick: opened before an occasion is made, which occasion (`''` a new
  // one), its privacy, and what the last change said.
  let occasionOpen = false, occasionChoice = '', occasionPrivate = true, occasionBusy = false;
  let occasionNotice = '', occasionError = '';
  const responseLabel = (value: string): string => ({ accepted: 'Accepted', tentative: 'Maybe', declined: 'Declined', needs_action: 'Awaiting response' })[value] ?? 'Unknown';
  let error = ''; let notice = '';
  let copying = false; let copySequence = 0;
  let offlineSave: AbortController | undefined;
  let followUpPrompt: AbortController | undefined;
  let timeBlockVisit: { abort: AbortController; pending(): boolean } | undefined;
  let workOpening: 'task' | 'note' | 'duplicate' | 'email' | 'time-block' | null = null;
  let expectedRead: { incarnation: string | null; receivedAt: number } | null = null;
  let verifyRead: ((value: CalendarEventSnapshot) => void) | undefined;
  let copyNotice: { error: boolean; text: string } | null = null;
  const clearCopy = () => { copySequence++; copying = false; copyNotice = null; };
  /** A server before 26.10.28 has no event read: the event's listed fields and Reschedule stand alone. */
  let unsupported = false;
  let generation = 0; let disposed = false;
  /** D-408 — asked once for each event opened; only a yes repaints. */
  const chatContinuation = createRecordChatContinuation({ status: deps.chatStatus, changed: () => { if (!disposed) repaint(); } });
  let pendingLeave: { discard(): void; keep(): void } | null = null;
  let pendingFocus: (CalendarEventFocus & { onlyIfOwned?: true }) | null = null;
  let editorFocus: CalendarEventFocus = { key: 'summary' };
  let reminderDraft: { event: ReminderEventReference; text: string; lead: string; creationId: string;
    changed: boolean; request?: ReminderEventCreateRequest; error?: string } | null = null;
  let reminderSaving = false;
  let savedReminder: ReminderCreateResult | null = null;
  const canSetReminder = (value: CalendarEventSnapshot | null): boolean => Boolean(deps.callers.remindBefore
    && value?.reminder_event && !value.event.is_all_day && !value.event.is_recurring
    && value.event.status !== 'cancelled' && value.event.start_at >= (deps.now ?? Date.now)() + 60_000);
  const reminderDirty = () => reminderDraft?.changed === true || reminderDraft?.request !== undefined;
  const dirty = (): boolean => {
    if (!draft || !snapshot) return false;
    const initial = calendarEventDraft(snapshot.event);
    return (Object.keys(initial) as Field[]).some(key =>
      (key !== 'startChoice' && key !== 'endChoice' || draft![key] !== '') && draft![key] !== initial[key]);
  };
  const actionIcons: Partial<Record<string, IconName>> = {
    edit: 'rename', save: 'save', retry: 'refresh', check: 'refresh', reload: 'refresh',
    copy: 'copy', duplicate: 'copy',
    'response-check': 'refresh', 'response-refresh': 'refresh',
    'delete-open': 'delete', 'delete-confirm': 'delete', 'delete-check': 'refresh',
  };
  const button = (action: string, label: string, primary = false): string => {
    const icon = actionIcons[action];
    const pending = busy || workOpening || action === 'copy' && (copying || deps.copyBlocked?.());
    return `<button type="button" class="data-button${primary ? ' data-button--primary' : ''}${action === 'delete-open' || action === 'delete-confirm' ? ' data-button--danger' : ''}" ${deps.actionAttr}="calendar-event-${action}" ${FOCUS}="${action}"${pending || action === 'save' && saveNeedsCheck ? ' aria-disabled="true"' : ''}${pending ? ' aria-busy="true"' : ''}>${icon ? renderActionLabel(icon, label) : e(label)}</button>`;
  };
  /** D-407 slice 5 (§4.1, Q4, Q5) — the Occasion tick. *Occasion* unticked is a plain event; ticked, an occasion
   *  holds it: a new one, or the next one of an occasion waiting for its date (the one matching its organizer or place
   *  chosen first). *Private* under it, ticked to start for a new one (no kind of occasion exists to start it by), as
   *  the chosen occasion is for one waiting. An occasion's own event (*In my calendar*) is changed in Yours. */
  const occasionMarkup = (block: CalendarEventOccasion): string => {
    const off = occasionBusy || busy !== null ? ' disabled' : '';
    const control = (type: 'checkbox' | 'radio', action: string, label: string, checked: boolean): string =>
      `<label class="calendar-event-occasion-choice"><input type="${type}" ${deps.actionAttr}="calendar-event-occasion-${action}" ${CALENDAR_EVENT_OCCASION}="${action}"${type === 'radio' ? ' name="calendar-event-occasion-which"' : ''}${checked ? ' checked' : ''}${off}> ${e(label)}</label>`;
    const said = `${occasionError ? `<p role="alert" class="calendar-event-error">${e(occasionError)}</p>` : ''}${occasionNotice ? `<p role="status" class="calendar-event-notice">${e(occasionNotice)}</p>` : ''}`;
    const section = (body: string): string => `<section class="calendar-event-occasion" aria-label="Occasion"><h3>Occasion</h3>${body}${said}</section>`;
    const owner = block.owner;
    if (owner?.written_by_occasion) {
      return section(`<p class="calendar-event-hint">This is the event of the occasion ${e(owner.title)}, which Recued writes. Change it in Yours.</p>`);
    }
    const privacy = (privateNow: boolean): string => privateNow ? 'Private: your messages call it only “Reminder in Yours”.' : 'Shown by name: your messages name it.';
    if (owner) {
      return section(`${control('checkbox', 'tick', `Occasion: ${owner.title}`, true)}${control('checkbox', 'private', 'Private', owner.private)}
        <p class="calendar-event-hint">${privacy(owner.private)} It follows this event, which stays as it is in your calendar. Untick Occasion to let the event go.</p>`);
    }
    const which = block.waiting.length > 0 ? `<fieldset class="calendar-event-occasion-which"><legend>Which occasion is this?</legend>${block.waiting.map(row =>
      control('radio', `which-${row.occasion_id}`, `${row.title}: its next one${row.match ? ' (its organizer or place matches)' : ''}`, occasionChoice === row.occasion_id)).join('')}${
      control('radio', 'which-new', 'A new occasion', occasionChoice === '')}</fieldset>` : '';
    const make = button('occasion-make', occasionBusy ? 'Making…' : 'Make it an occasion', true);
    return section(`${control('checkbox', 'tick', 'Occasion', occasionOpen)}
      <p class="calendar-event-hint">Something personal with a date, such as a doctor’s visit. Recued reminds you of it and follows this event, which stays as it is.</p>
      ${occasionOpen ? `${which}${control('checkbox', 'private', 'Private', occasionPrivate)}
        <p class="calendar-event-hint">${privacy(occasionPrivate)}${block.marked_private ? ' Your calendar marks this event private, and that stays.' : ''}</p>
        <div class="calendar-event-actions">${occasionBusy ? make.replace('type="button"', 'type="button" disabled') : make}${button('occasion-cancel', 'Cancel')}</div>` : ''}`);
  };
  const occasionAction = async (what: string): Promise<void> => {
    const block = snapshot?.occasion;
    if (!ref || !snapshot || !block || occasionBusy || busy) { repaint(); return; }
    occasionError = ''; occasionNotice = '';
    const owner = block.owner;
    if (!owner) {
      if (what === 'tick') {
        occasionOpen = !occasionOpen;
        const match = block.waiting.find(row => row.match);
        if (occasionOpen) { occasionChoice = match?.occasion_id ?? ''; occasionPrivate = match ? match.private : true; }
        repaint(); return;
      }
      if (what === 'cancel') { occasionOpen = false; repaint(); return; }
      if (what === 'private') { occasionPrivate = !occasionPrivate; repaint(); return; }
      if (what.startsWith('which-')) {
        const row = block.waiting.find(one => one.occasion_id === what.slice('which-'.length));
        occasionChoice = row?.occasion_id ?? ''; occasionPrivate = row ? row.private : true; repaint(); return;
      }
    }
    const at = { slug: ref.slug, source_id: ref.source_id };
    const change: CalendarEventOccasionChange | null = owner?.written_by_occasion ? null
      : !owner && what === 'make' && occasionOpen ? { action: 'occasion.adopt_event', ...at, ...(occasionChoice ? { occasion_id: occasionChoice } : {}), private: occasionPrivate }
        : owner && what === 'private' ? { action: 'occasion.adopt_event', ...at, occasion_id: owner.occasion_id, private: !owner.private }
          : owner && what === 'tick' ? { action: 'occasion.release_event', ...at }
            : null;
    if (!change || !deps.callers.occasion) { repaint(); return; }
    const expected = ref; occasionBusy = true; repaint();
    try {
      const result = await deps.callers.occasion(change);
      if (disposed || ref !== expected) return;
      occasionNotice = result.message; occasionOpen = false;
    } catch (cause) {
      if (disposed || ref !== expected) return;
      occasionError = humanizeRpcError(cause);
    } finally { if (!disposed && ref === expected) occasionBusy = false; }
    // The event's block as it is now: held, let go, or private.
    await read();
  };
  const repaint = (focus?: string | CalendarEventFocus) => {
    captureDraft();
    if (focus) pendingFocus = typeof focus === 'string' ? { key: focus } : focus;
    deps.render();
  };
  const copyDetails = async () => {
    if (!deps.document || !snapshot || draft || removed || copying || deps.copyBlocked?.()) return;
    const text = calendarEventCopyText(snapshot.event);
    const seq = ++copySequence; const current = generation;
    copying = true; copyNotice = null;
    repaint({ key: 'copy', preventScroll: true });
    const copied = await copyText(deps.document, text);
    if (disposed || current !== generation || seq !== copySequence || draft) return;
    copying = false;
    copyNotice = { error: !copied, text: copied ? 'Event details copied.' : 'Could not copy. Select the event details and copy them.' };
    repaint();
  };
  const zoneAvailable = (event: CalendarEventDetails): boolean => event.is_all_day
    || Boolean(calendarWallClockValue(event.start_at, event.timezone) && calendarWallClockValue(event.end_at, event.timezone));
  const editable = (value: CalendarEventSnapshot | null): boolean => value !== null
    && (value.event.is_recurring ? value.occurrence_edit === 'allowed' && value.provider_verified === true : value.editable === true)
    && deps.callers.update !== undefined && (zoneAvailable(value.event)
      || value.editable_fields !== undefined && !value.editable_fields.some(key => key === 'start_at' || key === 'end_at'));
  const occurrenceForCancellation = () => snapshot?.event.is_recurring && snapshot.event.status !== 'cancelled'
    && snapshot.provider_verified && snapshot.occurrence_cancel
    ? { calendar_id: snapshot.event.calendar_id, series_id: snapshot.occurrence_cancel.series_id } : undefined;
  const deletable = (): boolean => Boolean(snapshot?.incarnation && deps.callers.delete && deps.callers.checkDeletion
    && (snapshot.event.is_recurring ? occurrenceForCancellation() : snapshot.deletable === true || snapshot.provider_delete));
  const openSeriesReview = (action: CalendarLocalSeriesChangeRequest['action']): void => {
    if (!ref || !snapshot?.incarnation || snapshot.event.status === 'cancelled' || !snapshot.local_weekly_series
      || !deps.callers.changeLocalSeries || draft || removed) return;
    const { series_id, revision, remaining_count, reschedule, alert } = snapshot.local_weekly_series;
    const target = { ...ref, series_id, expected_incarnation: snapshot.incarnation, expected_version: snapshot.resource_version };
    if (action === 'reschedule') {
      if (!reschedule?.occurrences.length || !zoneAvailable(snapshot.event)) return;
      const { start, startChoice } = calendarEventDraft(snapshot.event);
      seriesReview = { count: remaining_count, status: 'review',
        move: { start, startChoice, target: { ...target, action, expected_series_revision: revision } } };
    } else if (action === 'alert') {
      if (!alert || !snapshot.alert) return;
      seriesReview = { count: alert.count, status: 'review',
        alert: { choice: calendarAlertChoice(snapshot.event.alerts), following: alert.count > 1, target: { ...target, action } } };
    } else {
      seriesReview = {
        request: action === 'skip' ? { ...target, action } : { ...target, action, expected_series_revision: revision },
        count: action === 'skip' ? 1 : remaining_count,
        status: 'review',
      };
    }
    clearCopy(); error = ''; notice = ''; repaint(seriesReview.move ? 'series-start' : seriesReview.alert ? 'series-alert' : 'series-close');
  };
  const reviewSeriesDates = (): void => {
    const review = seriesReview, move = review?.move;
    const event = snapshot?.event, reschedule = snapshot?.local_weekly_series?.reschedule;
    if (!review || !move || review.status !== 'review' || !event || !reschedule) return;
    error = '';
    try {
      const candidates = event.is_all_day ? [] : calendarWallClockCandidates(move.start, event.timezone);
      const start = event.is_all_day ? calendarDayMs(move.start)
        : candidates.length === 1 ? candidates[0] : candidates.find(at => String(at) === move.startChoice);
      if (start == null) {
        throw new Error(candidates.length > 1 ? 'Choose which repeated time you mean.'
          : `Choose a valid date and time in ${event.timezone}.`);
      }
      const first = { ...event, start_at: start, end_at: start + event.end_at - event.start_at };
      if (start === event.start_at) throw new Error('Choose a different date or time.');
      if (eventSpanIn(first, event.timezone).start <= (deps.now ?? Date.now)()) {
        throw new Error('Choose a future date and time for the first occurrence.');
      }
      if (reschedule.previous_start_at !== undefined && start <= reschedule.previous_start_at) {
        throw new Error('Choose a date and time after the preceding occurrence.');
      }
      const spans = localCalendarWeeklySpansForWeeks(first, reschedule.occurrences.map(row => row.week_offset));
      review.request = { ...move.target, dates: spans.map((span, i) =>
        ({ ...span, source_id: reschedule.occurrences[i]!.source_id })) };
      review.datesExpanded = false;
      repaint('series-summary');
    } catch (cause) {
      error = humanizeRpcError(cause);
      repaint('series-start');
    }
  };
  const fieldAllowed = (key: Field): boolean =>
    snapshot?.editable_fields === undefined || snapshot.editable_fields.includes(calendarPatchKey(key));
  /** Who alerts the owner before the open event. Undefined on a server that sends no alerts. */
  const alertEvent = (): CalendarAlertEvent | undefined => snapshot?.alert && { ...snapshot.alert, is_all_day: snapshot.event.is_all_day };
  const alertOptions = (choice: string, event: CalendarAlertEvent): string =>
    calendarAlertOptions(choice, event, calendarAlertChoice(snapshot!.event.alerts) === '')
      .map(({ value, label, selected }) => `<option value="${e(value)}"${selected ? ' selected' : ''}>${e(label)}</option>`).join('');
  const overlaps = createCalendarOverlapPreview({ call: deps.callers.overlaps, id: 'edit',
    actionAttr: deps.actionAttr, retryAction: 'calendar-event-overlap-retry',
    onBookingChange: () => { updateOverlaps(); timeFinder.invalidate(); } });
  const draftTimes = () => {
    if (!draft || !snapshot) return null;
    const original = calendarEventDraft(snapshot.event);
    const times = calendarEventPatch(snapshot.event, { ...draft, summary: original.summary || 'Untitled event',
      description: original.description, location: original.location });
    return times.patch ? { start_at: times.patch.start_at ?? snapshot.event.start_at,
      end_at: times.patch.end_at ?? snapshot.event.end_at } : null;
  };
  const canReadAvailability = !!(deps.callers.availability || deps.callers.overlaps);
  const canFindTime = () => Boolean(draft && snapshot && ref && snapshot.incarnation && canReadAvailability
    && !snapshot.event.is_all_day && editable(snapshot) && fieldAllowed('start') && fieldAllowed('end') && !removed);
  const timeFinder = createCalendarTimeFinder({ availability: deps.callers.availability, call: deps.callers.overlaps, actionAttr: deps.actionAttr, focusAttr: FOCUS,
    actionPrefix: 'calendar-event', title: 'Find another time', now: deps.now,
    includeBookings: overlaps.includesBookings,
    usable: () => canFindTime() && !busy && !pendingLeave && !saveNeedsCheck && !disposed,
    choose: slot => {
      if (!canFindTime() || !draft || !snapshot || busy || pendingLeave || saveNeedsCheck || disposed) return;
      const zone = snapshot.event.timezone;
      const value = (at: number) => calendarWallClockValue(at, zone, at % 1000 ? 'millisecond' : at % 60_000 ? 'second' : 'minute');
      draft.start = value(slot.start_at); draft.end = value(slot.end_at);
      draft.startChoice = String(slot.start_at); draft.endChoice = String(slot.end_at);
      timeFinder.reset(); error = ''; updateOverlaps(); repaint('start');
    },
  });
  const updateOverlaps = () => {
    if (!draft || !snapshot?.incarnation || !ref || !fieldAllowed('start') && !fieldAllowed('end')) { overlaps.reset(); return; }
    const times = draftTimes();
    if (!times) { overlaps.update(null); return; }
    overlaps.update({ ...times, is_all_day: snapshot.event.is_all_day,
      timezone: snapshot.event.timezone, exclude: { ...ref, expected_incarnation: snapshot.incarnation } });
  };
  const resumeRecovery = async (id: string, revision: number): Promise<void> => {
    const entry = deps.recovery?.get(id);
    if (!entry?.original || entry.revision !== revision || !ref || !deps.callers.get || draft || busy || disposed
      || entry.original.slug !== ref.slug || entry.original.event.source_id !== ref.source_id) return;
    const original = entry.original, expectedRef = ref, expectedRecord = recordId, seq = ++generation;
    busy = 'read'; recoveryNotice = ''; comparison = null; timeFinder.reset(); repaint();
    try {
      const value = await deps.callers.get(expectedRef);
      if (disposed || seq !== generation) return;
      if (JSON.stringify(deps.recovery?.get(id)) !== JSON.stringify(entry)) throw new Error('This recovery copy changed. Review the current kept edits before resuming.');
      if (!identityMatches(expectedRef, expectedRecord, value) || value.incarnation !== original.incarnation
        || value.event.calendar_id !== original.event.calendar_id || value.event.timezone !== original.event.timezone || value.event.is_all_day !== original.event.is_all_day)
        throw new Error('This event or calendar was replaced. Your kept edits are still available to review and copy.');
      if (value.refresh_error || (original.providerCheck || value.editable_fields !== undefined) && value.provider_verified !== true)
        throw new Error('The calendar could not verify this event. Your kept edits are still here. Try checking again.');
      if (Boolean(value.occurrence_edit) !== Boolean(original.occurrence_edit))
        throw new Error('The edit scope changed. Your kept edits are still available to review and copy.');
      snapshot = value; deps.onSaved(value);
      if (entry.status !== 'editing') {
        const request = entry.values.request;
        if (!request || !confirmsDraft(original, request.patch, value))
          throw new Error('The earlier save is not confirmed. Your kept edits are still here; no changes were sent again. The earlier save may still complete.');
        if (!deps.recovery?.remove(id)) throw new Error('The saved changes were confirmed, but the recovery copy could not be cleared. Check again.');
        snapshot = value; notice = 'Your changes are saved. No changes were sent again.'; deps.onSaved(value); pendingFocus = { key: viewFocus(value) }; return;
      }
      if (!editable(value)) throw new Error(value.read_only_reason || 'This event can no longer be edited here. Your kept edits are still available to copy.');
      if (value.resource_version !== original.resource_version || !confirmsDraft(original, {}, value)) {
        comparison = compareCalendarEdits(entry as CalendarEditEntry, value); pendingFocus = { key: 'comparison-heading' }; return;
      }
      const initial = calendarEventDraft(original.event);
      const changed = (Object.keys(initial) as Field[]).filter(key => entry.values.draft[key] !== initial[key]);
      if (value.editable_fields && changed.some(key => !value.editable_fields!.includes(calendarPatchKey(key))))
        throw new Error('Some kept fields can no longer be edited here. Your kept edits are still available to review and copy.');
      snapshot = value; draft = { ...entry.values.draft }; saveNeedsCheck = false; recoveredUncertain = false; error = ''; notice = '';
      checkpoint.begin(original, draft, entry.values.calendarName, entry as CalendarEditEntry); updateOverlaps(); pendingFocus = { key: 'summary' };
    } catch (cause) { if (!disposed && seq === generation) { recoveryNotice = humanizeRpcError(cause); pendingFocus = { key: 'recovery-notice' }; } }
    finally { if (!disposed && seq === generation) { busy = null; repaint(); } }
  };
  const prepareComparison = async (): Promise<void> => {
    const reviewed = comparison;
    if (!reviewed || draft || busy || disposed || pendingLeave || !ref || !deps.callers.get || unresolvedCalendarConflicts(reviewed).length) return;
    const wanted = mergeCalendarEdits(reviewed); if (!wanted) return;
    const entry = reviewed.entry, original = entry.original, expectedRef = ref, expectedRecord = recordId, seq = ++generation;
    busy = 'read'; recoveryNotice = ''; repaint('conflict-prepare');
    try {
      const value = await deps.callers.get(expectedRef);
      if (disposed || seq !== generation || comparison !== reviewed) return;
      if (JSON.stringify(deps.recovery?.get(entry.id)) !== JSON.stringify(entry)) {
        comparison = null; throw new Error('This recovery copy changed. Review the current kept edits before preparing a draft.');
      }
      if (!identityMatches(expectedRef, expectedRecord, value) || value.incarnation !== original.incarnation
        || value.event.calendar_id !== original.event.calendar_id || value.event.timezone !== original.event.timezone || value.event.is_all_day !== original.event.is_all_day) {
        comparison = null; throw new Error('This event or calendar was replaced. Your kept edits are still available to review and copy.');
      }
      if (value.refresh_error || (original.providerCheck || value.editable_fields !== undefined) && value.provider_verified !== true)
        throw new Error('The calendar could not verify this event. Your kept edits are still here. Try checking again.');
      if (Boolean(value.occurrence_edit) !== Boolean(original.occurrence_edit)) {
        comparison = null; throw new Error('The edit scope changed. Your kept edits are still available to review and copy.');
      }
      snapshot = value; deps.onSaved(value);
      if (!editable(value)) { comparison = null; throw new Error(value.read_only_reason || 'This event can no longer be edited here. Your kept edits are still available to copy.'); }
      if (value.resource_version !== reviewed.saved.resource_version || !confirmsDraft(reviewed.saved, {}, value)) {
        comparison = compareCalendarEdits(entry, value); recoveryNotice = 'The saved event changed again. Review the updated comparison and choose again.';
        pendingFocus = { key: 'comparison-heading' }; return;
      }
      const patch = calendarEventPatch(value.event, wanted).patch, initial = calendarEventDraft(value.event);
      const fields = patch ? Object.keys(patch) : (Object.keys(initial) as Field[]).filter(key => wanted[key] !== initial[key]).map(calendarPatchKey);
      if (value.editable_fields && fields.some(key => !value.editable_fields!.includes(key as keyof CalendarEventPatch)))
        throw new Error('Some kept fields can no longer be edited here. Your kept edits are still available to review and copy.');
      const next: CalendarEditEntry = { ...entry, revision: entry.revision + 1, updatedAt: (deps.now ?? Date.now)(), status: 'editing',
        original: calendarEditOriginal(expectedRef.slug, value), values: { draft: wanted, calendarName: value.event.calendar_name ?? entry.values.calendarName, request: null } };
      if (!deps.recovery?.save(next)) throw new Error('The prepared draft could not be kept in this tab. Your original kept edits are still here. Try again.');
      const stored = deps.recovery.get(entry.id);
      if (!stored?.original || stored.revision !== next.revision || (Object.keys(wanted) as Field[]).some(key => stored.values.draft[key] !== wanted[key])) {
        comparison = null; throw new Error('The prepared recovery copy could not be confirmed. Review the current kept edits before resuming.');
      }
      draft = { ...stored.values.draft }; comparison = null; recoveryNotice = ''; recoveryDiscard = null; error = ''; notice = ''; saveNeedsCheck = false; recoveredUncertain = false;
      checkpoint.begin(stored.original, draft, stored.values.calendarName, stored as CalendarEditEntry); updateOverlaps(); pendingFocus = { key: 'summary' };
    } catch (cause) { if (!disposed && seq === generation) { recoveryNotice = humanizeRpcError(cause); pendingFocus = { key: 'recovery-notice' }; } }
    finally { if (!disposed && seq === generation) { busy = null; repaint(); } }
  };
  const viewFocus = (value: CalendarEventSnapshot) => editable(value) ? 'edit' : 'heading';
  const resumeEditing = () => { pendingLeave = null; repaint(saveNeedsCheck ? 'check' : editorFocus); };
  const read = async (checkDraft = false, owner?: 'retry' | 'check' | 'heading' | 'response-check' | 'response-refresh'): Promise<void> => {
    if (!ref || !deps.callers.get || busy || disposed) return;
    timeFinder.reset(); comparison = null;
    const seq = ++generation; const expectedRef = ref; const expectedRecord = recordId;
    clearCopy(); workOpening = null;
    busy = 'read'; notice = ''; repaint(owner);
    try {
      const value = await deps.callers.get(expectedRef);
      if (disposed || seq !== generation) return;
      if (!identityMatches(expectedRef, expectedRecord, value)) throw new Error('The calendar returned a different event. Refresh its details.');
      if (expectedRead && (value.incarnation !== expectedRead.incarnation || value.record.received_at !== expectedRead.receivedAt)) {
        throw new Error('This event has a different identity. Reopen it from Calendar to review it.');
      }
      verifyRead?.(value);
      if (checkDraft && draft && snapshot) {
        if (snapshot.editable_fields !== undefined && value.provider_verified !== true) {
          throw new Error(value.refresh_error ?? 'The connected calendar could not verify the saved event. Your draft is kept.');
        }
        const wanted = calendarEventPatch(snapshot.event, draft);
        const confirmed = wanted.patch && confirmsDraft(snapshot, wanted.patch, value);
        if (confirmed) {
          if (!checkpoint.discard()) throw new Error('Your changes are saved, but the recovery copy could not be cleared. Check again.');
          snapshot = value; draft = null; overlaps.reset(); timeFinder.reset(); saveNeedsCheck = false; recoveredUncertain = false; error = ''; notice = 'Your changes are saved.'; deps.onSaved(value);
          pendingFocus = { key: viewFocus(value), onlyIfOwned: true };
        } else if (!recoveredUncertain && snapshot.editable_fields !== undefined && value.resource_version === snapshot.resource_version
          && value.incarnation === snapshot.incarnation && editable(value)
          && Boolean(value.occurrence_edit) === Boolean(snapshot.occurrence_edit)
          && Object.keys(wanted.patch ?? {}).every(key => value.editable_fields?.includes(key as keyof CalendarEventPatch))) {
          snapshot = value; saveNeedsCheck = false;
          error = 'Your calendar still has the saved values. Your draft is kept; no changes were sent again.';
        } else { error = 'The saved event differs from your draft. Your draft is kept. Reload saved values to start again.'; }
      } else {
        const checkingResponse = responseNeedsCheck;
        if (checkingResponse && snapshot && value.incarnation !== snapshot.incarnation) throw new Error('This calendar connection was replaced. Reopen the event before responding.');
        snapshot = value; saveNeedsCheck = false; error = value.refresh_error ?? ''; notice = '';
        if (checkingResponse && value.provider_verified !== true) {
          error = value.refresh_error ?? value.invitation?.unavailable_reason ?? 'Your calendar could not verify the response. Check again before sending.';
        } else if (checkingResponse) {
          responseNeedsCheck = false;
          if (pendingProposal) {
            notice = 'Outlook’s delivery of the earlier time proposal is unconfirmed. Check with the organizer before sending it again.';
          } else {
            notice = value.invitation ? `Your calendar currently shows ${responseLabel(value.invitation.response)}. No response was sent again.` : 'This event no longer has a response available.';
            if (value.invitation?.response !== pendingResponse) notice += ' The earlier request may still complete.';
          }
          pendingResponse = null; pendingQuiet = false; pendingProposal = false;
          deps.onSaved(value);
        }
        if (!error && owner === 'response-refresh' && value.provider_verified) notice = 'Response refreshed from your calendar.';
      }
    } catch (err) {
      if (!disposed && seq === generation) {
        if (classifyRpcError(err).code === 'unknown_method') unsupported = true; else error = humanizeRpcError(err);
      }
    }
    finally { if (!disposed && seq === generation) {
      busy = null;
      if (owner && !pendingFocus) pendingFocus = { key: error ? (responseNeedsCheck ? 'response-check' : snapshot?.refresh_error ? 'response-refresh' : draft ? 'check' : 'retry') : owner === 'response-refresh' ? 'response-refresh' : 'heading', onlyIfOwned: true };
      repaint();
    } }
  };
  const reset = () => {
    chatContinuation.reset();
    followUpPrompt?.abort(); followUpPrompt = undefined;
    timeBlockVisit?.abort.abort(); timeBlockVisit = undefined;
    offlineSave?.abort();
    offlineSave = undefined;
    proposalDialog?.abort();
    proposalDialog = undefined;
    acceptanceCheck?.abort();
    acceptanceCheck = undefined;
    pendingProposal = false;
    reminderDraft = null; reminderSaving = false; savedReminder = null;
    seriesReview = null;
    occasionOpen = false; occasionChoice = ''; occasionPrivate = true; occasionBusy = false; occasionNotice = ''; occasionError = '';
    captureDraft(); checkpoint.suspend(); comparison = null; recoveredUncertain = false; recoveryNotice = ''; recoveryDiscard = null; generation++; clearCopy(); workOpening = null; expectedRead = null; verifyRead = undefined; ref = null; recordId = ''; snapshot = null; draft = null; overlaps.reset(); timeFinder.reset(); busy = null; deleteReview = false; deleteNeedsCheck = false; saveNeedsCheck = false; responseNeedsCheck = false; pendingResponse = null; pendingQuiet = false; removed = false; error = ''; notice = ''; unsupported = false; pendingLeave = null; pendingFocus = null; editorFocus = { key: 'summary' }; };
  const finishDeletion = (occurrence: boolean) => {
    removed = true; deleteReview = false; deleteNeedsCheck = false; busy = null; error = '';
    notice = occurrence ? 'Occurrence cancelled.' : 'Event is no longer in this calendar.';
    pendingFocus = { key: 'heading', onlyIfOwned: true };
    if (occurrence) deps.onRemoved?.(recordId, true, notice);
    else deps.onRemoved?.(recordId, true);
  };
  const saveSeriesChange = async (): Promise<void> => {
    const review = seriesReview;
    const change = deps.callers.changeLocalSeries;
    if (!review || review.status === 'refresh' || !change || busy || !snapshot) return;
    if (review.alert && !review.request) {
      const alert_minutes = calendarAlertSetting(review.alert.choice);
      if (alert_minutes === undefined) { error = 'Choose another alert to save.'; repaint('series-alert'); return; }
      review.request = { ...review.alert.target, alert_minutes, ...(review.alert.following ? { following: true as const } : {}) };
    }
    const request = review.request;
    if (!request) return;
    const sequence = ++generation;
    busy = 'series'; error = ''; repaint('series-confirm');
    try {
      const result = await change(request);
      if (disposed || sequence !== generation) return;
      const saved = result.snapshot;
      const moved = request.action === 'reschedule', alerted = request.action === 'alert';
      const ids = moved ? result.rescheduled_record_ids : alerted ? result.alerted_record_ids : result.cancelled_record_ids;
      const confirmed = moved
        ? saved.event.status !== 'cancelled' && saved.event.start_at === request.dates[0]?.start_at
          && saved.event.end_at === request.dates[0]?.end_at && ids?.length === request.dates.length
        : alerted ? hasAlert(saved.event, request.alert_minutes) : saved.event.status === 'cancelled';
      if (saved.incarnation !== request.expected_incarnation || saved.event.source_id !== request.source_id
        || saved.event.record_id !== recordId || !confirmed
        || !Array.isArray(ids) || !ids.includes(recordId)
        || ids.some(id => typeof id !== 'string' || !id)) {
        throw new Error('The calendar could not confirm the series change.');
      }
      snapshot = saved;
      seriesReview = null;
      notice = moved ? `Rescheduled ${ids.length} ${ids.length === 1 ? 'occurrence' : 'occurrences'}.`
        : alerted ? ids.length === 1 ? 'Alert saved for this date.' : `Alert saved for ${ids.length} dates.`
        : request.action === 'skip' ? 'Occurrence skipped.' : 'Series ended from this date.';
      pendingFocus = { key: 'heading', onlyIfOwned: true };
      deps.onSaved(saved, moved || alerted ? undefined : ids);
    } catch (cause) {
      if (disposed || sequence !== generation) return;
      const failure = classifyRpcError(cause);
      const refused = ['resource_changed', 'not_found', 'invalid_args', 'forbidden', 'unauthorized', 'unknown_method'].includes(failure.code ?? '');
      review.status = refused ? 'refresh' : 'unconfirmed';
      error = failure.copy;
      pendingFocus = { key: refused ? 'series-refresh' : 'series-confirm', onlyIfOwned: true };
    } finally {
      if (!disposed && sequence === generation) { busy = null; repaint(); }
    }
  };
  const deleteEvent = async (): Promise<void> => {
    if (!ref || !snapshot || !deleteReview || deleteNeedsCheck || !deletable() || busy || draft || removed) return;
    const occurrence = occurrenceForCancellation();
    const request: CalendarEventDeleteRequest = { ...ref, expected_incarnation: snapshot.incarnation!, expected_version: snapshot.resource_version,
      ...(occurrence ? { occurrence } : {}) };
    const seq = ++generation;
    busy = 'delete'; error = ''; notice = ''; repaint('delete-confirm');
    try {
      const result = await deps.callers.delete!(request);
      if (disposed || seq !== generation) return;
      if (result?.deleted !== true || result.slug !== request.slug || result.source_id !== request.source_id
        || result.incarnation !== request.expected_incarnation) throw new Error(occurrence ? 'The cancellation could not be confirmed.' : 'The deletion could not be confirmed.');
      finishDeletion(Boolean(occurrence));
    } catch (err) { if (!disposed && seq === generation) {
      deleteNeedsCheck = true;
      error = `${humanizeRpcError(err)} ${occurrence ? 'Check the occurrence before trying again.' : 'Check the event before trying again.'}`;
      pendingFocus = { key: 'delete-check', onlyIfOwned: true };
    } } finally { if (!disposed && seq === generation) { busy = null; repaint(); } }
  };
  const checkDeletion = async (): Promise<void> => {
    if (!ref || !snapshot?.incarnation || !deleteNeedsCheck || !deps.callers.checkDeletion || busy || removed) return;
    const occurrence = occurrenceForCancellation();
    const request: CalendarEventDeletionCheckRequest = { ...ref, expected_incarnation: snapshot.incarnation,
      ...(occurrence ? { occurrence } : {}) };
    const expectedRecord = recordId; const seq = ++generation;
    busy = 'delete-check'; error = ''; repaint('delete-check');
    try {
      const result = await deps.callers.checkDeletion(request);
      if (disposed || seq !== generation) return;
      if (result?.slug !== request.slug || result.source_id !== request.source_id || result.incarnation !== request.expected_incarnation) {
        throw new Error('This calendar could not confirm the event. Reopen its details.');
      }
      if (result.snapshot === null) finishDeletion(Boolean(occurrence));
      else {
        if (!identityMatches(request, expectedRecord, result.snapshot) || result.snapshot.incarnation !== request.expected_incarnation) {
          throw new Error('This calendar returned a different event. Reopen its details.');
        }
        if (occurrence && (!result.snapshot.provider_verified || !result.snapshot.event.is_recurring
          || result.snapshot.event.calendar_id !== occurrence.calendar_id
          || result.snapshot.occurrence_cancel && result.snapshot.occurrence_cancel.series_id !== occurrence.series_id)) {
          throw new Error('Google could not verify this occurrence.');
        }
        snapshot = result.snapshot; deleteReview = false; deleteNeedsCheck = false;
        notice = occurrence ? 'The occurrence is still on your calendar. Review its saved details before cancelling again.'
          : 'The event is still here. Review its saved details before deleting again.';
        deps.onSaved(result.snapshot);
        pendingFocus = { key: 'heading', onlyIfOwned: true };
      }
    } catch (err) { if (!disposed && seq === generation) {
      error = humanizeRpcError(err); pendingFocus = { key: 'delete-check', onlyIfOwned: true };
    } } finally { if (!disposed && seq === generation) { busy = null; repaint(); } }
  };
  const save = async (): Promise<void> => {
    if (!snapshot || !draft || !ref || !deps.callers.update || busy || saveNeedsCheck || !editable(snapshot) || !snapshot.incarnation) return;
    const result = calendarEventPatch(snapshot.event, draft);
    if (!result.patch) { error = result.error!; repaint(); return; }
    if (snapshot.editable_fields && Object.keys(result.patch).some(key => !snapshot!.editable_fields!.includes(key as keyof CalendarEventPatch))) {
      error = 'Edit that field in the connected calendar. Your draft is kept.'; repaint(); return;
    }
    if (Object.keys(result.patch).length === 0) { if (!checkpoint.discard()) { error = 'The recovery copy could not be cleared. Keep this event open and try again.'; repaint(); return; } draft = null; overlaps.reset(); timeFinder.reset(); error = ''; repaint('edit'); return; }
    timeFinder.reset();
    const request: CalendarEventUpdateRequest = { ...ref, expected_version: snapshot.resource_version, expected_incarnation: snapshot.incarnation,
      ...(snapshot.occurrence_edit ? { scope: 'occurrence' } : {}), patch: result.patch };
    captureDraft(); const ticket = checkpoint.startAttempt(request);
    if (ticket?.blocked) { error = 'The event edits could not be kept before saving. Keep this event open and try again.'; repaint(); return; }
    const before = snapshot;
    const seq = ++generation; const expectedRecord = recordId;
    busy = 'save'; error = ''; notice = ''; repaint('save');
    try {
      const value = await deps.callers.update(request);
      if (!identityMatches(request, expectedRecord, value) || !confirmsDraft(before, request.patch, value)) {
        throw new Error('The save could not be confirmed. Your draft is kept. Check the saved event before trying again.');
      }
      checkpoint.settle(ticket, 'confirmed');
      if (disposed || seq !== generation) return;
      snapshot = value; draft = null; overlaps.reset(); timeFinder.reset(); notice = before.occurrence_edit ? 'Occurrence saved.' : 'Event saved.'; deps.onSaved(value);
      pendingFocus = { key: viewFocus(value), onlyIfOwned: true };
    } catch (err) {
      const refused = ['invalid_args', 'forbidden', 'unauthorized', 'resource_changed', 'not_configured', 'unknown_method'].includes(classifyRpcError(err).code ?? '');
      checkpoint.settle(ticket, refused ? 'refused' : 'unknown');
      if (!disposed && seq === generation) {
      recoveredUncertain = Boolean(ticket && !refused);
      saveNeedsCheck = snapshot.editable_fields !== undefined || recoveredUncertain;
      error = humanizeRpcError(err) + (saveNeedsCheck ? ' Check the saved event before trying again.' : '');
      if (saveNeedsCheck) pendingFocus = { key: 'check', onlyIfOwned: true };
    } }
    finally { if (!disposed && seq === generation) { busy = null; repaint(); } }
  };
  /** `quiet`: decline without a reply, only where the invitation offers it. */
  const respond = async (response: CalendarInvitationResponse, quiet = false, proposal?: CalendarEventTimeProposal): Promise<void> => {
    // A decline without a reply tells the organizer nothing, so it is offered on its own
    // (`can_decline_without_reply`), whatever `can_respond` says.
    if (!ref || !snapshot?.invitation
      || !(quiet ? response === 'declined' && snapshot.invitation.can_decline_without_reply === true : snapshot.invitation.can_respond)
      || snapshot.provider_verified !== true || !snapshot.incarnation || !deps.callers.respond
      || busy || draft || removed || responseNeedsCheck
      || (proposal ? !snapshot.invitation.can_propose_time : snapshot.invitation.response === response)) return;
    const before = snapshot;
    const scope = snapshot.invitation.scope;
    const checkConflicts = response === 'accepted' && (scope === 'event' || scope === 'occurrence');
    const target = { ...ref, expected_version: before.resource_version, expected_incarnation: before.incarnation! };
    const request: CalendarEventRespondRequest = proposal ? { ...target, response: 'propose_time', proposal }
      : { ...target, response, ...(quiet ? { send_reply: false as const } : {}) };
    const seq = ++generation; const expectedRecord = recordId;
    clearCopy();
    busy = checkConflicts ? 'accept-check' : 'respond';
    pendingResponse = response; pendingQuiet = quiet; pendingProposal = proposal !== undefined;
    error = ''; notice = ''; repaint(responseAction());
    try {
      if (checkConflicts) {
        const check = new AbortController();
        acceptanceCheck = check;
        const { start_at, end_at, is_all_day, timezone } = before.event;
        const confirmed = await reviewCalendarInvitationConflicts(deps.document ?? globalThis.document, {
          start_at, end_at, is_all_day, timezone,
          exclude: { slug: target.slug, source_id: target.source_id, expected_incarnation: target.expected_incarnation },
        }, deps.callers.overlaps, check.signal);
        if (disposed || seq !== generation || snapshot !== before || check.signal.aborted) return;
        if (!confirmed) {
          pendingFocus = { key: 'respond-accepted', onlyIfOwned: true, preventScroll: true };
          return;
        }
        busy = 'respond';
        repaint(responseAction());
      }
      const result = await deps.callers.respond(request);
      if (disposed || seq !== generation) return;
      if (result.removed) {
        if (response !== 'declined' || result.source_id !== request.source_id) throw new Error('The response could not be confirmed.');
        removed = true;
        snapshot = { ...before, invitation: { ...before.invitation!, response: 'declined', can_respond: false } };
        notice = quiet ? 'Removed without replying. The organizer was not told.'
          : 'Decline submitted for the organizer. Your calendar removed this event.';
        deps.onRemoved?.(expectedRecord);
      } else {
        const value = result.snapshot;
        const confirmed = proposal ? result.proposal_submitted === true
          : value.provider_verified === true && value.invitation?.response === response;
        if (!identityMatches(request, expectedRecord, value) || value.incarnation !== request.expected_incarnation
          || !confirmed) throw new Error('The response could not be confirmed.');
        snapshot = value;
        if (proposal) {
          notice = 'Time proposal submitted to Outlook. The organizer can choose whether to move the meeting.';
          error = value.refresh_error ?? '';
        } else {
          notice = quiet ? 'Declined without replying. The organizer was not told.' : 'Response submitted to your calendar for the organizer.';
        }
        deps.onSaved(value);
      }
      pendingResponse = null; pendingQuiet = false; pendingProposal = false; responseNeedsCheck = false;
      pendingFocus = { key: 'heading', onlyIfOwned: true };
    } catch (err) {
      if (!disposed && seq === generation) {
        if (busy === 'respond') {
          responseNeedsCheck = true;
          error = `${humanizeRpcError(err)} ${proposal ? 'Check the invitation before sending again.' : 'Check your response before sending again.'}`;
          pendingFocus = { key: 'response-check', onlyIfOwned: true };
        } else {
          error = humanizeRpcError(err);
          pendingFocus = { key: 'respond-accepted', onlyIfOwned: true };
        }
      }
    } finally {
      if (!disposed && seq === generation) {
        acceptanceCheck = undefined;
        if (busy === 'accept-check') { pendingResponse = null; pendingQuiet = false; pendingProposal = false; }
        busy = null;
        repaint();
      }
    }
  };
  const proposeTime = async (): Promise<void> => {
    const reviewed = snapshot;
    const doc = deps.document ?? globalThis.document;
    if (!doc || !ref || !reviewed?.invitation?.can_propose_time || reviewed.provider_verified !== true
      || !reviewed.incarnation || !deps.callers.respond || !zoneAvailable(reviewed.event) || reviewed.event.is_all_day
      || busy || draft || removed || responseNeedsCheck || proposalDialog) return;
    const abort = new AbortController();
    proposalDialog = abort;
    const proposal = await openCalendarTimeProposalDialog(doc, reviewed.event, reviewed.invitation, {
      availability: deps.callers.availability, overlaps: deps.callers.overlaps, now: deps.now, signal: abort.signal,
    });
    if (proposalDialog !== abort) return;
    proposalDialog = undefined;
    if (!proposal) return;
    if (snapshot !== reviewed) {
      error = 'The invitation changed. Review it again before proposing a time.';
      repaint('response-refresh');
      return;
    }
    await respond('tentative', false, proposal);
  };
  const beforeLeave = (effect: () => void, keepEffect = effect): boolean => {
    if (reminderSaving || timeBlockVisit?.pending()) return false;
    if (reminderDraft) {
      if (!reminderDirty()) { reminderDraft = null; return true; }
      pendingLeave ??= { discard: effect, keep: keepEffect };
      repaint('reminder-keep');
      return false;
    }
    if (busy === 'delete') { repaint('delete-confirm'); return false; }
    if (busy === 'series') { repaint('series-confirm'); return false; }
    if (busy === 'accept-check') acceptanceCheck?.abort();
    if (!draft && busy !== 'save' && busy !== 'respond') return true;
    if (busy) { repaint(busy === 'respond' ? responseAction() : busy === 'save' ? 'save' : 'check'); return false; }
    if (!dirty()) { draft = null; overlaps.reset(); timeFinder.reset(); return true; }
    if (!pendingLeave) { timeFinder.reset(); pendingLeave = { discard: effect, keep: keepEffect }; }
    repaint('keep'); return false;
  };
  const saveReminder = async (): Promise<void> => {
    const entry = reminderDraft;
    const save = deps.callers.remindBefore;
    if (!entry || !save || reminderSaving || pendingLeave) return;
    const lead = Number(entry.lead), text = entry.text.trim();
    if (!entry.request && (!text || text.length > REMINDER_TEXT_MAX || !isReminderEventLead(lead))) {
      entry.error = 'Enter a reminder and a positive number of minutes before the event.';
      repaint(!text || text.length > REMINDER_TEXT_MAX ? 'reminder-text' : 'reminder-lead');
      return;
    }
    const request = entry.request ??= { event: entry.event, text, lead_minutes: lead, creation_id: entry.creationId };
    const current = () => !disposed && reminderDraft === entry;
    reminderSaving = true; delete entry.error;
    repaint('reminder-save');
    try {
      const out = await save(request);
      if (!current()) return;
      reminderSaving = false;
      savedReminder = out;
      reminderDraft = null;
      repaint('reminder-saved');
    } catch (failure) {
      if (!current()) return;
      reminderSaving = false;
      if (failure instanceof RpcError && ['bad_request', 'unauthorized', 'not_configured'].includes(failure.code)) delete entry.request;
      entry.error = humanizeRpcError(failure) + (entry.request ? ' Check this save before creating another reminder.' : '');
      repaint('reminder-error');
    }
  };
  const renderReminderDraft = (value: CalendarEventSnapshot, entry: NonNullable<typeof reminderDraft>): string => {
    const locked = reminderSaving || entry.request !== undefined;
    return `<section class="calendar-event calendar-event-edit" aria-label="Remind me before this event">
      <header class="calendar-event-head"><h2>Remind me before</h2><p>${e(value.event.summary || 'Untitled event')}</p></header>
      ${pendingLeave ? `<div class="calendar-event-discard" role="alertdialog" aria-modal="true" aria-label="Discard reminder draft">
        <p>Discard this reminder draft?</p><div class="calendar-event-actions">${button('reminder-keep', 'Keep editing')}${button('reminder-discard', 'Discard draft')}</div>
      </div>` : `<div class="calendar-event-field">
        <label class="calendar-event-field">Reminder<textarea class="data-input" rows="3" maxlength="${REMINDER_TEXT_MAX}" ${CALENDAR_EVENT_FIELD}="reminder-text" ${FOCUS}="reminder-text"${locked ? ' disabled' : ''}>${e(entry.text)}</textarea></label>
        <label class="calendar-event-field">Minutes before the event<input class="data-input" type="number" min="1" step="1" inputmode="numeric" value="${e(entry.lead)}"
          ${CALENDAR_EVENT_FIELD}="reminder-lead" ${FOCUS}="reminder-lead"${locked ? ' disabled' : ''}></label>
        <p class="calendar-event-hint">The reminder time follows this event.</p>
        ${entry.error ? `<p role="alert" tabindex="-1" class="calendar-event-error" ${FOCUS}="reminder-error">${e(entry.error)}</p>` : ''}
        <div class="calendar-event-actions">
          <button type="button" class="data-button data-button--primary" ${deps.actionAttr}="calendar-event-reminder-save" ${FOCUS}="reminder-save"
            ${reminderSaving ? 'aria-disabled="true" aria-busy="true"' : ''}>${reminderSaving ? 'Saving…' : entry.request ? 'Check save' : 'Set reminder'}</button>
          ${reminderSaving ? '' : button('reminder-close', 'Cancel')}
        </div></div>`}
      </section>`;
  };
  const createWork = async (kind: 'task' | 'note'): Promise<void> => {
    const create = kind === 'task' ? deps.onCreateTask : deps.onCreateNote;
    if (!ref || !snapshot || !create || draft || removed || busy || workOpening || deleteReview || deleteNeedsCheck) return;
    const selected = snapshot, selectedRef = ref, current = generation;
    const isCurrent = () => !disposed && generation === current && snapshot === selected && ref === selectedRef && !removed && !draft;
    if (!selectedCalendarEventContext(selectedRef, selected)) return;
    workOpening = kind; error = ''; repaint({ key: `create-${kind}`, preventScroll: true });
    try { await create(selectedRef, selected, isCurrent); }
    catch (cause) { if (isCurrent()) error = humanizeRpcError(cause); }
    finally { if (!disposed && generation === current) { workOpening = null; repaint(); } }
  };
  const duplicate = async (): Promise<void> => {
    if (!ref || !snapshot || !deps.onDuplicate || !deps.callers.get || draft || removed || busy || workOpening || deleteReview || deleteNeedsCheck) return;
    if (deps.onExistingDuplicate?.()) return;
    const selected = snapshot, selectedRef = ref, current = generation;
    const owns = () => !disposed && generation === current && ref === selectedRef && !removed && !draft;
    workOpening = 'duplicate'; error = ''; clearCopy(); repaint({ key: 'duplicate', preventScroll: true });
    try {
      const fresh = await deps.callers.get(selectedRef);
      if (!owns() || snapshot !== selected) return;
      if (!identityMatches(selectedRef, recordId, fresh) || fresh.incarnation !== selected.incarnation
        || fresh.event.calendar_id !== selected.event.calendar_id)
        throw new Error('The original event’s identity changed. Reopen it from Calendar before copying.');
      snapshot = fresh; deps.onSaved(fresh);
      deps.onDuplicate(selectedRef, fresh, () => owns() && snapshot === fresh);
    } catch (cause) { if (owns()) error = humanizeRpcError(cause); }
    finally { if (!disposed && generation === current) { workOpening = null; repaint(); } }
  };
  const openTimeBlock = async (side: CalendarTimeBlockSide) => {
    const state = snapshot?.time_blocks, callers = deps.callers.timeBlocks;
    if (!state || !callers || !deps.document || !ref || draft || removed || busy || workOpening || timeBlockVisit) return;
    const original = ref, abort = new AbortController();
    const dialog = openCalendarTimeBlockDialog(deps.document, state, side, callers, abort.signal);
    const visit = { abort, pending: dialog.pending }; timeBlockVisit = visit;
    const result = await dialog.result;
    if (visit !== timeBlockVisit) return;
    timeBlockVisit = undefined;
    if (!result || disposed || ref !== original) return;
    await read(false, 'heading');
    if (disposed || ref !== original || !snapshot) return;
    notice = 'Time block saved on the Recued calendar.';
    deps.onSaved(snapshot); repaint();
  };

  const openTimeBlockEvent = async (focusKey: string) => {
    const target = focusKey === 'time-block-appointment'
      ? snapshot?.time_block_appointment?.available ? snapshot.time_block_appointment.appointment : undefined
      : snapshot?.time_blocks?.blocks.find(block => focusKey === 'time-block-open-' + block.side)?.address;
    if (!target || !deps.onOpenTimeBlockEvent || !ref || draft || removed || busy || workOpening || timeBlockVisit) return;
    const original = ref, visit = generation;
    const current = () => !disposed && generation === visit && ref === original && !draft && !removed;
    workOpening = 'time-block'; error = '';
    try { await deps.onOpenTimeBlockEvent(target, focusKey, current); }
    catch (cause) { if (current()) error = humanizeRpcError(cause); }
    finally { if (current()) { workOpening = null; repaint({ key: focusKey, preventScroll: true }); } }
  };

  const openEmail = async (index: number): Promise<void> => {
    if (!ref || !snapshot || !deps.onOpenEmail || !deps.document || !deps.callers.get
      || draft || removed || busy || workOpening || deleteReview || deleteNeedsCheck) return;
    const selected = snapshot, selectedRef = ref, visit = generation, href = deps.document.defaultView?.location.href ?? deps.document.URL;
    const source = calendarEmailLinks(selected, href)[index]; if (!source) return;
    const owns = () => !disposed && generation === visit && ref === selectedRef && !removed && !draft;
    workOpening = 'email'; error = ''; repaint({ key: 'email-' + index, preventScroll: true });
    try {
      const fresh = await deps.callers.get(selectedRef);
      if (!owns() || snapshot !== selected) return;
      if (!identityMatches(selectedRef, recordId, fresh) || fresh.incarnation !== selected.incarnation
        || fresh.record.received_at !== selected.record.received_at || fresh.event.calendar_id !== selected.event.calendar_id)
        throw new Error('This event or calendar changed. Reopen it from Calendar.');
      if (fresh.refresh_error) throw new Error('The calendar could not verify this event. Refresh it and try again.');
      if (!calendarEmailLinks(fresh, href).some(link => link.hash === source.hash)) throw new Error('This event no longer links to that email. Refresh its details.');
      snapshot = fresh; deps.onSaved(fresh);
      await deps.onOpenEmail(source, selectedRef, fresh, () => owns() && snapshot === fresh);
    } catch (cause) { if (owns()) error = humanizeRpcError(cause); }
    finally { if (!disposed && generation === visit) { workOpening = null; repaint(); } }
  };
  const repeatedTime = (key: 'start' | 'end'): string => {
    const event = snapshot?.event;
    if (!draft || !event || event.is_all_day) return '';
    const zone = event.timezone;
    const values = calendarWallClockCandidates(draft![key], zone);
    if (values.length < 2) return '';
    const current = Number(draft![`${key}Choice`]);
    const initialMinute = Math.floor((key === 'start' ? event.start_at : event.end_at) / 60_000) * 60_000;
    const choice = values.includes(current) ? String(current)
      : draft![key] === calendarEventDraft(event)[key] ? String(initialMinute) : '';
    return `<label class="calendar-event-field">Repeated ${key} time<select class="data-input" ${CALENDAR_EVENT_FIELD}="${key}Choice" ${FOCUS}="${key}Choice"${busy || pendingLeave || saveNeedsCheck || !fieldAllowed(key) ? ' disabled' : ''}><option value="">Choose a reading</option>${values.map(at => `<option value="${at}"${String(at) === choice ? ' selected' : ''}>${e(timeLabel(at, zone))}</option>`).join('')}</select></label>`;
  };
  const repeatedSeriesStart = (event: CalendarEventDetails, move: SeriesMoveDraft): string => {
    if (event.is_all_day) return '';
    const values = calendarWallClockCandidates(move.start, event.timezone);
    return values.length < 2 ? '' : `<label class="calendar-event-field">Which start time?
      <select class="data-input" ${SERIES_FIELD}="startChoice" ${FOCUS}="series-start-choice">
        <option value="">Choose a time</option>${values.map((at, index) =>
          `<option value="${at}"${String(at) === move.startChoice ? ' selected' : ''}>${index === 0 ? 'First' : 'Second'} ${e(timeLabel(at, event.timezone))}</option>`).join('')}
      </select></label>`;
  };
  const renderSeriesReschedule = (
    event: CalendarEventDetails,
    review: NonNullable<typeof seriesReview>,
    move: SeriesMoveDraft,
    eventHeading: string,
  ): string => {
    const dates = review.request?.action === 'reschedule' ? review.request.dates : undefined;
    const first = dates?.[0];
    const last = dates?.at(-1);
    const count = dates?.length ?? review.count;
    const occurrences = count === 1 ? 'occurrence' : 'occurrences';
    const timeZone = event.is_all_day ? 'UTC' : event.timezone;
    const day = new Intl.DateTimeFormat(undefined, { timeZone, dateStyle: 'medium' });
    const weekday = new Intl.DateTimeFormat(undefined, { timeZone, weekday: 'long' });
    const describeTime = (span: Pick<CalendarEventDetails, 'start_at' | 'end_at'>): string => {
      const range = deletionRangeLabel({ ...event, ...span });
      return event.is_all_day ? range : weekday.format(span.start_at) + ' · ' + range;
    };
    const primary = review.status === 'refresh' ? button('series-refresh', 'Refresh event', true)
      : !first ? button('series-preview', 'Review dates', true)
      : button('series-confirm', busy === 'series' ? 'Saving…' : review.status === 'unconfirmed' ? 'Retry change'
        : `Reschedule ${count} ${occurrences}`, true);
    return `<section class="calendar-event-delete calendar-series-review" aria-label="Reschedule this and following">
      ${eventHeading}
      <div class="calendar-series-review-head">
        <h3 ${FOCUS}="series-summary" tabindex="-1">Reschedule this and following?</h3>
        <p class="calendar-event-hint">${event.is_all_day ? 'All-day series' : e(event.timezone)}</p>
      </div>
      <div class="calendar-series-review-body">
        <div class="calendar-series-comparison" role="group" aria-label="First affected occurrence">
          <section class="calendar-series-time" aria-label="Current occurrence">
            <h4>Current</h4><p>${e(describeTime(event))}</p>
          </section>
          ${first ? `<section class="calendar-series-time calendar-series-time--proposed" aria-label="Proposed occurrence">
            <h4>Proposed</h4><p>${e(describeTime(first))}</p>
          </section>` : `<div class="calendar-series-time">
            <label class="calendar-event-field">New start
              <input class="data-input" type="${event.is_all_day ? 'date' : 'datetime-local'}" ${SERIES_FIELD}="start"
                ${FOCUS}="series-start" value="${e(move.start)}">
            </label><div data-calendar-series-repeat>${repeatedSeriesStart(event, move)}</div>
          </div>`}
        </div>
        <div class="calendar-series-decision">
          <p class="calendar-series-scope"><strong>${count} ${occurrences}</strong>
            ${first && last && count > 1 ? `<span class="calendar-event-hint">Proposed starts ${e(day.format(first.start_at))} – ${e(day.format(last.start_at))}</span>` : ''}
          </p>
          ${error ? `<p role="alert" class="calendar-event-error">${e(error)}</p>` : ''}
          ${review.status === 'unconfirmed' ? '<p class="calendar-event-hint">Retry uses the same reviewed dates.</p>' : ''}
          <div class="calendar-event-actions calendar-series-review-actions">
            ${button('series-close', review.status === 'review' ? 'Keep event' : 'Close review')}
            ${first && review.status === 'review' ? button('series-edit-dates', 'Change date or time') : ''}
            ${primary}
          </div>
        </div>
      </div>
      ${dates && dates.length > 1 ? `<details class="calendar-series-date-list" data-calendar-series-dates${review.datesExpanded ? ' open' : ''}>
        <summary ${FOCUS}="series-show-dates">All ${count} proposed dates</summary>
        <ol aria-label="New dates">${dates.map(span => `<li>${e(deletionRangeLabel({ ...event, ...span }))}</li>`).join('')}</ol>
      </details>` : ''}
    </section>`;
  };
  /** 2026-12-24 — the alert of a repeating event of Recued's own calendar: on this date, or on it and every later one. */
  const renderSeriesAlert = (event: CalendarEventDetails, review: NonNullable<typeof seriesReview>, alert: SeriesAlertDraft): string => {
    const source = alertEvent();
    const locked = busy !== null || review.request !== undefined ? ' disabled' : '';
    const scope = (value: string, label: string, checked: boolean) => `<label><input type="radio" name="calendar-series-alert-dates" value="${value}"
      ${SERIES_FIELD}="alertDates" ${FOCUS}="series-alert-${value}"${checked ? ' checked' : ''}${locked}> ${e(label)}</label>`;
    return !source ? '' : `<section class="calendar-event-delete" aria-label="Change alert">
      <h3>Change alert</h3>
      <p>${e(deletionRangeLabel(event))}</p>
      <label class="calendar-event-field">Alert<select class="data-input" ${SERIES_FIELD}="alert" ${FOCUS}="series-alert"${locked}>${alertOptions(alert.choice, source)}</select></label>
      ${review.count > 1 ? `<fieldset class="calendar-event-dates-choice"><legend>Change it on</legend>
        ${scope('one', 'This date only', !alert.following)}
        ${scope('following', calendarLaterDatesWords(review.count, snapshot?.local_weekly_series?.alert?.days ?? []), alert.following)}</fieldset>` : ''}
      ${error ? `<p role="alert" class="calendar-event-error">${e(error)}</p>` : ''}
      ${review.status === 'unconfirmed' ? '<p class="calendar-event-hint">Retry saves the same alert.</p>' : ''}
      <div class="calendar-event-actions">${button('series-close', review.status === 'review' ? 'Cancel' : 'Close')}
        ${review.status === 'refresh' ? button('series-refresh', 'Refresh event')
          : button('series-confirm', busy === 'series' ? 'Saving…' : review.status === 'unconfirmed' ? 'Retry change' : 'Save alert', true)}</div>
    </section>`;
  };
  const desktopFocus = createCalendarEditorFocus('.calendar-event-edit-footer');
  return {
    reset,
    flush: () => { captureDraft(); return checkpoint.flush(); },
    renderRecoveries: () => recoveryMarkup(),
    notify: (text: string, focus: 'create-task' | 'create-note' = 'create-task') => { notice = text; repaint({ key: focus, preventScroll: true }); },
    dispose: () => { disposed = true; desktopFocus.mount(null); reset(); chatContinuation.dispose(); },
    async open(next: CalendarEventRef, id: string, expected?: CalendarEventSnapshot, verify?: (value: CalendarEventSnapshot) => void): Promise<void> {
      reset(); if (disposed || !deps.callers.get) return;
      verifyRead = verify;
      expectedRead = expected ? { incarnation: expected.incarnation, receivedAt: expected.record.received_at } : null;
      ref = { ...next }; recordId = id; await read();
    },
    hasSnapshot: () => snapshot !== null,
    isCopying: () => copying,
    recentSnapshot: () => ref && snapshot && !draft && !busy && !removed ? { ref, snapshot } : null,
    isEditable: () => editable(snapshot),
    isEditing: () => draft !== null,
    isDeleting: () => deleteReview || deleteNeedsCheck || seriesReview !== null,
    isLoading: () => busy === 'read' && draft === null,
    hasUnsavedChanges: () => dirty() || reminderDirty(),
    hasInFlightWork: () => timeBlockVisit?.pending() === true || reminderSaving || busy === 'save' || busy === 'respond' || busy === 'delete'
      || busy === 'series' || (busy === 'read' && draft !== null),
    beforeLeave,
    render(): string {
      if (!ref || (!snapshot && unsupported)) return '';
      if (!snapshot) return `${recoveryMarkup(true)}<div class="calendar-event"><p ${error ? 'role="alert"' : 'role="status"'}>${e(error || 'Loading event details…')}</p>${error ? button('retry', busy ? 'Retrying…' : 'Retry event details') : ''}</div>`;
      if (reminderDraft) return renderReminderDraft(snapshot, reminderDraft);
      const event = snapshot.event;
      const days = event.is_all_day ? allDayEventDays(event) : null;
      const zone = event.timezone || 'Unknown time zone';
      const canEdit = editable(snapshot);
      const reviewingRemoval = deleteReview || deleteNeedsCheck || seriesReview !== null;
      const editLabel = snapshot.occurrence_edit === 'allowed' ? 'Edit this occurrence' : 'Edit event';
      const saveLabel = snapshot.occurrence_edit ? 'Save this occurrence' : 'Save changes';
      const readOnlyReason = canEdit || snapshot.local_weekly_series ? '' : snapshot.read_only_reason || (!zoneAvailable(event) ? 'The event’s time zone is unavailable in this browser’s editor.' : '');
      const field = (key: Field, label: string, type = 'text'): string => `<label class="calendar-event-field">${e(label)}${!fieldAllowed(key) ? ' (read-only)' : ''}<input class="data-input" type="${type}" ${CALENDAR_EVENT_FIELD}="${key}" ${FOCUS}="${key}" value="${e(draft![key])}"${key === 'summary' ? ' required' : ''}${busy || pendingLeave || saveNeedsCheck || !fieldAllowed(key) && type !== 'text' ? ' disabled' : !fieldAllowed(key) ? ' readonly' : ''}${type === 'datetime-local' ? ' step="any"' : ''}${type === 'text' ? ` maxlength="${CALENDAR_EVENT_EDIT_LIMITS[key as 'summary' | 'location']}"` : ''}></label>`;
      const dateField = (key: 'start' | 'end', label: string): string => {
        const choices = repeatedTime(key);
        return `<div class="calendar-event-date-field">${field(key, label, event.is_all_day ? 'date' : 'datetime-local')}
          <div ${REPEAT}="${key}"${choices ? '' : ' hidden'}>${choices}</div></div>`;
      };
      const alert = alertEvent(), alertHint = alert ? calendarAlertHint(alert) : '';
      const invitation = snapshot.invitation;
      const showSeparateError = !invitation || (!responseNeedsCheck && !snapshot.refresh_error);
      const errorHtml = error && !deleteNeedsCheck && !seriesReview && !pendingLeave
        ? `<div class="calendar-event-error" role="alert"><p>${e(error)}</p>${responseNeedsCheck ? button('response-check', busy === 'read' ? 'Checking…' : 'Check response') : draft ? `<div class="calendar-event-actions">${button('check', busy === 'read' ? 'Checking…' : 'Check saved event')}${button('reload', 'Reload saved values')}</div>` : snapshot.refresh_error ? button('response-refresh', busy ? 'Refreshing…' : 'Retry refresh') : button('retry', busy ? 'Retrying…' : 'Retry event details')}</div>`
        : '';
      const editor = draft ? `<div class="calendar-event-editor" aria-label="${editLabel}">
        <div class="calendar-event-edit-body${pendingLeave ? '' : ' calendar-event-edit-body--with-footer'}">
          <div class="calendar-event-edit-heading">
            <h3>${editLabel}</h3>
            <p class="calendar-event-hint" data-calendar-edit-recovery-status>${e(checkpoint.message())}</p>
          </div>
          <div class="calendar-event-edit-context">
            <p class="calendar-event-hint">${event.is_all_day ? 'All-day dates include the first and last day.' : `Times use ${e(zone)}.`}</p>
            ${snapshot.edit_notice && !snapshot.occurrence_edit ? `<p class="calendar-event-hint">${e(snapshot.edit_notice)}</p>` : ''}
          </div>
          <div class="calendar-event-edit-basics">${field('summary', 'Title')}${field('location', 'Location')}</div>
          <div class="calendar-event-edit-details">
            <div class="calendar-event-edit-schedule">
              <div class="calendar-event-edit-time">
                <div class="calendar-event-dates">${dateField('start', event.is_all_day ? 'First day' : 'Start')}${dateField('end', event.is_all_day ? 'Last day' : 'End')}</div>
                ${snapshot.incarnation && (fieldAllowed('start') || fieldAllowed('end')) && canReadAvailability && !saveNeedsCheck && !pendingLeave
                  ? `<div class="calendar-event-actions">${overlaps.renderBookingOption(FOCUS, Boolean(busy))}
                    ${canFindTime() ? button('find-open', 'Find another time') : ''}</div>${timeFinder.render()}` : ''}
              </div>
              ${snapshot.incarnation && (fieldAllowed('start') || fieldAllowed('end')) ? overlaps.render() : ''}
            </div>
            <div class="calendar-event-edit-notes">
              ${alert && fieldAllowed('alert') ? `<label class="calendar-event-field">Alert<select class="data-input" ${CALENDAR_EVENT_FIELD}="alert" ${FOCUS}="alert"${busy || pendingLeave || saveNeedsCheck ? ' disabled' : ''}>${alertOptions(draft.alert, alert)}</select></label>
                ${alertHint ? `<p class="calendar-event-hint">${e(alertHint)}</p>` : ''}` : ''}
              <label class="calendar-event-field">Description${!fieldAllowed('description') ? ' (read-only)' : ''}<textarea class="data-input" rows="6" maxlength="${CALENDAR_EVENT_EDIT_LIMITS.description}" ${CALENDAR_EVENT_FIELD}="description" ${FOCUS}="description"${busy || pendingLeave || saveNeedsCheck ? ' disabled' : !fieldAllowed('description') ? ' readonly' : ''}>
${e(draft.description)}</textarea></label>
            </div>
          </div>
          ${pendingLeave ? `<div class="calendar-event-discard" role="alertdialog" aria-modal="true" aria-labelledby="calendar-event-discard-title" aria-describedby="calendar-event-discard-copy"><h4 id="calendar-event-discard-title">${deps.recovery ? 'Leave this event?' : 'Discard event changes?'}</h4><p id="calendar-event-discard-copy">${deps.recovery ? 'Keep your edits in this tab for later, discard them, or continue editing.' : 'Your unfinished changes will be lost.'}${recoveredUncertain ? ' The earlier save may still complete. Check your calendar before making another change.' : ''}</p>${error ? `<p role="alert" class="calendar-event-error">${e(error)}</p>` : ''}<div class="calendar-event-actions">${button('keep', 'Keep editing')}${deps.recovery ? button('later', 'Keep edits for later') : ''}${button('discard', 'Discard changes')}</div></div>` : ''}
        </div>
        ${pendingLeave ? '' : `<div class="calendar-event-edit-footer">
          <div class="calendar-event-edit-controls calendar-event-actions">
            ${snapshot.occurrence_edit ? `<p class="calendar-event-hint calendar-event-save-scope"><strong>This occurrence</strong>${snapshot.edit_notice ? ` · <span>${e(snapshot.edit_notice)}</span>` : ''}</p>` : ''}
            ${button('save', busy === 'save' ? 'Saving…' : saveLabel, true)}${button('cancel', 'Cancel')}
          </div>
          ${showSeparateError ? errorHtml : ''}
        </div>`}
      </div>` : '';
      const meta = (label: string, value: string) => `<div><dt>${e(label)}</dt><dd>${e(value)}</dd></div>`;
      const occurrence = occurrenceForCancellation();
      const removeLabel = occurrence ? 'Cancel this occurrence' : 'Delete event';
      const removalNotice = occurrence ? snapshot.occurrence_cancel!.notify_attendees
        ? 'Google will be asked to notify guests of this cancellation.' : 'Guest notifications are off for this cancellation.'
        : snapshot.provider_delete?.notice ?? 'This permanently removes the event from this local calendar. Guests will not be notified.';
      const removalCheck = occurrence ? 'Check this occurrence in Google Calendar before trying again.'
        : 'Check whether the event is still in this calendar before sending another deletion.';
      const deletion = deleteReview || deleteNeedsCheck ? `<section class="calendar-event-delete" aria-label="${removeLabel}">
        <h3>${deleteNeedsCheck ? (occurrence ? 'Check this occurrence' : 'Check this event') : (occurrence ? 'Cancel this occurrence?' : 'Delete this event?')}</h3>
        <p><strong>${e(event.summary || 'Untitled event')}</strong><br>${e(event.calendar_name || event.calendar_id)}</p>
        <p>${e(deletionRangeLabel(event))}${days ? ' · All day' : `<br>${e(zone)}`}</p>
        <p class="calendar-event-hint">${e(deleteNeedsCheck ? removalCheck : removalNotice)}</p>
        ${error ? `<p role="alert" class="calendar-event-error">${e(error)}</p>` : ''}
        <div class="calendar-event-actions">${deleteNeedsCheck ? button('delete-check', busy === 'delete-check' ? 'Checking…' : occurrence ? 'Check cancellation' : 'Check deletion')
          : button('delete-cancel', occurrence ? 'Keep occurrence' : 'Keep event') + button('delete-confirm', busy === 'delete' ? occurrence ? 'Cancelling…' : 'Deleting…' : removeLabel)}</div>
      </section>` : '';
      const managingSeries = snapshot.local_weekly_series && deps.callers.changeLocalSeries && snapshot.incarnation;
      const moving = seriesReview?.move;
      const ending = seriesReview?.request?.action === 'end';
      const seriesTitle = ending ? 'End series from here' : 'Skip this occurrence';
      const seriesCancellation = seriesReview?.alert ? renderSeriesAlert(event, seriesReview, seriesReview.alert) : seriesReview && !moving
        ? `<section class="calendar-event-delete" aria-label="${seriesTitle}">
          <h3>${seriesTitle}?</h3>
          <p>${e(deletionRangeLabel(event))}</p>
          <p>${ending ? `Cancel ${seriesReview.count} ${seriesReview.count === 1 ? 'occurrence' : 'occurrences'} from this date onward.`
            : 'Cancel the occurrence on this date.'}</p>
          ${error ? `<p role="alert" class="calendar-event-error">${e(error)}</p>` : ''}
          ${seriesReview.status === 'unconfirmed' ? '<p class="calendar-event-hint">Retry uses the same reviewed dates.</p>' : ''}
          <div class="calendar-event-actions">${button('series-close', seriesReview.status === 'review' ? 'Keep event' : 'Close review')}
            ${seriesReview.status === 'refresh' ? button('series-refresh', 'Refresh event')
              : button('series-confirm', busy === 'series' ? 'Saving…' : seriesReview.status === 'unconfirmed' ? 'Retry change' : seriesTitle, true)}
          </div>
        </section>` : '';
      const offline = deps.onSaveOffline ? button('offline-save', 'Save for offline') : '';
      const followUp = snapshot.follow_up_prompt_event && deps.callers.followUpPrompt && deps.document
        ? button('follow-up-prompt', 'Schedule a follow-up prompt') : '';
      const remind = canSetReminder(snapshot) ? button('reminder-open', 'Remind me before') : '';
      const poll = snapshot.availability_poll && deps.onRescheduleWithPoll ? button('reschedule-poll', 'Reschedule with a poll') : '';
      const timeBlock = snapshot.time_blocks && deps.callers.timeBlocks && deps.document
        ? button('time-block', 'Block time around event') : '';
      const more = !draft && !removed && !reviewingRemoval && (deletable() || offline || remind || followUp || managingSeries || poll || timeBlock)
        ? `<details class="calendar-event-more"><summary class="data-button" ${FOCUS}="more">${renderActionLabel('more', 'More')}</summary><div>${poll}${remind}${followUp}${timeBlock}${offline}${deletable() ? button('delete-open', removeLabel) : ''}
          ${managingSeries ? (snapshot.local_weekly_series?.reschedule && zoneAvailable(event)
            ? button('series-reschedule', 'Reschedule this and following') : '')
            + (snapshot.local_weekly_series?.alert && alert ? button('series-alert', 'Change alert') : '')
            + button('series-skip', 'Skip this occurrence') + button('series-end', 'End series from here') : ''}</div></details>` : '';
      const occasionHtml = !draft && !removed && !reviewingRemoval && snapshot.occasion ? occasionMarkup(snapshot.occasion) : '';
      const quietOffered = !removed && snapshot.provider_verified === true && deps.callers.respond !== undefined
        && invitation?.can_decline_without_reply === true && invitation.response !== 'declined';
      const quietButton = () => button('respond-quiet', busy === 'respond' && pendingQuiet ? 'Removing…' : 'Remove without replying')
        .replace('type="button"', `type="button"${responseNeedsCheck ? ' disabled' : ''}`);
      const proposalButton = invitation?.can_propose_time && zoneAvailable(event)
        ? button('respond-propose', busy === 'respond' && pendingProposal ? 'Sending proposal…' : 'Propose a new time')
          .replace('type="button"', `type="button"${responseNeedsCheck ? ' disabled' : ''}`)
        : '';
      const quietHint = '<p class="calendar-event-hint">Remove without replying takes it off your calendar, and the organizer is not told: for an invite you do not want to answer, such as spam.</p>';
      const invitationHtml = !draft && invitation ? `<section class="calendar-event-invitation" aria-label="Invitation response">
        <div class="calendar-event-title-row"><h3>Invitation</h3>${!removed && !responseNeedsCheck && !snapshot.refresh_error && deps.callers.get ? button('response-refresh', busy === 'read' ? 'Refreshing…' : 'Refresh response') : ''}</div><dl class="calendar-event-meta">${meta('Organizer', invitation.organizer.display_name ? `${invitation.organizer.display_name} <${invitation.organizer.email}>` : invitation.organizer.email)}${meta('Responding as', invitation.attendee_email)}${meta(snapshot.provider_verified ? 'Your response' : 'Last synced response', responseLabel(invitation.response))}</dl>
        ${!removed && snapshot.provider_verified === true && invitation.can_respond && deps.callers.respond ? `<p class="calendar-event-hint">Your calendar sends your response to the organizer.${invitation.scope === 'series' ? ' This response applies to the whole series.' : invitation.scope === 'occurrence' ? ' This response applies to this occurrence.' : ''}</p><div class="calendar-event-actions">${(['accepted', 'tentative', 'declined'] as const).map(response => {
          const label = response === 'accepted' ? 'Accept' : response === 'tentative' ? 'Maybe' : 'Decline';
          const pending = pendingResponse === response && !pendingQuiet && !pendingProposal;
          return button(`respond-${response}`, pending && busy === 'accept-check' ? 'Checking…'
            : pending && busy === 'respond' ? 'Sending…' : label)
            .replace('type="button"', `type="button" aria-pressed="${invitation.response === response}"${responseNeedsCheck || invitation.response === response ? ' disabled' : ''}`);
        }).join('')}${proposalButton}${quietOffered ? quietButton() : ''}</div>${quietOffered ? quietHint : ''}`
          : quietOffered ? `${invitation.unavailable_reason ? `<p class="calendar-event-hint">${e(invitation.unavailable_reason)}</p>` : ''}<div class="calendar-event-actions">${quietButton()}</div>${quietHint}`
          : !removed && invitation.unavailable_reason && !snapshot.refresh_error ? `<p class="calendar-event-hint">${e(invitation.unavailable_reason)}</p>` : ''}
        ${responseNeedsCheck || snapshot.refresh_error ? errorHtml : ''}
      </section>` : '';
      const attendeesHtml = !draft && event.attendees?.length ? `<section class="calendar-event-guests" aria-label="Event guests"><h3>Guests · ${e(String(event.attendee_count ?? event.attendees.length))}</h3>
        <ul>${event.attendees.map(guest => `<li><span>${guest.display_name ? `<strong>${e(guest.display_name)}</strong><br>` : ''}${e(guest.email)}</span><span class="calendar-event-hint">${e(responseLabel(guest.response_status))}</span></li>`).join('')}</ul>
        ${(event.attendee_count ?? 0) > event.attendees.length ? '<p class="calendar-event-hint">Open the provider calendar to see the complete guest list.</p>' : ''}</section>` : '';
      const people = invitationHtml + attendeesHtml;
      const reader = !draft ? `<div class="calendar-event-reader${people ? ' calendar-event-reader--with-people' : ''}">
        <dl class="calendar-event-meta calendar-event-schedule">
          ${moving ? '' : `${meta(days ? 'First day' : 'Start', days ? dayLabel(days.first) : timeLabel(event.start_at, zone))}
            ${meta(days ? 'Last day' : 'End', days ? dayLabel(days.last) : timeLabel(event.end_at, zone))}
            ${meta(days ? 'All day' : 'Time zone', days ? 'Yes' : zone)}`}
          ${meta('Duration', durationLabel(event))}
          ${event.location ? meta('Location', event.location) : ''}
          ${alert && event.status !== 'cancelled' && (event.alerts || alert.sent_by === 'recued' || snapshot.editable_fields?.includes('alert_minutes'))
            ? meta('Alert', calendarAlertComes(calendarAlertChoice(event.alerts), alert)) : ''}
        </dl>
        ${occasionHtml}
        ${people ? `<div class="calendar-event-people">${people}</div>` : ''}
        ${event.description ? `<div class="calendar-event-notes">
          <h3>Description</h3>
          <p class="calendar-event-description">${e(event.description)}</p>
          ${event.description_truncated ? '<p class="calendar-event-hint">Description preview. The full text is kept in the calendar.</p>' : ''}
        </div>` : ''}
      </div>` : '';
      const meeting = !removed && event.status !== 'cancelled' ? calendarMeetingHref(event.conference_url) : null;
      const chatContext = deps.onAsk && ref ? selectedCalendarEventContext(ref, snapshot) : null;
      const emails = deps.onOpenEmail && deps.document && deps.callers.get ? calendarEmailLinks(snapshot, deps.document.defaultView?.location.href ?? deps.document.URL) : [];
      const quickActions = !draft && !removed && !reviewingRemoval ? `<div class="calendar-event-actions calendar-event-quick-actions" role="group" aria-label="Event quick actions">
        ${meeting ? `<a class="data-button data-button--primary" href="${e(meeting)}" target="_blank" rel="noopener noreferrer" ${FOCUS}="join">${renderActionLabel('external-link', 'Join meeting')}</a>` : ''}
        ${chatContext ? button('chat', chatContinuation.continues(calendarEventChatRecord(chatContext)) ? 'Continue in Chat' : 'Chat about this') : ''}
        ${emails.map((source, index) => button('email-' + index, workOpening === 'email' ? 'Checking email…' : emails.length === 1 ? 'Open original email' : 'Open email ' + (index + 1) + ' in ' + source.collectionSlug)).join('')}
        ${deps.onCreateTask && ref && selectedCalendarEventContext(ref, snapshot) ? button('create-task', workOpening === 'task' ? 'Opening task…' : 'Create follow-up task') : ''}
        ${deps.onCreateNote && ref && selectedCalendarEventContext(ref, snapshot) ? button('create-note', workOpening === 'note' ? 'Opening note…' : 'Add note') : ''}
        ${deps.onDuplicate && deps.callers.get && ref && selectedCalendarEventContext(ref, snapshot) ? button('duplicate', workOpening === 'duplicate' ? 'Checking original…' : 'Duplicate event') : ''}
        ${deps.document ? button('copy', copying ? 'Copying…' : 'Copy event details') : ''}
      </div>${copyNotice ? `<p role="${copyNotice.error ? 'alert' : 'status'}" class="${copyNotice.error ? 'calendar-event-error' : 'calendar-event-notice'}">${e(copyNotice.text)}</p>` : ''}` : '';
      const links = !draft && !removed && !reviewingRemoval ? snapshot.time_blocks?.blocks ?? [] : [];
      const parent = !draft && !removed && !reviewingRemoval ? snapshot.time_block_appointment : undefined;
      const eventHeading = `<header class="calendar-event-head"><div class="calendar-event-context"><span class="col-explorer-detail-scope">Calendar · ${e(event.calendar_name || event.calendar_id)}</span><span class="calendar-event-status">${e(event.status === 'cancelled' ? 'Cancelled' : event.status === 'tentative' ? 'Tentative' : 'Confirmed')}${event.is_recurring ? ' · Recurring' : ''}</span></div>
          <div class="calendar-event-title-row"><h2 class="col-explorer-detail-title" data-recued-collection-detail-heading ${FOCUS}="heading" tabindex="-1">${e(event.summary || 'Untitled event')}</h2><div class="calendar-event-actions">${!draft && !removed && !reviewingRemoval && canEdit ? button('edit', editLabel) : ''}${more}</div></div>
        </header>`;
      return `${!draft ? recoveryMarkup(true) : ''}<div class="calendar-event">
        ${moving ? '' : eventHeading}
        ${quickActions}
        ${parent ? parent.available && deps.onOpenTimeBlockEvent ? button('time-block-appointment', 'Open appointment')
          : '<p class="calendar-event-hint">Linked appointment unavailable.</p>' : ''}
        ${links.length ? `<section class="calendar-event-notes" aria-label="Time blocks"><h3>Time blocks</h3>
          ${links.map(block => `<div class="calendar-event-actions">
            <span>${block.minutes} min ${block.side} · ${e(calendarTimeBlockLabel(block))}</span>
            ${deps.onOpenTimeBlockEvent ? button('time-block-open-' + block.side, 'Open block ' + block.side) : ''}
            ${block.needs_review && deps.callers.timeBlocks ? button('time-block-review-' + block.side, 'Review block ' + block.side) : ''}
          </div>`).join('')}
        </section>` : ''}
        ${savedReminder ? `<p role="status" class="calendar-event-notice">Reminder saved. ${e(savedReminder.confirmation)}
          <a href="${e(reminderDetailLink(savedReminder.reminder.reminder_id))}" ${FOCUS}="reminder-saved">Open reminder</a></p>` : ''}
        ${notice ? `<p role="status" class="calendar-event-notice">${e(notice)}</p>` : ''}
        ${deletion}
        ${moving && seriesReview ? renderSeriesReschedule(event, seriesReview, moving, eventHeading) : seriesCancellation}
        ${busy === 'read' ? `<p role="status" class="calendar-event-hint">${draft ? 'Checking saved event…' : responseNeedsCheck ? 'Checking your response…' : 'Reading event details…'}</p>` : ''}
        ${!draft && !removed && !reviewingRemoval && snapshot.calendar_follow_up ? `
          <section class="calendar-event-notes" aria-label="Meeting notes" data-calendar-meeting-notes hidden></section>
          <section class="calendar-event-notes" aria-label="Open follow-ups from earlier meetings" data-calendar-follow-ups hidden></section>` : ''}
        ${draft ? editor : reader}
        ${!draft && readOnlyReason ? `<p class="calendar-event-hint">${e(readOnlyReason)}</p>` : ''}
        ${!draft && showSeparateError ? errorHtml : ''}
        ${!draft ? `<details class="calendar-event-identities"><summary>Event identifiers</summary><dl class="calendar-event-meta">${meta('Record id', event.record_id)}${meta('Source id', event.source_id)}</dl></details>` : ''}
      </div>`;
    },
    handleAction(action: string): boolean {
      if (!action.startsWith(CALENDAR_EVENT_ACTION_PREFIX)) return false;
      const key = action.slice(CALENDAR_EVENT_ACTION_PREFIX.length);
      if (reminderDraft) {
        if (reminderSaving) return true;
        if (key === 'reminder-keep') { pendingLeave = null; repaint('reminder-text'); }
        if (key === 'reminder-discard' && pendingLeave) {
          const leave = pendingLeave.discard; pendingLeave = null; reminderDraft = null;
          leave();
        }
        if (key === 'reminder-close' && !pendingLeave) { reminderDraft = null; repaint('more'); }
        if (key === 'reminder-save') void saveReminder();
        return true;
      }
      if (seriesReview) {
        if (busy) return true;
        if (key === 'series-close') { seriesReview = null; error = ''; repaint('more'); }
        if (key === 'series-refresh') { seriesReview = null; void read(false, 'heading'); }
        if (key === 'series-preview') reviewSeriesDates();
        if (key === 'series-edit-dates' && seriesReview?.move && seriesReview.status === 'review') {
          delete seriesReview.request; error = ''; repaint('series-start');
        }
        if (key === 'series-confirm') void saveSeriesChange();
        return true;
      }
      // D-407 slice 5 — the Occasion tick.
      if (key.startsWith('occasion-')) { void occasionAction(key.slice('occasion-'.length)); return true; }
      if (key.startsWith('conflict-')) {
        if (!comparison || busy || workOpening || draft || pendingLeave) return true;
        if (key === 'conflict-prepare-' + comparison.token) void prepareComparison();
        else if (key === 'conflict-cancel-' + comparison.token) { const id = comparison.entry.id; comparison = null; recoveryNotice = ''; repaint('recovery-resume-' + id); }
        return true;
      }
      if (key.startsWith('recovery-')) {
        if (busy || workOpening || draft || pendingLeave) return true;
        const match = /^recovery-(resume|discard|keep|remove)-(ced_[0-9a-f-]{36})-(\d+)$/i.exec(key);
        if (!match) return true;
        const [, operation, id, rawRevision] = match, revision = Number(rawRevision), entry = deps.recovery?.get(id!);
        if (!entry || entry.revision !== revision) { recoveryNotice = 'This recovery copy changed or is no longer available. Review the current kept edits.'; repaint('recovery-notice'); return true; }
        if (operation === 'resume') void resumeRecovery(id!, revision);
        else if (operation === 'discard') { comparison = null; recoveryDiscard = id!; repaint('recovery-keep-' + id); }
        else if (operation === 'keep') { recoveryDiscard = null; repaint('recovery-discard-' + id); }
        else if (operation === 'remove' && recoveryDiscard === id) {
          if (!deps.recovery?.remove(id!)) recoveryNotice = 'The recovery copy could not be discarded. Your kept edits are still here.';
          else { recoveryDiscard = null; recoveryNotice = 'Kept event edits discarded. The saved event stays as it is.'; }
          repaint('recovery-notice');
        }
        return true;
      }

      if (/^email-\d+$/u.test(key)) { void openEmail(Number(key.slice(6))); return true; }
      if (key === 'create-task' || key === 'create-note') { void createWork(key === 'create-task' ? 'task' : 'note'); return true; }
      if (key === 'duplicate') { void duplicate(); return true; }
      if (busy || workOpening) return true;
      if (pendingLeave && !['keep', 'later', 'discard'].includes(key)) return true;
      if ((deleteReview || deleteNeedsCheck) && !['delete-confirm', 'delete-cancel', 'delete-check'].includes(key)) return true;
      if (key === 'series-skip' || key === 'series-end') openSeriesReview(key === 'series-skip' ? 'skip' : 'end');
      if (key === 'series-reschedule') openSeriesReview('reschedule');
      if (key === 'series-alert') openSeriesReview('alert');
      if (key === 'reschedule-poll' && ref && snapshot?.availability_poll && !draft && !removed) {
        deps.onRescheduleWithPoll?.(ref, snapshot);
      }
      if (key === 'time-block' || key === 'time-block-review-before' || key === 'time-block-review-after') {
        void openTimeBlock(key === 'time-block-review-after' ? 'after' : 'before');
      }
      if (key === 'time-block-appointment' || key === 'time-block-open-before' || key === 'time-block-open-after') {
        void openTimeBlockEvent(key);
      }
      if (key === 'follow-up-prompt' && !draft && !removed && !followUpPrompt && deps.document
        && deps.callers.followUpPrompt && snapshot?.follow_up_prompt_event) {
        const attempt = new AbortController();
        followUpPrompt = attempt;
        void openCalendarFollowUpPromptDialog(deps.document, snapshot.event, snapshot.follow_up_prompt_event,
          deps.callers.followUpPrompt, attempt.signal).finally(() => {
          if (followUpPrompt === attempt) followUpPrompt = undefined;
        });
      }
      if (key === 'reminder-open' && !draft && !removed && snapshot?.reminder_event && canSetReminder(snapshot)) {
        const available = Math.floor((snapshot.event.start_at - (deps.now ?? Date.now)()) / 60_000);
        reminderDraft = { event: snapshot.reminder_event, creationId: crypto.randomUUID(), text: '',
          lead: String(Math.min(60, Math.max(1, available))), changed: false };
        savedReminder = null;
        repaint('reminder-text');
      }
      if (key === 'offline-save' && deps.onSaveOffline && ref && snapshot && !draft && !removed && !offlineSave) {
        const attempt = new AbortController();
        offlineSave = attempt;
        void deps.onSaveOffline(ref, snapshot, attempt.signal).catch(failure => {
          if (attempt.signal.aborted) return;
          error = humanizeRpcError(failure);
          repaint('more');
        }).finally(() => { if (offlineSave === attempt) offlineSave = undefined; });
      }
      if (key === 'copy') void copyDetails();
      if (key === 'chat' && ref && snapshot && !draft && !removed) {
        const context = selectedCalendarEventContext(ref, snapshot);
        if (context) deps.onAsk?.(context, snapshot.event.status === 'cancelled' ? 'What should I know about this cancelled event?' : 'Help me prepare for this meeting.');
      }
      if (key === 'delete-open' && deletable() && !draft && !removed) {
        clearCopy(); comparison = null;
        deleteReview = true; error = ''; notice = ''; repaint('delete-cancel');
      }
      if (key === 'delete-cancel' && !deleteNeedsCheck) { deleteReview = false; error = ''; repaint('more'); }
      if (key === 'delete-confirm') void deleteEvent();
      if (key === 'delete-check') void checkDeletion();
      if (key === 'retry' && !removed) void read(false, 'retry');
      if (key === 'response-check') void read(false, 'response-check');
      if (key === 'response-refresh' && !removed) void read(false, 'response-refresh');
      if (key === 'respond-accepted' || key === 'respond-tentative' || key === 'respond-declined') void respond(key.slice('respond-'.length) as CalendarInvitationResponse);
      if (key === 'respond-quiet') void respond('declined', true);
      if (key === 'respond-propose') void proposeTime();
      if (key === 'edit' && snapshot && editable(snapshot)) {
        if (recoveryEntries(true).entries.length) { recoveryNotice = 'Resume or discard your kept event edits before starting another edit.'; repaint('recovery-notice'); return true; }
        if (saveNeedsCheck) void read(false, 'heading');
        else { clearCopy(); timeFinder.reset(); draft = calendarEventDraft(snapshot.event); checkpoint.begin(calendarEditOriginal(ref!.slug, snapshot), draft, snapshot.event.calendar_name ?? ref!.slug); updateOverlaps(); editorFocus = { key: 'summary' }; error = ''; notice = ''; repaint('summary'); }
      }
      if (key === 'find-open' && canFindTime() && !saveNeedsCheck) {
        const times = draftTimes();
        if (!times) { error = 'Choose valid start and end times before finding another time.'; repaint('start'); }
        else {
          timeFinder.open(calendarWallClockValue(times.start_at, snapshot!.event.timezone).slice(0, 10), snapshot!.event.timezone, 60,
            { durationMs: times.end_at - times.start_at, exclude: { ...ref!, expected_incarnation: snapshot!.incarnation! } });
          repaint('find-from');
        }
      } else if (key === 'find-close') { timeFinder.reset(); repaint('find-open'); }
      else if (key.startsWith('find-')) timeFinder.action(key);
      if (key === 'overlap-retry') overlaps.retry();
      if (key === 'save') void save();
      if (key === 'check') void read(true, 'check');
      if (key === 'cancel') {
        const close = () => { draft = null; overlaps.reset(); timeFinder.reset(); error = ''; notice = ''; repaint('edit'); };
        const cancel = () => { if (!checkpoint.discard()) { error = 'The recovery copy could not be cleared. Keep this event open and try again.'; repaint(); return; } close(); };
        if (beforeLeave(cancel, close)) cancel();
      }
      if (key === 'reload') {
        const refresh = () => { draft = null; overlaps.reset(); timeFinder.reset(); error = ''; void read(false, 'heading'); };
        const reload = () => { if (!checkpoint.discard()) { error = 'The recovery copy could not be cleared. Keep this event open and try again.'; repaint(); return; } refresh(); };
        if (beforeLeave(reload, refresh)) reload();
      }
      if (key === 'keep') resumeEditing();
      if (key === 'later' && deps.recovery && draft && pendingLeave) {
        captureDraft();
        if (!checkpoint.keepForLater()) { error = 'Your latest event edits could not be confirmed in this tab. Keep editing or try keeping them again before leaving.'; repaint('later'); return true; }
        const leave = pendingLeave.keep; pendingLeave = null; draft = null; overlaps.reset(); timeFinder.reset(); comparison = null; error = ''; notice = '';
        leave(); if (!disposed) repaint();
      }
      if (key === 'discard') { if (!checkpoint.discard()) { error = 'The recovery copy could not be cleared. Keep this event open and try again.'; repaint(); return true; } const leave = pendingLeave; pendingLeave = null; draft = null; overlaps.reset(); timeFinder.reset(); error = ''; leave?.discard(); }
      return true;
    },
    handleInput(target: HTMLElement, _change = false): boolean {
      const seriesField = target.getAttribute(SERIES_FIELD);
      if (seriesField !== null) {
        const move = seriesReview?.move, alert = seriesReview?.alert;
        if (!snapshot || busy || seriesReview?.request) return true;
        const value = (target as HTMLInputElement | HTMLSelectElement).value;
        if (alert && seriesField === 'alert') alert.choice = value;
        else if (alert && seriesField === 'alertDates') alert.following = value === 'following';
        if (!move) return true;
        if (seriesField === 'start' && move.start !== value) {
          move.start = value; move.startChoice = '';
          const repeat = target.closest('.calendar-event-delete')?.querySelector('[data-calendar-series-repeat]');
          if (repeat) repeat.innerHTML = repeatedSeriesStart(snapshot.event, move);
        } else if (seriesField === 'startChoice') move.startChoice = value;
        return true;
      }
      if (overlaps.bookingInput(target, !draft || Boolean(busy || saveNeedsCheck || pendingLeave))) return true;
      const reminderField = target.getAttribute(CALENDAR_EVENT_FIELD);
      if (reminderField === 'reminder-text' || reminderField === 'reminder-lead') {
        if (reminderDraft && !reminderSaving && !reminderDraft.request && !pendingLeave) {
          reminderDraft[reminderField === 'reminder-text' ? 'text' : 'lead'] = (target as HTMLInputElement | HTMLTextAreaElement).value;
          reminderDraft.changed = true;
          delete reminderDraft.error;
        }
        return true;
      }
      const conflictField = target.getAttribute(CALENDAR_CONFLICT_FIELD) as CalendarConflictField | null;
      if (conflictField) {
        if (!comparison || busy || draft || target.getAttribute(CALENDAR_CONFLICT_TOKEN) !== comparison.token
          || !comparison.rows.some(row => row.key === conflictField && row.conflict)) return true;
        const choice = (target as HTMLSelectElement).value;
        if (choice === 'mine' || choice === 'saved') comparison.choices[conflictField] = choice;
        else if (choice === '') delete comparison.choices[conflictField];
        const status = recoveryRoot?.querySelector('[data-calendar-conflict-status]'); if (status) status.textContent = calendarConflictStatus(comparison);
        const prepare = recoveryRoot?.querySelector<HTMLButtonElement>(`[${FOCUS}="conflict-prepare"]`); if (prepare) prepare.disabled = unresolvedCalendarConflicts(comparison).length > 0;
        return true;
      }
      if (timeFinder.input(target)) return true;
      const key = target.getAttribute(CALENDAR_EVENT_FIELD) as Field | null;
      if (!key) return false;
      if (!draft || busy || saveNeedsCheck || pendingLeave || !(key in draft) || !fieldAllowed(key)) return true;
      const control = target as HTMLInputElement;
      editorFocus = { key, start: control.selectionStart, end: control.selectionEnd };
      if (draft[key] === control.value) return true;
      draft[key] = control.value;
      if (key === 'start' || key === 'end') {
        draft[`${key}Choice`] = '';
        // Preserve the native input's active date/time segment. Only the
        // dependent repeated-time choice needs to change while typing.
        const host = target.closest?.('.calendar-event')?.querySelector<HTMLElement>(`[${REPEAT}="${key}"]`);
        if (host) { const choices = repeatedTime(key); host.innerHTML = choices; host.hidden = !choices; }
      }
      captureDraft();
      if (['start', 'end', 'startChoice', 'endChoice'].includes(key)) {
        timeFinder.reset();
        target.closest?.('.calendar-event')?.querySelector('.calendar-time-finder')?.remove();
        overlaps.mount(target.closest?.('.calendar-event') ?? target); updateOverlaps();
      }
      return true;
    },
    guardKeyDown(event: KeyboardEvent, root: HTMLElement): boolean {
      if (event.key === 'Enter' && (event.target as HTMLElement | null)?.hasAttribute?.(CALENDAR_TIME_FIELD) && timeFinder.owns(event.target as HTMLElement)) {
        if (!event.isComposing && event.keyCode !== 229) { event.preventDefault(); timeFinder.action('find-search'); }
        return true;
      }
      if (!pendingLeave || event.key !== 'Tab') return false;
      const keys = reminderDraft ? ['reminder-keep', 'reminder-discard'] : ['keep', ...(deps.recovery ? ['later'] : []), 'discard'];
      const actions = keys
        .map(key => root.querySelector<HTMLElement>(`[${FOCUS}="${key}"]`)).filter((element): element is HTMLElement => element !== null);
      const index = actions.indexOf(event.target as HTMLElement), step = event.shiftKey ? -1 : 1;
      const next = index < 0 ? actions[event.shiftKey ? actions.length - 1 : 0] : actions[(index + step + actions.length) % actions.length];
      event.preventDefault(); next?.focus();
      return true;
    },
    escape(): boolean {
      if (reminderDraft) {
        if (pendingLeave) this.handleAction('calendar-event-reminder-keep');
        else this.handleAction('calendar-event-reminder-close');
        return true;
      }
      if (busy === 'delete') return true;
      if (seriesReview?.move || seriesReview?.alert) {
        if (!busy) this.handleAction('calendar-event-series-close');
        return true;
      }
      if (deleteReview && !deleteNeedsCheck) { this.handleAction('calendar-event-delete-cancel'); return true; }
      if (comparison) { if (!busy) this.handleAction('calendar-event-conflict-cancel-' + comparison.token); return true; }
      if (!draft) return false;
      if (busy) return true;
      if (pendingLeave) resumeEditing();
      else this.handleAction('calendar-event-cancel');
      return true;
    },
    captureFocus(active: HTMLElement | null | undefined): CalendarEventFocus | null {
      const key = active?.getAttribute?.(FOCUS);
      if (!key) return null;
      const field = active as HTMLInputElement;
      const focus: CalendarEventFocus = { key, start: field.selectionStart, end: field.selectionEnd, ...(key === 'copy' ? { preventScroll: true as const } : {}) };
      if (draft && key in draft) editorFocus = focus;
      return focus;
    },
    restoreFocus(root: HTMLElement, previous: CalendarEventFocus | null): void {
      recoveryRoot = root; overlaps.mount(root); timeFinder.mount(root);
      desktopFocus.mount(root.querySelector<HTMLElement>('.calendar-event-editor'));
      const dateList = root.querySelector<HTMLDetailsElement>('[data-calendar-series-dates]');
      const review = seriesReview;
      if (dateList && review?.move) dateList.ontoggle = () => {
        if (dateList.isConnected && seriesReview === review) review.datesExpanded = dateList.open;
      };
      const requested = pendingFocus; pendingFocus = null;
      if (requested?.onlyIfOwned && previous === null) return;
      const focus = requested ?? previous;
      if (!focus) return;
      const target = Array.from(root.querySelectorAll<HTMLElement>(`[${FOCUS}]`)).find(el => el.getAttribute(FOCUS) === focus.key);
      const enteringSeriesSummary = requested?.key === 'series-summary';
      target?.focus({ preventScroll: enteringSeriesSummary || focus.preventScroll === true });
      if (enteringSeriesSummary) {
        target?.closest('.calendar-series-review')?.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' });
      }
      if (requested && target) desktopFocus.revealAfterFocus(target);
      if (focus.start != null && focus.end != null && target && 'setSelectionRange' in target) {
        try { (target as HTMLInputElement).setSelectionRange(focus.start, focus.end); } catch { /* date/select fields */ }
      }
    },
  };
};

export const CALENDAR_EVENT_STYLES = CALENDAR_OVERLAP_STYLES + CALENDAR_TIME_FINDER_STYLES + CALENDAR_EDIT_RECOVERY_STYLES + CALENDAR_EDIT_CONFLICT_STYLES + `
.calendar-event .data-button { display:inline-flex; align-items:center; justify-content:center; gap:6px; }
.calendar-event .data-button svg[aria-hidden=true] { flex:none; }
.calendar-event-quick-actions .data-button, [data-calendar-meeting-notes] .data-button { min-height:44px; text-decoration:none; }
[data-calendar-meeting-notes]:not([hidden]) { display:grid; gap:8px; }
[data-calendar-meeting-notes] .data-button { overflow-wrap:anywhere; min-width:0; }
.calendar-event { display: grid; gap: 1rem; min-width: 0; }
.calendar-event-reader, .calendar-event-people { display: contents; }
.calendar-event h3, .calendar-event h4, .calendar-event p { margin: 0; }
.calendar-event-notice { overflow-wrap: anywhere; }
.calendar-event-head { display: grid; gap: .5rem; min-width: 0; }
.calendar-event-context, .calendar-event-title-row { display: flex; flex-wrap: wrap; align-items: center; gap: .5rem 1rem; }
.calendar-event-title-row { justify-content: space-between; }
.calendar-event-head .col-explorer-detail-title { font-size: 1.125rem; line-height: 1.4; }
.calendar-event h3 { font-size: 1rem; }
.calendar-event-status, .calendar-event-hint, .calendar-event-identities { color: var(--fg-muted); font-size: .8125rem; overflow-wrap: anywhere; }
.calendar-event-invitation { display: grid; gap: .75rem; border: 1px solid var(--border); border-radius: .5rem; padding: 1rem; }
.calendar-event-guests { display:grid; gap:.75rem; }
.calendar-event-guests h3 { margin:0; }
.calendar-event-guests ul { display:grid; gap:.5rem; list-style:none; margin:0; padding:0; }
.calendar-event-guests li { display:flex; align-items:center; justify-content:space-between; gap:1rem; border-bottom:1px solid var(--border); padding:.5rem 0; }
.calendar-event-guests li > span:first-child { min-width:0; overflow-wrap:anywhere; }
.calendar-event-guests li > span:last-child { flex:none; }
.calendar-event-meta { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 1rem 1.5rem; margin: 0; }
.calendar-event-invitation .calendar-event-meta { grid-template-columns: minmax(0, 2fr) repeat(2, minmax(0, 1fr)); }
.calendar-event-meta dt { color: var(--fg-muted); font-size: .75rem; margin-bottom: .25rem; }
.calendar-event-meta dd { margin: 0; font-size: .875rem; overflow-wrap: anywhere; }
.calendar-event-description { white-space: pre-wrap; overflow-wrap: anywhere; font-size: .875rem; line-height: 1.6; margin-top: .5rem !important; }
.calendar-event-editor { --calendar-edit-padding: 1rem; display: grid; min-width: 0; }
.calendar-event-edit-body, .calendar-event-edit-controls {
  min-width: 0; padding: var(--calendar-edit-padding);
  border: 1px solid var(--border); border-radius: .5rem; background: var(--surface);
}
.calendar-event-edit-body { display: grid; gap: 1rem; }
.calendar-event-edit-body--with-footer {
  padding-block-end: 0; border-block-end: 0; border-end-start-radius: 0; border-end-end-radius: 0;
}
.calendar-event-edit-controls { padding-block-start: 1rem; border-block-start: 0; border-start-start-radius: 0; border-start-end-radius: 0; }
.calendar-event-save-scope { flex-basis: 100%; margin: 0; }
.calendar-event-edit-footer { display: grid; gap: 1rem; min-width: 0; }
.calendar-event-editor :is(.calendar-event-edit-heading,.calendar-event-edit-context,.calendar-event-edit-basics,.calendar-event-edit-details,.calendar-event-edit-schedule,.calendar-event-edit-time,.calendar-event-edit-notes) {
  display: contents;
}
.calendar-event-field { display: grid; gap: .375rem; font-size: .8125rem; min-width: 0; }
.calendar-event-field .data-input { box-sizing: border-box; width: 100%; min-width: 0; max-width: 100%; }
.calendar-event-field textarea { resize: vertical; line-height: 1.5; }
.calendar-event-date-field { display: grid; align-content: start; gap: .75rem; min-width: 0; }
.calendar-event-dates { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 1rem; }
.calendar-event-actions { display: flex; flex-wrap: wrap; gap: .5rem; }
.calendar-event-more { position: relative; }
.calendar-event-more > summary { list-style: none; cursor: pointer; }
.calendar-event-more > summary::-webkit-details-marker { display: none; }
.calendar-event-more > div { display: grid; gap: 4px; position: absolute; right: 0; top: calc(100% + .25rem); z-index: 2; padding: .5rem; border: 1px solid var(--border); border-radius: .5rem; background: var(--surface); box-shadow: 0 4px 12px #0002; width: max-content; white-space: nowrap; }
.calendar-event-dates-choice { display: grid; gap: .5rem; min-width: 0; margin: 0; padding: 0; border: 0; font-size: .8125rem; }
.calendar-event-dates-choice legend { padding: 0; margin-bottom: .375rem; }
.calendar-event-dates-choice label { display: flex; align-items: baseline; gap: .5rem; min-width: 0; min-height: 28px; }
.calendar-event-delete { display: grid; gap: .75rem; padding: 1rem; min-width: 0; overflow-wrap: anywhere; border: 1px solid var(--border); border-radius: .5rem; background: var(--surface); }
.calendar-series-review { gap: .875rem; }
.calendar-series-review-head {
  display: flex; align-items: baseline; justify-content: space-between; flex-wrap: wrap; gap: .25rem 1rem;
}
.calendar-series-review-body, .calendar-series-comparison, .calendar-series-decision {
  display: grid; align-content: start; gap: .75rem; min-width: 0;
}
.calendar-series-time {
  display: grid; align-content: start; gap: .25rem .75rem; min-width: 0;
  padding: .625rem .75rem; border: 1px solid var(--border); border-radius: var(--wc-radius, .5rem);
}
.calendar-series-time:has(> h4) { grid-template-columns: 4.25rem minmax(0, 1fr); align-items: baseline; }
.calendar-series-time h4 { color: var(--fg-muted); font-size: .8125rem; font-weight: 600; }
.calendar-series-time p { font-size: .875rem; line-height: 1.45; }
.calendar-series-time--proposed { background: var(--surface-sunk); }
.calendar-series-scope .calendar-event-hint { display: block; }
.calendar-series-review-actions .data-button { min-height: 44px; }
.calendar-series-date-list { border-top: 1px solid var(--border); }
.calendar-series-date-list summary {
  width: fit-content; max-width: 100%; min-height: 44px; padding: .625rem .25rem;
  box-sizing: border-box; cursor: pointer; color: var(--accent); font-weight: 600;
}
.calendar-series-date-list ol { margin: 0; padding-inline-start: 1.5rem; }
.calendar-series-date-list li { padding-block: .375rem; }
.calendar-event-error, .calendar-event-discard { display: grid; gap: .75rem; padding: .875rem; border: 1px solid var(--border); border-radius: .375rem; }
.calendar-event-error { color: var(--danger); }
.calendar-event-identities summary { cursor: pointer; margin-bottom: .75rem; min-height: 36px; box-sizing: border-box; padding-block: 8px; }
@media (max-width: 540px) { .calendar-event-meta, .calendar-event-invitation .calendar-event-meta, .calendar-event-dates { grid-template-columns: minmax(0, 1fr); } .calendar-event-editor { --calendar-edit-padding: .75rem; } }
@media ${CALENDAR_EDITOR_DESKTOP_MEDIA} {
  .calendar-series-review-body { grid-template-columns: minmax(0, 1fr) minmax(15rem, .65fr); gap: 1rem; }
  .calendar-series-comparison { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .calendar-series-time:has(> h4) { grid-template-columns: minmax(0, 1fr); }
  .calendar-series-decision { border-inline-start: 1px solid var(--border); padding-inline-start: 1rem; }
  .calendar-event-reader--with-people {
    display: grid; align-items: start; column-gap: var(--wc-space-lg, 24px); min-width: 0;
    grid-template-columns: minmax(0, 1.1fr) minmax(0, 1fr);
    /* Keep notes next to the schedule as the guest list grows. */
    grid-template-rows: max-content max-content minmax(0, 1fr);
    grid-template-areas: "schedule people" "occasion people" "notes people";
  }
  .calendar-event-reader--with-people > .calendar-event-schedule {
    grid-area: schedule; grid-template-columns: repeat(6, minmax(0, 1fr)); gap: .375rem 1rem;
  }
  .calendar-event-reader--with-people .calendar-event-schedule > div { grid-column: span 2; }
  .calendar-event-reader--with-people .calendar-event-schedule > div:nth-child(-n+2) { grid-column: span 3; }
  .calendar-event-reader--with-people .calendar-event-schedule dt { margin-bottom: .125rem; }
  .calendar-event-reader--with-people > .calendar-event-occasion {
    grid-area: occasion; margin-block-start: .75rem; min-width: 0;
  }
  .calendar-event-reader--with-people > .calendar-event-notes {
    grid-area: notes; margin-block-start: .5rem; min-width: 0;
  }
  .calendar-event-people { grid-area: people; display: grid; gap: .75rem; min-width: 0; }
  .calendar-event-people > .calendar-event-invitation { gap: .5rem; padding: .75rem; min-width: 0; }
  .calendar-event-people .calendar-event-meta { gap: .5rem; }
  .calendar-event-people .calendar-event-invitation > .calendar-event-error {
    grid-template-columns: minmax(0, 1fr) auto; align-items: center;
    gap: .5rem; padding: .5rem; overflow-wrap: anywhere;
  }
  .calendar-event-editor {
    gap: .75rem; padding: var(--calendar-edit-padding);
    border: 1px solid var(--border); border-radius: .5rem; background: var(--surface);
  }
  .calendar-event-editor :is(.calendar-event-edit-body, .calendar-event-edit-controls) {
    padding: 0; border: 0; background: transparent;
  }
  .calendar-event-edit-body, .calendar-event-editor :is(.calendar-event-edit-schedule, .calendar-event-edit-notes) {
    display: grid; gap: .75rem; min-width: 0; align-content: start;
  }
  .calendar-event-editor :is(.calendar-event-edit-heading, .calendar-event-edit-context, .calendar-event-edit-basics, .calendar-event-edit-details) {
    display: grid; align-items: start; gap: .5rem var(--wc-space-lg, 24px); min-width: 0;
  }
  .calendar-event-editor .calendar-event-edit-heading { grid-template-columns: minmax(0, 1fr) fit-content(45%); }
  .calendar-event-edit-heading > [data-calendar-edit-recovery-status] { text-align: end; }
  .calendar-event-editor .calendar-event-edit-context:has(> :nth-child(2)) {
    grid-template-columns: fit-content(38%) minmax(0, 1fr);
  }
  .calendar-event-editor :is(.calendar-event-edit-basics, .calendar-event-edit-details) {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .calendar-event-editor .calendar-event-edit-schedule:has(> .calendar-event-edit-time > .calendar-time-finder) {
    display: contents;
  }
  .calendar-event-edit-time:has(> .calendar-time-finder) {
    display: grid;
    grid-column: 1 / -1;
    grid-template-columns: minmax(0, 1fr) auto;
    align-items: end;
    gap: .75rem;
    min-width: 0;
  }
  .calendar-event-edit-footer:has(> .calendar-event-error) {
    grid-template-columns: auto minmax(0, 1fr); align-items: end; gap: .5rem 1rem;
  }
  .calendar-event-edit-footer > .calendar-event-error {
    border: 0; border-inline-start: 1px solid var(--border); border-radius: 0; padding: 0 0 0 1rem;
    gap: .5rem; min-width: 0; overflow-wrap: anywhere;
  }
}
@media ${CALENDAR_EDITOR_DESKTOP_MEDIA} and (min-height:360px) {
  [data-recued-webclient-content]:has(.calendar-event-edit-footer) {
    scroll-padding-block-end: calc(var(--wc-control-h, 40px) + 24px);
  }
  .calendar-event-edit-footer {
    position: sticky; inset-block-end: 0; z-index: 1; padding-block: 8px;
    border-block-start: 1px solid var(--border); background: var(--surface);
  }
}
`;
