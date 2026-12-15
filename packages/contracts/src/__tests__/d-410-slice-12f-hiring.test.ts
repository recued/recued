import { expect, it } from 'vitest';
import {
  aiAutomationCaseNextTimerAt, aiAutomationTurnSource, newSupportCaseLife, parseAiAutomationCaseLife,
  parseDishAiAutomation, stepAiAutomationCase, switchAiAutomationCasePlaybook, switchToHiringCase, switchToTenantRequestCase,
  type DishAiAutomation,
} from '../index.js';

const settings: DishAiAutomation = {
  switched_over: true, grid: { preset: 'balanced' }, model_source_id: 'free_pool', playbook: 'booking',
  booking: { app: 'calcom', event_type: '40' },
  hiring: { tracker: 'personio', interview: { app: 'acuity', event_type: '7' } },
  reach: { lookups: ['recued-core/shopify.order.search'] },
};

it('accepts only a named tracker and a validated interview type, never a query, stage or choice of ranking', () => {
  expect(parseDishAiAutomation(settings)).toMatchObject({ ok: true, value: { hiring: settings.hiring } });
  for (const hiring of [true, {}, { tracker: 'ashby' }, { tracker: 'greenhouse', stage: 'hired' },
    { tracker: 'personio', query: 'all' }, { tracker: 'personio', interview: { app: 'acuity', event_type: 'bad' } }]) {
    expect(parseDishAiAutomation({ ...settings, hiring }).ok).toBe(false);
  }
  const turn = (playbook: 'booking' | 'hiring', sender_check: 'pass' | 'fail' = 'pass') => aiAutomationTurnSource({
    dish_id: 'desk', case_id: 'thread', recipe_id: 'desk', settings, incident_rank: 'important', playbook, sender_check,
  }).ai_automation!;
  expect(turn('booking').booking).toEqual(settings.booking);
  expect(turn('hiring').booking).toEqual(settings.hiring!.interview);
  expect(turn('hiring').reach).toBeUndefined();
  expect(turn('hiring', 'fail').booking).toBeUndefined();
});

it('only the sender lookup enters hiring, which keeps its interview across a held run, restart, reply and new email', () => {
  const first = newSupportCaseLife();
  expect(switchAiAutomationCasePlaybook(first, 'hiring', 0)).toBeNull();
  const life = switchToHiringCase(first, 'greenhouse')!;
  expect(switchAiAutomationCasePlaybook(life, 'sales', 0)).toBeNull();
  expect(switchToTenantRequestCase(life, 'rc_1')).toBeNull();
  const waiting = stepAiAutomationCase(life, { kind: 'booking_held', at: 1,
    run: { action: 'book', run_id: 'r', app: 'calcom', start: 100 } }).life;
  const read = parseAiAutomationCaseLife(JSON.parse(JSON.stringify(waiting)));
  expect(read).toEqual(waiting);
  const booking = { app: 'calcom', id: 'b', start: 100 } as const;
  const booked = stepAiAutomationCase(read, { kind: 'booking_made', at: 2, action: 'book', run_id: 'r', booking }).life;
  expect(booked).toMatchObject({ playbook: 'hiring', booking, state: 'booked' });
  expect(aiAutomationCaseNextTimerAt(booked)).toBeUndefined();
  expect(stepAiAutomationCase(booked, { kind: 'timer', at: 4e12 }).life.closed).toBe(false);
  const answered = stepAiAutomationCase(booked, { kind: 'reply_sent', by: 'owner', offers_fix: false, at: 3 }).life;
  expect(answered.closed).toBe(true);
  const again = stepAiAutomationCase(answered, { kind: 'message', at: 4, authenticated: true, unread: true, read: {} });
  expect(again.life).toMatchObject({ playbook: 'hiring', booking, handed_over: true, closed: false });
  expect(again.effects).toContain('surface');
});
