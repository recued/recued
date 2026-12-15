/** D-410 slice 12a — the outreach case and its follow-up (§7.5; ruling 29): the owner's watched message followed up at
 *  most twice, 3 days apart, until its person replies or asks to stop; the follow-up a kind of the case's reply, declared
 *  outreach, which the stop list holds back (Purpose, §3.2); and the setting that turns it on. */
import { describe, expect, it } from 'vitest';

import {
  AI_AUTOMATION_OUTREACH_WORDS, aiAutomationReplySettles, aiAutomationReplySettlesEmail, aiAutomationReplyTerms,
  parseDishAiAutomation,
} from '../ai-automation.js';
import {
  AI_AUTOMATION_PLAYBOOK_VARIABLES, AI_AUTOMATION_VARIABLE_WORDS, OUTREACH_STATE_WORDS, OUTREACH_TIMING,
  aiAutomationCaseNextTimerAt, newOutreachCaseLife, newSupportCaseLife, outreachCaseNextTimerAt, parseAiAutomationCaseLife,
  stepAiAutomationCase, stepOutreachCase, switchAiAutomationCasePlaybook, type OutreachCaseLife,
} from '../ai-automation-playbook.js';
import { stopListRefusalOf } from '../outreach-stop-list.js';
import { aiAutomationWhatItDoes, type AiAutomationWhatFacts } from '../ai-automation-what-it-does.js';

const DAY = 86_400_000;
const SENT = 1_765_000_000_000;
const AFTER = OUTREACH_TIMING.follow_up_after_ms;

const followedUp = (life: OutreachCaseLife, at: number): OutreachCaseLife =>
  stepOutreachCase(life, { kind: 'reply_sent', at, by: 'automation', offers_fix: false, reminder: true }).life;

