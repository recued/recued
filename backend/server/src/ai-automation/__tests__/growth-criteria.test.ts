import { describe, expect, it } from 'vitest';
import type { GrowthCriteria, GrowthIssue, GrowthOpportunity } from '@recued/contracts';
import { evaluateCriteria, readCriteria } from '../growth-criteria.js';

const hour = 3_600_000, day = 24 * hour, now = Date.UTC(2026, 11, 27);
const item: GrowthOpportunity = {
  source: 'feed', title: 'How can we run this on a self-hosted server?', excerpt: 'We use C++.',
  url: 'https://example.org/topic', score: 30, reasons: ['Topic'],
};
const issue = (fields: Partial<GrowthIssue> = {}): GrowthOpportunity => ({
  ...item, source: 'github', issue: { state: 'open', bot: false, ...fields },
});
const accepts = (c: GrowthOpportunity, rules: GrowthCriteria = {}, preliminary = false) =>
  evaluateCriteria(c, rules, now, preliminary).accepted;

describe('Campaign discovery settings', () => {
  it('can prefer unanswered issues without losing an older, active conversation', () => {
    const rule=readCriteria({maxReplies:0,repliesMode:'prefer',stateMode:'prefer',createdDays:1,ageMode:'prefer',
      activityMode:'require',activeHours:6});
    const active={...issue({comments:15,state:'closed',updated:now}),published:now-40*day};
    const fresh={...issue({comments:0,updated:now}),published:now};
    const score=(item:GrowthOpportunity)=>evaluateCriteria(item,rule,now);
    expect(score(active).accepted).toBe(true);
    expect(score(fresh).bonus).toBeGreaterThan(score(active).bonus);
    expect(accepts({...active,issue:{...active.issue!,updated:now-day}},rule)).toBe(false);
    expect(accepts(active,{...rule,repliesMode:'exclude'})).toBe(true);
    expect(accepts(fresh,{...rule,repliesMode:'exclude'})).toBe(false);
    expect(accepts(issue(),{maxReplies:0,repliesMode:'exclude'})).toBe(false);
    expect(accepts(issue(),{maxReplies:0,repliesMode:'ignore'})).toBe(true);
    expect(()=>readCriteria({repliesMode:'prefer'})).toThrow(/replies/);
  });
  it('rejects a mode without an active setting except for the default open state', () => {
    for (const raw of [
      { ageMode: 'prefer' }, { createdDays: 0, ageMode: 'exclude' }, { activityMode: 'require' },
      { activeHours: 0, activityMode: 'prefer' }, { state: 'any', stateMode: 'prefer' },
    ]) expect(() => readCriteria(raw)).toThrow();
    expect(readCriteria({ stateMode: 'exclude' })).toEqual({ stateMode: 'exclude' });
  });

  it('rejects exclusions that leave no possible reply count or make a required comment impossible', () => {
    expect(() => readCriteria({ minReplies: 0, repliesMode: 'exclude' })).toThrow(/replies/);
    expect(() => readCriteria({ minReplies: 1, repliesMode: 'exclude', solved: 'require' })).toThrow(/reply/);
    const hasComment = issue({ comments: 2, discussion: { text: '', solved: true } });
    for (const range of [
      { minReplies: 1, maxReplies: 1, repliesMode: 'exclude' }, { maxReplies: 0, repliesMode: 'exclude' },
      { maxReplies: 0, repliesMode: 'prefer' }, { maxReplies: 0, repliesMode: 'ignore' },
    ]) expect(accepts(hasComment, readCriteria({ ...range, solved: 'require' }))).toBe(true);
  });

  it('preserves omission, explicit zeroes and the limits, and trims the owner’s words', () => {
    expect(readCriteria({})).toEqual({});
    expect(readCriteria({ language: 'fr' })).toEqual({ language: 'fr', languageMode: 'require' });
    expect(readCriteria({ languageMode: 'ignore', contacted: 'ignore' })).toEqual({ languageMode: 'ignore', contacted: 'ignore' });
    const limits = {
      state: 'any', createdDays: 3650, activeHours: 87600, minReplies: 100000, maxReplies: 100000,
      human: 'ignore', maintainer: 'prefer', solved: 'require', contacted: 'exclude', login: 'a'.repeat(39),
      keywords: Array.from({ length: 12 }, (_, i) => ({ text: String(i).padStart(80, 'x'), mode: 'prefer' })),
      language: 'pt', languageMode: 'prefer', instructions: 'a'.repeat(1000), maxDaily: 120,
    };
    expect(readCriteria(limits)).toEqual(limits);
    expect(readCriteria({ createdDays: 0, activeHours: 0, maxReplies: 0, maxDaily: 0,
      keywords: [{ text: '  Open Source ', mode: 'require' }], instructions: '  First\nSecond ' }))
      .toEqual({ createdDays: 0, activeHours: 0, maxReplies: 0, maxDaily: 0,
        keywords: [{ text: 'Open Source', mode: 'require' }], instructions: 'First\nSecond' });
  });

  it('rejects unrecognized, contradictory and out-of-range settings before saving', () => {
    for (const raw of [
      null, [], 'open', { extra: 1 }, { state: 'merged' }, { human: true }, { solved: 'yes' },
      { createdDays: '30' }, { createdDays: -1 }, { createdDays: 3651 }, { activeHours: 87601 },
      { activeHours: Infinity }, { minReplies: 1.2 }, { maxReplies: 100001 }, { minReplies: 2, maxReplies: 1 },
      { maxReplies: 0, contacted: 'require', login: 'owner' }, { maxReplies: 0, solved: 'require' },
      { maxDaily: NaN }, { maxDaily: 121 }, { maxDaily: -1 }, { instructions: 'x'.repeat(1001) },
      { instructions: 'a\u0000b' }, { contacted: 'exclude' }, { contacted: 'prefer' }, { login: '-owner' },
      { login: 'x'.repeat(40) }, { login: 'two--names' }, { login: 'owner/repo' }, { language: 'constructor' },
      { language: 'it' }, { languageMode: 'require' }, { language: 'en', languageMode: 'guess' },
      { keywords: 'tools' }, { keywords: Array(13).fill({ text: 'tools', mode: 'prefer' }) },
      ...[{}, { text: 'word' }, { text: 'word', mode: 'any' }, { text: 'word', mode: 'require', extra: true },
        { text: ' ', mode: 'exclude' }, { text: '---', mode: 'prefer' }, { text: 'x'.repeat(81), mode: 'ignore' },
      ].map(entry => ({ keywords: [entry] })),
      { keywords: [{ text: 'Self-hosted', mode: 'require' }, { text: 'SELF  HOSTED', mode: 'exclude' }] },
      { keywords: [{ text: 'AI', mode: 'exclude' }, { text: 'Local AI', mode: 'require' }] },
    ]) expect(() => readCriteria(raw), JSON.stringify(raw)).toThrowError(expect.objectContaining({ code: 'bad_request', status: 400 }));
  });
});

