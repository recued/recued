import { describe, expect, it } from 'vitest';
import { RpcError, type Asset, type YoursCommand, type YoursPursuitOutline, type YoursPursuitSchedule } from '@recued/contracts';
import { changedAssetPatch } from '../yours/asset-provenance.js';
import { PURSUIT_FACTS, PursuitFieldError, changedPursuitPatch, endedPursuits, pursuitDraft, pursuitEndingWords, pursuitFacts, pursuitPartChoices, pursuitPartsEnding,
  pursuitOutlineWords, pursuitPaceWords, pursuitPatch, pursuitPlace, pursuitSaver, pursuitScheduleRows, pursuitTree, schedulePausable, schedulePausedUntil } from '../yours/pursuits.js';
import { yoursCalendarDate } from '../yours/yours-dates.js';

// D-342 slice 1 — the Pursuits tab's tree, endings and form, as pure reads of the assets.
const at = Date.parse('2026-11-06T12:00Z');
const pursuit = (id: string, patch: Partial<Asset> = {}): Asset => ({ id, name: id, class_id: 'pursuit', status: 'active', source_id: 'recued.asset',
  last_seen_at: at, sync_state: 'live', conflict_policy: 'recued_wins', created_at: at, updated_at: at, dates: { target_on: null },
  readings: { progress: null }, observations: {}, values: [], anchors: [], attributes: {}, settings: {}, rules: [],
  field_sources: {}, retirement: 'part', audience: 'owner', sphere: 'personal', ...patch });
const names = (rows: ReturnType<typeof pursuitTree>) => rows.map(row => `${'  '.repeat(row.depth)}${row.asset.name}`);

describe('D-342 §7 the Pursuits tree', () => {
  it('nests parts under their pursuit, each level by target date, then by name, with no date last', () => {
    const rows = pursuitTree([
      pursuit('Read more'),
      pursuit('Learn Spanish', { dates: { target_on: '2027-06-01' } }),
      pursuit('Unit 6', { belongs_to: 'Learn Spanish' }),
      pursuit('B1 by December', { belongs_to: 'Learn Spanish', dates: { target_on: '2026-12-31' } }),
      pursuit('Apply for the course', { belongs_to: 'B1 by December', dates: { target_on: '2026-11-20' } }),
      pursuit('Being kinder'),
      pursuit('Run a 10k', { dates: { target_on: '2027-03-01' } }),
    ]);
    expect(names(rows)).toEqual(['Run a 10k', 'Learn Spanish', '  B1 by December', '    Apply for the course', '  Unit 6', 'Being kinder', 'Read more']);
  });
  it('lists only active pursuits; a part whose pursuit ended, or whose parent is not a pursuit, stands at the top', () => {
    const rows = pursuitTree([
      pursuit('Learn Spanish', { status: 'retired' }),
      pursuit('B1 by December', { belongs_to: 'Learn Spanish' }),
      pursuit('Learn the chords', { belongs_to: 'guitar' }),
      { ...pursuit('guitar'), class_id: 'heirloom' },
      pursuit('Lent out', { status: 'lent' }),
    ]);
    expect(names(rows)).toEqual(['B1 by December', 'Learn the chords', 'Lent out']);
  });
  it('still shows each member of a loop that reached it, once', () => {
    expect(names(pursuitTree([pursuit('A', { belongs_to: 'B' }), pursuit('B', { belongs_to: 'A' })]))).toEqual(['A', '  B']);
  });
});

describe('D-342 ending a pursuit', () => {
  it('lists ended pursuits, the most recently ended first', () => {
    const ended = endedPursuits([
      pursuit('First', { status: 'retired', field_sources: { status: { kind: 'owner', ref: 'owner:local', at: at + 1 } } }),
      pursuit('Second', { status: 'retired', field_sources: { status: { kind: 'owner', ref: 'owner:local', at: at + 2 } } }),
      pursuit('Active'),
    ]);
    expect(ended.map(asset => asset.name)).toEqual(['Second', 'First']);
  });
  it('says how it ended: Reached, Let go, with the pursuit it was part of, or only that it did', () => {
    expect(pursuitEndingWords(pursuit('A', { status: 'retired', attributes: { ended_as: 'reached' } }))).toBe('Reached');
    expect(pursuitEndingWords(pursuit('A', { status: 'retired', attributes: { ended_as: 'let_go' } }))).toBe('Let go');
    expect(pursuitEndingWords(pursuit('A', { status: 'retired', field_sources: { status: { kind: 'owner', ref: 'retirement:parent', at } } })))
      .toBe('Ended with the pursuit it was part of');
    expect(pursuitEndingWords(pursuit('A', { status: 'retired' }))).toBe('Ended');
  });
  it('names the active parts that end with it, as the server walks them', () => {
    const all = [pursuit('Spanish'), pursuit('B1', { belongs_to: 'Spanish' }), pursuit('Unit 6', { belongs_to: 'B1' }),
      pursuit('Done already', { belongs_to: 'Spanish', status: 'retired' }), pursuit('Kept', { belongs_to: 'Spanish', retirement: 'cancel_or_transfer' })];
    expect(pursuitPartsEnding(all[0]!, all).map(asset => asset.name)).toEqual(['B1', 'Unit 6']);
  });
});

