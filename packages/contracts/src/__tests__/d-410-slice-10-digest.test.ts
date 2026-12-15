/** D-410 slice 10 — the digest (§8, §11 Q3; ruling 27): where it goes, the owner's choice of daily, weekly or off, daily
 *  by default; and its words, a line per automation with anything to say, in a section of "Your day" or "Your week". */
import { describe, expect, it } from 'vitest';
import {
  AI_AUTOMATION_DAY_MESSAGE_PARTS, AI_AUTOMATION_DIGEST_CHOICES, AI_AUTOMATION_DIGEST_DEFAULT, AI_AUTOMATION_DIGEST_SPAN_MS,
  aiAutomationDayMessageBringsWords, aiAutomationDigestLines, aiAutomationDigestSaid, isAiAutomationDigestChoice,
  AI_AUTOMATION_REACH_REFUSALS, OP_TERM_REFUSAL_CAUSES, isAiAutomationDigestRefusalCause,
  OWNER_SETTINGS_WORDS, ownerSettingsSaid,
  AI_AUTOMATION_LOG_COUNTED_KINDS, AI_AUTOMATION_LOG_MENTION, aiAutomationDigestMentions, aiAutomationLogCountedFrom,
  aiAutomationLogMentionId, isAiAutomationLogCounted, parseAiAutomationLogMentionId,
  type AiAutomationDigestCounts, type AiAutomationDigestEntry, type OwnerSettingsCount,
} from '../index.js';

const NONE: AiAutomationDigestCounts = {
  on_its_own: {}, resolved: 0, resolved_unconfirmed: 0, escalated: 0, leads: 0, no_answer: 0, follow_up_unsent: 0,
  errands_paid: 0, errands_kept: 0, errands_cancelled: 0,
  repairs_reported: 0, repairs_contractor_asked: 0, repairs_done: 0, rent_reminded: 0, refused: 0, nothing_to_answer: 0,
};

describe('D-410 slice 10 — where the digest goes (§11 Q3)', () => {
  it('daily, weekly or off; daily by default', () => {
    expect(AI_AUTOMATION_DIGEST_CHOICES).toEqual(['daily', 'weekly', 'off']);
    expect(AI_AUTOMATION_DIGEST_DEFAULT).toBe('daily');
    for (const choice of AI_AUTOMATION_DIGEST_CHOICES) expect(isAiAutomationDigestChoice(choice)).toBe(true);
    for (const other of ['digest', 'Daily', 'monthly', '', 1, null, undefined, {}]) expect(isAiAutomationDigestChoice(other)).toBe(false);
  });

  it('counts the 24 hours before its message, or the 7 days', () => {
    expect(AI_AUTOMATION_DIGEST_SPAN_MS).toEqual({ day: 86_400_000, week: 604_800_000 });
  });

  it('"Your day" says it brings it, when it goes daily', () => {
    expect(AI_AUTOMATION_DAY_MESSAGE_PARTS).toContain('automations');
    expect(aiAutomationDayMessageBringsWords('your_day', { on: false, reaches: true, time: '07:30', brings: ['agenda', 'automations'] }))
      .toBe('Turning on Your day sends it at 07:30 each day it has something to list: the Agenda, what your AI automations '
        + 'did and what waits for it.');
  });
});