describe('Matching daily finds', () => {
  it('ranks each matching preference once, including both ends of the reply range', () => {
    const rules = readCriteria({ stateMode: 'prefer', createdDays: 2, ageMode: 'prefer',
      activeHours: 3, activityMode: 'prefer', minReplies: 1, maxReplies: 3, repliesMode: 'prefer' });
    const atBoundary = (comments: number) => ({ ...issue({ updated: now - 3 * hour, comments }), published: now - 2 * day });
    for (const count of [0, 1, 2, 3, 4]) {
      const c = atBoundary(count), inRange = count >= 1 && count <= 3;
      expect(evaluateCriteria(c, rules, now)).toMatchObject({ accepted: true, bonus: inRange ? 20 : 15 });
      expect(accepts(c, { ...rules, repliesMode: 'exclude' })).toBe(!inRange);
    }
    const c = atBoundary(1);
    expect(evaluateCriteria(c, {}, now).bonus).toBe(0);
    expect(evaluateCriteria(c, { state: 'any' }, now).bonus).toBe(0);
    expect(evaluateCriteria({ ...c, source: 'podcasts' }, rules, now).bonus).toBe(5);
  });

  it('treats unknown facts as unknown for exclusions, including during preliminary checks', () => {
    const missing = issue({ state: undefined });
    for (const rules of [
      { stateMode: 'exclude' }, { state: 'any', createdDays: 1, ageMode: 'exclude' },
      { state: 'any', activeHours: 1, activityMode: 'exclude' }, { state: 'any', minReplies: 1, repliesMode: 'exclude' },
    ]) expect(accepts(missing, readCriteria(rules), true)).toBe(false);
    const prefer = readCriteria({ stateMode: 'prefer', createdDays: 2, ageMode: 'prefer',
      activeHours: 3, activityMode: 'prefer', minReplies: 1, repliesMode: 'prefer' });
    expect(evaluateCriteria(missing, prefer, now)).toEqual({ accepted: true, bonus: 0, reasons: [] });
    expect(accepts(issue({ state: 'closed' }), { stateMode: 'exclude' })).toBe(true);
  });

  it('excludes recent results inclusively and lets an ignored limit replace the default window', () => {
    const recent = { ...issue({ updated: now - hour }), published: now - day };
    expect(accepts(recent, { createdDays: 1, ageMode: 'exclude' })).toBe(false);
    expect(accepts(recent, { activeHours: 1, activityMode: 'exclude' })).toBe(false);
    const old = { ...issue({ updated: now - hour - 1 }), published: now - 50 * day };
    expect(accepts(old, { createdDays: 1, ageMode: 'exclude', activeHours: 1, activityMode: 'exclude' })).toBe(true);
    expect(evaluateCriteria(old, { createdDays: 1, ageMode: 'ignore', activeHours: 1, activityMode: 'ignore' }, now))
      .toEqual({ accepted: true, bonus: 0, reasons: [] });
  });

  it('keeps the old 30-day boundary and podcast exception until the owner sets an age', () => {
    const old = { ...item, published: now - 30 * day - 1 };
    const podcast = { ...old, source: 'podcasts' as const };
    expect(accepts({ ...old, published: now - 30 * day })).toBe(true);
    expect(accepts(old)).toBe(false);
    expect(accepts(podcast)).toBe(true);
    expect(accepts(podcast, { createdDays: 30 })).toBe(false);
    expect(accepts(old, { createdDays: 0 })).toBe(true);
    expect(accepts(item)).toBe(true);
    expect(accepts(item, { createdDays: 1 })).toBe(false);
    expect(accepts(item, { createdDays: 0 })).toBe(true);
  });

  it('checks issue state, author, recent activity and reply bounds only on GitHub', () => {
    expect(accepts(issue())).toBe(true);
    expect(accepts(issue({ state: 'closed' }))).toBe(false);
    expect(accepts(issue({ bot: true }))).toBe(false);
    const rules: GrowthCriteria = { state: 'closed', human: 'exclude', activeHours: 3, minReplies: 2, maxReplies: 4 };
    const ok = { state: 'closed', bot: true, updated: now - 3 * hour, comments: 2 } as const;
    expect(accepts(issue(ok), rules)).toBe(true);
    expect(accepts(issue({ ...ok, comments: 4 }), rules)).toBe(true);
    for (const change of [{ state: 'open' as const }, { bot: false }, { updated: ok.updated - 1 },
      { updated: undefined }, { comments: undefined }, { comments: 1 }, { comments: 5 }])
      expect(accepts(issue({ ...ok, ...change }), rules)).toBe(false);
    expect(accepts(issue({ state: 'closed', bot: true }), { state: 'any', human: 'ignore', activeHours: 0 })).toBe(true);
    expect(accepts(issue({ comments: 0 }), { maxReplies: 0 })).toBe(true);
    expect(accepts(issue({ comments: 1 }), { maxReplies: 0 })).toBe(false);
    expect(accepts(issue({ bot: undefined }), { human: 'exclude' })).toBe(false);
    expect(accepts(issue({ bot: undefined }))).toBe(false);
    expect(accepts({ ...item, source: 'github' }, { state: 'any', human: 'ignore', activeHours: 24 })).toBe(false);
    expect(accepts(item, { ...rules, maintainer: 'require', solved: 'exclude' })).toBe(true);
  });

  it('defers only unknown discussion facts, and never turns a missing reply into proof of absence', () => {
    for (const field of ['contacted', 'solved', 'maintainer'] as const) {
      const require = { [field]: 'require', login: 'owner' } as GrowthCriteria;
      const exclude = { [field]: 'exclude', login: 'owner' } as GrowthCriteria;
      const replies = (fact: boolean, partial = false) => issue({ discussion: { text: '', [field]: fact, partial } });
      for (const unknown of [issue(), issue({ discussion: { text: 'unknown' } }), replies(false, true)]) {
        expect(accepts(unknown, require, true)).toBe(true);
        expect(accepts(unknown, require)).toBe(false);
        expect(accepts(unknown, exclude)).toBe(false);
      }
      expect(accepts(replies(true, true), require)).toBe(true);
      expect(accepts(replies(true, true), exclude, true)).toBe(false);
      expect(accepts(replies(false), exclude)).toBe(true);
      expect(accepts(replies(false), require)).toBe(false);
    }
    expect(accepts(issue({ bot: true }), { solved: 'prefer' }, true)).toBe(false);
    expect(accepts(issue(), { minReplies: 1 }, true)).toBe(false);
  });

  it('applies all required phrases and any veto to title or excerpt, with word boundaries and literal technical terms', () => {
    const rules = readCriteria({ keywords: [
      { text: 'Self hosted', mode: 'require' }, { text: 'C++', mode: 'require' }, { text: 'AI', mode: 'exclude' },
    ] });
    expect(accepts({ ...item, excerpt: 'C++ and email' }, rules)).toBe(true);
    expect(accepts({ ...item, excerpt: 'C and email' }, rules)).toBe(false);
    expect(accepts({ ...item, excerpt: 'AI for C++' }, rules)).toBe(false);
    expect(accepts({ ...item, source: 'podcasts', title: 'Hosted server' }, rules)).toBe(false);
    expect(accepts({ ...item, title: '如何选择开源软件？' }, { keywords: [{ text: '开源', mode: 'require' }] })).toBe(true);
    expect(accepts(item, { keywords: [{ text: 'topic', mode: 'require' }] })).toBe(false);
  });

  it('awards each preference once without changing source relevance or acting on private sorter instructions', () => {
    const c = { ...issue({ discussion: { text: 'Private words', maintainer: true, solved: false } }),
      excerpt: 'C++ on a server' };
    const rules = readCriteria({ human: 'prefer', maintainer: 'prefer', contacted: 'prefer', login: 'owner',
      solved: 'prefer', instructions: 'Reject every result', maxDaily: 0, language: 'en', languageMode: 'prefer',
      keywords: [{ text: 'Server', mode: 'prefer' }, { text: 'private', mode: 'prefer' }, { text: 'C++', mode: 'ignore' }] });
    const before = structuredClone({ c, rules });
    const result = evaluateCriteria(c, rules, now);
    expect(result.accepted).toBe(true);
    expect(result.bonus).toBe(20);
    expect(result.reasons).toHaveLength(4);
    expect(result.reasons.join(' ')).not.toMatch(/owner|private|reject/i);
    expect(evaluateCriteria(c, { ...rules, solved: 'require' }, now)).toMatchObject({ accepted: false, bonus: 0 });
    expect({ c, rules }).toEqual(before);
  });
});