describe('D-342 what a pursuit says', () => {
  const spanish = pursuit('Learn Spanish', { attributes: { horizon: 'ongoing', why: 'Ana’s family', where_i_am: 'Finished unit 4' },
    readings: { progress: { value: 4, unit: 'units', as_of: at, evidence: [] } }, dates: { target_on: '2026-12-31' } });
  it('gives a line its horizon, where I am, progress and target date, and its page why in place of progress', () => {
    expect(pursuitFacts(spanish).map(([name]) => name)).toEqual(['Horizon', 'Where I am', 'Progress', 'Target date']);
    expect(pursuitFacts(spanish)[2]).toEqual(['Progress', '4 units', 'readings.progress']);
    // Each fact names the field it is kept in, so its page can say where it came from.
    expect(pursuitFacts(spanish, 'page').map(([, , path]) => path)).toEqual(['attributes.horizon', 'attributes.why', 'attributes.where_i_am', 'dates.target_on',
      'settings.how_often']);
    expect(pursuitFacts(spanish, 'page').map(([name]) => name)).toEqual(['Horizon', 'Why', 'Where I am', 'Target date', 'How often']);
  });
  // 2026-11-30 (the owner: "yea build how often, it is a better way for user to see what to expect from model").
  it('says on its page How often Recued brings it up, weekly when unset, and what to expect', () => {
    // 2026-12-16 (D-342 §84) — as the server's scale has it: the fifth day, two weeks, sooner as a date nears.
    expect(pursuitFacts(spanish, 'page').at(-1)).toEqual(['How often', 'Weekly: a step after two weeks without it, sooner as a date nears',
      'settings.how_often']);
    expect(pursuitFacts(pursuit('Piano', { settings: { how_often: 'daily' } }), 'page').at(-1))
      .toEqual(['How often', 'Daily: a step after five days without it, sooner as a date nears', 'settings.how_often']);
    expect(pursuitFacts(pursuit('Taxes', { settings: { how_often: 'monthly' } }), 'page').at(-1)?.[1]).toBe('Monthly: a step after a month without it');
    expect(pursuitFacts(pursuit('Taxes', { settings: { how_often: 'off' } }), 'page').at(-1)?.[1]).toBe('Off: no steps and no evening question');
    // Not on its line on the Pursuits tab, which stays short.
    expect(pursuitFacts(spanish).map(([name]) => name)).not.toContain('How often');
  });
  it('sends How often only when the owner chose one: none for a new weekly one, the new choice for an edit', () => {
    const draft = pursuitDraft();
    expect(draft.how_often).toBe('weekly');
    expect(pursuitPatch({ ...draft, name: 'Piano' }, undefined, at)).not.toHaveProperty('settings');
    expect(pursuitPatch({ ...draft, name: 'Piano', how_often: 'daily' }, undefined, at)).toMatchObject({ settings: { how_often: 'daily' } });
    const kept = pursuit('Piano', { settings: { how_often: 'monthly' } });
    expect(pursuitDraft(kept).how_often).toBe('monthly');
    expect(pursuitPatch(pursuitDraft(kept), kept, at)).not.toHaveProperty('settings');
    expect(pursuitPatch({ ...pursuitDraft(kept), how_often: 'weekly' }, kept, at)).toMatchObject({ settings: { how_often: 'weekly' } });
  });
  it('leaves out what was not given', () => {
    expect(pursuitFacts(pursuit('Being kinder'))).toEqual([]);
  });
  // 2026-11-30 (the owner: "it is a better way for user to see what to expect from model") — the day, not only the rule.
  it('says on its page, under How often, when the next step, evening question and milestone idea can come', () => {
    const day = yoursCalendarDate;
    const schedule = { pursuit_id: 'Learn Spanish', today: '2026-11-10', last_done_on: '2026-11-07', step: { from: '2026-11-14' },
      evening: { from: '2026-11-14', last_on: '2026-11-03' }, milestone: { from: '2027-02-01', once_moved: true as const } };
    expect(pursuitFacts(spanish, 'page', undefined, schedule).slice(-4)).toEqual([
      ['How often', 'Weekly: a step after two weeks without it, sooner as a date nears', 'settings.how_often'],
      ['Next step', `From ${day('2026-11-14')} · last done ${day('2026-11-07')}`],
      ['Asked in the evening', `From ${day('2026-11-14')} · last done ${day('2026-11-07')}`],
      ['Milestone idea', `Once you do it, or your progress or Where I am moves, from ${day('2027-02-01')}, then at most once a season`],
    ]);
    // Only on its own page, and only its own.
    expect(pursuitFacts(spanish, 'line', undefined, schedule).map(([name]) => name)).not.toContain('Next step');
    expect(pursuitFacts(spanish, 'page', undefined, { ...schedule, pursuit_id: 'Piano' }).map(([name]) => name)).not.toContain('Next step');
  });
  it('says due now, the day it last came up when that was later, today by name, and why none can come', () => {
    const day = yoursCalendarDate; const today = '2026-11-10';
    const rows = (schedule: Partial<Parameters<typeof pursuitScheduleRows>[0] & object>) =>
      Object.fromEntries(pursuitScheduleRows({ pursuit_id: 'p', today, step: { from: today }, ...schedule }));
    expect(rows({ last_done_on: '2026-11-01', step: { from: today, last_on: '2026-11-03' } })['Next step']).toBe(`Due now · last came up ${day('2026-11-03')}`);
    expect(rows({ step: { from: today } })['Next step']).toBe('Due now');
    expect(rows({ step: { off: 'no_suggestions' } })['Next step']).toBe('None while no stream sends you suggestions');
    expect(rows({ step: { off: 'private' } })['Next step']).toBe('None: it is private, and your suggestions leave private pursuits out');
    expect(rows({ evening: { every_evening: true } })['Asked in the evening']).toBe('Every evening');
    expect(rows({ evening: { from: today } })['Asked in the evening']).toBe('This evening');
    expect(rows({ last_done_on: today, evening: { from: '2026-11-17' } })['Asked in the evening']).toBe(`From ${day('2026-11-17')} · last done today`);
    expect(rows({ evening: { from: '2026-11-17', last_on: today } })['Asked in the evening']).toBe(`Asked today · next from ${day('2026-11-17')}`);
    expect(rows({ evening: { off: 'close_day_off' } })['Asked in the evening']).toBe('None while Close the day is off');
    expect(rows({})).not.toHaveProperty('Asked in the evening');
    expect(rows({ milestone: { from: today } })['Milestone idea']).toBe('Can come now, then at most once a season');
    expect(rows({ milestone: { from: '2027-01-01' } })['Milestone idea']).toBe(`From ${day('2027-01-01')}, then at most once a season`);
    expect(rows({ milestone: { from: today, once_moved: true } })['Milestone idea']).toBe('Once you do it, or your progress or Where I am moves, then at most once a season');
    expect(rows({})).not.toHaveProperty('Milestone idea');
    // 2026-12-16 (D-342 §84 slice 3; the owner: "wait until a few weeks of sessions are in, or unless user set it manually")
    //   — a server that says the next waits for a milestone the owner sets or takes; and what one waits for besides the day.
    expect(rows({ milestone: { from: today, then: 'set' } })['Milestone idea']).toBe('Can come now, then the next once you set or take a milestone');
    expect(rows({ milestone: { from: '2027-01-01', then: 'set' } })['Milestone idea'])
      .toBe(`From ${day('2027-01-01')}, then the next once you set or take a milestone`);
    expect(rows({ milestone: { from: today, waits: 'milestone', then: 'set' } })['Milestone idea']).toBe('None while a milestone is on its path');
    expect(rows({ milestone: { from: '2027-01-01', waits: 'sessions', then: 'set' } })['Milestone idea'])
      .toBe('After sessions in three different weeks, or once you set a milestone');
    expect(rows({ milestone: { from: today, waits: 'set', then: 'set' } })['Milestone idea']).toBe('Once you set or take a milestone');
    expect(rows({ milestone: { from: today, waits: 'break', then: 'set' } })['Milestone idea']).toBe('After your next session');
    expect(rows({ milestone: { from: today, waits: 'newer' as never, then: 'set' } })['Milestone idea']).toBe('Not yet');
    // From an older server, none.
    expect(pursuitScheduleRows(undefined)).toEqual([]);
  });
  // 2026-12-05 (the owner: "is it better to use weekday range instead, eg: mon-fri, fri-sat? so there's no concern of weekend
  //   or every x day?") — Days of week, beside How often.
  it('says on its page the days it comes up on, when not every day, and a Daily one\'s evenings on them', () => {
    const weekend = pursuit('Long run', { settings: { how_often: 'daily', days: ['sat', 'sun'] } });
    // 2026-12-16 (D-342 §84) — the days first, and a Daily one's five counted among them, two weeks at most.
    expect(pursuitFacts(weekend, 'page').at(-1)).toEqual(['How often',
      'Daily, only on Sat, Sun: a step after five of those days without it, two weeks at most, sooner as a date nears', 'settings.how_often']);
    expect(pursuitFacts(pursuit('Work out', { settings: { days: ['mon', 'tue', 'wed', 'thu', 'fri'] } }), 'page').at(-1)?.[1])
      .toBe('Weekly, only on Mon–Fri: a step after two weeks without it, sooner as a date nears');
    // Every day, set or not, says nothing more; nor does a value that is no set of days.
    for (const settings of [{}, { days: ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] }, { days: null }, { days: ['sat', 'sat'] }]) {
      expect(pursuitFacts(pursuit('Read', { settings }), 'page').at(-1)?.[1], JSON.stringify(settings)).toBe('Weekly: a step after two weeks without it, sooner as a date nears');
    }
    // The Facts list leaves them to the Pursuit section.
    const schedule = { pursuit_id: 'Long run', today: '2026-11-10', step: { from: '2026-11-14' }, evening: { every_evening: true as const } };
    expect(Object.fromEntries(pursuitFacts(weekend, 'page', undefined, schedule))['Asked in the evening']).toBe('Every evening on Sat, Sun');
    expect(Object.fromEntries(pursuitScheduleRows(schedule))['Asked in the evening']).toBe('Every evening');
  });
  // 2026-12-16 (D-342 §84) — what brings its step sooner, as the server's scale reads it: its own date until Pace judges a
  //   total, then the pace (a milestone's date still counting), and with the target reached a milestone's date only.
  it('says on its page what brings a step sooner: a date nearing, or once Pace judges it, being behind', () => {
    const piano = pursuit('Piano', { settings: { how_often: 'daily' } });
    const at = (pace?: { state: string }, reached?: true) => pursuitFacts(piano, 'page', undefined, {
      pursuit_id: 'Piano', today: '2026-11-10', step: { from: '2026-11-14' },
      ...(pace ? { pace: { unit: 'hours', by: '2026-12-25', days_left: 45, to_go: 28, ...pace } } : {}),
      ...(reached ? { target_reached: reached } : {}) } as never).find(([name]) => name === 'How often')?.[1];
    for (const state of ['on_track', 'behind', 'far_behind']) {
      expect(at({ state }), state).toBe('Daily: a step after five days without it, sooner while behind or as a milestone nears');
    }
    // No verdict yet, or one out of date: its own date still counts.
    for (const state of ['unknown', 'not_current']) expect(at({ state }), state).toBe('Daily: a step after five days without it, sooner as a date nears');
    expect(at(undefined, true)).toBe('Daily: a step after five days without it, sooner as a milestone nears');
    // Another pursuit's schedule says nothing of this one's.
    expect(pursuitFacts(piano, 'page', undefined, { pursuit_id: 'Violin', today: '2026-11-10', step: { from: '2026-11-14' },
      pace: { unit: 'hours', by: '2026-12-25', days_left: 45, to_go: 28, state: 'behind' } } as never).find(([name]) => name === 'How often')?.[1])
      .toBe('Daily: a step after five days without it, sooner as a date nears');
  });
  it('sends Days of week only when the owner changed them: Monday first, every day as none, and at least one', () => {
    const draft = pursuitDraft();
    expect(draft.days).toEqual(['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun']);
    expect(pursuitPatch({ ...draft, name: 'Long run' }, undefined, at)).not.toHaveProperty('settings');
    expect(pursuitPatch({ ...draft, name: 'Long run', days: ['sun', 'sat'] }, undefined, at)).toMatchObject({ settings: { days: ['sat', 'sun'] } });
    const kept = pursuit('Long run', { settings: { days: ['sat', 'sun'] } });
    expect(pursuitDraft(kept).days).toEqual(['sat', 'sun']);
    expect(pursuitPatch(pursuitDraft(kept), kept, at)).not.toHaveProperty('settings');
    expect(pursuitPatch({ ...pursuitDraft(kept), days: ['fri', 'sat'] }, kept, at)).toMatchObject({ settings: { days: ['fri', 'sat'] } });
    // Every day again: none kept.
    const every = pursuitPatch({ ...pursuitDraft(kept), days: ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] }, kept, at);
    expect(every.settings).toEqual({ days: null });
    // An edit sends only what changed, so an untouched set of days is not sent.
    expect(changedAssetPatch(pursuitPatch(pursuitDraft(kept), kept, at), kept)).not.toHaveProperty('settings');
    expect(changedAssetPatch(every, kept)).toMatchObject({ settings: { days: null } });
    expect(() => pursuitPatch({ ...draft, name: 'Long run', days: [] }, undefined, at)).toThrow(PursuitFieldError);
    try { pursuitPatch({ ...draft, name: 'Long run', days: [] }, undefined, at); } catch (error) { expect((error as PursuitFieldError).field).toBe('days'); }
  });
});

