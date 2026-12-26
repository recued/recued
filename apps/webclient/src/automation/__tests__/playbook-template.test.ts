import { expect, it, vi } from 'vitest';
import {
  PLAYBOOK_TEMPLATES, aiAutomationAutoOn, parseDishAiAutomation, type Dish, type PlaybookTemplate,
} from '@recued/contracts';
import { baseDraft, fromAutomation, portable, type TemplateDraft } from '../playbook-template-model.js';
import { editField } from '../playbook-template-fields.js';
import { settingsFor, startTemplate } from '../playbook-template-review.js';
import type { FlowCall } from '../flow-model.js';

const connected = (kind: PlaybookTemplate): TemplateDraft => ({
  ...baseDraft(kind),
  inbox: { slug: 'work', receive_incarnation: 'v1' }, model: 'slot_1', note: 'note1', tracker: 'greenhouse',
  app: 'calcom', event: '42', first: true, weekdays: true, alerts: [{ on: 'no_reply', minutes: 60 }],
  link: { on: 'no_reply', target: 'dsh_target' },
});

it('keeps Monday through Thursday and first-booking review through a copied template', () => {
  const draft = editField({ ...connected('booking'), afternoons: true }, 'day-5', 'on', false);
  const parsed = parseDishAiAutomation(settingsFor(draft));
  if (!parsed.ok) throw new Error(parsed.reason);
  expect(parsed.value.booking).toMatchObject({ allowed_days: [1,2,3,4], ask_first_booking: true, afternoons_only: true });
  expect(portable(fromAutomation(parsed.value))).toMatchObject({ days: [1,2,3,4], first: true, afternoons: true });
  expect(parseDishAiAutomation(settingsFor({ ...draft, days: [] })).ok).toBe(false);
});

it.each(Object.keys(PLAYBOOK_TEMPLATES) as PlaybookTemplate[])('opens %s as a new approval-first desk and copies only its portable choices', kind => {
  const parsed = parseDishAiAutomation(settingsFor(connected(kind)));
  if (!parsed.ok) throw new Error(parsed.reason);
  expect(aiAutomationAutoOn(parsed.value)).toBe(false);
  const copy = fromAutomation(parsed.value);
  expect(copy.kind).toBe(kind);
  expect(copy.alerts).toEqual([{ on: 'no_reply', minutes: 60 }]);
  for (const draft of [copy, portable(connected(kind))]) {
    for (const key of ['inbox','model','note','tracker','app','event','link']) expect(draft).not.toHaveProperty(key);
  }
});

it('keeps a newly created desk paused if the reviewed connection cannot be made', async () => {
  const settings = settingsFor(connected('booking'));
  const call = vi.fn().mockResolvedValueOnce({ dish: { dish_id: 'dsh_new', recipe_id: 'answer-customer-support-mail',
    ai_automation: { ...settings, paused: true } } }).mockRejectedValueOnce(new Error('Target disappeared'));
  const target = { dish_id: 'dsh_target', recipe_id: 'notify', publisher_id: 'local' } as Dish;
  await expect(startTemplate(call as FlowCall, { name: 'Test', settings, lines: [], link: { on: 'no_reply', target } }))
    .rejects.toThrow(/was created/);
  expect(call.mock.calls.map(([method]) => method)).toEqual(['dishes.create', 'triggers.create']);
  expect(call.mock.calls[0]![1].ai_automation.paused).toBe(true);
  expect(call.mock.calls[1]![1].pattern).toBe('case.dsh_new.no_reply.state_changed');
});