describe('D-410 slice 12a — an outreach case follows up at most twice, 3 days apart', () => {
  it('opens waiting on the owner\'s message; asks its turn for a follow-up only after 3 quiet days', () => {
    const life = newOutreachCaseLife('watch-1', SENT);
    expect(life).toEqual({ playbook: 'outreach', state: 'waiting', watch_id: 'watch-1', waiting_since: SENT, follow_ups: 0,
      closed: false, handed_over: false, reopened: 0 });
    expect(stepOutreachCase(life, { kind: 'timer', at: SENT + AFTER - 1 })).toMatchObject({ effects: [], because: 'not yet due' });
    const due = stepOutreachCase(life, { kind: 'timer', at: SENT + AFTER });
    expect(due).toMatchObject({ life: { reminded: true }, effects: ['remind'], because: 'no answer in 3 days: follow-up 1' });
    // Asked once per wait: a timer while its turn writes it does nothing. One that never goes closes the case after
    // another wait, rather than leave it waiting for ever.
    expect(stepOutreachCase(due.life, { kind: 'timer', at: SENT + AFTER + DAY }).effects).toEqual([]);
    expect(outreachCaseNextTimerAt(due.life)).toBe(SENT + 2 * AFTER);
    expect(stepOutreachCase(due.life, { kind: 'timer', at: SENT + 2 * AFTER })).toMatchObject({
      life: { state: 'no_answer', closed: true }, effects: ['close'], because: 'its follow-up did not go' });
  });

  it('each follow-up starts a new wait; after the second, 3 quiet days close it as no answer', () => {
    let life = stepOutreachCase(newOutreachCaseLife('watch-1', SENT), { kind: 'timer', at: SENT + AFTER }).life;
    life = followedUp(life, SENT + AFTER + 60_000);
    expect(life).toMatchObject({ state: 'waiting', follow_ups: 1, waiting_since: SENT + AFTER + 60_000, reminded: false });
    expect(outreachCaseNextTimerAt(life)).toBe(SENT + 2 * AFTER + 60_000);
    life = stepOutreachCase(life, { kind: 'timer', at: SENT + 2 * AFTER + 60_000 }).life;
    life = followedUp(life, SENT + 2 * AFTER + 120_000);
    expect(life.follow_ups).toBe(2);
    const closed = stepOutreachCase(life, { kind: 'timer', at: SENT + 3 * AFTER + 120_000 });
    expect(closed).toMatchObject({ life: { state: 'no_answer', closed: true }, effects: ['close'],
      because: 'no answer after 2 follow-ups' });
    expect(outreachCaseNextTimerAt(closed.life)).toBeUndefined();
    expect(OUTREACH_TIMING).toEqual({ follow_up_after_ms: 3 * DAY, follow_ups: 2 });
  });

  it('asked to stop: closed and stopped, and the host puts them on the stop list; another reply in a held case stops the follow-ups', () => {
    const life = newOutreachCaseLife('watch-1', SENT);
    expect(stepOutreachCase(life, { kind: 'message', at: SENT + DAY, read: { asked_to_stop: true } })).toEqual({
      life: { ...life, state: 'stopped', closed: true }, effects: ['close'], stop: true, because: 'they asked not to be written to again',
    });
    const held: OutreachCaseLife = { ...life, handed_over: true };
    const replied = stepOutreachCase(held, { kind: 'message', at: SENT + DAY, read: { asked_to_stop: false } });
    expect(replied).toMatchObject({ life: { state: 'replied' }, effects: ['keep_going'] });
    expect(replied.stop).toBeUndefined();
    expect(outreachCaseNextTimerAt({ ...replied.life, handed_over: false })).toBeUndefined();
  });

  it('the owner writing in the thread closes it; a no hands it over; handing it back starts the wait again', () => {
    const life = newOutreachCaseLife('watch-1', SENT);
    expect(stepOutreachCase(life, { kind: 'reply_sent', at: SENT + DAY, by: 'owner', offers_fix: false }))
      .toMatchObject({ life: { state: 'ended', closed: true }, effects: ['withdraw', 'close'] });
    const no = stepOutreachCase(life, { kind: 'no', at: SENT + DAY, cause: 'denied' });
    expect(no).toMatchObject({ life: { state: 'escalated', handed_over: true }, effects: ['hand_over'] });
    expect(outreachCaseNextTimerAt(no.life)).toBeUndefined();
    const back = stepOutreachCase(no.life, { kind: 'hand_back', at: SENT + 5 * DAY });
    expect(back).toMatchObject({ life: { state: 'waiting', handed_over: false, waiting_since: SENT + 5 * DAY, reminded: false },
      effects: ['work_newest'] });
    expect(stepOutreachCase(life, { kind: 'take_over', at: SENT + DAY }))
      .toMatchObject({ life: { handed_over: true, taken_over: true }, effects: ['withdraw'] });
  });

  it('is stepped and timed as its playbook; nothing moves into it, and a reply moves it out to support or sales', () => {
    const life = newOutreachCaseLife('watch-1', SENT);
    expect(stepAiAutomationCase(life, { kind: 'timer', at: SENT + AFTER }).effects).toEqual(['remind']);
    expect(aiAutomationCaseNextTimerAt(life)).toBe(SENT + AFTER);
    expect(switchAiAutomationCasePlaybook(newSupportCaseLife(), 'outreach', SENT)).toBeNull();
    expect(switchAiAutomationCasePlaybook(life, 'sales', SENT + DAY))
      .toEqual({ playbook: 'sales', state: 'inquiring', quiet_since: SENT + DAY, closed: false, handed_over: false, reopened: 0 });
    expect(switchAiAutomationCasePlaybook(life, 'support', SENT + DAY)).toMatchObject({ playbook: 'support', state: 'open' });
    // One the owner holds moves out too, and stays theirs: in outreach nobody could answer the reply. Any other case the
    // owner holds keeps its playbook.
    expect(switchAiAutomationCasePlaybook({ ...life, handed_over: true, taken_over: true }, 'support', SENT + DAY))
      .toEqual({ playbook: 'support', state: 'open', closed: false, handed_over: true, taken_over: true, reopened: 0 });
    const escalated = switchAiAutomationCasePlaybook({ ...life, state: 'escalated', handed_over: true }, 'sales', SENT + DAY);
    expect(escalated).toEqual({ playbook: 'sales', state: 'inquiring', quiet_since: SENT + DAY, closed: false, handed_over: true,
      reopened: 0 });
    expect(switchAiAutomationCasePlaybook({ ...newSupportCaseLife(), handed_over: true }, 'sales', SENT + DAY)).toBeNull();
  });

  it('is read back as kept, and one not of its shape is read as a fresh support case', () => {
    const life: OutreachCaseLife = { ...newOutreachCaseLife('watch-1', SENT), follow_ups: 1, reminded: true, corrections: 1 };
    expect(parseAiAutomationCaseLife(JSON.parse(JSON.stringify(life)))).toEqual(life);
    for (const broken of [{ ...life, watch_id: '' }, { ...life, follow_ups: -1 }, { ...life, state: 'open' },
      { ...life, waiting_since: undefined }]) {
      expect(parseAiAutomationCaseLife(JSON.parse(JSON.stringify(broken)))).toEqual(newSupportCaseLife());
    }
  });

  it('reads one thing of a reply, in the owner\'s words too, and says each state', () => {
    expect(AI_AUTOMATION_PLAYBOOK_VARIABLES.outreach.map((variable) => variable.name)).toEqual(['asked_to_stop']);
    expect(AI_AUTOMATION_VARIABLE_WORDS.asked_to_stop).toBe('asked not to be written to again');
    expect(Object.keys(OUTREACH_STATE_WORDS).sort()).toEqual(['ended', 'escalated', 'no_answer', 'replied', 'stopped', 'waiting']);
    expect(OUTREACH_STATE_WORDS.ended).toBe('Follow-ups ended');
    // Ended by the owner is read back as kept, apart from no answer, which the follow-ups came to.
    const ended: OutreachCaseLife = { ...newOutreachCaseLife('watch-1', SENT), state: 'ended', closed: true };
    expect(parseAiAutomationCaseLife(JSON.parse(JSON.stringify(ended)))).toEqual(ended);
  });
});