// 2026-12-27 — with the real server behind it: `d-342-pursuit-form-save.test.ts`.
describe('Save in a pursuit\'s Edit form', () => {
  const progress = (value: number) => ({ readings: { progress: { value, unit: 'min', as_of: at, evidence: [] } } });
  const own = pursuit('Practise', progress(65));
  const refuse = (details?: Record<string, unknown>) => async (): Promise<never> => { throw new RpcError('resource_changed', 'Reload the webclient', 409, 'yours.change', details); };

  it('sends the Progress the form showed with a changed one, and nothing of it with any other change', async () => {
    const sent: YoursCommand[] = []; const change = async (input: YoursCommand) => { sent.push(input); return { message: 'Asset updated.' }; };
    await pursuitSaver(own)(progress(80), change); await pursuitSaver(pursuit('New'))(progress(5), change); await pursuitSaver(own)({ name: 'Practise more' }, change);
    expect(sent).toEqual([
      { action: 'asset.update', id: 'Practise', patch: progress(80), expected_progress: { value: 65, unit: 'min' } },
      { action: 'asset.update', id: 'New', patch: progress(5), expected_progress: null },
      { action: 'asset.update', id: 'Practise', patch: { name: 'Practise more' } }]);
  });
  it('says what was saved meanwhile, in the words the page uses for it, and compares with that the next time', async () => {
    const save = pursuitSaver(own); const sent: YoursCommand[] = [];
    expect(await save(progress(80), refuse({ progress: { value: 70, unit: 'min' } }))).toEqual({
      meanwhile: 'Progress is now 1 h 10, saved while this form was open. Save again to put yours in its place.' });
    expect(await save({ readings: { progress: null } }, refuse({ progress: null }))).toEqual({
      meanwhile: 'Progress was cleared while this form was open. Save again to clear it.' });
    await save(progress(80), async input => { sent.push(input); return { message: '' }; });
    expect(sent[0]).toMatchObject({ expected_progress: null });
  });
  it('asks for a server update when the server refuses every Progress sent from here, and passes any other error on', async () => {
    await expect(pursuitSaver(own)(progress(80), refuse())).rejects.toThrow('This needs a newer Recued server.');
    await expect(pursuitSaver(own)(progress(80), async () => { throw new RpcError('timeout', 'No reply'); })).rejects.toMatchObject({ code: 'timeout' });
  });
});

