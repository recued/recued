/** D-419 §5.11 — what a goal asked its owner: what each step reaches, whether another may be asked, and what became of it. */
import { describe, expect, it } from 'vitest';

import { GOAL_NOES_IN_A_ROW, GOAL_REFUSED_FOR_MS, goalAnswersBack, goalAskRefused, goalNoted, goalRefusals, goalSilences, settleGoalActs } from '../goal-acts.js';
import { goalEmailId, type GoalCameBack } from '../goal-email.js';
import type { GoalWaitOutcome } from '../goal-look.js';
import type { GoalActKept } from '../goal-store.js';
import { goalActionPath, goalPackTarget, goalTargetsMeet, goalTargetsOf } from '../goal-targets.js';

const NOW = Date.UTC(2026, 11, 22, 12); const HOUR = 3_600_000; const DAY = 24 * HOUR;
const EMAIL = 'goal.send_email'; const MAKE = 'recued_op_recued-core.airtable.record.create';
let made = 0;
const ask = (over: Partial<GoalActKept> = {}): GoalActKept => {
  made += 1;
  return { act_id: `act_${String(made)}`, goal_id: 'g', wake_id: 'w', at: NOW - HOUR, kind: 'ask', state: 'waiting', ref: `run_${String(made)}`,
    text: 'Email to billing@acme.example: Invoice 12', tool: EMAIL, targets: ['to:billing@acme.example'], content: `c${String(made)}`, ...over };
};
const no = (over: Partial<GoalActKept> = {}): GoalActKept => ask({ state: 'refused', settled_at: NOW - HOUR, ...over });
const wants = (targets: string[], over: { tool?: string; content?: string } = {}) => ({ tool: EMAIL, content: 'new', targets, ...over });
const refused = (what: ReturnType<typeof wants>, from: Partial<Parameters<typeof goalAskRefused>[1]> = {}): string | undefined =>
  goalAskRefused(what, { now: NOW, time_zone: 'UTC', mine: ['me@owner.example'], acts: [], waiting: [], refused: [], ...from });

describe('what a step reaches', () => {
  it('⛔ is the record its own path ends at, never the place that record is kept in', () => {
    const update = goalActionPath('record.update', '/v0/{{base_id}}/{{table_id_or_name}}/{{record_id}}');
    expect(update).toEqual({ record: 'record_id', places: ['base_id', 'table_id_or_name'] });
    expect(goalTargetsOf({ base_id: 'app1', table_id_or_name: 'Leads', record_id: 'rec1' }, update)).toEqual(['id:rec1']);
    // Something new in a place is not the place: two rows added to one table are two things.
    const create = goalActionPath('record.create', '/v0/{{base_id}}/{{table_id_or_name}}');
    expect(goalTargetsOf({ base_id: 'app1', table_id_or_name: 'Leads', 'body.fields': { Name: 'Acme' } }, create)).toEqual([]);
    expect(goalActionPath('card.create', '/1/boards/{{id}}/cards')).toEqual({ places: ['id'] });
    // But a note on a deal, or a message in a channel, is about the deal and reaches the channel.
    expect(goalTargetsOf({ id: 5, body: 'Call them' }, goalActionPath('note.create', '/v1/deals/{{id}}/notes'))).toEqual(['id:5']);
    expect(goalTargetsOf({ channel_id: 'C1' }, goalActionPath('message.create', '/channels/{{channel_id}}/messages'))).toEqual(['id:C1']);
    // The place itself, when that is what a step changes.
    expect(goalTargetsOf({ project_id: 'p1' }, goalActionPath('project.update', '/projects/{{project_id}}'))).toEqual(['id:p1']);
    // An argument its path names the record by, whatever it is called.
    expect(goalTargetsOf({ owner: 'acme', repo: 'site', issue_number: 7 }, goalActionPath('issue.close', '/repos/{{owner}}/{{repo}}/issues/{{issue_number}}'))).toEqual(['id:7']);
  });

  it('without a path, is every address in it and every id that is not a place\'s, however the app writes them', () => {
    expect(goalTargetsOf({ dealId: 'd1', idCard: 'c1', contact_ids: ['p1', 'p2'], ticket_gid: 9, teamId: 't', idBoard: 'b', project_id: 'x', 'body.parent.database_id': 'db', width: 3, idea: 'no' }))
      .toEqual(['id:d1', 'id:c1', 'id:p1', 'id:p2', 'id:9']);
    expect(goalTargetsOf(['Remind <Ana@Acme.example>, and bo@acme.example.'])).toEqual(['to:ana@acme.example', 'to:bo@acme.example']);
  });

  it('two people at one company are one client; the owner\'s own address and a free mail service say nothing', () => {
    expect(goalTargetsMeet(['to:ana@acme.example'], ['to:bo@acme.example'])).toBe(true);
    expect(goalTargetsMeet(['to:ana@gmail.com'], ['to:bo@gmail.com'])).toBe(false);
    expect(goalTargetsMeet(['to:me@owner.example'], ['to:me@owner.example', 'to:ana@acme.example'], ['me@owner.example'])).toBe(false);
    expect(goalTargetsMeet(['to:bo@owner.example'], ['to:ana@owner.example'], ['me@owner.example'])).toBe(false);
  });
});