describe('D-410 slice 12a — the follow-up is outreach, which the stop list holds back', () => {
  it('declares outreach to the person it goes to; a reminder, a notice, is not held back', () => {
    const listed = () => ({ added_at: 1, added_by: 'automation' as const, dish_id: 'dsh_1' });
    expect(aiAutomationReplyTerms('follow_up')).toEqual([expect.objectContaining({ term: 'send', purpose: { is: 'outreach' },
      counterparty: { kind: 'person', from: [{ arg: 'to' }] } })]);
    expect(stopListRefusalOf(aiAutomationReplyTerms('follow_up'), { to: 'ana@example.test', body: 'Following up' }, listed))
      .toMatchObject({ cause: 'stop_list', record: { id: 'ana@example.test' } });
    expect(stopListRefusalOf(aiAutomationReplyTerms('reminder'), { to: 'ana@example.test', body: 'A reminder' }, listed)).toBeUndefined();
  });

  it('settles its wait: one follow-up per wait, its key naming the message it follows up', () => {
    const message = { slug: 'work', record_id: 'mail/sent-1' };
    const key = aiAutomationReplySettles('follow_up', message, SENT);
    expect(key).toBe(`follow_up:work/mail/sent-1@${SENT}`);
    expect(aiAutomationReplySettlesEmail(key)).toEqual(message);
    expect(aiAutomationReplySettles('follow_up', message, SENT + AFTER)).not.toBe(key);
    expect(aiAutomationReplySettlesEmail('follow_up:work/mail/sent-1@soon')).toBeNull();
  });
});

describe('D-410 slice 12a — the setting (ruling 29)', () => {
  const base = { switched_over: true, grid: { preset: 'balanced' } };
  it('is on when said, and refused as anything but on', () => {
    expect(parseDishAiAutomation({ ...base, follows_up: true })).toMatchObject({ ok: true, value: { follows_up: true } });
    expect(parseDishAiAutomation(base)).toMatchObject({ ok: true });
    expect((parseDishAiAutomation(base) as { value?: Record<string, unknown> }).value?.follows_up).toBeUndefined();
    expect(parseDishAiAutomation({ ...base, follows_up: false })).toEqual({ ok: false, reason: 'ai_automation.follows_up is true, or left out' });
    expect(AI_AUTOMATION_OUTREACH_WORDS.setting).toBe('Follow up on messages you watch');
  });
});

describe('D-410 slice 12a, part 4 — the setting and the watch\'s choice, in the owner\'s words (ruling 29)', () => {
  it('the setting names what on and off do; the choice names its automation, or says your AI automation', () => {
    expect(AI_AUTOMATION_OUTREACH_WORDS.setting_note).toMatch(/^On, it follows up each message you watch and give it/);
    expect(AI_AUTOMATION_OUTREACH_WORDS.setting_note).toContain('Off, your reply watches save a follow-up draft for you to review.');
    expect(AI_AUTOMATION_OUTREACH_WORDS.give('Front desk')).toBe('Let Front desk follow it up');
    expect(AI_AUTOMATION_OUTREACH_WORDS.give()).toBe('Let your AI automation follow it up');
    expect(AI_AUTOMATION_OUTREACH_WORDS.give_on()).toMatch(/^If nobody replies, your AI automation sends up to 2 short follow-ups/);
    expect(AI_AUTOMATION_OUTREACH_WORDS.one_person()).toBe('Your AI automation follows up one person: choose who you are waiting for.');
    expect(AI_AUTOMATION_OUTREACH_WORDS.one_person('Front desk')).toMatch(/^Front desk follows up one person/);
  });

  it('What it does says it follows up the watches given it, only while its follow-ups are on', () => {
    const facts = (follows_up?: true): AiAutomationWhatFacts => ({
      automation_id: 'dsh_desk', name: 'Support desk',
      settings: { switched_over: true, grid: { preset: 'balanced' }, ...(follows_up ? { follows_up } : {}) },
      dish_on: true, sources: 'unreadable', knowledge: 'unreadable', lookups: [], data_apps: [], model_set_up: undefined,
      calls: 'unreadable', ask_channels: ['ui'], paused_all: { ai: false, server: false }, others: [], starts: 'unreadable',
      now: SENT, time_zone: 'UTC',
    });
    const line = (follows_up?: true) => aiAutomationWhatItDoes(facts(follows_up)).sections
      .flatMap((section) => section.lines).find((each) => each.key === 'follows_up');
    expect(line(true)).toMatchObject({ text: AI_AUTOMATION_OUTREACH_WORDS.does, where: { kind: 'automation_line' } });
    expect(line()).toBeUndefined();
  });
});
