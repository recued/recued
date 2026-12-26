import type { ServerSchedule } from '@recued/contracts';
import { humanizeRpcError } from '../shell/rpc-error-copy.js';

export interface ScheduleTimeOptions {
  host: HTMLElement; schedule: ServerSchedule;
  read(): Promise<ServerSchedule | null>; now(): number;
  beginWork?(): () => void; onBusy(busy: boolean): void;
  onCurrent(schedule: ServerSchedule | null): void; onClose(): void;
}

/** What is chosen in the form: the instant of a one-off run, or the days and time a schedule repeats at. */
export interface ScheduleTimeChoice<T extends string | number> {
  title: string; savedTitle: string;
  /** As it reads in "Save time". */
  noun: string;
  /** Kept from one redraw to the next, with what the owner chose in them. */
  controls: readonly HTMLElement[];
  /** Brings the controls up to date with the schedule as last read. */
  show(schedule: ServerSchedule, disabled: boolean, gone: boolean): void;
  focus(): void;
  /** Null while what is chosen is not a time. */
  value(): T | null;
  /** Why it cannot be saved. */
  problem(): string | null;
  saved(schedule: ServerSchedule): T;
  format(value: T): string;
  notes(schedule: ServerSchedule): readonly string[];
  confirmation(schedule: ServerSchedule): string;
  save(value: T, from: ServerSchedule): Promise<{ schedule: ServerSchedule }>;
  /** The owner's choice now stands against this newer schedule. */
  rebase?(schedule: ServerSchedule): void;
  dispose?(): void;
}

const isOneOff = (schedule: ServerSchedule): boolean => schedule.mode === 'one_shot';
/** What a save must still find. A one-off run has none once it can no longer move. */
const revision = (schedule: ServerSchedule): string | undefined => isOneOff(schedule) ? schedule.reschedule_revision : schedule.cron_expression;
/** What the form shows of a schedule, or works its times out from. */
const facts = (schedule: ServerSchedule | null): string => JSON.stringify(schedule && [schedule.schedule_id, schedule.reschedule_identity,
  revision(schedule), schedule.run_at, schedule.enabled, schedule.last_run_at, schedule.preapproval?.execution_status,
  schedule.occurrence_skip, schedule.timed_pause]);

/** A draft survives route refreshes. Failed replies reconcile by reading;
 * no retry or read can issue another write on the owner's behalf. */
