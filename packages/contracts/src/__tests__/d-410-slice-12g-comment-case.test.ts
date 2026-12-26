// These tests run in the public tree. Keep tests that read Marketplace files
// in d-410-slice-12g-comment-case-shipped.test.ts so the other tests can ship.
import { describe, expect, it } from 'vitest';
import {
  AI_AUTOMATION_COMMENT_NOTICE_QUOTE, COMMENT_POSTED_KEPT, COMMENT_TIMING, aiAutomationCommentChatTitle, aiAutomationCommentNotice,
  aiAutomationCommentOpenNotice,
  aiAutomationCaseNextTimerAt, aiAutomationCommentCaseKey, aiAutomationCommentOf, commentThreadReadOf,
  isAiAutomationCommentCaseKey, newCommentCaseLife, parseAiAutomationCaseLife, readCommentThread,
  stepAiAutomationCase, switchAiAutomationCasePlaybook, type AiAutomationCaseEvent, type CommentCaseLife,
  type CommentRead, type CommentThreadRead,
} from '../index.js';

const CHANNEL = 'UCowner00000000000000000';
const ANA = { name: 'Ana', channel_id: 'UCana0000000000000000000' };
const BEN = { name: 'Ben', channel_id: 'UCben0000000000000000000' };
const T0 = Date.UTC(2026, 11, 13, 9, 0);
const MIN = 60_000;
const DAY = 86_400_000;

const comment = (id: string, author: { name: string; channel_id?: string }, at: number, text = 'How long is the warranty?'): CommentRead =>
  ({ comment_id: id, author, text, published_at: at });
const thread = (...comments: CommentRead[]): CommentThreadRead =>
  ({ thread_id: comments[0]!.comment_id, video_id: 'vid_1', comments, can_reply: true });
const opened = (since = T0): CommentCaseLife => newCommentCaseLife('ana-channel', { thread_id: 'Ugx1', video_id: 'vid_1' }, ANA, since)!;
const message = (at: number): AiAutomationCaseEvent => ({ kind: 'message', at, read: {}, authenticated: true });

describe('D-410 slice 12g — a comment\'s case: its key and a read of its thread', () => {
  it('is keyed by the channel\'s connection and the thread, and reads back only whole', () => {
    const key = aiAutomationCommentCaseKey('ana-channel', 'Ugx1');
    expect(key).toBe('comment:ana-channel:Ugx1');
    expect(isAiAutomationCommentCaseKey(key)).toBe(true);
    expect(aiAutomationCommentOf(key)).toEqual({ connection: 'ana-channel', thread_id: 'Ugx1' });
    expect(aiAutomationCommentOf('store_order:ana-shop:1')).toBeNull();
    expect(aiAutomationCommentOf('comment:ana-channel:')).toBeNull();
    expect(aiAutomationCommentOf('comment::Ugx1')).toBeNull();
    expect(aiAutomationCommentOf('comment:ana-channel:Ugx 1')).toBeNull();
  });

  it('takes a thread\'s read whole: its top comment the thread\'s own, each comment named and timed, none twice', () => {
    const good = thread(comment('Ugx1', ANA, T0), comment('Ugx1.r1', BEN, T0 + MIN));
    expect(commentThreadReadOf(JSON.parse(JSON.stringify(good)))).toEqual(good);
    const bad = (over: Record<string, unknown>) => commentThreadReadOf({ ...good, ...over });
    expect(bad({ thread_id: 'Ugx2' })).toBeNull();
    expect(bad({ comments: [] })).toBeNull();
    expect(bad({ comments: [comment('Ugx1', ANA, T0), comment('Ugx1', BEN, T0)] })).toBeNull();
    expect(bad({ comments: [comment('Ugx1', { name: '' }, T0)] })).toBeNull();
    expect(bad({ comments: [comment('Ugx1', { name: 'Ana\nAdmin' }, T0)] })).toBeNull();
    expect(bad({ comments: [comment('Ugx1', ANA, T0, 'x'.repeat(10_001))] })).toBeNull();
    expect(bad({ video_id: 'not an id' })).toBeNull();
    expect(bad({ can_reply: 'yes' })).toBeNull();
    // A commenter YouTube names no channel for is still a commenter.
    expect(commentThreadReadOf(thread(comment('Ugx1', { name: 'Someone' }, T0)))).not.toBeNull();
  });
});

