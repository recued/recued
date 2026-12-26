/** The form for a schedule's new time (`schedule-time-form.ts`): what a repeating schedule's saves, what it says of a
 *  change from elsewhere, a lost reply, a skip, a pause and an approval, and that a one-off run's is the same form. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { RpcError, type PromptSchedulePreview, type ServerSchedule } from '@recued/contracts';
import { mountOneOffReschedule } from '../one-off-reschedule.js';
import { mountRecurringTiming } from '../recurring-timing.js';
import type { ScheduleTimeForm, ScheduleTimeOptions } from '../schedule-time-form.js';

/** The page as this form uses it. Off the page, hidden or disabled, nothing holds the focus. */
class El {
  hidden = false; disabled = false; readOnly = false; required = false; checked = false;
  value = ''; type = ''; className = ''; id = ''; min = ''; max = ''; step = ''; dateTime = '';
  children: El[] = []; parentElement: El | null = null; readonly dataset: Record<string, string> = {};
  private text = ''; private readonly attributes = new Map<string, string>(); private readonly heard = new Map<string, Array<() => void>>();
  constructor(readonly tag: string, readonly ownerDocument: Page) {}
  get textContent(): string { return this.text + this.children.map(child => child.textContent).join(''); }
  set textContent(text: string) { this.replaceChildren(); this.text = text; }
  get isConnected(): boolean { return this.ownerDocument.body.contains(this); }
  setAttribute(name: string, value: string): void { this.attributes.set(name, value); }
  getAttribute(name: string): string | null { return this.attributes.get(name) ?? null; }
  append(...nodes: El[]): void { for (const node of nodes) { node.remove(); this.children.push(node); node.parentElement = this; } }
  replaceChildren(...nodes: El[]): void { for (const child of [...this.children]) child.remove(); this.text = ''; this.append(...nodes); }
  remove(): void {
    if (this.contains(this.ownerDocument.focused)) this.ownerDocument.focused = null;
    if (this.parentElement) this.parentElement.children = this.parentElement.children.filter(child => child !== this);
    this.parentElement = null;
  }
  contains(other: El | null): boolean { for (let at = other; at; at = at.parentElement) if (at === this) return true; return false; }
  focus(): void { if (this.isConnected && !this.disabled) this.ownerDocument.focused = this; }
  addEventListener(type: string, act: () => void): void { this.heard.set(type, [...this.heard.get(type) ?? [], act]); }
  fire(type: string): void { for (const act of this.heard.get(type) ?? []) act(); this.parentElement?.fire(type); }
  click(): void { if (!this.disabled) { this.focus(); this.fire('click'); } }
  all(): El[] { return this.hidden ? [] : [this, ...this.children.flatMap(child => child.all())]; }
}
class Page {
  focused: El | null = null; readonly body: El = new El('body', this);
  createElement(tag: string): El { return new El(tag, this); }
  get activeElement(): El { return this.focused ?? this.body; }
}

const at = (iso: string): number => Date.parse(`${iso}:00Z`);
// A Friday.
const NOW = at('2030-01-04T10:00');
const WEEKDAYS: ServerSchedule = { schedule_id: 's1', recipe_id: 'daily-brief', publisher_id: 'recued-core', mode: 'recurring',
  cron_expression: '0 9 * * 1-5', time_zone: 'UTC', enabled: true, created_at: 0, last_run_at: at('2030-01-04T09:00'), next_run_at: at('2030-01-07T09:00'),
  last_status: 'success', last_error: null };

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });
const settle = () => vi.advanceTimersByTimeAsync(400);

const rig = (row: ServerSchedule, mount: (options: ScheduleTimeOptions) => ScheduleTimeForm) => {
  const page = new Page(), host = page.createElement('section'); page.body.append(host);
  const server: { row: ServerSchedule | null; unreachable: boolean } = { row, unreachable: false };
  const seen = { current: [] as Array<ServerSchedule | null>, busy: [] as boolean[], closed: 0 };
  const form = mount({ host: host as unknown as HTMLElement, schedule: row, now: () => NOW,
    read: async () => { if (server.unreachable) throw new Error('No answer.'); return server.row; },
    onBusy: busy => { seen.busy.push(busy); }, onCurrent: schedule => { seen.current.push(schedule); }, onClose: () => { seen.closed++; } });
  const find = (tag: string, text: string): El => {
    const found = host.all().find(el => el.tag === tag && el.textContent === text);
    if (!found) throw new Error(`no <${tag}> “${text}” in: ${host.textContent}`);
    return found;
  };
  const field = (label: string): El => find('span', label).parentElement!.children.at(label.endsWith('day') ? 0 : 1)!;
  const said = (role: string): string => host.all().filter(el => el.getAttribute('role') === role).map(el => el.textContent).join(' | ');
  return { page, host, server, seen, form, field, said,
    button: (text: string) => find('button', text), buttons: () => host.all().filter(el => el.tag === 'button').map(el => el.textContent),
    set: (label: string, value: string) => { const el = field(label); el.value = value; el.fire('input'); el.fire('change'); },
    press: async (text: string) => { find('button', text).click(); await settle(); } };
};