describe('D-342 §109 — how the owner goes about this pursuit', () => {
  const page = (own: Asset, schedule?: YoursPursuitSchedule) =>
    pursuitFacts(own, 'page', undefined, schedule, undefined, true).find(([name]) => name === 'How often')?.[1];
  const edit = (own: Asset, changes: Partial<ReturnType<typeof pursuitDraft>>) =>
    changedPursuitPatch(pursuitPatch({ ...pursuitDraft(own, '', { rhythms: true }), ...changes }, own, at), own);

  it('starts a new one at Steadily and keeps both settings alongside the other fields', () => {
    const draft = pursuitDraft(undefined, 'music', { rhythms: true });
    expect(draft.rhythm).toBe('steadily');
    expect(pursuitPatch({ ...draft, name: 'Piano', evening: true, private: true, days: ['sat'], milestone_ideas: false }, undefined, at))
      .toEqual({ name: 'Piano', belongs_to: 'music', settings: { how_often: 'weekly', every_time: true, days: ['sat'], evening: true, sensitive: true, milestone_ideas: false } });
    expect(pursuitPatch({ ...draft, name: 'Sing', rhythm: 'slowly' }, undefined, at).settings).toStrictEqual({ how_often: 'weekly' });
    expect(pursuitPatch({ ...draft, name: 'Walk', rhythm: 'as_much_as_possible' }, undefined, at).settings)
      .toStrictEqual({ how_often: 'daily', every_time: true });
    expect(pursuitDraft().rhythm).toBeUndefined();
    expect(pursuitPatch({ ...pursuitDraft(), name: 'Read', how_often: 'daily' }, undefined, at).settings).toEqual({ how_often: 'daily' });
  });

  it('follows Close the day only for a new pursuit and saves the box as the owner left it', () => {
    const on = { rhythms: true, closeDayOn: true };
    const off = { rhythms: true, closeDayOn: false };
    const draft = { ...pursuitDraft(undefined, '', on), name: 'Play' };
    expect(draft.evening).toBe(true);
    expect(pursuitPatch(draft, undefined, at).settings?.evening).toBe(true);
    expect(pursuitPatch({ ...draft, evening: false }, undefined, at).settings).not.toHaveProperty('evening');
    expect(pursuitDraft(undefined, '', off).evening).toBe(false);
    expect(pursuitDraft().evening).toBe(false);
    expect(pursuitDraft(pursuit('Play'), '', on).evening).toBe(false);
    expect(pursuitDraft(pursuit('Read', { settings: { evening: true } }), '', off).evening).toBe(true);
  });

  it('keeps a former Daily as it was on reselecting Slowly, including its days and the sources of its settings', () => {
    const daily = pursuit('Walk', { settings: { how_often: 'daily', days: ['sat'], evening: true } });
    const shown = pursuitDraft(daily, '', { rhythms: true });
    expect(shown.rhythm).toBe('slowly');
    expect(edit(daily, {})).toEqual({});
    expect(edit(daily, { rhythm: 'slowly', private: true })).toEqual({ settings: { sensitive: true } });
    expect(edit(pursuit('Piano'), { name: 'Play piano' })).toEqual({ name: 'Play piano' });
    expect(edit(daily, { rhythm: 'as_much_as_possible' })).toEqual({ settings: { how_often: 'daily', every_time: true } });
    expect(edit(daily, { rhythm: 'steadily', evening: false, days: ['sun'] })).toEqual({ settings: { how_often: 'weekly', every_time: true, evening: false, days: ['sun'] } });
  });

  it('offers no rhythm for a milestone and leaves any earlier settings alone', () => {
    const own = pursuit('Exam', { settings: { milestone: true, how_often: 'daily', days: ['sat'] } });
    expect(pursuitDraft(own, '', { rhythms: true }).rhythm).toBeUndefined();
    expect(edit(own, { name: 'Final exam' })).toEqual({ name: 'Final exam' });
    expect(page(own)).toBeUndefined();
    expect(pursuitFacts(own, 'page').map(([name]) => name)).toContain('How often');
  });

  it('changes the two settings together even if only one differs, and leaves an earlier choice untouched', () => {
    const weekly = pursuit('Read', { settings: { how_often: 'weekly', every_time: true } });
    expect(edit(weekly, { rhythm: 'slowly' })).toEqual({ settings: { how_often: 'weekly', every_time: null } });
    expect(edit(weekly, { rhythm: 'as_much_as_possible' })).toEqual({ settings: { how_often: 'daily', every_time: true } });
    for (const rhythm of ['monthly', 'off'] as const) {
      const own = pursuit('Read', { settings: { how_often: rhythm } });
      expect(pursuitPatch({ ...pursuitDraft(undefined, '', { rhythms: true }), name: 'Read', rhythm }, undefined, at).settings)
        .toStrictEqual({ how_often: rhythm });
      expect(pursuitDraft(own, '', { rhythms: true }).rhythm).toBe(rhythm);
      expect(edit(own, {})).toEqual({});
      expect(edit(pursuit('Read'), { rhythm })).toEqual({ settings: { how_often: rhythm, every_time: null } });
      expect(edit(weekly, { rhythm })).toEqual({ settings: { how_often: rhythm, every_time: null } });
    }
  });

  it('shows the same choice on the page, with earlier steps only for Slowly', () => {
    const pace: YoursPursuitSchedule = { pursuit_id: 'Read', today: '2026-11-06', step: { from: '2026-11-14' }, target_reached: true };
    const weekly = pursuit('Read', { settings: { how_often: 'weekly', every_time: true, days: ['sat'] } });
    expect(page(weekly, pace)).toBe('Steadily, only on Sat: a step every week');
    expect(page(pursuit('Read', { settings: { how_often: 'daily', every_time: true } }), pace))
      .toBe('As much as possible: a step every day you have room for it');
    expect(page(pursuit('Read', { settings: { how_often: 'daily', every_time: true, days: ['sat'] } })))
      .toBe('As much as possible, only on Sat: a step every day you have room for it');
    expect(page(pursuit('Read'))).toBe('Slowly: a step after two weeks without it, sooner as a date nears');
    expect(page(pursuit('Read', { settings: { how_often: 'daily' } }), pace)).toBe('Slowly: a step after five days without it, sooner as a milestone nears');
    expect(page(pursuit('Read', { settings: { how_often: 'monthly' } }))).toBe('Once a month: a step after a month without it');
    expect(page(pursuit('Read', { settings: { how_often: 'off', days: ['sat'] } }))).toBe('Off: no steps and no evening question');
    expect(pursuitFacts(weekly, 'page').at(-1)?.[1]).toBe('Weekly, only on Sat: a step after two weeks without it, sooner as a date nears');
    expect(PURSUIT_FACTS.has('settings.every_time')).toBe(true);
  });
});

describe('D-342 Part of', () => {
  it('offers every active pursuit but this one and any under it, an ended part’s included, and keeps the current parent', () => {
    const all = [pursuit('Spanish'), pursuit('B1', { belongs_to: 'Spanish' }), pursuit('Old', { belongs_to: 'B1', status: 'retired' }),
      pursuit('Under old', { belongs_to: 'Old' }), pursuit('Running')];
    expect(pursuitPartChoices(all[1], all).map(([id]) => id)).toEqual(['', 'Running', 'Spanish']);
    expect(pursuitPartChoices(undefined, all).map(([, name]) => name)).toEqual(['Nothing: it stands on its own', 'Running', 'Spanish', '– B1', 'Under old']);
    // A parent that is not an active pursuit stays chosen, by its name.
    expect(pursuitPartChoices(pursuit('Chords', { belongs_to: 'guitar' }), all, 'Guitar').at(-1)).toEqual(['guitar', 'Guitar']);
  });
});

describe('D-342 the Pursuit form', () => {
  const draft = (patch: Partial<ReturnType<typeof pursuitDraft>> = {}) => ({ ...pursuitDraft(), ...patch });
  it('adds a pursuit with only what was given; not private unless the owner ticks it, as its type makes it', () => {
    // Ruling 9: the daily suggestions are what a pursuit is for, and they leave a private one out.
    expect(pursuitDraft().private).toBe(false);
    expect(pursuitPatch(draft({ name: ' Run a 10k ' }), undefined, at)).toEqual({ name: 'Run a 10k' });
    expect(pursuitPatch(draft({ name: 'Learn Spanish', horizon: 'ongoing', why: ' Ana’s family ', where_i_am: 'Unit 4', progress: '4', unit: 'units',
      target_on: '2026-12-31', part_of: 'languages', private: true, household: true }), undefined, at)).toEqual({ name: 'Learn Spanish',
      attributes: { horizon: 'ongoing', why: 'Ana’s family', where_i_am: 'Unit 4' }, dates: { target_on: '2026-12-31' },
      readings: { progress: { value: 4, unit: 'units', as_of: at, evidence: [] } }, belongs_to: 'languages', settings: { sensitive: true }, audience: 'household' });
  });
  it('refuses at the field it cannot save', () => {
    const refused = (patch: Partial<ReturnType<typeof pursuitDraft>>) => {
      try { pursuitPatch(draft({ name: 'Read', ...patch }), undefined, at); } catch (error) { return error instanceof PursuitFieldError ? error.field : 'other'; }
      return 'saved';
    };
    expect(refused({ name: '  ' })).toBe('name');
    expect(refused({ progress: '12' })).toBe('unit');
    expect(refused({ unit: 'books' })).toBe('progress');
    expect(refused({ progress: 'twelve', unit: 'books' })).toBe('progress');
    expect(refused({ target_on: '2026-02-30' })).toBe('target_on');
    expect(refused({ progress: '0', unit: 'books' })).toBe('saved');
  });
  it('sends nothing from an edit the owner did not change, so every fact keeps its source', () => {
    const own = pursuit('Learn Spanish', { attributes: { horizon: 'ongoing', where_i_am: 'Unit 4' }, belongs_to: 'languages',
      readings: { progress: { value: 4, unit: 'units', as_of: at - 1000, evidence: [] } }, dates: { target_on: '2026-12-31' } });
    expect(changedAssetPatch(pursuitPatch(pursuitDraft(own), own, at), own)).toEqual({});
    // A pursuit with no private setting of its own, as its type makes it, shows the box unticked, as
    // the server reads it; leaving it unticked sends nothing, as an unset audience shown as "Only me"
    // sends nothing.
    const bare = pursuit('Bare', { settings: {}, audience: undefined, readings: {}, dates: {} });
    expect(pursuitDraft(bare).private).toBe(false);
    expect(changedAssetPatch(pursuitPatch(pursuitDraft(bare), bare, at), bare)).toEqual({});
    // One the owner made private shows it ticked, and leaving it ticked sends nothing too.
    const kept = pursuit('Kept to myself', { settings: { sensitive: true } });
    expect(pursuitDraft(kept).private).toBe(true);
    expect(changedAssetPatch(pursuitPatch(pursuitDraft(kept), kept, at), kept)).toEqual({});
  });
  it('sends what changed: a new reading for new progress, null for a cleared note, and a box the owner changed', () => {
    const own = pursuit('Learn Spanish', { attributes: { horizon: 'ongoing', where_i_am: 'Unit 4' },
      readings: { progress: { value: 4, unit: 'units', as_of: at - 1000, evidence: [] } } });
    const edit = (patch: Partial<ReturnType<typeof pursuitDraft>>) => changedAssetPatch(pursuitPatch({ ...pursuitDraft(own), ...patch }, own, at), own);
    expect(edit({ progress: '5' })).toEqual({ readings: { progress: { value: 5, unit: 'units', as_of: at, evidence: [] } } });
    expect(edit({ where_i_am: '' })).toEqual({ attributes: { where_i_am: null } });
    // Clearing a note that was never written sends nothing.
    expect(edit({ why: '' })).toEqual({});
    expect(edit({ progress: '', unit: '' })).toEqual({ readings: { progress: null } });
    expect(edit({ private: true, household: true })).toEqual({ settings: { sensitive: true }, audience: 'household' });
    const kept = pursuit('Kept to myself', { settings: { sensitive: true } });
    expect(changedAssetPatch(pursuitPatch({ ...pursuitDraft(kept), private: false }, kept, at), kept)).toEqual({ settings: { sensitive: false } });
    expect(edit({ target_on: '2027-01-15', part_of: 'languages' })).toEqual({ dates: { target_on: '2027-01-15' }, belongs_to: 'languages' });
  });
});