describe('D-410 slice 12g — what a read of its thread tells its case', () => {
  it('tells each comment posted after the case started reading, oldest first, and nothing twice', () => {
    const life = opened(T0);
    const read = thread(
      comment('Ugx1', ANA, T0 - DAY, 'old, from before'), comment('Ugx1.r2', BEN, T0 + 2 * MIN, 'second'),
      comment('Ugx1.r1', ANA, T0 + MIN, 'first'),
    );
    const first = readCommentThread(life, read, CHANNEL);
    expect(first.news.map((one) => (one.by === 'commenter' ? one.comment.text : one.by))).toEqual(['first', 'second']);
    expect(first.life.read_to).toBe(T0 + 2 * MIN);
    const again = readCommentThread(first.life, read, CHANNEL);
    expect(again.news).toEqual([]);
    expect(again.life).toBe(first.life);
  });

  it('tells a comment posted in the same second as one it was told of, by its id', () => {
    const life = opened(T0);
    const one = readCommentThread(life, thread(comment('Ugx1', ANA, T0 + MIN)), CHANNEL);
    const both = thread(comment('Ugx1', ANA, T0 + MIN), comment('Ugx1.r1', BEN, T0 + MIN, 'same second'));
    const next = readCommentThread(one.life, both, CHANNEL);
    expect(next.news).toEqual([{ by: 'commenter', comment: comment('Ugx1.r1', BEN, T0 + MIN, 'same second') }]);
    expect([...next.life.read_edge].sort()).toEqual(['Ugx1', 'Ugx1.r1']);
  });

  it('tells the channel\'s own reply as the owner answering, but not one its automation posted', () => {
    const owner = { name: 'Ana\'s Bakery', channel_id: CHANNEL };
    const life = opened(T0);
    const told = readCommentThread(life, thread(comment('Ugx1', ANA, T0 + MIN), comment('Ugx1.r1', owner, T0 + 2 * MIN)), CHANNEL);
    expect(told.news).toEqual([
      { by: 'commenter', comment: comment('Ugx1', ANA, T0 + MIN) }, { by: 'owner', comment_id: 'Ugx1.r1', at: T0 + 2 * MIN },
    ]);
    // Its automation's reply went: the next read passes it silently, and its id is no longer kept.
    const posted = stepAiAutomationCase(told.life,
      { kind: 'reply_sent', at: T0 + 3 * MIN, by: 'automation', offers_fix: false, comment_id: 'Ugx1.r2' }).life as CommentCaseLife;
    expect(posted.posted).toEqual(['Ugx1.r2']);
    const later = readCommentThread(posted, thread(comment('Ugx1', ANA, T0 + MIN), comment('Ugx1.r1', owner, T0 + 2 * MIN),
      comment('Ugx1.r2', owner, T0 + 3 * MIN)), CHANNEL);
    expect(later.news).toEqual([]);
    expect(later.life.posted).toEqual([]);
    expect(later.life.read_to).toBe(T0 + 3 * MIN);
  });

  it('reads nothing of another thread', () => {
    const life = opened(T0);
    const other = readCommentThread(life, thread(comment('Ugx9', ANA, T0 + MIN)), CHANNEL);
    expect(other).toEqual({ life, news: [] });
  });
});