const open = async (patch: Partial<ServerSchedule> = {}) => {
  const previews: string[] = [], saves: unknown[] = [];
  const answer: { save: (cron: string) => ServerSchedule } = { save: () => { throw new Error('unset'); } };
  const on = rig({ ...WEEKDAYS, ...patch }, options => mountRecurringTiming({ ...options, timeZone: 'UTC', calls: {
    preview: async ({ cron_expression }): Promise<PromptSchedulePreview> => {
      previews.push(cron_expression);
      return { mode: 'recurring', time_zone: 'UTC', calculated_at: NOW, next_runs: [at('2030-01-08T14:30'), at('2030-01-10T14:30'), at('2030-01-15T14:30')] };
    },
    save: async input => { saves.push(input); return { schedule: answer.save(input.cron_expression) }; },
  } }));
  // The server keeps it, and works out its next run.
  const keep = (cron_expression: string): ServerSchedule => (on.server.row = { ...on.server.row!, cron_expression, next_run_at: at('2030-01-08T14:30') });
  answer.save = keep;
  const days = (names: string[]) => {
    on.set('Repeat', 'selected_days');
    for (const name of ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']) {
      const box = on.field(name); box.checked = names.includes(name); box.fire('change');
    }
  };
  await settle();
  return { ...on, previews, saves, answer, keep, days, chooseTuesdays: async () => { days(['Tuesday', 'Thursday']); on.set('Time (UTC)', '14:30'); await settle(); } };
};
const NEW = '30 14 * * 2,4';

it('opens on the days and time it has, shows the runs of what is chosen, and saves only a change', async () => {
  const f = await open();
  expect(f.host.textContent).toContain('Current timing: Weekdays at 9:00 AM.');
  expect([f.field('Repeat').value, f.field('Time (UTC)').value]).toEqual(['weekdays', '09:00']);
  expect(f.previews).toEqual(['0 9 * * 1-5']);
  expect(f.button('Save timing').disabled).toBe(true);
  await f.chooseTuesdays();
  expect(f.previews.at(-1)).toBe(NEW);
  expect(f.host.textContent).toMatch(/Next runs · UTC.*Jan 8, 2030.*2:30.*Timing is checked about once a minute\.Save timing/);
  expect(f.button('Save timing').disabled).toBe(false);
  // The days and time it has, chosen again, are no change.
  f.set('Repeat', 'weekdays'); f.set('Time (UTC)', '09:00');
  expect(f.button('Save timing').disabled).toBe(true);
  expect(f.saves).toEqual([]);

  const some = await open({ cron_expression: '15 9 * * 2,4' });
  expect([some.field('Repeat').value, ...['Monday', 'Tuesday', 'Wednesday', 'Thursday'].map(day => some.field(day).checked)]).toEqual(['selected_days', false, true, false, true]);
});

it('saves the choice against the times it was made on, and goes on from its confirmation', async () => {
  const f = await open();
  await f.chooseTuesdays();
  const asked = f.previews.length;
  await f.press('Save timing');
  expect(f.previews.length).toBe(asked);
  expect(f.saves).toEqual([{ schedule_id: 's1', cron_expression: NEW, expected_cron_expression: '0 9 * * 1-5' }]);
  expect(f.said('status')).toMatch(/^Tuesday and Thursday at 2:30 PM\. Next run: Tue, Jan 8, 2030, 2:30 PM GMT\S*?\.$/);
  expect(f.seen).toMatchObject({ current: [{ cron_expression: NEW }], busy: [true, false], closed: 0 });
  expect(f.buttons()).toEqual(['Done']);
  expect(f.page.activeElement.textContent).toBe('Done');
  await f.press('Done');
  expect(f.seen.closed).toBe(1);
});

