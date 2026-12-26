/** D-410 part 5c, step 2 — the booking playbook (§7.5): the owner's pick, what its pass reads, and how a booking case
 *  steps. Asking for a time and escalated are entered here; a booking made, moved or cancelled comes with the turn that
 *  books (step 3). */
import { describe, expect, it } from 'vitest';
import {
  AI_AUTOMATION_PLAYBOOKS, AI_AUTOMATION_PLAYBOOK_PICKS, AI_AUTOMATION_PLAYBOOK_PICK_WORDS, AI_AUTOMATION_PLAYBOOK_VARIABLES,
  AI_AUTOMATION_VARIABLE_WORDS, BOOKING_STATE_WORDS, BOOKING_STATES, BOOKING_TIMING, BOOKING_VARIABLES, aiAutomationCanBeSales,
  aiAutomationCaseNextTimerAt, aiAutomationReadRows, newBookingCaseLife, parseAiAutomationCaseLife, parseDishAiAutomation,
  stepAiAutomationCase, switchAiAutomationCasePlaybook,
  type AiAutomationCaseEvent, type BookingCaseLife,
} from '../index.js';

const T0 = Date.UTC(2030, 0, 7, 9);
const DAY = 86_400_000;

describe('D-410 part 5c — Booking, as the owner picks it', () => {
  it('is a playbook and a pick, saying what it does; it takes none of sales\' settings', () => {
    // D-410 part 5d — and an order's, which no pick names: an order's case is opened by its payment.
    // D-410 slice 12a — outreach is a playbook a case follows, and no pick: its automation's setting (ruling 29). Slice
    // 12b — so is getting paid: an invoice's case, opened on the invoice. Slice 12c — and errand: a bill's or a renewal's
    // case, opened on its commitment (ruling 30). Slice 12e — and a tenant's request, taken on its sender's contract
    // whatever its triage said (ruling 32). Slice 12g — and a comment on the owner's YouTube channel, opened by a read of
    // it (ruling 35). Slice 12e, its fourth part — and a tenancy's rent, opened on its live contract (ruling 34).
    expect(AI_AUTOMATION_PLAYBOOKS).toEqual([
      'support', 'sales', 'booking', 'order', 'outreach', 'getting_paid', 'errand', 'store_order', 'comment', 'tenant_request',
      'rent', 'hiring',
    ]);
    expect(AI_AUTOMATION_PLAYBOOK_PICKS).toEqual(['support', 'sales', 'booking', 'per_case']);
    expect(AI_AUTOMATION_PLAYBOOK_PICK_WORDS.booking).toEqual({
      label: 'Booking', does: 'Each case is a booking: a time to book, move or cancel, at one of your free times. Its grid decides when it books on its own.'
        + ' A newsletter or a receipt with nothing to answer is closed without a reply, unless it matters more.',
    });
    expect(AI_AUTOMATION_PLAYBOOK_PICKS.filter(aiAutomationCanBeSales)).toEqual(['sales', 'per_case']);
    expect(parseDishAiAutomation({ switched_over: true, grid: { preset: 'balanced' }, playbook: 'booking' }))
      .toMatchObject({ ok: true, value: { playbook: 'booking' } });
  });

  it('its pass reads what the sender wants done with a time, what is booked, the times that suit, the booking meant, and for whom', () => {
    expect(BOOKING_VARIABLES.map((variable) => [variable.name, variable.kind]))
      .toEqual([['wants', 'text'], ['service', 'text'], ['times', 'text'], ['booking', 'text'], ['person', 'text']]);
    expect(AI_AUTOMATION_PLAYBOOK_VARIABLES.booking).toBe(BOOKING_VARIABLES);
    for (const variable of BOOKING_VARIABLES) expect(AI_AUTOMATION_VARIABLE_WORDS[variable.name], variable.name).toBeDefined();
    // Each playbook's names and words are its own: a case moved between two shows both, never two rows of one label. One
    // two playbooks read alike is the very same variable, so one row (a rent case reads a repair as a tenant's request
    // does, D-410 slice 12e's sixth part), and there is no other.
    const playbooks = Object.values(AI_AUTOMATION_PLAYBOOK_VARIABLES).flat();
    const names = playbooks.map((variable) => variable.name);
    const repeated = playbooks.filter((variable, index) => names.indexOf(variable.name) !== index);
    expect(repeated.map((variable) => variable.name)).toEqual(['repair', 'essential']);
    for (const variable of repeated) expect(playbooks.find((each) => each.name === variable.name), variable.name).toBe(variable);
    const labels = aiAutomationReadRows(Object.fromEntries(playbooks.map((variable) =>
      [variable.name, variable.kind === 'text' ? 'x' : true]))).map((row) => row.label);
    expect(labels).toHaveLength(new Set(names).size);
    expect(new Set(labels).size).toBe(labels.length);
    // As a case's header shows them, after support's and sales'.
    expect(aiAutomationReadRows({ wants: 'move', times: 'Friday after 3', need: 'chairs', problem: 'the boiler' })).toEqual([
      { label: 'The problem', value: 'the boiler' },
      { label: 'What they want', value: 'chairs' },
      { label: 'They want to', value: 'move' },
      { label: 'Times that suit them', value: 'Friday after 3' },
    ]);
  });
});