describe('D-410 slice 12g — a comment\'s case, step by step', () => {
  it('opens on a commenter\'s comment, is answered by a reply, opens again on the next, and closes after 30 quiet days', () => {
    let life = opened();
    const step = (event: AiAutomationCaseEvent) => {
      const stepped = stepAiAutomationCase(life, event);
      life = stepped.life as CommentCaseLife;
      return stepped;
    };
    expect(step(message(T0 + MIN))).toMatchObject({ effects: ['keep_going'], because: 'a new comment' });
    expect(life).toMatchObject({ state: 'open', quiet_since: T0 + MIN });
    expect(step({ kind: 'reply_sent', at: T0 + 2 * MIN, by: 'automation', offers_fix: false }))
      .toMatchObject({ effects: [], because: 'a reply went under the comment' });
    expect(life.state).toBe('answered');
    expect(step(message(T0 + 3 * MIN)).effects).toEqual(['keep_going']);
    expect(life.state).toBe('open');
    // The owner answered at YouTube: what waits is withdrawn, and the case is not taken over.
    expect(step({ kind: 'reply_sent', at: T0 + 4 * MIN, by: 'owner', offers_fix: false }))
      .toMatchObject({ effects: ['withdraw'], because: 'you answered under the comment' });
    expect(life).toMatchObject({ state: 'answered', handed_over: false });
    expect(aiAutomationCaseNextTimerAt(life)).toBe(T0 + 4 * MIN + COMMENT_TIMING.quiet_close_after_ms);
    expect(step({ kind: 'timer', at: T0 + 4 * MIN + 30 * DAY - 1 }).effects).toEqual([]);
    expect(step({ kind: 'timer', at: T0 + 4 * MIN + 30 * DAY })).toMatchObject({ effects: ['close'] });
    expect(life.closed).toBe(true);
    expect(step(message(T0 + 40 * DAY))).toMatchObject({ effects: ['keep_going'], because: 'someone commented again, and the case opened again' });
    expect(life).toMatchObject({ closed: false, reopened: 1, state: 'open' });
  });

  it('after a no it is the owner\'s; a case they hold only drafts; handed back, it works its newest comment', () => {
    const denied = stepAiAutomationCase(opened(), { kind: 'no', at: T0, cause: 'denied' });
    expect(denied).toMatchObject({ life: { state: 'escalated', handed_over: true }, effects: ['hand_over'] });
    const held = denied.life as CommentCaseLife;
    expect(stepAiAutomationCase(held, message(T0 + MIN))).toMatchObject({
      effects: ['keep_going'], because: 'a new comment in a case you hold: the AI only drafts',
    });
    expect(aiAutomationCaseNextTimerAt(held)).toBeUndefined();
    const back = stepAiAutomationCase({ ...held, quiet_since: T0 }, { kind: 'hand_back', at: T0 + DAY });
    expect(back).toMatchObject({ life: { state: 'open', handed_over: false, quiet_since: T0 + DAY }, effects: ['work_newest'] });
    expect(stepAiAutomationCase(opened(), { kind: 'take_over', at: T0 })).toMatchObject({
      life: { handed_over: true, taken_over: true }, effects: ['withdraw'],
    });
  });

  it('keeps the ids of the replies its automation posted, the newest 20, and reads no other playbook\'s events', () => {
    let life = opened();
    for (let n = 0; n < COMMENT_POSTED_KEPT + 3; n += 1) {
      life = stepAiAutomationCase(life, { kind: 'reply_sent', at: T0 + n, by: 'automation', offers_fix: false, comment_id: `Ugx1.p${String(n)}` })
        .life as CommentCaseLife;
    }
    expect(life.posted).toHaveLength(COMMENT_POSTED_KEPT);
    expect(life.posted[COMMENT_POSTED_KEPT - 1]).toBe(`Ugx1.p${String(COMMENT_POSTED_KEPT + 2)}`);
    // The owner's reply keeps no id: it is not one its automation posted.
    expect(stepAiAutomationCase(opened(), { kind: 'reply_sent', at: T0, by: 'owner', offers_fix: false, comment_id: 'Ugx1.o' })
      .life).toMatchObject({ posted: [] });
    for (const event of [
      { kind: 'invoice', at: T0, fact: 'settled' }, { kind: 'tenant_request_done', at: T0 }, { kind: 'lead_made', at: T0, run_id: 'r', id: 'i' },
    ] as AiAutomationCaseEvent[]) {
      expect(stepAiAutomationCase(opened(), event)).toMatchObject({ life: opened(), effects: [] });
    }
  });

  it('is its thread\'s: nothing moves into or out of it', () => {
    expect(switchAiAutomationCasePlaybook(opened(), 'support', T0)).toBeNull();
    const support = parseAiAutomationCaseLife(undefined);
    expect(switchAiAutomationCasePlaybook(support, 'comment', T0)).toBeNull();
    expect(switchAiAutomationCasePlaybook(support, 'sales', T0)).not.toBeNull();
  });

  it('reads back as it was kept, and a broken one reads as none', () => {
    const life = stepAiAutomationCase(readCommentThread(opened(), thread(comment('Ugx1', ANA, T0 + MIN)), CHANNEL).life,
      message(T0 + MIN)).life;
    expect(parseAiAutomationCaseLife(JSON.parse(JSON.stringify(life)))).toEqual(life);
    for (const broken of [{ thread_id: 'Ugx 1' }, { author: { name: '' } }, { read_edge: ['no spaces please'] }, { state: 'resolved' }]) {
      expect(parseAiAutomationCaseLife({ ...life, ...broken })).toMatchObject({ playbook: 'support' });
    }
    expect(newCommentCaseLife('ana channel', { thread_id: 'Ugx1' }, ANA, T0)).toBeUndefined();
    expect(newCommentCaseLife('ana-channel', { thread_id: 'Ugx1' }, { name: '' }, T0)).toBeUndefined();
  });
});