it('says why a choice is no time, and sends nothing', async () => {
  const f = await open();
  f.days([]); await settle();
  expect(f.host.textContent).toContain('Choose at least one weekday.');
  await f.press('Save timing');
  expect(f.said('alert')).toBe('Choose at least one weekday.');
  expect(f.saves).toEqual([]);
});

it('keeps the choice when the schedule changed elsewhere, and saves it only against the times now loaded', async () => {
  const f = await open();
  await f.chooseTuesdays();
  f.answer.save = () => {
    f.server.row = { ...WEEKDAYS, cron_expression: '0 8 * * *' };
    throw new RpcError('conflict', 'This schedule changed. Reload it before saving new times.', 409);
  };
  await f.press('Save timing');
  expect([f.said('alert'), f.said('status')]).toEqual(['This schedule changed. Reload it before saving new times. Your new timing is kept.', '']);
  expect(f.host.textContent).toContain('Current timing: Daily at 8:00 AM.');
  expect(f.buttons()).toEqual(['Reload schedule', 'Cancel']);
  await f.press('Reload schedule');
  expect(f.said('status')).toBe('Current schedule loaded: Daily at 8:00 AM. Review your new timing before saving.');
  expect(f.previews.at(-1)).toBe(NEW);
  f.answer.save = f.keep;
  await f.press('Save timing');
  expect(f.saves.at(-1)).toEqual({ schedule_id: 's1', cron_expression: NEW, expected_cron_expression: '0 8 * * *' });
  expect(f.buttons()).toEqual(['Done']);
  // And once saved, a later change is not shown as this one.
  f.form.update({ ...f.server.row!, cron_expression: '0 7 * * *' });
  expect(f.said('status')).toBe('This schedule changed after saving. Reload its current timing before editing again.');
});

it('sees a change that arrives while choosing before anything is sent', async () => {
  const f = await open();
  await f.chooseTuesdays();
  f.form.update({ ...WEEKDAYS, cron_expression: '0 8 * * *' });
  expect(f.said('status')).toBe('This schedule changed while you were editing. Your new timing is kept; reload the current schedule before saving.');
  expect(f.buttons()).toEqual(['Reload schedule', 'Cancel']);
});

it('settles a lost reply by reading, and never sends the change twice', async () => {
  const f = await open();
  await f.chooseTuesdays();
  // It was saved, and the reply got lost.
  f.answer.save = cron => { f.keep(cron); throw new RpcError('timeout', 'No reply.', 504); };
  await f.press('Save timing');
  expect([f.said('status'), f.saves.length]).toEqual([expect.stringMatching(/^Tuesday and Thursday at 2:30 PM\./), 1]);

  // It is not known whether it was: nothing could be read either.
  const g = await open();
  await g.chooseTuesdays();
  g.answer.save = () => { g.server.unreachable = true; throw new RpcError('timeout', 'No reply.', 504); };
  await g.press('Save timing');
  expect(g.said('alert')).toBe('The save reply and current timing could not be confirmed. Check the saved timing before trying again. Your new timing is kept.');
  expect([g.buttons(), g.field('Time (UTC)').disabled]).toEqual([['Check saved timing', 'Cancel'], true]);
  await g.press('Check saved timing');
  expect(g.said('alert')).toBe('Could not read the saved timing: No answer.');
  g.server.unreachable = false;
  await g.press('Check saved timing');
  // It was not, so the choice can be saved again.
  expect(g.said('status')).toBe('Current schedule loaded: Weekdays at 9:00 AM. Review your new timing before saving.');
  expect([g.field('Time (UTC)').value, g.field('Time (UTC)').disabled, g.saves.length]).toEqual(['14:30', false, 1]);
  // A reply that does not have it is no yes either.
  g.answer.save = () => g.server.row!;
  await g.press('Save timing');
  expect(g.said('alert')).toBe('The server did not confirm the requested timing. Your new timing is kept.');
  // Saved with the reply lost and nothing to read, it is found by the check, and not sent again.
  g.answer.save = cron => { g.keep(cron); g.server.unreachable = true; throw new RpcError('timeout', 'No reply.', 504); };
  await g.press('Save timing');
  g.server.unreachable = false;
  await g.press('Check saved timing');
  expect([g.buttons(), g.saves.length]).toEqual([['Done'], 3]);
});