// 2026-12-02 (the owner: "go ahead with all those still open items") — the number a pursuit works toward.
describe('2026-12-02 — a pursuit\'s target number on the form and its line', () => {
  const draft = (patch: Partial<ReturnType<typeof pursuitDraft>> = {}) => ({ ...pursuitDraft(), ...patch });
  const half = pursuit('Run a half marathon', { attributes: { target: '21.1 km', where_i_am: 'Long run 12 km' },
    readings: { progress: { value: 12, unit: 'km', as_of: at - 1000, evidence: [] } } });
  it('saves it in the progress\'s unit, and reads it back as the number', () => {
    expect(pursuitPatch(draft({ name: 'Run a half marathon', progress: '12', unit: 'km', target: '21.10' }), undefined, at)).toMatchObject({
      attributes: { target: '21.1 km' }, readings: { progress: { value: 12, unit: 'km' } } });
    expect(pursuitDraft(half).target).toBe('21.1');
    // Left as it was, it sends nothing; changed, the new number; cleared, null.
    const edit = (patch: Partial<ReturnType<typeof pursuitDraft>>) => changedAssetPatch(pursuitPatch({ ...pursuitDraft(half), ...patch }, half, at), half);
    expect(edit({})).toEqual({});
    expect(edit({ target: '42.2' })).toEqual({ attributes: { target: '42.2 km' } });
    expect(edit({ target: '' })).toEqual({ attributes: { target: null } });
  });
  it('refuses one that is not a number, or one with nothing it counts', () => {
    const refused = (patch: Partial<ReturnType<typeof pursuitDraft>>) => {
      try { pursuitPatch(draft({ name: 'Read', ...patch }), undefined, at); } catch (error) { return error instanceof PursuitFieldError ? error.field : 'other'; }
      return 'saved';
    };
    expect(refused({ target: 'a lot' })).toBe('target');
    expect(refused({ target: '20' })).toBe('unit');
    expect(refused({ target: '20', unit: 'books' })).toBe('saved');
  });
  it('keeps one the chat wrote in other words until the owner changes it', () => {
    const words = pursuit('Learn Spanish', { attributes: { target: 'B1 by summer' } });
    expect(pursuitDraft(words).target).toBe('B1 by summer');
    expect(changedAssetPatch(pursuitPatch(pursuitDraft(words), words, at), words)).toEqual({});
  });
  it('reads "12 of 21.1 km" on its line, and on its own when the units differ or there is no progress', () => {
    expect(pursuitFacts(half)).toContainEqual(['Progress', '12 of 21.1 km', 'readings.progress']);
    expect(pursuitFacts(half).map(([name]) => name)).not.toContain('Target');
    const miles = pursuit('Run a marathon', { attributes: { target: '26.2 mi' }, readings: { progress: { value: 30, unit: 'km', as_of: at, evidence: [] } } });
    expect(pursuitFacts(miles)).toContainEqual(['Progress', '30 km', 'readings.progress']);
    expect(pursuitFacts(miles)).toContainEqual(['Target', '26.2 mi', 'attributes.target']);
    expect(pursuitFacts(half, 'page')).toContainEqual(['Target', '21.1 km', 'attributes.target']);
    // Its unit in another case is the same unit.
    expect(pursuitFacts(pursuit('Read', { attributes: { target: '20 Books' }, readings: { progress: { value: 3, unit: 'books', as_of: at, evidence: [] } } })))
      .toContainEqual(['Progress', '3 of 20 books', 'readings.progress']);
  });
});

describe('D-343 slice 4 — "Ask me in the evening" on the Pursuit form', () => {
  it('is off unless the owner ticks it, and a new pursuit sends it only then', () => {
    expect(pursuitDraft().evening).toBe(false);
    expect(pursuitPatch({ ...pursuitDraft(), name: 'Learn Spanish' }, undefined, at)).toEqual({ name: 'Learn Spanish' });
    expect(pursuitPatch({ ...pursuitDraft(), name: 'Learn Spanish', evening: true }, undefined, at))
      .toEqual({ name: 'Learn Spanish', settings: { evening: true } });
    expect(pursuitPatch({ ...pursuitDraft(), name: 'Learn Spanish', evening: true, private: true }, undefined, at))
      .toEqual({ name: 'Learn Spanish', settings: { sensitive: true, evening: true } });
  });
  it('an edit sends the box the owner changed, beside Private, and nothing when neither changed', () => {
    const own = pursuit('Learn Spanish', { settings: { sensitive: true } });
    const edit = (patch: Partial<ReturnType<typeof pursuitDraft>>) => changedAssetPatch(pursuitPatch({ ...pursuitDraft(own), ...patch }, own, at), own);
    expect(edit({ evening: true })).toEqual({ settings: { evening: true } });
    expect(edit({ evening: true, private: false })).toEqual({ settings: { sensitive: false, evening: true } });
    const asked = pursuit('Asked about', { settings: { evening: true } });
    expect(pursuitDraft(asked).evening).toBe(true);
    expect(changedAssetPatch(pursuitPatch(pursuitDraft(asked), asked, at), asked)).toEqual({});
    expect(changedAssetPatch(pursuitPatch({ ...pursuitDraft(asked), evening: false }, asked, at), asked)).toEqual({ settings: { evening: false } });
  });
});