describe('D-410 slice 10 — the digest\'s words (§8)', () => {
  it('what it did on its own, by column, its cases\' ends, the emails with nothing to answer, and what its grid refused', () => {
    expect(aiAutomationDigestSaid({
      on_its_own: { 2: 1, 3: 2, 4: 12, 5: 1 }, resolved: 9, resolved_unconfirmed: 2, escalated: 1, leads: 3, refused: 2,
      no_answer: 0, follow_up_unsent: 0, errands_paid: 0, errands_kept: 0, errands_cancelled: 0,
      repairs_reported: 0, repairs_contractor_asked: 0, repairs_done: 0, rent_reminded: 0, nothing_to_answer: 4,
    })).toEqual([
      'On its own, it created inside Recued once, changed records 2 times, sent outside 12 times and paid or deleted once.',
      '9 cases resolved, 2 of them without the customer\'s confirmation; 1 case handed to you; 3 new leads.',
      '4 emails had nothing to answer.',
      'It refused 2 calls its grid does not allow.',
    ]);
  });

  it('each said only when there is some, in the singular for one', () => {
    expect(aiAutomationDigestSaid(NONE)).toEqual([]);
    expect(aiAutomationDigestSaid({ ...NONE, on_its_own: { 4: 1 } })).toEqual(['On its own, it sent outside once.']);
    expect(aiAutomationDigestSaid({ ...NONE, on_its_own: { 3: 0, 4: 2 } })).toEqual(['On its own, it sent outside 2 times.']);
    expect(aiAutomationDigestSaid({ ...NONE, resolved: 1 })).toEqual(['1 case resolved.']);
    expect(aiAutomationDigestSaid({ ...NONE, resolved: 1, resolved_unconfirmed: 1 }))
      .toEqual(['1 case resolved, 1 of it without the customer\'s confirmation.']);
    expect(aiAutomationDigestSaid({ ...NONE, escalated: 2 })).toEqual(['2 cases handed to you.']);
    expect(aiAutomationDigestSaid({ ...NONE, leads: 1 })).toEqual(['1 new lead.']);
    expect(aiAutomationDigestSaid({ ...NONE, nothing_to_answer: 1 })).toEqual(['1 email had nothing to answer.']);
    expect(aiAutomationDigestSaid({ ...NONE, refused: 1 })).toEqual(['It refused 1 call its grid does not allow.']);
  });

  it('a draft is not counted, and never more cases without a confirmation than resolved', () => {
    expect(aiAutomationDigestSaid({ ...NONE, on_its_own: { 1: 5 } as AiAutomationDigestCounts['on_its_own'] })).toEqual([]);
    expect(aiAutomationDigestSaid({ ...NONE, resolved: 2, resolved_unconfirmed: 5 }))
      .toEqual(['2 cases resolved, 2 of them without the customer\'s confirmation.']);
    expect(aiAutomationDigestSaid({ ...NONE, resolved_unconfirmed: 1 })).toEqual([]);
  });

  it('its section: the heading for its span, then a line for each automation with anything to say, by name', () => {
    expect(aiAutomationDigestLines('day', [
      { name: 'Front desk', counts: { ...NONE, on_its_own: { 4: 3 }, resolved: 2 } },
      { name: 'Quiet one', counts: NONE },
      { name: 'Sales desk', counts: 'unreadable' },
      { name: 'Leads', counts: { ...NONE, leads: 1 } },
    ])).toEqual([
      'Your AI automations, the last 24 hours',
      'Front desk: On its own, it sent outside 3 times. 2 cases resolved.',
      'Sales desk: Recued could not read what it did.',
      'Leads: 1 new lead.',
    ]);
    expect(aiAutomationDigestLines('week', [{ name: 'Front desk', counts: { ...NONE, refused: 1 } }]))
      .toEqual(['Your AI automations, the last 7 days', 'Front desk: It refused 1 call its grid does not allow.']);
  });

  it('nothing at all when none has anything to say, or there is none', () => {
    expect(aiAutomationDigestLines('day', [{ name: 'Front desk', counts: NONE }, { name: 'Sales desk', counts: NONE }])).toEqual([]);
    expect(aiAutomationDigestLines('week', [])).toEqual([]);
  });
});