describe('D-410 part 5c — a booking case', () => {
  const step = (life: BookingCaseLife, event: AiAutomationCaseEvent) => stepAiAutomationCase(life, event);
  const message = (at: number): AiAutomationCaseEvent => ({ kind: 'message', at, read: { wants: 'book' }, authenticated: true });

  it('asks for a time to start with, and keeps going on each message from the customer', () => {
    const fresh = newBookingCaseLife();
    expect(fresh).toEqual({ playbook: 'booking', state: 'requested', closed: false, handed_over: false, reopened: 0 });
    expect(step(fresh, message(T0))).toEqual({
      life: { ...fresh, quiet_since: T0 }, effects: ['keep_going'], because: 'a new message from the customer',
    });
    expect(BOOKING_STATES).toEqual(['requested', 'booked', 'moved', 'cancelled', 'no_show', 'done', 'escalated']);
    expect(BOOKING_STATE_WORDS.requested).toBe('Asking for a time');
  });

  it('closes after 30 quiet days, not before, and reopens when the customer writes again', () => {
    const quiet: BookingCaseLife = { ...newBookingCaseLife(), quiet_since: T0 };
    expect(aiAutomationCaseNextTimerAt(quiet)).toBe(T0 + BOOKING_TIMING.quiet_close_after_ms);
    expect(step(quiet, { kind: 'timer', at: T0 + 29 * DAY })).toMatchObject({ effects: [], because: 'not yet due' });
    const closed = step(quiet, { kind: 'timer', at: T0 + 30 * DAY });
    expect(closed).toMatchObject({ life: { closed: true, state: 'requested' }, effects: ['close'] });
    expect(aiAutomationCaseNextTimerAt(closed.life)).toBeUndefined();
    expect(step(closed.life as BookingCaseLife, message(T0 + 31 * DAY))).toMatchObject({
      life: { closed: false, reopened: 1, quiet_since: T0 + 31 * DAY }, effects: ['keep_going'],
      because: 'the customer wrote again, and the case reopened',
    });
  });

  it('a no hands it over as in every playbook; handed back, it asks for a time again and works the newest', () => {
    const asking: BookingCaseLife = { ...newBookingCaseLife(), quiet_since: T0 };
    const denied = step(asking, { kind: 'no', at: T0, cause: 'denied' });
    expect(denied).toMatchObject({ life: { state: 'escalated', handed_over: true }, effects: ['hand_over'] });
    expect(step(asking, { kind: 'no', at: T0, cause: 'refused_who' })).toMatchObject({ effects: ['surface', 'hand_over'] });
    // A case the owner holds: the AI only drafts.
    expect(step(denied.life as BookingCaseLife, message(T0 + DAY))).toMatchObject({
      effects: ['keep_going'], because: 'a new message in a case you hold: the AI only drafts',
    });
    expect(aiAutomationCaseNextTimerAt(denied.life)).toBeUndefined();
    expect(step(denied.life as BookingCaseLife, { kind: 'hand_back', at: T0 + 2 * DAY })).toMatchObject({
      life: { state: 'requested', handed_over: false, quiet_since: T0 + 2 * DAY }, effects: ['work_newest'],
    });
    expect(step(asking, { kind: 'take_over', at: T0 })).toMatchObject({ life: { handed_over: true }, effects: ['withdraw'] });
  });

  it('the owner replying withdraws what waits; a lead\'s answer moves nothing', () => {
    const asking = newBookingCaseLife();
    expect(step(asking, { kind: 'reply_sent', at: T0, by: 'owner', offers_fix: false }))
      .toMatchObject({ life: { quiet_since: T0 }, effects: ['withdraw'] });
    expect(step(asking, { kind: 'reply_sent', at: T0, by: 'automation', offers_fix: false })).toMatchObject({ effects: [] });
    // A reply in a closed case starts no quiet: the case stays closed until the customer writes.
    const closed: BookingCaseLife = { ...asking, closed: true, quiet_since: T0 };
    expect(step(closed, { kind: 'reply_sent', at: T0 + DAY, by: 'owner', offers_fix: false }))
      .toEqual({ life: closed, effects: [], because: 'a reply in a closed case' });
    expect(step(asking, { kind: 'lead_answer', at: T0, answer: 'created' })).toEqual({ life: asking, effects: [], because: 'a booking case is no lead' });
  });

  it('a case moved into booking asks for a time, quiet from the move; one moved out keeps what every case keeps', () => {
    const support = stepAiAutomationCase({ playbook: 'support', state: 'open', closed: false, handed_over: false, reopened: 1 },
      { kind: 'timer', at: T0 }).life;
    expect(switchAiAutomationCasePlaybook(support, 'booking', T0)).toEqual({
      playbook: 'booking', state: 'requested', closed: false, handed_over: false, reopened: 1, quiet_since: T0,
    });
    expect(switchAiAutomationCasePlaybook(newBookingCaseLife(), 'support', T0)).toEqual({
      playbook: 'support', state: 'open', closed: false, handed_over: false, reopened: 0,
    });
    expect(switchAiAutomationCasePlaybook(newBookingCaseLife(), 'booking', T0)).toBeNull();
  });

  it('step 2b — a booking case that keeps a booking, or waits on its call, stays one; one that keeps neither moves', () => {
    const kept: BookingCaseLife = { ...newBookingCaseLife(), state: 'booked', quiet_since: T0,
      booking: { app: 'calcom', id: 'uid-1', start: T0 + DAY } };
    expect(switchAiAutomationCasePlaybook(kept, 'support', T0)).toBeNull();
    expect(switchAiAutomationCasePlaybook(kept, 'sales', T0)).toBeNull();
    const waiting: BookingCaseLife = { ...newBookingCaseLife(), quiet_since: T0,
      booking_run: { run_id: 'run-1', action: 'book', app: 'calcom', start: T0 + DAY } };
    expect(switchAiAutomationCasePlaybook(waiting, 'sales', T0)).toBeNull();
    expect(switchAiAutomationCasePlaybook({ ...newBookingCaseLife(), state: 'cancelled', quiet_since: T0 }, 'sales', T0))
      .toMatchObject({ playbook: 'sales', state: 'inquiring' });
  });

  it('is read back as it was kept; a state it does not have is a new support case', () => {
    const kept: BookingCaseLife = { ...newBookingCaseLife(), state: 'escalated', handed_over: true, quiet_since: T0, corrections: 1 };
    expect(parseAiAutomationCaseLife(JSON.parse(JSON.stringify(kept)))).toEqual(kept);
    expect(parseAiAutomationCaseLife({ ...kept, state: 'qualified' })).toMatchObject({ playbook: 'support', state: 'open' });
  });
});