// 2026-12-07 (D-342 §42 slice 3; the owner: "do slice 3") — the page says where a pursuit stands, in the numbers the morning
// reads (`YoursPursuitSchedule.pace`, the server's).
describe('2026-12-07 — a pursuit\'s page says its pace, as the morning reads it (D-342 §42)', () => {
  type Pace = NonNullable<YoursPursuitSchedule['pace']>;
  /** The owner's piano: 28 of 30 hours to go, ten days to Christmas, 0.2 a day so far. */
  const pace = (patch: Partial<Pace> = {}): Pace => ({ unit: 'hours', by: '2026-12-25', days_left: 10, state: 'far_behind', to_go: 28,
    needed: { value: 2.8, per: 'day' }, so_far: { value: 0.2, per: 'day', since: '2026-11-27' }, ...patch });

  it('says where it stands, what is left in the days left, what they need, and the pace so far', () => {
    expect(pursuitPaceWords(pace())).toBe('Far behind: 28 hours to go in 10 days, about 2.8 a day; 0.2 a day so far');
    expect(pursuitPaceWords(pace({ state: 'behind', to_go: 3, needed: { value: 0.3, per: 'day' } })))
      .toBe('Behind: 3 hours to go in 10 days, about 0.3 a day; 0.2 a day so far');
    expect(pursuitPaceWords(pace({ state: 'on_track', to_go: 2, needed: { value: 0.2, per: 'day' } })))
      .toBe('On track: 2 hours to go in 10 days, about 0.2 a day; 0.2 a day so far');
    expect(pursuitPaceWords(pace({ days_left: 1, to_go: 3, needed: { value: 3, per: 'day' } })))
      .toBe('Far behind: 3 hours to go by tomorrow, about 3 a day; 0.2 a day so far');
    // Two weeks left still reads in days; a day more, in weeks.
    expect(pursuitPaceWords(pace({ days_left: 14, needed: { value: 2, per: 'day' } }))).toBe('Far behind: 28 hours to go in 14 days, about 2 a day; 0.2 a day so far');
    expect(pursuitPaceWords(pace({ days_left: 15, needed: { value: 13.07, per: 'week' }, so_far: { value: 1.4, per: 'week', since: '2026-11-27' } })))
      .toBe('Far behind: 28 hours to go in 2 weeks, about 13.07 a week; 1.4 a week so far');
    // A week at a time with more than two weeks left, the time in weeks, then months.
    const units = (patch: Partial<Pace>): Pace => pace({ unit: 'units', to_go: 14, needed: { value: 2.33, per: 'week' },
      so_far: { value: 1.5, per: 'week', since: '2026-11-16' }, state: 'behind', ...patch });
    expect(pursuitPaceWords(units({ days_left: 42 }))).toBe('Behind: 14 units to go in 6 weeks, about 2.33 a week; 1.5 a week so far');
    expect(pursuitPaceWords(units({ days_left: 413, state: 'on_track', needed: { value: 0.24, per: 'week' }, so_far: { value: 0.7, per: 'week', since: '2026-11-16' } })))
      .toBe('On track: 14 units to go in 14 months, about 0.24 a week; 0.7 a week so far');
  });

  it('with no pace so far says only what is left and needed, and with a number older than the last sessions asks for a new one', () => {
    expect(pursuitPaceWords({ unit: 'hours', by: '2026-12-25', days_left: 10, state: 'unknown', to_go: 28, needed: { value: 2.8, per: 'day' } }))
      .toBe('28 hours to go in 10 days, about 2.8 a day');
    expect(pursuitPaceWords({ unit: 'hours', by: '2026-12-25', days_left: 10, state: 'not_current' }))
      .toBe('Update your progress to see it: the number on file is older than your last sessions');
  });

  it('gives it a row of its own under the target date, on its own page only, with no field of its own', () => {
    const piano = pursuit('Learn piano', { dates: { target_on: '2026-12-25' }, attributes: { target: '30 hours' } });
    const schedule: YoursPursuitSchedule = { pursuit_id: 'Learn piano', today: '2026-12-15', step: { from: '2026-12-15' }, pace: pace() };
    const rows = pursuitFacts(piano, 'page', undefined, schedule);
    expect(rows.map(([name]) => name)).toEqual(['Target', 'Target date', 'Pace', 'How often', 'Next step']);
    expect(rows.find(([name]) => name === 'Pace')).toEqual(['Pace', 'Far behind: 28 hours to go in 10 days, about 2.8 a day; 0.2 a day so far']);
    expect(pursuitFacts(piano, 'line', undefined, schedule).map(([name]) => name)).not.toContain('Pace');
    expect(pursuitFacts(piano, 'page', undefined, { ...schedule, pursuit_id: 'Learn Spanish' }).map(([name]) => name)).not.toContain('Pace');
    const plain: YoursPursuitSchedule = { pursuit_id: 'Learn piano', today: '2026-12-15', step: { from: '2026-12-15' } };
    expect(pursuitFacts(piano, 'page', undefined, plain).map(([name]) => name)).not.toContain('Pace');
  });
});

// 2026-12-07 (D-342 §43; the owner, of a summary on each pursuit: "I do have concerns that it will backfire and steer model in
// unexpected way", then "go") — how a pursuit has gone, on its own page and for the owner alone.
describe('2026-12-07 — a pursuit\'s page says how it has gone (D-342 §43)', () => {
  const day = yoursCalendarDate;
  const outline = (patch: Partial<YoursPursuitOutline> = {}): YoursPursuitOutline => ({ pursuit_id: 'Learn piano', sessions: 15, since: '2026-09-01',
    recent: 4, declined: 5, skipped: 3, ...patch });

  it('says the sessions since the first, those in the last two weeks, and the noes and skips', () => {
    expect(pursuitOutlineWords(outline())).toBe(`15 sessions since ${day('2026-09-01')} · 4 in the last 2 weeks · 5 declined, 3 skipped`);
    expect(pursuitOutlineWords(outline({ sessions: 1, recent: 0, declined: 0, skipped: 0 }))).toBe(`1 session since ${day('2026-09-01')} · none in the last 2 weeks`);
    expect(pursuitOutlineWords(outline({ declined: 0 }))).toBe(`15 sessions since ${day('2026-09-01')} · 4 in the last 2 weeks · 3 skipped`);
    expect(pursuitOutlineWords({ pursuit_id: 'Learn piano', sessions: 0, recent: 0, declined: 2, skipped: 1 })).toBe('No sessions yet · 2 declined, 1 skipped');
  });

  it('gives it a row of its own after Pace, on its own page only, with no field of its own', () => {
    const piano = pursuit('Learn piano', { dates: { target_on: '2026-12-25' }, attributes: { target: '30 hours' } });
    const schedule: YoursPursuitSchedule = { pursuit_id: 'Learn piano', today: '2026-12-15', step: { from: '2026-12-15' },
      pace: { unit: 'hours', by: '2026-12-25', days_left: 10, state: 'unknown', to_go: 28, needed: { value: 2.8, per: 'day' } } };
    const rows = pursuitFacts(piano, 'page', undefined, schedule, outline());
    expect(rows.map(([name]) => name)).toEqual(['Target', 'Target date', 'Pace', 'So far', 'How often', 'Next step']);
    expect(rows.find(([name]) => name === 'So far')).toEqual(['So far', `15 sessions since ${day('2026-09-01')} · 4 in the last 2 weeks · 5 declined, 3 skipped`]);
    expect(pursuitFacts(piano, 'page', undefined, undefined, outline()).map(([name]) => name)).toEqual(['Target', 'Target date', 'So far', 'How often']);
    expect(pursuitFacts(piano, 'line', undefined, schedule, outline()).map(([name]) => name)).not.toContain('So far');
    expect(pursuitFacts(piano, 'page', undefined, schedule, outline({ pursuit_id: 'Learn Spanish' })).map(([name]) => name)).not.toContain('So far');
  });
});