describe('D-410 slice 10 — the digest\'s refusals by cause, and its calls on the owner\'s word by op (§8; §3.4, 10)', () => {
  it('one cause: how many of its calls Recued refused, and why, never naming the record', () => {
    expect(aiAutomationDigestSaid({ ...NONE, checks_refused: { not_its_counterparty: 1 } }))
      .toEqual(['Recued refused one of its calls because it was for someone its record does not name.']);
    expect(aiAutomationDigestSaid({ ...NONE, checks_refused: { more_than_due: 2 } }))
      .toEqual(['Recued refused 2 of its calls because the amount was more than its record still has due.']);
  });

  it('several causes: the total, then each, most first, in the causes\' own order where two are even', () => {
    expect(aiAutomationDigestSaid({ ...NONE, checks_refused: { owner_check: 1, not_in_reach: 2, more_than_due: 1 } }))
      .toEqual(['Recued refused 4 of its calls: 2 because it asked to read what you have not let it read; 1 because the amount '
        + 'was more than its record still has due; 1 because a check of yours did not vouch for it.']);
  });

  it('every cause has its words, and only a cause is one', () => {
    const causes = [
      'record_unreadable', 'record_missing', 'already_done', 'under_way', 'condition', 'not_its_counterparty', 'currency_differs',
      'amount_unreadable', 'more_than_due', 'not_the_amount', 'not_the_cases', 'owner_check', 'not_free',
      // D-410 slice 12a — the stop list.
      'stop_list',
      'not_in_reach', 'not_a_sender_lookup', 'sender_not_checked',
    ] as const;
    for (const cause of [...OP_TERM_REFUSAL_CAUSES, ...Object.keys(AI_AUTOMATION_REACH_REFUSALS)]) {
      expect(causes).toContain(cause);
      expect(isAiAutomationDigestRefusalCause(cause)).toBe(true);
      const [said] = aiAutomationDigestSaid({ ...NONE, checks_refused: { [cause]: 1 } });
      expect(said).toMatch(/^Recued refused one of its calls because [^.]+\.$/u);
    }
    expect(causes).toHaveLength(OP_TERM_REFUSAL_CAUSES.length + Object.keys(AI_AUTOMATION_REACH_REFUSALS).length);
    for (const other of ['refused', 'paused', 'toString', 'constructor', '', 1, null, undefined]) {
      expect(isAiAutomationDigestRefusalCause(other)).toBe(false);
    }
  });

  it('what ran on the owner\'s word, by op as it is listed, once or how many times', () => {
    expect(aiAutomationDigestSaid({ ...NONE, on_owner_word: [{ op: 'Create a refund', count: 2 }, { op: 'Send an invoice', count: 1 }] }))
      .toEqual(['It ran on your word, with no proof behind it: Create a refund (2 times); Send an invoice (once).']);
  });

  it('none, a count that is no count, or nothing listed says nothing', () => {
    expect(aiAutomationDigestSaid({ ...NONE, checks_refused: { owner_check: 0, not_free: -1, condition: 1.5 }, on_owner_word: [] })).toEqual([]);
    expect(aiAutomationDigestSaid({ ...NONE, on_owner_word: [{ op: 'Create a refund', count: 0 }] })).toEqual([]);
  });

  it('after what its grid refused; an automation with only these has its line', () => {
    expect(aiAutomationDigestLines('day', [{ name: 'Front desk', counts: {
      ...NONE, refused: 1, checks_refused: { not_the_cases: 1 }, on_owner_word: [{ op: 'Create a refund', count: 1 }],
    } }, { name: 'Sales', counts: { ...NONE, checks_refused: { not_free: 3 } } }])).toEqual([
      'Your AI automations, the last 24 hours',
      'Front desk: It refused 1 call its grid does not allow. Recued refused one of its calls because its record was not the '
        + 'sender\'s. It ran on your word, with no proof behind it: Create a refund (once).',
      'Sales: Recued refused 3 of its calls because the time it asked for was not free.',
    ]);
  });
});

