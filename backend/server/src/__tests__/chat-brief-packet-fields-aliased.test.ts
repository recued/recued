/** 2026-12-19 (D-347 §12) — every field the rolling brief's packet builder writes either rides the PII egress's alias
 *  pass (`ROLLING_BRIEF_ALIASED_FIELDS`) or is named here with the reason it needs none. That pass is an enumeration,
 *  so a new field went out raw until someone named it, with nothing failing: four brief fields did (measured
 *  2026-09-09, 144 of 2,865 packets carrying a real name), and `reply_given` did from 90ee024a10, sending a scheduled
 *  run's answer as the owner was shown it, every alias turned back into its value. */
import { expect, it } from 'vitest';
import { buildActedOnWordsPrompt } from '../chat-acted-on-words.js';
import { buildRecordedDayPrompt } from '../chat-recorded-day.js';
import { buildBriefPrompt } from '../chat-rolling-brief.js';
import { ROLLING_BRIEF_ALIASED_FIELDS } from '../chat-pii-egress.js';

/** Fields that need no alias, and why. */
const NEEDS_NONE: Readonly<Record<string, string>> = {
  recall_context: 'recalled rows ride their own typed pass (`recall_context`, D-167), as on the main packet',
  emit: "the host's own description of the brief to write: nothing of the owner's",
};

type BriefInput = Parameters<typeof buildBriefPrompt>[0];
// ⚠ `Required`: a new input of the builder fails to compile here until this test is given it too.
const every: Required<BriefInput> = {
  userMessage: 'Plan my Saturday.',
  replyGiven: 'Your Saturday: the walk at 08:00.',
  previous: null,
  since: [],
  recallContext: [{ tool_name: 'recall.search', args: { query: 'walk' }, status: 'ok', result: { matches: [] }, started_at: 1, completed_at: 2 } as never],
  earlierUserMessages: ['Walk with the dog every morning.'],
  actedOnStatements: [{ said: 'Add a task to call Bob.', actions: [{ action: 'work.create with title: Call Bob', outcome: 'done' }] }],
};

it('every field the brief packet carries is aliased on its way out, or named as needing none', () => {
  const fields = Object.keys(JSON.parse(buildBriefPrompt(every)) as Record<string, unknown>);
  const aliased: readonly string[] = ROLLING_BRIEF_ALIASED_FIELDS;
  // The builder wrote every field this test means it to: no input went unused.
  expect(fields).toEqual(expect.arrayContaining(['user_request', 'reply_given', 'pending_user_statements', 'acted_on_user_statements', 'recall_context', 'carried_forward', 'tool_results_since']));
  expect(fields.filter((field) => !aliased.includes(field) && !(field in NEEDS_NONE))).toEqual([]);
});

// 2026-12-24 (D-347 §18) — the reading of a recorded day's words is a packet of its own, sent the same way.
it('and so is every field the reading of a recorded day\'s words carries', () => {
  const every: Required<Parameters<typeof buildRecordedDayPrompt>[0]> = { said: ['Call Bob before ten.'], kept: ['Never call after nine.'] };
  const fields = Object.keys(JSON.parse(buildRecordedDayPrompt(every)) as Record<string, unknown>);
  expect(fields).toEqual(['pending_user_statements', 'carried_forward', 'emit']);
  expect(fields.filter((field) => !(ROLLING_BRIEF_ALIASED_FIELDS as readonly string[]).includes(field) && !(field in NEEDS_NONE))).toEqual([]);
});

// 2026-12-25 (D-347 §19) — and so is the reading of what else a message acted on says.
it('and so is every field the reading of the messages acted on carries', () => {
  const fields = Object.keys(JSON.parse(buildActedOnWordsPrompt(every.actedOnStatements)) as Record<string, unknown>);
  expect(fields).toEqual(['acted_on_user_statements', 'emit']);
  expect(fields.filter((field) => !(ROLLING_BRIEF_ALIASED_FIELDS as readonly string[]).includes(field) && !(field in NEEDS_NONE))).toEqual([]);
});