it('works the next runs out again after a run, a skip or a pause, and leaves the choice and the focus alone', async () => {
  const f = await open();
  await f.chooseTuesdays();
  f.field('Time (UTC)').focus();
  const asked = f.previews.length;
  f.form.update({ ...WEEKDAYS });
  await settle();
  expect(f.previews.length).toBe(asked);
  let row = WEEKDAYS;
  for (const news of [{ last_run_at: NOW }, { occurrence_skip: { can_skip: true, pending: { run_at: at('2030-01-07T09:00'), time_zone: 'UTC', undo_revision: 'u' } } }, { enabled: false }]) {
    f.form.update(row = { ...row, ...news });
    await settle();
    expect(f.previews.at(-1)).toBe(NEW);
    expect([f.field('Time (UTC)').value, f.page.activeElement]).toEqual(['14:30', f.field('Time (UTC)')]);
  }
  expect(f.previews.length).toBe(asked + 3);
  expect(f.host.textContent).toContain('Next runs if resumed · UTC');
});

it('says what a skipped, an approved and a paused run mean for new timing', async () => {
  const skipped = { can_skip: true, pending: { run_at: at('2030-01-07T09:00'), time_zone: 'UTC', undo_revision: 'u' } };
  expect((await open({ occurrence_skip: skipped })).host.textContent)
    .toMatch(/The run on Mon, Jan 7, 2030, 9:00 AM GMT\S*? is skipped\. It stays skipped only if the new timing also has a run then\./);
  // One whose day has passed is history.
  expect((await open({ occurrence_skip: { ...skipped, pending: { ...skipped.pending, run_at: NOW - 1 } } })).host.textContent).not.toContain('is skipped');
  expect((await open({ preapproval: { proposal_id: 'p', future_execution_ref: 'f', execution_status: 'active' } })).host.textContent)
    .toContain('The next run is approved. Remove that approval before saving new timing.');

  const paused = await open({ enabled: false });
  expect(paused.host.textContent).toContain('Next runs if resumed · UTC');
  await paused.chooseTuesdays();
  await paused.press('Save timing');
  expect(paused.said('status')).toBe('Tuesday and Thursday at 2:30 PM. This schedule is paused.');

  // One paused until a day goes on by itself, so its next run is a fact.
  const until = await open({ enabled: false, timed_pause: { time_zone: 'UTC', can_pause: true, pending: { until_at: at('2030-01-06T00:00'), first_run_at: at('2030-01-07T09:00'), resume_revision: 'r' } } });
  expect(until.host.textContent).toContain('Next runs · UTC');
  await until.chooseTuesdays();
  await until.press('Save timing');
  expect(until.said('status')).toContain('Next run: Tue, Jan 8, 2030');
});

it('leaves nothing to save once the schedule is gone', async () => {
  const f = await open();
  await f.chooseTuesdays();
  f.server.row = null;
  f.answer.save = () => { throw new RpcError('not_found', 'Schedule no longer exists.', 404); };
  await f.press('Save timing');
  expect(f.said('alert')).toBe('This schedule no longer exists.');
  expect([f.buttons(), f.field('Repeat').disabled, f.seen.current]).toEqual([['Close'], true, [null]]);
});

it('is the form of a one-off run too: its exact time, its revision, and no time that has gone by', async () => {
  const run_at = at('2030-01-07T09:00') + 250, saves: unknown[] = [];
  const row: ServerSchedule = { ...WEEKDAYS, mode: 'one_shot', run_at, next_run_at: run_at, last_run_at: null, reschedule_identity: 'run', reschedule_revision: 'run:1' };
  const f = rig(row, options => mountOneOffReschedule({ ...options, save: async input => {
    saves.push(input);
    return { schedule: { ...row, run_at: input.run_at, next_run_at: input.run_at, reschedule_revision: 'run:2' } };
  } }));
  const input = f.host.all().find(el => el.type === 'datetime-local')!;
  const choose = (value: string) => { input.value = value; input.fire('input'); };
  const own = input.value;
  expect(f.button('Save time').disabled).toBe(true);
  choose('2020-01-01T09:00');
  await f.press('Save time');
  expect([f.said('alert'), saves]).toEqual(['Choose a valid future date and time.', []]);
  // Its own time, chosen again, is still the exact one: no change.
  choose(own);
  expect(f.button('Save time').disabled).toBe(true);
  choose('2030-01-09T15:00');
  await f.press('Save time');
  expect(saves).toEqual([{ schedule_id: 's1', run_at: new Date('2030-01-09T15:00').getTime(), expected_revision: 'run:1' }]);
  expect([f.said('status'), f.buttons()]).toEqual([expect.stringMatching(/^Scheduled for /), ['Done']]);
});