describe('D-410 slice 10, the digest\'s third step, its second part — how many of the owner\'s own settings stand apart '
  + 'from Recued\'s proposals (§8)', () => {
  const ALL_AS_PROPOSED: OwnerSettingsCount = { ranked_below: 0, lifted: 0, checks_off: 0, checks_in_place: 0, checks_added: 0 };

  it('each part said alone, one as a word and more as a number', () => {
    const said = (part: Partial<OwnerSettingsCount>) => ownerSettingsSaid({ ...ALL_AS_PROPOSED, ...part });
    expect(said({ ranked_below: 1 })).toBe('You have set one action below Recued\'s proposal.');
    expect(said({ ranked_below: 3 })).toBe('You have set 3 actions below Recued\'s proposal.');
    expect(said({ lifted: 1 })).toBe('You have lifted one action so it may run without asking.');
    expect(said({ lifted: 2 })).toBe('You have lifted 2 actions so they may run without asking.');
    expect(said({ checks_off: 1 })).toBe('You have turned off one of Recued\'s checks.');
    expect(said({ checks_off: 4 })).toBe('You have turned off 4 of Recued\'s checks.');
    expect(said({ checks_in_place: 1 })).toBe('You have put a check of yours in place of one of Recued\'s.');
    expect(said({ checks_in_place: 2 })).toBe('You have put checks of yours in place of 2 of Recued\'s.');
    expect(said({ checks_added: 1 })).toBe('You have added one check of your own.');
    expect(said({ checks_added: 5 })).toBe('You have added 5 checks of your own.');
  });

  it('every part in one sentence, in its order; two joined by "and"', () => {
    expect(ownerSettingsSaid({ ranked_below: 1, lifted: 2, checks_off: 1, checks_in_place: 1, checks_added: 3 })).toBe(
      'You have set one action below Recued\'s proposal, lifted 2 actions so they may run without asking, turned off one '
        + 'of Recued\'s checks, put a check of yours in place of one of Recued\'s and added 3 checks of your own.');
    expect(ownerSettingsSaid({ ...ALL_AS_PROPOSED, lifted: 1, checks_added: 2 }))
      .toBe('You have lifted one action so it may run without asking and added 2 checks of your own.');
  });

  it('nothing when every one is as Recued proposes; a count that is no count is none', () => {
    expect(ownerSettingsSaid(ALL_AS_PROPOSED)).toBeUndefined();
    expect(ownerSettingsSaid({ ranked_below: -1, lifted: 1.5, checks_off: Number.NaN, checks_in_place: Number.POSITIVE_INFINITY,
      checks_added: 'two' as unknown as number })).toBeUndefined();
  });

  it('a count that could not be read says so', () => {
    expect(OWNER_SETTINGS_WORDS.unreadable).toBe('Recued could not count the actions and checks you set apart from its proposals.');
  });
});