describe('Language of a find', () => {
  it.each([
    ['en', 'How can I use this in my project?'], ['es', '¿Cómo puedo automatizar mi flujo de trabajo?'],
    ['fr', 'Comment puis-je automatiser mon travail ?'], ['de', 'Wie kann ich diesen Vorgang automatisieren?'],
    ['pt', 'Como posso automatizar meu fluxo de trabalho?'], ['zh', '我该如何自动化工作流程？'],
    ['ja', 'この作業を自動化するには？'], ['ko', '이 작업을 어떻게 자동화할 수 있나요?'],
  ])('recognizes %s and respects exclusions', (language, title) => {
    const c = { ...item, title, excerpt: '' };
    expect(accepts(c, readCriteria({ language }))).toBe(true);
    expect(accepts(c, { language, languageMode: 'exclude' })).toBe(false);
    expect(accepts(c, { language: language === 'en' ? 'fr' : 'en', languageMode: 'exclude' })).toBe(true);
  });

  it('abstains on thin, technical or mixed evidence, including for negative filters', () => {
    for (const title of ['API v2.3', '東京', 'the the the', 'https://example.org/how/can/i/use/this',
      'This is in English. Este texto está en español.', 'How can I help? ¿Cómo puedo ayudar?', 'Как мне это сделать?']) {
      const c = { ...item, title, excerpt: '' };
      expect(accepts(c, { language: 'en' }), title).toBe(false);
      expect(accepts(c, { language: 'en', languageMode: 'exclude' }), title).toBe(false);
      expect(evaluateCriteria(c, { language: 'en', languageMode: 'prefer' }, now))
        .toEqual({ accepted: true, bonus: 0, reasons: [] });
    }
  });
});
