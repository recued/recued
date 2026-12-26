import { expect, it } from 'vitest';
import type { PromptSchedule } from '@recued/contracts';
import { promptScheduleChip, readPromptSchedules } from '../prompt-search.js';
import { promptOutcomeText } from '../prompt-schedules-panel.js';

it('2026-12-24 — a run that gave its answer after a lookup had failed asks its owner to check the answer, not to try again', () => {
  expect(promptOutcomeText('finished', 'tool_failed')).toBe('A lookup failed on the way. Check whether the answer is missing something.');
  for (const status of ['needs_attention', 'failed'] as const) {
    expect(promptOutcomeText(status, 'tool_failed')).toBe('An action or lookup reported an error. Review the response before trying again.');
  }
  expect(promptOutcomeText('finished', 'approval_declined')).toBe('An action was declined and did not run.');
});

it('2026-12-24 — and it is not listed under "Needs you", as one whose action failed is', () => {
  const row = (last_outcome: PromptSchedule['last_outcome']): PromptSchedule => ({ schedule_id: 'news', session_id: 'chat', title: 'Morning news', prompt: 'Look up the news.',
    mode: 'recurring', cron_expression: '0 8 * * *', time_zone: 'UTC', enabled: true, revision: 1, created_at: 1, next_run_at: 3, last_run_at: 2, last_turn_id: 'turn',
    last_status: 'completed', last_outcome, notify_on_done: true } as PromptSchedule);
  const [finished, failed] = [row({ status: 'finished', reason: 'tool_failed', message_id: 'answer' }), row({ status: 'needs_attention', reason: 'tool_failed', message_id: 'answer' })];
  expect(readPromptSchedules([finished])).toEqual([finished]);
  expect([finished, failed].map(promptScheduleChip)).toEqual(['on', 'needs-you']);
});