describe('D-410 slice 10, the digest\'s third step, its third part — its sentences link to the log, filtered to what they '
  + 'count (§8, §17.1)', () => {
  const AT = 1_800_000_000_000;
  const BUSY: AiAutomationDigestCounts = {
    on_its_own: { 2: 1, 4: 3 }, resolved: 2, resolved_unconfirmed: 1, escalated: 1, leads: 1, no_answer: 0, follow_up_unsent: 0,
    errands_paid: 0, errands_kept: 0, errands_cancelled: 0,
    repairs_reported: 0, repairs_contractor_asked: 0, repairs_done: 0, rent_reminded: 0, refused: 2, nothing_to_answer: 4,
    checks_refused: { more_than_due: 1 }, on_owner_word: [{ op: 'Create a refund', count: 1 }],
  };
  const link = (automation_id: string, kind: 'on_its_own' | 'refused', span: 'day' | 'week' = 'day') =>
    ({ collection: AI_AUTOMATION_LOG_MENTION, id: `${automation_id}.${kind}.${span}.${String(AT)}` });

  it('only what went on its own and what its grid refused link, each to its own automation\'s log; the rest are counted '
    + 'where no log in the app holds them', () => {
    expect(aiAutomationDigestMentions('day', AT, [{ automation_id: 'dsh_desk', name: 'Front desk', counts: BUSY }])).toEqual([
      { text: 'On its own, it created inside Recued once and sent outside 3 times', ref: link('dsh_desk', 'on_its_own') },
      { text: 'It refused 2 calls its grid does not allow', ref: link('dsh_desk', 'refused') },
    ]);
    expect(aiAutomationDigestMentions('week', AT, [{ automation_id: 'dsh_desk', name: 'Front desk', counts: { ...NONE, refused: 1 } }]))
      .toEqual([{ text: 'It refused 1 call its grid does not allow', ref: link('dsh_desk', 'refused', 'week') }]);
    expect(aiAutomationDigestMentions('day', AT, [{ automation_id: 'dsh_desk', name: 'Front desk', counts: {
      ...BUSY, on_its_own: {}, refused: 0 } }])).toEqual([]);
  });

  it('each is its sentence without its full stop, found in the section\'s text in order after the one before it, as the '
    + 'app finds them', () => {
    const entries: AiAutomationDigestEntry[] = [
      { automation_id: 'dsh_desk', name: 'Front desk', counts: BUSY },
      { automation_id: 'dsh_quiet', name: 'Quiet one', counts: NONE },
      { automation_id: 'dsh_sales', name: 'Sales desk', counts: { ...NONE, on_its_own: { 4: 3 }, refused: 1 } },
    ];
    const text = aiAutomationDigestLines('day', entries).join('\n');
    const mentions = aiAutomationDigestMentions('day', AT, entries);
    expect(mentions.map((mention) => mention.ref.id.split('.')[0])).toEqual(['dsh_desk', 'dsh_desk', 'dsh_sales', 'dsh_sales']);
    let from = 0;
    for (const mention of mentions) {
      const found = text.indexOf(mention.text, from);
      expect(found).toBeGreaterThanOrEqual(from);
      // Its full stop follows it in the text, so the link is the sentence's words.
      expect(text[found + mention.text.length]).toBe('.');
      from = found + mention.text.length;
    }
    // Two automations whose sentences say the same: the second links where its own line says it.
    const twins = aiAutomationDigestMentions('day', AT, [entries[2]!, { ...entries[2]!, automation_id: 'dsh_twin', name: 'Twin' }]);
    const twinText = aiAutomationDigestLines('day', [entries[2]!, { ...entries[2]!, automation_id: 'dsh_twin', name: 'Twin' }]).join('\n');
    const first = twinText.indexOf(twins[0]!.text);
    const second = twinText.indexOf(twins[2]!.text, first + twins[0]!.text.length);
    expect(second).toBeGreaterThan(twinText.indexOf('Twin: '));
    expect(twins[2]!.ref.id.startsWith('dsh_twin.')).toBe(true);
  });

  it('an automation Recued could not read, one with no dish named, and one whose dish is no dish id link nowhere', () => {
    expect(aiAutomationDigestMentions('day', AT, [{ automation_id: 'dsh_desk', name: 'Front desk', counts: 'unreadable' }])).toEqual([]);
    expect(aiAutomationDigestMentions('day', AT, [{ name: 'Front desk', counts: BUSY }])).toEqual([]);
    for (const automation_id of ['', 'desk', 'dsh_', 'dsh_desk.x', 'dsh_desk/log', 'dsh_desk ', `dsh_${'a'.repeat(121)}`]) {
      expect(aiAutomationDigestMentions('day', AT, [{ automation_id, name: 'Front desk', counts: BUSY }])).toEqual([]);
    }
    // The rest still link.
    expect(aiAutomationDigestMentions('day', AT, [
      { name: 'Front desk', counts: BUSY }, { automation_id: 'dsh_sales', name: 'Sales desk', counts: { ...NONE, refused: 1 } },
    ]).map((mention) => mention.ref.id)).toEqual([`dsh_sales.refused.day.${String(AT)}`]);
  });

  it('its link\'s id is read back as it was written, and nothing else is read as one', () => {
    for (const kind of AI_AUTOMATION_LOG_COUNTED_KINDS) {
      for (const span of ['day', 'week'] as const) {
        for (const at of [0, AT, Number.MAX_SAFE_INTEGER]) {
          const id = aiAutomationLogMentionId('dsh_Desk-1_a', { kind, span, at });
          expect(parseAiAutomationLogMentionId(id)).toEqual({ automation_id: 'dsh_Desk-1_a', counted: { kind, span, at } });
        }
      }
    }
    for (const id of [
      '', 'dsh_desk', `dsh_desk.on_its_own.day`, `dsh_desk.on_its_own.day.${String(AT)}.x`, `desk.on_its_own.day.${String(AT)}`,
      `dsh_desk.resolved.day.${String(AT)}`, `dsh_desk.on_its_own.month.${String(AT)}`, 'dsh_desk.on_its_own.day.-1',
      'dsh_desk.on_its_own.day.1e12', 'dsh_desk.on_its_own.day.', 'dsh_desk.on_its_own.day. 1', 'dsh_desk.on_its_own.day.9007199254740992',
      'dsh_desk.on_its_own.day.12345678901234567', `dsh_desk.On_its_own.day.${String(AT)}`,
    ]) expect(parseAiAutomationLogMentionId(id)).toBeNull();
  });

  it('what a log is filtered to: one of the two kinds, a span, and when, a whole number of milliseconds; nothing more', () => {
    expect(AI_AUTOMATION_LOG_COUNTED_KINDS).toEqual(['on_its_own', 'refused']);
    expect(isAiAutomationLogCounted({ kind: 'refused', span: 'week', at: AT })).toBe(true);
    expect(isAiAutomationLogCounted({ kind: 'on_its_own', span: 'day', at: 0 })).toBe(true);
    for (const value of [
      null, undefined, 'refused', [], [{ kind: 'refused', span: 'day', at: AT }], {},
      { kind: 'refused', span: 'day' }, { kind: 'refused', at: AT }, { span: 'day', at: AT },
      { kind: 'resolved', span: 'day', at: AT }, { kind: 'refused', span: 'month', at: AT },
      { kind: 'refused', span: 'day', at: -1 }, { kind: 'refused', span: 'day', at: 1.5 }, { kind: 'refused', span: 'day', at: String(AT) },
      { kind: 'refused', span: 'day', at: Number.MAX_SAFE_INTEGER + 1 }, { kind: 'refused', span: 'day', at: Number.NaN },
      { kind: 'refused', span: 'day', at: AT, automation_id: 'dsh_desk' },
    ]) expect(isAiAutomationLogCounted(value)).toBe(false);
    // An address's parts.
    expect(aiAutomationLogCountedFrom('on_its_own', 'day', String(AT))).toEqual({ kind: 'on_its_own', span: 'day', at: AT });
    expect(aiAutomationLogCountedFrom('refused', 'week', '0')).toEqual({ kind: 'refused', span: 'week', at: 0 });
    for (const [kind, span, at] of [
      ['refused', 'week', ''], ['refused', 'week', '-5'], ['refused', 'week', '1.5'], ['refused', 'week', '1e3'], ['refused', 'week', ' 5'],
      ['refused', 'week', '9007199254740992'], ['refused', 'week', '12345678901234567'], ['done', 'week', '5'], ['refused', 'Week', '5'],
    ] as const) expect(aiAutomationLogCountedFrom(kind, span, at)).toBeNull();
  });

  it('what the lines say is as it was before they linked', () => {
    expect(aiAutomationDigestSaid(BUSY)).toEqual([
      'On its own, it created inside Recued once and sent outside 3 times.',
      '2 cases resolved, 1 of them without the customer\'s confirmation; 1 case handed to you; 1 new lead.',
      '4 emails had nothing to answer.',
      'It refused 2 calls its grid does not allow.',
      'Recued refused one of its calls because the amount was more than its record still has due.',
      'It ran on your word, with no proof behind it: Create a refund (once).',
    ]);
  });
});