describe('2026-12-08 — a pursuit the owner takes off: How often Off, and Milestone ideas off (D-342 §47)', () => {
  // The owner: "I think whether a pursuit is off the shelf is entirely up to the user as long as user is able to take it off".
  it('says on its page that it is Off, with no Days of week after it, and that its milestone ideas are off when they are', () => {
    const piano = pursuit('Learn piano', { settings: { how_often: 'off', days: ['sat', 'sun'], milestone_ideas: false } });
    const rows = pursuitFacts(piano, 'page');
    expect(rows.find(([name]) => name === 'How often')).toEqual(['How often', 'Off: no steps and no evening question', 'settings.how_often']);
    expect(rows.at(-1)).toEqual(['Milestone ideas', 'Off: no milestone ideas for it', 'settings.milestone_ideas']);
    // On, as when unset: no row; and none on the Pursuits tab's line.
    expect(pursuitFacts(pursuit('Learn piano', { settings: { milestone_ideas: true } }), 'page').map(([name]) => name)).not.toContain('Milestone ideas');
    expect(pursuitFacts(piano).map(([name]) => name)).not.toContain('Milestone ideas');
  });
  it('says why no step comes and no evening asks while it is Off', () => {
    const rows = Object.fromEntries(pursuitScheduleRows({ pursuit_id: 'p', today: '2026-12-08', last_done_on: '2026-12-01',
      step: { off: 'how_often_off' }, evening: { off: 'how_often_off' } }));
    expect(rows).toEqual({ 'Next step': 'None: How often is Off', 'Asked in the evening': 'None: How often is Off' });
    // Close the day off, as before.
    expect(Object.fromEntries(pursuitScheduleRows({ pursuit_id: 'p', today: '2026-12-08', step: { from: '2026-12-08' },
      evening: { off: 'close_day_off' } }))['Asked in the evening']).toBe('None while Close the day is off');
  });
  it('keeps both on the form: Off saved as `off`, Milestone ideas sent only when changed, on when unset', () => {
    expect(pursuitDraft().milestone_ideas).toBe(true);
    expect(pursuitPatch({ ...pursuitDraft(), name: 'Learn piano', how_often: 'off', milestone_ideas: false }, undefined, at))
      .toEqual({ name: 'Learn piano', settings: { how_often: 'off', milestone_ideas: false } });
    expect(pursuitPatch({ ...pursuitDraft(), name: 'Learn piano' }, undefined, at)).toEqual({ name: 'Learn piano' });
    const own = pursuit('Learn piano', { settings: { how_often: 'off' } });
    expect(pursuitDraft(own)).toMatchObject({ how_often: 'off', milestone_ideas: true });
    const edit = (patch: Partial<ReturnType<typeof pursuitDraft>>) => changedAssetPatch(pursuitPatch({ ...pursuitDraft(own), ...patch }, own, at), own);
    expect(edit({})).toEqual({});
    expect(edit({ how_often: 'weekly' })).toEqual({ settings: { how_often: 'weekly' } });
    expect(edit({ milestone_ideas: false })).toEqual({ settings: { milestone_ideas: false } });
    const quiet = pursuit('Learn piano', { settings: { milestone_ideas: false } });
    expect(pursuitDraft(quiet).milestone_ideas).toBe(false);
    expect(changedAssetPatch(pursuitPatch({ ...pursuitDraft(quiet), milestone_ideas: true }, quiet, at), quiet)).toEqual({ settings: { milestone_ideas: true } });
  });
});

describe('2026-12-08 — where a pursuit is done, on its form and its page (D-342 §48)', () => {
  // The owner: "if the activity is horse back riding in user's own mansion stable with forest, that two hour gap is fillable".
  const away = pursuit('Horse riding', { anchors: [{ kind: 'place', name: 'Oakfield Riding School' }] });
  it('says on its page where it is done, after why, and nothing on the Pursuits tab\'s line', () => {
    const rows = pursuitFacts(pursuit('Horse riding', { attributes: { why: 'To ride with my daughter' }, anchors: [{ kind: 'place', name: 'Oakfield Riding School' }] }), 'page');
    expect(rows.slice(0, 2)).toEqual([['Why', 'To ride with my daughter', 'attributes.why'], ['Where you do it', 'Oakfield Riding School', 'anchors']]);
    expect(pursuitFacts(away).map(([name]) => name)).not.toContain('Where you do it');
    expect(pursuitFacts(pursuit('Read more'), 'page').map(([name]) => name)).not.toContain('Where you do it');
  });
  it('keeps it as its place: a new one sent, a change replacing it, a cleared one removed, other anchors kept, and none sent unchanged', () => {
    expect(pursuitPatch({ ...pursuitDraft(), name: 'Horse riding', place: ' At home: our stable ' }, undefined, at))
      .toEqual({ name: 'Horse riding', anchors: [{ kind: 'place', name: 'At home: our stable' }] });
    expect(pursuitDraft(away).place).toBe('Oakfield Riding School');
    const edit = (own: Asset, place: string) => changedAssetPatch(pursuitPatch({ ...pursuitDraft(own), place }, own, at), own);
    expect(edit(away, 'Oakfield Riding School')).toEqual({});
    expect(edit(away, 'At home')).toEqual({ anchors: [{ kind: 'place', name: 'At home' }] });
    const marked = pursuit('Horse riding', { anchors: [{ kind: 'identifier', scheme: 'club', value: '42' }, { kind: 'place', name: 'Oakfield', address: '1 Oak Lane' }] });
    expect(edit(marked, '')).toEqual({ anchors: [{ kind: 'identifier', scheme: 'club', value: '42' }] });
    expect(edit(pursuit('Read more'), '')).toEqual({});
  });
  it('reads it in the owner\'s words: its place\'s name, else its address, else none', () => {
    expect(pursuitPlace(pursuit('a', { anchors: [{ kind: 'place', name: ' Oakfield Riding School ', address: '1 Oak Lane' }] }))).toBe('Oakfield Riding School');
    expect(pursuitPlace(pursuit('a', { anchors: [{ kind: 'identifier', scheme: 'x', value: 'y' }, { kind: 'place', address: '1 Oak Lane' }] }))).toBe('1 Oak Lane');
    expect(pursuitPlace(pursuit('a', { anchors: [{ kind: 'place', name: '  ' }] }))).toBeUndefined();
    expect(pursuitPlace(pursuit('a'))).toBeUndefined();
  });
  it('sends nothing for a place left as it was, so its address stays', () => {
    const kept = pursuit('Horse riding', { anchors: [{ kind: 'place', name: 'Oakfield', address: '1 Oak Lane' }] });
    expect(changedAssetPatch(pursuitPatch({ ...pursuitDraft(kept), why: 'To ride with my daughter' }, kept, at), kept)).toEqual({ attributes: { why: 'To ride with my daughter' } });
  });
  it('refuses a place over 200 characters at its field', () => {
    try { pursuitPatch({ ...pursuitDraft(), name: 'Horse riding', place: 'x'.repeat(201) }, undefined, at); expect.unreachable(); }
    catch (error) { expect(error).toBeInstanceOf(PursuitFieldError); expect((error as PursuitFieldError).field).toBe('place'); }
  });
});