export const mountScheduleTime = <T extends string | number>(options: ScheduleTimeOptions, build: (changed: () => void) => ScheduleTimeChoice<T>) => {
  const { host } = options, doc = host.ownerDocument;
  let baseline = options.schedule, observed: ServerSchedule | null = baseline;
  let busy = false, disposed = false, requested: T | null = null, observationSeq = 0;
  let phase: 'editing' | 'uncertain' | 'conflict' | 'saved' | 'gone' = 'editing';
  let message = '', error = '';
  let saveButton: HTMLButtonElement | null = null;
  const unchanged = () => choice.value() === choice.saved(baseline);
  const choice = build(() => { if (saveButton) saveButton.disabled = busy || unchanged(); });
  const { noun } = choice, kept = `Your new ${noun} is kept`;
  const ours = (schedule: ServerSchedule | null): boolean => schedule?.schedule_id === baseline.schedule_id
    && isOneOff(schedule) === isOneOff(baseline) && schedule.reschedule_identity === baseline.reschedule_identity;
  const holds = (schedule: ServerSchedule, value: T | null) => ours(schedule) && choice.saved(schedule) === value;
  const changed = () => !observed || !ours(observed) || !revision(observed) || revision(observed) !== revision(baseline);

  const unavailable = (schedule: ServerSchedule | null): boolean => {
    if (ours(schedule)) return false;
    message = '';
    if (!schedule || schedule.reschedule_identity) {
      phase = 'gone';
      error = schedule ? 'This schedule was replaced. Close this editor and open the current run.'
        : `This schedule no longer exists.${isOneOff(baseline) ? ' If it finished, its result is in Logs.' : ''}`;
    } else {
      phase = 'conflict'; error = 'This server did not identify the saved run. Reload the schedule before continuing.';
    }
    return true;
  };
  let holdsFocus = false;
  const render = () => {
    if (disposed) return;
    const focused = doc.activeElement as HTMLElement | null;
    // A save disables the button it was started with: the owner goes on from what takes its place.
    holdsFocus = host.contains(focused) || (holdsFocus && (!focused || focused === doc.body));
    host.replaceChildren(); saveButton = null;
    host.setAttribute('aria-busy', String(busy));
    const heading = doc.createElement('h3'); heading.textContent = phase === 'saved' ? choice.savedTitle : choice.title;
    host.append(heading);
    const line = (text: string, role?: string) => {
      const p = doc.createElement('p'); p.className = 'automation-detail-note'; p.textContent = text;
      if (role) p.setAttribute('role', role); host.append(p);
    };
    if (phase !== 'saved') {
      if (phase !== 'gone') line(`Current ${noun}: ${choice.format(choice.saved(observed ?? baseline))}.`);
      choice.show(observed ?? baseline, busy || phase === 'uncertain', phase === 'gone');
      host.append(...choice.controls);
      if (phase !== 'gone') for (const note of choice.notes(observed ?? baseline)) line(note);
    }
    if (error) line(error, 'alert');
    if (phase === 'saved' && observed) line(choice.confirmation(observed), 'status');
    else if (message) line(message, 'status');
    if (phase === 'editing' && changed()) line(`This schedule changed while you were editing. ${kept}; reload the current schedule before saving.`, 'status');
    const actions = doc.createElement('div'); actions.className = 'automation-row-actions'; host.append(actions);
    const button = (text: string, action: () => void, primary = false) => {
      const b = doc.createElement('button'); b.type = 'button'; b.className = 'automation-button' + (primary ? ' automation-button--primary' : '');
      b.textContent = text; b.disabled = busy; b.addEventListener('click', action); actions.append(b); return b;
    };
    const buttons: HTMLButtonElement[] = [];
    if (phase === 'editing' && !changed()) {
      saveButton = button(busy ? 'Saving…' : `Save ${noun}`, () => { void save(); }, true);
      saveButton.disabled = busy || unchanged(); buttons.push(saveButton);
    }
    else if (phase !== 'saved' && phase !== 'gone') buttons.push(button(busy ? 'Checking…' : phase === 'uncertain' ? `Check saved ${noun}` : 'Reload schedule', () => { void reload(); }));
    buttons.push(button(phase === 'saved' ? 'Done' : phase === 'gone' ? 'Close' : 'Cancel', options.onClose));
    if (!holdsFocus || !host.isConnected) return;
    const stays = focused && host.contains(focused) && !(focused as HTMLButtonElement).disabled ? focused : buttons.find(b => !b.disabled);
    stays?.focus({ preventScroll: true });
  };
  const setBusy = (next: boolean) => {
    busy = next;
    if (disposed) return;
    options.onBusy(next); render();
    // The form shrinks to its confirmation, which was above the button that was pressed.
    if (!next && phase === 'saved') host.scrollIntoView?.({ block: 'nearest' });
  };
  const accept = (schedule: ServerSchedule | null) => {
    observed = schedule;
    if (!disposed) options.onCurrent(schedule);
  };
  const readCurrent = async () => {
    const seq = observationSeq;
    const current = await options.read();
    if (seq !== observationSeq && facts(current) !== facts(observed)) {
      throw new Error(`This schedule changed while its saved ${noun} was being checked. Check it again.`);
    }
    return current;
  };
  const saved = (schedule: ServerSchedule) => {
    phase = 'saved'; error = ''; message = ''; accept(schedule);
  };
  const save = async () => {
    if (busy || disposed || phase !== 'editing' || changed()) return;
    const value = choice.value(), problem = choice.problem();
    if (value === null || problem) { error = problem ?? ''; render(); return; }
    const release = options.beginWork?.(), seq = observationSeq;
    requested = value; error = ''; message = ''; setBusy(true);
    try {
      const { schedule } = await choice.save(value, baseline);
      if (!holds(schedule, value)) throw new Error(`The server did not confirm the requested ${noun}.`);
      if (seq !== observationSeq && facts(schedule) !== facts(observed)) throw new Error('This schedule changed before the save was confirmed.');
      if (!disposed) saved(schedule);
    } catch (failure) {
      if (!disposed) {
        try {
          const current = await readCurrent();
          if (disposed) return;
          if (current && holds(current, value)) saved(current);
          else {
            accept(current);
            if (!unavailable(current)) {
              phase = changed() ? 'conflict' : 'editing';
              error = `${humanizeRpcError(failure)} ${kept}.`;
            }
          }
        } catch {
          if (!disposed) { phase = 'uncertain'; error = `The save reply and current ${noun} could not be confirmed. Check the saved ${noun} before trying again. ${kept}.`; }
        }
      }
    } finally { release?.(); setBusy(false); }
  };
  const reload = async () => {
    if (busy || disposed) return;
    const release = options.beginWork?.(); setBusy(true);
    try {
      const current = await readCurrent();
      if (disposed) return;
      if (phase === 'uncertain' && current && holds(current, requested)) saved(current);
      else {
        accept(current); error = '';
        if (unavailable(current) || !current) return;
        if (!revision(current)) {
          phase = 'conflict'; error = 'This run can no longer be rescheduled.';
        } else {
          baseline = current; choice.rebase?.(current); phase = 'editing'; requested = null;
          message = `Current schedule loaded: ${choice.format(choice.saved(current))}. Review your new ${noun} before saving.`;
        }
      }
    } catch (failure) { if (!disposed) error = `Could not read the saved ${noun}: ${humanizeRpcError(failure)}`; }
    finally { release?.(); setBusy(false); }
  };
  host.className = 'automation-detail-section automation-schedule-time'; host.setAttribute('aria-label', choice.title);
  render();
  return {
    focusTime: () => choice.focus(),
    pending: () => busy,
    update: (schedule: ServerSchedule | null) => {
      if (facts(observed) === facts(schedule)) { observed = schedule; return; }
      observed = schedule; observationSeq++;
      if (phase === 'saved' && !unavailable(schedule) && schedule && choice.saved(schedule) !== requested) {
        phase = 'conflict'; message = `This schedule changed after saving. Reload its current ${noun} before editing again.`;
      }
      render();
    },
    dispose: () => { disposed = true; choice.dispose?.(); host.remove(); },
  };
};
export type ScheduleTimeForm = ReturnType<typeof mountScheduleTime>;