describe('D-410 slice 12a — the follow-ups\' ends in the digest\'s words (§7.5, §8)', () => {
  it('after the other ends: the messages it followed up that got no answer, and apart, the cases whose follow-up never went', () => {
    expect(aiAutomationDigestSaid({ ...NONE, resolved: 2, escalated: 1, leads: 1, no_answer: 3, follow_up_unsent: 2 }))
      .toEqual(['2 cases resolved; 1 case handed to you; 1 new lead; 3 messages it followed up got no answer; 2 cases closed'
        + ' when their follow-ups did not go.']);
  });

  it('each only when there is some, in the singular for one', () => {
    expect(aiAutomationDigestSaid({ ...NONE, no_answer: 1 })).toEqual(['1 message it followed up got no answer.']);
    expect(aiAutomationDigestSaid({ ...NONE, follow_up_unsent: 1 })).toEqual(['1 case closed when its follow-up did not go.']);
    expect(aiAutomationDigestLines('week', [{ name: 'Front desk', counts: { ...NONE, no_answer: 2 } }])).toEqual([
      'Your AI automations, the last 7 days',
      'Front desk: 2 messages it followed up got no answer.',
    ]);
    // Neither links to the log, which holds no case's end.
    expect(aiAutomationDigestMentions('day', 1_800_000_000_000,
      [{ automation_id: 'dsh_desk', name: 'Front desk', counts: { ...NONE, no_answer: 1, follow_up_unsent: 1 } }])).toEqual([]);
  });
});