describe('2026-12-08 — a pursuit paused until a day, on its page (D-342 §51)', () => {
  it('says its step and its evening are paused until that day, and from when, when that is later', () => {
    const rows = Object.fromEntries(pursuitScheduleRows({ pursuit_id: 'p', today: '2026-12-08', step: { from: '2027-01-01', paused_until: '2027-01-01' },
      evening: { from: '2027-01-01', paused_until: '2027-01-01' } }));
    expect(rows).toEqual({ 'Next step': `Paused until ${yoursCalendarDate('2027-01-01')}`, 'Asked in the evening': `Paused until ${yoursCalendarDate('2027-01-01')}` });
    expect(Object.fromEntries(pursuitScheduleRows({ pursuit_id: 'p', today: '2026-12-08', step: { from: '2027-01-04', paused_until: '2027-01-01' } }))['Next step'])
      .toBe(`Paused until ${yoursCalendarDate('2027-01-01')}, then from ${yoursCalendarDate('2027-01-04')}`);
    // 2026-12-26 — and so its evening.
    expect(Object.fromEntries(pursuitScheduleRows({ pursuit_id: 'p', today: '2026-12-08', step: { from: '2027-01-02', paused_until: '2027-01-01' },
      evening: { from: '2027-01-02', paused_until: '2027-01-01' } }))['Asked in the evening'])
      .toBe(`Paused until ${yoursCalendarDate('2027-01-01')}, then from ${yoursCalendarDate('2027-01-02')}`);
  });
  // 2026-12-11 (D-342 §52; the owner: "yes do the pause lift") — the day it is paused until, which offers End the pause on its
  //   page: its step's, else its evening's; none when it is not paused.
  it('gives the day it is paused until, for End the pause, and none when it is not paused', () => {
    expect(schedulePausedUntil({ pursuit_id: 'p', today: '2026-12-08', step: { from: '2027-01-04', paused_until: '2027-01-01' } })).toBe('2027-01-01');
    expect(schedulePausedUntil({ pursuit_id: 'p', today: '2026-12-08', step: { off: 'no_suggestions' }, evening: { from: '2027-01-01', paused_until: '2027-01-01' } }))
      .toBe('2027-01-01');
    expect(schedulePausedUntil({ pursuit_id: 'p', today: '2026-12-08', step: { from: '2026-12-09' }, evening: { every_evening: true } })).toBeUndefined();
    expect(schedulePausedUntil(undefined)).toBeUndefined();
  });

  // 2026-12-11 (D-342 §53; the owner: "yes go ahead with 1") — Pause on its page, where End the pause is not.
  it('offers Pause for a pursuit not paused that something brings up, and not for one Off, a milestone or one paused', () => {
    const at = (step: YoursPursuitSchedule['step'], evening?: YoursPursuitSchedule['evening']): YoursPursuitSchedule =>
      ({ pursuit_id: 'p', today: '2026-12-11', step, ...(evening ? { evening } : {}) });
    expect(schedulePausable(at({ from: '2026-12-12' }))).toBe(true);
    // No stream suggests it, or it is private to them, yet the evening may still ask: a pause holds that off too.
    expect(schedulePausable(at({ off: 'no_suggestions' }, { every_evening: true }))).toBe(true);
    expect(schedulePausable(at({ off: 'private' }))).toBe(true);
    expect(schedulePausable(at({ off: 'how_often_off' }, { off: 'how_often_off' }))).toBe(false);
    expect(schedulePausable(at({ off: 'milestone' }))).toBe(false);
    expect(schedulePausable(at({ from: '2027-01-04', paused_until: '2027-01-04' }))).toBe(false);
    expect(schedulePausable(at({ off: 'no_suggestions' }, { from: '2027-01-04', paused_until: '2027-01-04' }))).toBe(false);
    expect(schedulePausable(undefined)).toBe(false);
  });
});

// 2026-12-11 (D-342 §56; the owner: "so now we have two patterns: total, best?", then "reaching the goal does not mean that
// the pursuit is stopped, and user may want to keep the pursuit even after the goal is reached").
describe('2026-12-11 — a target is a total or a best, and a target reached keeps the pursuit (D-342 §56 slice 1)', () => {
  const progress = (value: number, unit: string) => ({ progress: { value, unit, as_of: at - 1000, evidence: [] } });
  const sprint = pursuit('Run 100 m in 9.65 s', { attributes: { target: '9.65 s', target_kind: 'best' }, readings: progress(10.2, 's') });
  const half = pursuit('Run a half marathon', { attributes: { target: '21.1 km' }, readings: progress(12, 'km') });
  const schedule = (id: string, patch: Partial<YoursPursuitSchedule> = {}): YoursPursuitSchedule =>
    ({ pursuit_id: id, today: '2026-12-11', step: { from: '2026-12-11' }, ...patch });

  it('names a best as one on its line, and reads its unit spelt another way as the same', () => {
    expect(pursuitFacts(sprint)).toContainEqual(['Progress', 'Best 10.2 s; target 9.65 s', 'readings.progress']);
    expect(pursuitFacts(pursuit('Run', { attributes: { target: '21.1 km' }, readings: progress(12, 'kilometres') })))
      .toContainEqual(['Progress', '12 of 21.1 kilometres', 'readings.progress']);
    expect(pursuitFacts(pursuit('Spanish', { attributes: { target: '20 Units' }, readings: progress(7, 'unit') })))
      .toContainEqual(['Progress', '7 of 20 unit', 'readings.progress']);
    // Another size of the same measure: each as the owner wrote it, not 1200 of 1800 minutes.
    const piano = pursuit('Practise piano', { attributes: { target: '30 hours' }, readings: progress(1200, 'minutes') });
    expect(pursuitFacts(piano)).toContainEqual(['Progress', '1200 minutes', 'readings.progress']);
    expect(pursuitFacts(piano)).toContainEqual(['Target', '30 hours', 'attributes.target']);
    const fiveK = pursuit('Run 5 km in 25 min', { attributes: { target: '25 min', target_kind: 'best' }, readings: progress(1560, 's') });
    expect(pursuitFacts(fiveK)).toContainEqual(['Target', '25 min, a best', 'attributes.target']);
  });

  it('says on its page that the target is a best, and reached when its server says so', () => {
    expect(pursuitFacts(sprint, 'page')).toContainEqual(['Target', '9.65 s, a best', 'attributes.target']);
    expect(pursuitFacts(sprint, 'page', undefined, schedule(sprint.id, { target_reached: true })))
      .toContainEqual(['Target', '9.65 s, a best · reached', 'attributes.target']);
    expect(pursuitFacts(half, 'page', undefined, schedule(half.id, { target_reached: true }))).toContainEqual(['Target', '21.1 km · reached', 'attributes.target']);
    // Another pursuit's schedule, or none, says nothing of it; nor does its line.
    expect(pursuitFacts(half, 'page', undefined, schedule(sprint.id, { target_reached: true }))).toContainEqual(['Target', '21.1 km', 'attributes.target']);
    expect(pursuitFacts(half, 'page', undefined, schedule(half.id))).toContainEqual(['Target', '21.1 km', 'attributes.target']);
    expect(pursuitFacts(half, 'line', undefined, schedule(half.id, { target_reached: true }))).toContainEqual(['Progress', '12 of 21.1 km', 'readings.progress']);
  });

  it('leaves its target and its kind out of the Facts list, which its Target row shows', () => {
    expect(PURSUIT_FACTS.has('attributes.target')).toBe(true);
    expect(PURSUIT_FACTS.has('attributes.target_kind')).toBe(true);
  });

  it('reads and saves Counts as: a best said so, a total not, and neither without a target', () => {
    expect(pursuitDraft(sprint).target_kind).toBe('best');
    expect(pursuitDraft(half).target_kind).toBe('total');
    expect(pursuitDraft().target_kind).toBe('total');
    const edit = (own: Asset, patch: Partial<ReturnType<typeof pursuitDraft>>) =>
      changedAssetPatch(pursuitPatch({ ...pursuitDraft(own), ...patch }, own, at), own);
    expect(edit(half, { target_kind: 'best' })).toEqual({ attributes: { target_kind: 'best' } });
    expect(edit(sprint, {})).toEqual({});
    expect(edit(sprint, { target_kind: 'total' })).toEqual({ attributes: { target_kind: null } });
    expect(edit(sprint, { target: '' })).toEqual({ attributes: { target: null, target_kind: null } });
    expect(edit(half, { target: '', target_kind: 'best' })).toEqual({ attributes: { target: null } });
    // A new one: a best is sent with its target; a total is not sent.
    expect(pursuitPatch({ ...pursuitDraft(), name: 'Sprint', progress: '10.2', unit: 's', target: '9.65', target_kind: 'best' }, undefined, at))
      .toMatchObject({ attributes: { target: '9.65 s', target_kind: 'best' } });
    expect(pursuitPatch({ ...pursuitDraft(), name: 'Read', progress: '3', unit: 'books', target: '20' }, undefined, at).attributes)
      .toEqual({ target: '20 books' });
  });
});