describe('⛔ whether it may be asked', () => {
  it('not while the same person, company or record waits, in the goal or in one of its automations', () => {
    expect(refused(wants(['to:billing@globex.example']), { acts: [ask()] })).toBeUndefined();
    expect(refused(wants(['to:director@acme.example']), { acts: [ask()] })).toMatch(/^Not asked\. The user has not answered what you already asked today: Email to billing@acme\.example: Invoice 12\. Wait/u);
    expect(refused(wants(['to:billing@acme.example']), { waiting: [{ name: 'Remind late payers', text: 'Reminder to Acme', targets: ['to:billing@acme.example'] }] }))
      .toMatch(/^Not asked\. The automation “Remind late payers” already waits for the user's yes on this: Reminder to Acme\./u);
  });

  it('one that waits says how it is taken back, and once it is, a better one may be asked for the same person', () => {
    const waits = ask();
    expect(refused(wants(['to:billing@acme.example']), { acts: [waits] })).toMatch(new RegExp(`take it back first with goal\\.take_back, by its id ${waits.act_id}\\.$`, 'u'));
    expect(refused(wants(['to:billing@acme.example']), { acts: [{ ...waits, state: 'gone', settled_at: NOW }] })).toBeUndefined();
  });

  it('a new row beside another that waits may; word for word the same row may not', () => {
    const waits = ask({ tool: MAKE, targets: [], content: 'acme', text: 'Create one Airtable record: Acme' });
    expect(refused(wants([], { tool: MAKE, content: 'globex' }), { acts: [waits] })).toBeUndefined();
    expect(refused(wants([], { tool: MAKE, content: 'acme' }), { acts: [waits] })).toMatch(/^Not asked\. The user has not answered/u);
    expect(refused(wants([], { tool: MAKE, content: 'acme' }), { acts: [{ ...waits, state: 'refused', settled_at: NOW - HOUR }] })).toMatch(/^Not asked\. The user said no to this today/u);
  });

  it('a no stands a week for the same person or record; with their note, only for the very same step', () => {
    expect(refused(wants(['to:billing@acme.example']), { acts: [no()] })).toMatch(/said no to this today: .+ Go on without it\.$/u);
    expect(refused(wants(['to:billing@acme.example']), { acts: [no({ settled_at: NOW - GOAL_REFUSED_FOR_MS })] })).toBeUndefined();
    const noted = no({ note: 'Say it shorter', content: 'long' });
    expect(refused(wants(['to:billing@acme.example'], { content: 'short' }), { acts: [noted] })).toBeUndefined();
    expect(refused(wants(['to:billing@acme.example'], { content: 'long' }), { acts: [noted] })).toMatch(/Their note: Say it shorter\. Go on without it\.$/u);
    // And what they refused in an automation is not done another way.
    const refusals = goalRefusals([{ at: NOW - 8 * DAY, text: 'old', targets: ['to:x@old.example'] }], [{ text: 'Reminder to Acme', targets: ['to:billing@acme.example'] }], NOW);
    expect(refusals).toHaveLength(1);
    expect(refused(wants(['to:director@acme.example']), { refused: refusals })).toMatch(/said no to this in an automation today: Reminder to Acme\. Do not do it another way\.$/u);
  });

  it('⛔ what their note said stands for the turns after the one that worked from it, while it is their newest answer there', () => {
    const noted = no({ note: 'Leave Acme to the reminders', settled_at: NOW - DAY });
    const stands = (acts: GoalActKept[], turned_at: number | undefined = NOW - HOUR, target = 'to:billing@acme.example'): string | undefined =>
      goalNoted([target], { acts, mine: ['me@owner.example'], turned_at })?.act_id;
    expect(stands([noted])).toBe(noted.act_id);
    // Not for the turn their answer woke, which works from it, nor where there was no other turn.
    expect(stands([noted], NOW - 2 * DAY)).toBeUndefined(); expect(goalNoted(noted.targets, { acts: [noted], mine: [], turned_at: undefined })).toBeUndefined();
    // Another person at that company is the same client, and one elsewhere is not. A suggestion is about its automation.
    expect(stands([noted], NOW - HOUR, 'to:director@acme.example')).toBe(noted.act_id); expect(stands([noted], NOW - HOUR, 'to:billing@globex.example')).toBeUndefined();
    const daily = no({ note: 'Not every day', settled_at: NOW - DAY, tool: 'goal.suggest', targets: ['automation:remind'] });
    expect(stands([noted, daily], NOW - HOUR, 'automation:remind')).toBe(daily.act_id);
    // Their yes since then has the last word, in the order they answered. What nobody answered, or it took back, says nothing.
    const yes = ask({ state: 'done', at: NOW - 3 * DAY, settled_at: NOW - 2 * HOUR }); expect(stands([noted, yes])).toBeUndefined();
    expect(stands([{ ...yes, settled_at: NOW - 2 * DAY }, noted])).toBe(noted.act_id);
    for (const state of ['waiting', 'gone', 'lapsed'] as const) expect(stands([ask({ state, settled_at: NOW - 2 * HOUR }), noted])).toBe(noted.act_id);
    // Without a note, a no has its own rule.
    expect(stands([no({ settled_at: NOW - 2 * HOUR }), noted])).toBeUndefined();
  });

  it('some noes in a row to one kind of step are a no to that kind of step, until a yes, a note or a week', () => {
    const noes = Array.from({ length: GOAL_NOES_IN_A_ROW }, (_, n) => no({ tool: MAKE, targets: [], settled_at: NOW - (n + 1) * HOUR }));
    const row = wants([], { tool: MAKE });
    const three = 'Not asked. The user said no the last 3 times you asked for this kind of step. Go on without it.';
    expect(refused(row, { acts: noes })).toBe(three);
    // ⛔ One it took back itself is no answer: it does not get around the noes by asking and taking back.
    expect(refused(row, { acts: [ask({ tool: MAKE, targets: [], state: 'gone', settled_at: NOW }), ...noes] })).toBe(three);
    expect(refused(wants(['to:billing@acme.example']), { acts: noes })).toBeUndefined();
    expect(refused(row, { acts: noes.slice(1) })).toBeUndefined();
    expect(refused(row, { acts: [ask({ tool: MAKE, targets: [], state: 'done', settled_at: NOW }), ...noes] })).toBeUndefined();
    expect(refused(row, { acts: [{ ...noes[0]!, note: 'Not that one' }, ...noes.slice(1)] })).toBeUndefined();
    expect(refused(row, { acts: noes.map((act) => ({ ...act, settled_at: act.settled_at! - GOAL_REFUSED_FOR_MS })) })).toBeUndefined();
  });
});

describe('what became of it', () => {
  const settled = (act: GoalActKept, from: Partial<Parameters<typeof settleGoalActs>[1]>) => settleGoalActs([act], { now: NOW, asks: new Map(), outcomes: {}, tasks: new Map(), packHere: () => false, ...from });
  const said = (act: GoalActKept, outcome: Parameters<typeof settleGoalActs>[1]['outcomes'][string]) => settled(act, { outcomes: { [act.ref]: outcome } });

  it('waits while its approval is open, and is kept under the one that took its place', () => {
    const act = ask({ ask_id: 'ask_1' });
    expect(settled(act, { asks: new Map([[act.ref, { ask_id: 'ask_1' }]]) }).acts).toEqual([]);
    expect(settled(act, { asks: new Map([[act.ref, { ask_id: 'ask_2' }]]) })).toMatchObject({ acts: [{ state: 'waiting', ask_id: 'ask_2' }], lines: [] });
  });

  it('⛔ a yes counts once how it ended is known: done, not through, or not known', () => {
    const act = ask({ text: 'Create one Airtable record: Acme', tool: MAKE });
    expect(said(act, { outcome: 'yes', at: NOW - 60_000 }).acts).toEqual([]);
    expect(said(act, { outcome: 'yes', ended: 'done' })).toMatchObject({ acts: [{ state: 'done' }], lines: [{ text: 'You said yes, and it is done: Create one Airtable record: Acme.' }], reasons: ['answered'] });
    expect(said({ ...act, ended: 'failed', note: 'The mailbox refused it.' }, { outcome: 'yes' })).toMatchObject({ acts: [{ state: 'failed' }], lines: [{ text: 'You said yes, but it did not go through: Create one Airtable record: Acme. The mailbox refused it.' }] });
    const unsure = { acts: [{ state: 'unsure' }], lines: [{ text: 'You said yes, but Recued could not tell whether it was done: Create one Airtable record: Acme. Look there before it is asked again.' }] };
    expect(said({ ...act, ended: 'unsure' }, { outcome: 'yes' })).toMatchObject(unsure);
    // What they wrote beside it: what was shown is done, and the goal reads the rest.
    expect(said(act, { outcome: 'yes', ended: 'done', note: 'Next time in German' })).toMatchObject({ acts: [{ state: 'done', note: 'Next time in German' }],
      lines: [{ text: 'You said yes, and it is done: Create one Airtable record: Acme. Your note: Next time in German.' }] });
    expect(said({ ...act, ended: 'failed', note: 'The mailbox refused it.' }, { outcome: 'yes', note: 'Be quick' })).toMatchObject({ acts: [{ state: 'failed', note: 'The mailbox refused it.' }],
      lines: [{ text: 'You said yes, but it did not go through: Create one Airtable record: Acme. The mailbox refused it. Your note: Be quick.' }] });
    // Its end is kept a moment before the goal is told why, and a look in between waits for that. Untold, it still failed.
    expect(said(act, { outcome: 'yes', ended: 'failed', ended_at: NOW - 1_000, at: NOW - 60_000 }).acts).toEqual([]);
    expect(said({ ...act, ended: 'failed', note: 'The mailbox refused it.' }, { outcome: 'yes', ended: 'failed', ended_at: NOW - 1_000 })).toMatchObject({ acts: [{ state: 'failed', note: 'The mailbox refused it.' }] });
    expect(said(act, { outcome: 'yes', ended: 'failed', ended_at: NOW - 2 * 60_000 })).toMatchObject({ acts: [{ state: 'failed' }], lines: [{ text: 'You said yes, but it did not go through: Create one Airtable record: Acme.' }] });
    // A server that stopped in between told nobody: an hour later it is not known either.
    expect(said(act, { outcome: 'yes', at: NOW - HOUR })).toMatchObject(unsure);
  });

  // Live, 2026-12-23 to 26: five turns started for a yes to an email, and three of them only wrote on the goal's page that it had gone.
  it.each<[string, Partial<GoalActKept>, GoalWaitOutcome, boolean]>([
    ['a yes to an email, whose answer wakes it', {}, { outcome: 'yes', ended: 'done' }, false],
    ['a yes to an automation it suggested', { tool: 'goal.suggest' }, { outcome: 'yes', ended: 'done' }, false],
    ['a no to an email', {}, { outcome: 'no' }, false],
    ['a no to a change in one of their apps', { tool: MAKE }, { outcome: 'no' }, false],
    ['⛔ a yes to a change in one of their apps, which its next step may stand on', { tool: MAKE }, { outcome: 'yes', ended: 'done' }, true],
    ['⛔ a yes to a time in their calendar', { tool: 'calendar.create' }, { outcome: 'yes', ended: 'done' }, true],
    ['⛔ a yes with a note', {}, { outcome: 'yes', ended: 'done', note: 'Next time in German' }, true],
    ['⛔ a no with a note', {}, { outcome: 'no', note: 'Too pushy' }, true],
    ['⛔ a yes to an email that did not go', {}, { outcome: 'yes', ended: 'failed' }, true],
    ['⛔ a yes nobody can tell the end of', {}, { outcome: 'yes', at: NOW - HOUR }, true],
    ['⛔ no answer in time', {}, { outcome: 'expired' }, true],
  ])('what starts a turn at once, and what its next one takes up: %s', (_what, over, outcome, at_once) => {
    const { acts, lines, reasons } = said(ask(over), outcome);
    expect([acts.length, reasons]).toEqual([1, at_once ? ['answered'] : []]);
    expect(lines).toEqual([{ kind: 'approval', text: expect.any(String), ...(at_once ? { would_start: 'answered' } : { later: true }) }]);
  });

  it('a no, no answer, and one nothing says the end of', () => {
    const act = ask();
    expect(said(act, { outcome: 'no', note: 'Too pushy' }).lines[0]!.text).toBe('You said no: Email to billing@acme.example: Invoice 12. Your note: Too pushy.');
    expect(said(act, { outcome: 'expired' })).toMatchObject({ acts: [{ state: 'lapsed' }] });
    expect(settled(act, {})).toMatchObject({ acts: [{ state: 'gone' }] });
    // Asked a moment ago: its approval is still being raised.
    expect(settled({ ...act, at: NOW - 1_000 }, {}).acts).toEqual([]);
  });

  it('a task: done, or off the list', () => {
    const task = ask({ kind: 'task', text: 'Call Acme', ref: 'task_1' });
    expect(settled(task, { tasks: new Map([['task_1', 'open']]) }).acts).toEqual([]);
    expect(settled(task, { tasks: new Map([['task_1', 'done']]) })).toMatchObject({ acts: [{ state: 'done' }], reasons: ['task_done'] });
    expect(settled(task, { tasks: new Map([['task_1', 'gone']]) }).lines[0]!.text).toBe('A task it gave you is off your list: Call Acme.');
  });

  it('⛔ a task to add a pack: done once the pack is there, ticked off or not; any other task on that pack\'s page is not', () => {
    const task = ask({ kind: 'task', text: 'Add Kit Hire', ref: 'task_1', targets: [goalPackTarget('kit-hire')], opens: { kind: 'pack', slug: 'kit-hire', name: 'Kit Hire' } });
    const open = new Map([['task_1', 'open']] as const); const here = (slug: string): boolean => slug === 'kit-hire';
    expect(settled(task, { tasks: open }).acts).toEqual([]);
    expect(settled(task, { tasks: open, packHere: here })).toMatchObject({ acts: [{ state: 'done' }], reasons: ['task_done'], lines: [{ kind: 'task', text: '“Kit Hire” is there now, as it asked.' }] });
    expect(settled({ ...task, targets: [goalPackTarget('tool-shed')] }, { tasks: open, packHere: here }).acts).toEqual([]);
    expect(settled({ ...task, targets: [] }, { tasks: open, packHere: here }).acts).toEqual([]);
    // Ticked off as well: said once, as theirs.
    expect(settled(task, { tasks: new Map([['task_1', 'done']]), packHere: here }).lines.map((line) => line.text)).toEqual(['You did what it asked of you: Add Kit Hire.']);
  });
});

describe('what came back to the emails it sent', () => {
  const TO = 'billing@acme.example';
  const came = (over: Partial<GoalCameBack> = {}): GoalCameBack => ({ slug: 'work', record_id: 'mail:1', subject: 'Re: Invoice 12', received_at: NOW - 1_000, from: TO, ...over });
  const sent = (over: Partial<GoalActKept> = {}): GoalActKept => ask({ state: 'done', settled_at: NOW - HOUR, ...over });

  it('is one line and one reason for each answer, by whoever wrote it', () => {
    const act = sent(); const asked: unknown[] = [];
    const now = goalAnswersBack([act], (one) => { asked.push(one); return came(); }, NOW);
    expect(asked).toEqual([{ to: TO, reconciliation_id: goalEmailId('g', act.content!), at: NOW - HOUR }]);
    expect(now).toEqual({ acts: [{ ...act, came_back: came(), came_back_at: NOW }], lines: [{ kind: 'reply', text: `${TO} answered its email: “Re: Invoice 12”.`, would_start: 'replied' }], reasons: ['replied'] });
    const line = (over: Partial<GoalCameBack>): string | undefined => goalAnswersBack([sent()], () => came(over), NOW).lines[0]?.text;
    expect(line({ from: 'ana@acme.example' })).toBe(`ana@acme.example answered its email to ${TO}: “Re: Invoice 12”.`);
    expect(line({ subject: ' ' })).toBe(`${TO} answered its email.`);
    expect(line({ subject: 'x'.repeat(300) })).toHaveLength(`${TO} answered its email: “”.`.length + 120);
    expect(goalAnswersBack([sent()], () => came({ from: 'mailer-daemon@acme.example', undelivered: true }), NOW))
      .toMatchObject({ lines: [{ text: `Its email to ${TO} did not arrive.`, would_start: 'returned' }], reasons: ['returned'] });
  });

  it('⛔ says each once: the same answer to two emails is the later one\'s, and what was said before is not said again', () => {
    const [last, first] = [sent(), sent()];
    expect(goalAnswersBack([last, first], () => came(), NOW).acts.map((act) => act.act_id)).toEqual([last.act_id]);
    const said = { ...last, came_back: came() };
    expect(goalAnswersBack([said, first], () => came(), NOW).lines).toEqual([]);
    // A later one of theirs is news again; an older one that comes in late is not.
    expect(goalAnswersBack([said], () => came({ record_id: 'mail:2', received_at: NOW }), NOW).lines).toHaveLength(1);
    expect(goalAnswersBack([said], () => came({ record_id: 'mail:0', received_at: NOW - HOUR }), NOW).lines).toEqual([]);
  });

  it('⛔ only of an email that went out, or may have', () => {
    const none = (act: GoalActKept): unknown[] => [...goalAnswersBack([act], () => came(), NOW).lines];
    for (const state of ['waiting', 'refused', 'failed', 'lapsed', 'gone'] as const) expect(none(sent({ state }))).toEqual([]);
    expect(none(sent({ tool: MAKE }))).toEqual([]);
    expect(none(sent({ at: NOW - 91 * DAY }))).toEqual([]);
    expect(none(sent({ state: 'unsure' }))).toHaveLength(1);
  });
});

describe('the emails nobody has answered', () => {
  const TO = 'billing@acme.example';
  const sent = (days: number, over: Partial<GoalActKept> = {}): GoalActKept => ask({ state: 'done', at: NOW - days * DAY - HOUR, settled_at: NOW - days * DAY, ...over });
  /** For how many days each has waited, of those a turn is told of. */
  const told = (acts: readonly GoalActKept[], { left = 60, waiting = [] as string[], silent = (email: { readonly at: number }): number | undefined => email.at } = {}): number[] =>
    [...goalSilences(acts, silent, { now: NOW, days_left: left, waiting }).values()];

  it('are told of after five days, and after three once the goal has two weeks or less', () => {
    expect(told([sent(4.9)])).toEqual([]); expect(told([sent(5)])).toEqual([5]); expect(told([sent(6.9)])).toEqual([6]);
    expect(told([sent(3)], { left: 15 })).toEqual([]); expect(told([sent(3)], { left: 14 })).toEqual([3]); expect(told([sent(2.9)], { left: 1 })).toEqual([]);
  });

  it('⛔ are news to one turn, and to another only after as long again', () => {
    const heard = (days: number, ago: number): GoalActKept => sent(days, { silence_told_at: NOW - ago * DAY });
    expect(told([heard(7, 0.1)])).toEqual([]); expect(told([heard(11, 4.9)])).toEqual([]); expect(told([heard(12, 5)])).toEqual([12]);
    // The owner's side wrote again since: five days of silence begin anew.
    expect(told([heard(12, 7)], { silent: () => NOW - 4 * DAY })).toEqual([]); expect(told([heard(12, 7)], { silent: () => NOW - 5 * DAY })).toEqual([5]);
  });

  it('are counted from when the owner\'s side last wrote to them, and are none once somebody answered', () => {
    expect(told([sent(9)], { silent: () => NOW - 2 * DAY })).toEqual([]); expect(told([sent(9)], { silent: () => NOW - 6 * DAY })).toEqual([6]);
    expect(told([sent(9)], { silent: () => undefined })).toEqual([]);
    const asked: unknown[] = []; const act = sent(9);
    told([act], { silent: (email) => { asked.push(email); return undefined; } });
    expect(asked).toEqual([{ to: TO, reconciliation_id: goalEmailId('g', act.content!), at: NOW - 9 * DAY }]);
  });

  it('are the last to each person, each by its own id', () => {
    const [last, first, other] = [sent(6), sent(12), sent(8, { targets: ['to:ana@globex.example'] })];
    expect([...goalSilences([last, other, first], (email) => email.at, { now: NOW, days_left: 60, waiting: [] })]).toEqual([[last.act_id, 6], [other.act_id, 8]]);
  });

  it('⛔ not while one to them waits for its owner, after a fresh no to one, of what never went, or of anything but an email', () => {
    expect(told([ask(), sent(9)])).toEqual([]);
    // A step of one of its automations waits for a yes to write to them: that asks them already.
    expect(told([sent(9)], { waiting: ['id:inv_1', `to:${TO}`] })).toEqual([]); expect(told([sent(9)], { waiting: ['to:ana@globex.example'] })).toEqual([9]);
    expect(told([no({ settled_at: NOW - 2 * DAY }), sent(9)])).toEqual([]); expect(told([no({ settled_at: NOW - GOAL_REFUSED_FOR_MS }), sent(9)])).toEqual([9]);
    for (const state of ['failed', 'lapsed', 'gone', 'unsure'] as const) { expect(told([sent(9, { state })])).toEqual([]); expect(told([sent(6, { state }), sent(9)])).toEqual([9]); }
    expect(told([sent(9, { tool: MAKE })])).toEqual([]); expect(told([sent(91)])).toEqual([]);
  });

  it('⛔ never one that came back undelivered, or was answered, also when nothing in the mailbox says so any more', () => {
    const back: GoalCameBack = { slug: 'work', record_id: 'mail:1', from: TO, subject: 'Re', received_at: NOW - 8 * DAY };
    expect(told([sent(9, { came_back: { ...back, undelivered: true } })])).toEqual([]); expect(told([sent(9, { came_back: back })])).toEqual([]);
    expect(told([sent(6), sent(9, { came_back: back })])).toEqual([6]);
  });

  it('⛔ not after three in a row: another email is no way forward then', () => {
    expect(told([sent(6), sent(12)])).toEqual([6]); expect(told([sent(6), sent(12), sent(18)])).toEqual([]);
    // They had answered the first one, so only two went unanswered since.
    const came_back: GoalCameBack = { slug: 'work', record_id: 'mail:1', from: TO, subject: 'Re', received_at: NOW - 17 * DAY };
    expect(told([sent(6), sent(12), sent(18, { came_back })])).toEqual([6]);
  });
});