describe('D-410 slice 12c — the errands\' ends in the digest\'s words (§7.5, §8)', () => {
  it('says the bills paid, the renewals kept, and only the subscriptions their company confirmed cancelled', () => {
    expect(aiAutomationDigestSaid({ ...NONE, errands_paid: 2, errands_kept: 1, errands_cancelled: 1 }))
      .toEqual(['2 bills paid; 1 renewal kept; 1 subscription cancelled.']);
    expect(aiAutomationDigestSaid({ ...NONE, errands_paid: 1, errands_kept: 2, errands_cancelled: 3 }))
      .toEqual(['1 bill paid; 2 renewals kept; 3 subscriptions cancelled.']);
    expect(aiAutomationDigestSaid({ ...NONE, resolved: 1, errands_kept: 1 })).toEqual(['1 case resolved; 1 renewal kept.']);
    expect(aiAutomationDigestSaid(NONE)).toEqual([]);
  });
});

describe('D-410 slice 12e, its eighth part — its tenants\' repairs and rent in the digest\'s words (§7.5, §8)', () => {
  it('after the errands: the repairs reported to the owner, sent to their contractor and done, then the tenants reminded of rent', () => {
    expect(aiAutomationDigestSaid({ ...NONE, repairs_reported: 3, repairs_contractor_asked: 2, repairs_done: 2, rent_reminded: 4 }))
      .toEqual(['3 repairs reported to you; 2 repairs sent to their contractors; 2 repairs done; 4 tenants reminded of their rent.']);
    expect(aiAutomationDigestSaid({ ...NONE, escalated: 1, errands_paid: 1, repairs_reported: 1, repairs_contractor_asked: 1,
      repairs_done: 1, rent_reminded: 1 })).toEqual(['1 case handed to you; 1 bill paid; 1 repair reported to you; 1 repair sent'
      + ' to its contractor; 1 repair done; 1 tenant reminded of their rent.']);
  });

  it('each only when there is some; none links to the log, which holds no case\'s end', () => {
    expect(aiAutomationDigestSaid({ ...NONE, repairs_done: 1 })).toEqual(['1 repair done.']);
    expect(aiAutomationDigestSaid({ ...NONE, rent_reminded: 2 })).toEqual(['2 tenants reminded of their rent.']);
    expect(aiAutomationDigestLines('day', [{ name: 'Lettings', counts: { ...NONE, repairs_reported: 1 } },
      { name: 'Front desk', counts: NONE }])).toEqual([
      'Your AI automations, the last 24 hours',
      'Lettings: 1 repair reported to you.',
    ]);
    expect(aiAutomationDigestMentions('day', 1_800_000_000_000, [{ automation_id: 'dsh_lets', name: 'Lettings', counts: {
      ...NONE, repairs_reported: 1, repairs_contractor_asked: 1, repairs_done: 1, rent_reminded: 1 } }])).toEqual([]);
  });
});