describe('D-410 slice 12g, its second part — the notice a comment\'s case sends when it becomes Critical', () => {
  it('quotes the comment on one line, its first 280 characters, and says why', () => {
    expect(aiAutomationCommentNotice({ text: 'I know\n\nwhere   you are.', unrated: false })).toEqual({
      title: 'AI automation: a comment needs you',
      text: 'A comment under your video needs you: “I know where you are.” The automation rated it Critical.',
    });
    const long = aiAutomationCommentNotice({ text: 'x'.repeat(400), unrated: true }).text;
    expect(long).toBe(`A comment under your video needs you: “${'x'.repeat(AI_AUTOMATION_COMMENT_NOTICE_QUOTE - 1)}…” It could not be`
      + ' rated, so it is Critical.');
  });

  it('names the video it stands under, once its title was read', () => {
    expect(aiAutomationCommentNotice({ text: 'I know where you are.', unrated: false, video_title: 'Sourdough at home' }).text)
      .toBe('A comment under your video “Sourdough at home” needs you: “I know where you are.” The automation rated it Critical.');
  });
});

// 2026-12-24 — "How long does it stay in the oven?", which the notes do not say, got no reply and no word to the owner.
describe('a comment its automation left without a reply', () => {
  it('is told to the owner: which one, that it is theirs to answer, and where it says why', () => {
    expect(aiAutomationCommentOpenNotice({ text: 'How long does it\nstay in the oven?', video_title: 'Lemon drizzle cake' })).toEqual({
      title: 'AI automation: a comment has no reply',
      text: 'A comment under your video “Lemon drizzle cake” has no reply: “How long does it stay in the oven?” The automation wrote'
        + ' none, so it is yours to answer. Its chat says why.',
    });
    expect(aiAutomationCommentOpenNotice({ text: 'Open on Sunday?' }).text).toMatch(/^A comment under your video has no reply: “Open on Sunday\?” /u);
    expect(aiAutomationCommentOpenNotice({ text: 'Open on Sunday?', discord: true })).toMatchObject({
      title: 'AI automation: a Discord message has no reply',
      text: expect.stringMatching(/^A Discord message has no reply: “Open on Sunday\?” /u),
    });
  });

  it('names no chat when Recued could not start work on it', () => {
    expect(aiAutomationCommentOpenNotice({ text: 'Open on Sunday?', not_started: true }).text)
      .toBe('A comment under your video has no reply: “Open on Sunday?” Recued could not start work on it, so it is yours to answer.');
  });

  it('has a Chat named by the video, in the owner’s own words, or by what it is', () => {
    expect(aiAutomationCommentChatTitle({ video_title: 'Lemon drizzle cake' })).toBe('A comment under “Lemon drizzle cake”');
    expect(aiAutomationCommentChatTitle({})).toBe('A comment under your video');
    expect(aiAutomationCommentChatTitle({ discord: {} })).toBe('A message on Discord');
  });
});
