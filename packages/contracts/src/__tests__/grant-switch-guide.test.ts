/** D-327 follow-on — the owner-facing text for every Recued switch on a contract.
 *
 *  ⛔ COMPLETE OR IT IS NOT A GUIDE. The Contracts page and the public docs page are
 *  both built from `grant-switch-guide.ts`; a switch without an entry reaches the
 *  owner as a bare id, which is the complaint this exists to answer ("each op should
 *  have a tooltip … for the work/work-entity requirement it is unclear").
 *
 *  ⛔ A NEED MUST BE SOMETHING AN AGREEMENT CAN SWITCH ON. An AI tool's `needs` tells
 *  the owner what else to allow. A need that no agreement can grant (an op kept off
 *  every door, or a name that is not a switch) would send them looking for a control
 *  that does not exist. */

import { describe, expect, it } from 'vitest';

import { TIER1_TOOL_DESCRIPTORS, TIER1_TOOL_NAMES } from '../chat.js';
import {
  COLLECTION_GUIDE,
  KERNEL_OP_GUIDE,
  TIER1_TOOL_GUIDE,
  grantSwitchText,
  toolsNeedingSwitch,
  isTier1RecordLabel,
  tier1CallDetails,
  tier1CallsDetails,
  tier1CallsTitle,
  tier1SharedTitle,
  tier1CallTitle,
  tier1DetailLabel,
} from '../grant-switch-guide.js';
import { renderBatchItemsBlock } from '../batched-approval.js';
import { approvalValueLabel } from '../ask-detail-label.js';
import { PURSUIT_CLASS_ID } from '../yours.js';
import { collectionGrantEntry, primitiveGrantEntry } from '../grant-entry.js';
import { SITUATION_HISTORY_COLLECTIONS } from '../grant-resolve.js';
import { isGrantableKernelOp, isRegisteredKernelOp, KERNEL_OP_REGISTRY } from '../kernel-op-registry.js';
import { READABLE_COLLECTIONS } from '../read-collection-grant.js';

const SWITCHABLE_COLLECTIONS: readonly string[] = [...READABLE_COLLECTIONS, ...SITUATION_HISTORY_COLLECTIONS];

const allTexts = (): Array<{ key: string; title: string; summary: string; note?: string }> => [
  ...Object.entries(KERNEL_OP_GUIDE).map(([key, v]) => ({ key, ...v })),
  ...Object.entries(TIER1_TOOL_GUIDE).map(([key, v]) => ({
    key, title: v.title, summary: v.summary, ...(v.note !== undefined ? { note: v.note } : {}),
  })),
  ...Object.entries(COLLECTION_GUIDE).map(([key, v]) => ({ key, ...v })),
];

const sentences = (text: string): string[] =>
  text.split(/(?<=[.!?])\s+/).map((s) => s.trim()).filter(Boolean);
const words = (sentence: string): number => sentence.split(/\s+/).filter(Boolean).length;

describe('grant switch guide — complete', () => {
  it('has text for every Recued operation, and for nothing else', () => {
    const ops = KERNEL_OP_REGISTRY.map((k) => k.op).sort();
    expect(Object.keys(KERNEL_OP_GUIDE).sort()).toEqual(ops);
  });

  it('has text for every AI tool, and for nothing else', () => {
    expect(Object.keys(TIER1_TOOL_GUIDE).sort()).toEqual([...TIER1_TOOL_NAMES].sort());
  });

  it('has text for every collection a contract can switch, and for nothing else', () => {
    expect(Object.keys(COLLECTION_GUIDE).sort()).toEqual([...SWITCHABLE_COLLECTIONS].sort());
  });
});

describe('grant switch guide — every need is a switch an agreement can turn on', () => {
  for (const [tool, guide] of Object.entries(TIER1_TOOL_GUIDE)) {
    for (const need of guide.needs) {
      it(`${tool} → ${need.entry}`, () => {
        if (need.entry.startsWith('data.')) {
          expect(SWITCHABLE_COLLECTIONS).toContain(need.entry.slice('data.'.length));
          return;
        }
        expect(isRegisteredKernelOp(need.entry)).toBe(true);
        expect(isGrantableKernelOp(need.entry)).toBe(true);
      });
    }
  }

  it('names each need at most once per tool', () => {
    for (const guide of Object.values(TIER1_TOOL_GUIDE)) {
      const entries = guide.needs.map((n) => n.entry);
      expect(new Set(entries).size).toBe(entries.length);
    }
  });
});

describe('grant switch guide — plain enough for the page and the docs', () => {
  it('keeps every title short and unpunctuated', () => {
    for (const { key, title } of allTexts()) {
      expect(title.length, key).toBeGreaterThan(0);
      expect(title.length, `${key}: ${title}`).toBeLessThanOrEqual(42);
      expect(title, key).not.toMatch(/[.;:]$/);
    }
  });

  it('writes every summary and note as whole, short sentences', () => {
    for (const { key, summary, note } of allTexts()) {
      for (const text of [summary, ...(note !== undefined ? [note] : [])]) {
        expect(text, key).toMatch(/[.]$/);
        // The docs style: no semicolons, and no dash joining two clauses.
        expect(text, key).not.toMatch(/;| — | – /);
        for (const sentence of sentences(text)) {
          expect(words(sentence), `${key}: ${sentence}`).toBeLessThanOrEqual(20);
        }
      }
    }
  });

  it('never shows the owner an internal word the docs style replaces', () => {
    // `STYLE.md` swaps these out on every public page; a tooltip is a public page.
    const banned = /\b(warehouse|tombstone|idempotent|upsert|canonical|FTS5|SQLite|CAS|hot[- ]field|dispatch|invoke|execute|persist|utili[sz]e)\b/i;
    for (const { key, title, summary, note } of allTexts()) {
      expect(`${title} ${summary} ${note ?? ''}`, key).not.toMatch(banned);
    }
  });
});

describe('grant switch guide — lookups', () => {
  it('finds the text for each kind of entry key', () => {
    expect(grantSwitchText('core.work-entity.task.create')?.title).toBe('Create a task');
    expect(grantSwitchText(primitiveGrantEntry('work.create'))?.title).toBe('Add a task, note or more');
    expect(grantSwitchText(collectionGrantEntry('task'))?.title).toBe('Your tasks');
  });

  it('has no text for a pack op, a recipe or a topic, which carry their own', () => {
    expect(grantSwitchText('recued-core.quickbooks.invoice.read')).toBeUndefined();
    expect(grantSwitchText('recipe.recued-core/overdue-invoice-chase')).toBeUndefined();
    expect(grantSwitchText('enrichment.deal_risk')).toBeUndefined();
    // An inherited Object member is not an op.
    expect(grantSwitchText('constructor')).toBeUndefined();
  });

  it('answers which AI tools stop working when a switch goes off', () => {
    expect(toolsNeedingSwitch('core.work-entity.task.create')).toEqual([
      { tool: 'work.create', when: 'to add tasks' },
    ]);
    expect(toolsNeedingSwitch('core.work-entity.read').map((n) => n.tool).sort()).toEqual(['work.read', 'work.search']);
    // D-336 — the relations are read for saving, so saving is what lets an AI read them.
    expect(toolsNeedingSwitch('core.memory.write').map((n) => n.tool).sort()).toEqual(['memory.forget', 'memory.relations', 'memory.write']);
    // D-325 — adding things you own is also what lets an AI look up their types.
    expect(toolsNeedingSwitch('core.work-entity.asset.create')).toEqual([
      { tool: 'work.type' },
      { tool: 'work.create', when: 'to add things you own' },
    ]);
    expect(toolsNeedingSwitch('core.mail.send')).toEqual([]);
  });
});

describe('tier1CallTitle — one call of an AI tool, in the owner\'s words', () => {
  it('names the kind of thing a work tool adds or changes', () => {
    expect(tier1CallTitle('work.create', { kind: 'task', title: 'Call the dentist' })).toBe('Add a task');
    expect(tier1CallTitle('work.create', { kind: 'asset', title: 'Road bike' })).toBe('Add a thing you own');
    expect(tier1CallTitle('work.update', { kind: 'asset', id: 'a1', readings: {} })).toBe('Change a thing you own');
    expect(tier1CallTitle('work.update', { kind: 'commitment', id: 'c1' })).toBe('Change a commitment');
    expect(tier1CallTitle('work.update', { kind: 'task', id: 't1', done: true })).toBe('Tick a task off');
    // D-343 §10.63 — opened again, a task or a commitment closed by mistake.
    expect(tier1CallTitle('work.update', { kind: 'task', id: 't1', done: false })).toBe('Reopen a task');
    expect(tier1CallTitle('work.update', { kind: 'commitment', id: 'c1', done: false })).toBe('Reopen a commitment');
    // D-343 slice 1 — a booking: how it went, or its new time.
    expect(tier1CallTitle('work.update', { kind: 'booking', id: 'b1', state: 'no_show' })).toBe('Mark a booking a no-show');
    expect(tier1CallTitle('work.update', { kind: 'booking', id: 'b1', state: 'confirmed' })).toBe('Change a booking');
    expect(tier1CallTitle('work.update', { kind: 'booking', id: 'b1', starts_at: '2026-11-12T10:00+00:00' })).toBe('Move a booking');
    // D-343 slice 1 — an occasion, and a mail fact closed.
    expect(tier1CallTitle('work.update', { kind: 'occasion', id: 'o1', muted: true })).toBe('Stop an occasion’s reminders');
    expect(tier1CallTitle('work.update', { kind: 'occasion', id: 'o1', on: '2027-06-27' })).toBe('Change an occasion');
    expect(tier1CallTitle('work.update', { kind: 'mail_fact', id: 'f1', done: true })).toBe('Mark a mail fact done');
    expect(tier1CallTitle('work.update', { kind: 'mail_fact', id: 'f1', state: 'cancelled' })).toBe('Mark a mail fact cancelled');
    expect(tier1CallTitle('work.update', { kind: 'mail_fact', id: 'f1', state: 'no_show' })).toBe('Mark a reservation a no-show');
  });

  it('keeps the tool\'s own title where the call names no kind it knows, or the tool has none', () => {
    expect(tier1CallTitle('work.create', {})).toBe('Add a task, note or more');
    expect(tier1CallTitle('work.update', { kind: 'invoice' })).toBe('Change a task, note or more');
    expect(tier1CallTitle('work.update', null)).toBe('Change a task, note or more');
    expect(tier1CallTitle('calendar.create', { kind: 'task' })).toBe('Add a calendar event');
    expect(tier1CallTitle('mail.send', {})).toBeUndefined();
    expect(tier1CallTitle('toString', {})).toBeUndefined();
  });
});

describe('tier1CallDetails — a held call\'s arguments as its approval lists them', () => {
  it('names the record a call changes as what it is, and leaves a work call\'s kind to its title', () => {
    // ⛔ Live (2026-10-25): the ask read "kind: asset" and "id: Family car" under "Change a
    // thing you own".
    expect(tier1CallDetails('work.update', { kind: 'asset', id: 'a1', readings: { odometer: 1 } }, { id: { a1: 'Family car' } }))
      .toEqual({ args: { Thing: 'a1', readings: { odometer: 1 } }, labels: { Thing: { a1: 'Family car' } } });
    expect(tier1CallDetails('work.create', { kind: 'asset', title: 'Lock', belongs_to: 'b1' }, { belongs_to: { b1: 'Road bike' } }))
      .toEqual({ args: { title: 'Lock', 'Part of': 'b1' }, labels: { 'Part of': { b1: 'Road bike' } } });
    // 2026-12-23 — "Tick a task off" says it is done; its row said so again.
    expect(tier1CallDetails('work.update', { kind: 'task', id: 't1', done: true })).toEqual({ args: { Task: 't1' } });
    // D-343 slice 1 — a booking, an occasion and a mail fact the chat changes.
    expect(tier1CallDetails('work.update', { kind: 'booking', id: 'b1', state: 'completed' }, { id: { b1: 'Haircut' } }))
      .toEqual({ args: { Booking: 'b1', 'New status': 'completed' }, labels: { Booking: { b1: 'Haircut' } } });
    expect(tier1CallDetails('work.update', { kind: 'occasion', id: 'o1', muted: true })).toEqual({ args: { Occasion: 'o1', muted: true } });
    expect(tier1CallDetails('work.update', { kind: 'mail_fact', id: 'f1', done: true }, { id: { f1: 'Bill: City Water' } }))
      .toEqual({ args: { 'Mail fact': 'f1' }, labels: { 'Mail fact': { f1: 'Bill: City Water' } } });
    // 2026-12-23 — a change's status and name are the new ones: "Status: cancelled" read as if it was cancelled already.
    expect(tier1CallDetails('calendar.update', { source_id: 'e1', summary: 'Dentist', status: 'cancelled' }, { source_id: { e1: 'Dentist, 10:00' } }))
      .toEqual({ args: { Event: 'e1', 'New name': 'Dentist', 'New status': 'cancelled' }, labels: { Event: { e1: 'Dentist, 10:00' } } });
  });

  // 2026-12-27 — "that's 4 sessions now" was "Readings progress value: 4" and "Readings progress unit: sessions".
  it('shows a number the owner gave as one row, with its unit and the day it was read', () => {
    const rows = (readings: unknown, more: Record<string, unknown> = {}, tool = 'work.update') => tier1CallDetails(tool, { kind: 'asset', id: 'p1', ...more, readings }).args;
    expect(tier1CallDetails('work.update', { kind: 'asset', id: 'p1', readings: { progress: { value: 4, unit: 'sessions' } } },
      { id: { p1: 'Get back in shape' }, pursuit: { p1: 'pursuit' } }).args).toMatchObject({ Progress: '4 sessions' });
    expect(rows({ odometer: { value: 124000.5, unit: 'km', as_of: '2027-01-07' } })).toEqual({ Thing: 'p1', Odometer: '124,000.5 km, as of Thu 7 Jan 2027' });
    // Every digit is shown: the yes is to that number.
    expect(rows({ meter: { value: 1234.56789, unit: 'kWh' } })).toEqual({ Thing: 'p1', Meter: '1,234.56789 kWh' });
    expect(rows({ hose_length: { value: 0, unit: 'm', as_of: '2027-01-07T08:00:00-08:00' }, weight: { value: -2, unit: '' } }))
      .toEqual({ Thing: 'p1', 'Hose length': '0 m, as of 2027-01-07T08:00:00-08:00', Weight: '-2' });
    // Beside a field of the same name both are shown.
    expect(rows({ progress: { value: 4, unit: 'sessions' } }, { Progress: 'x' })).toEqual({ Thing: 'p1', Progress: 'x', 'Progress (reading)': '4 sessions' });
    // Anything that is no plain reading keeps every value it carries.
    for (const odd of [{ odometer: 1 }, { odometer: { value: '4', unit: 'km' } }, { odometer: { value: 4 } }, { odometer: { value: 4, unit: 'km', evidence: ['x'] } }, {}, null, [],
      { odometer: { value: 4, unit: 'km', as_of: 5 } }, { odometer: { value: 4, unit: 'km' }, progress: null }]) expect(rows(odd), JSON.stringify(odd)).toEqual({ Thing: 'p1', readings: odd });
    // Only of a thing's own readings.
    expect(tier1CallDetails('work.update', { kind: 'task', id: 't1', readings: { odometer: { value: 4, unit: 'km' } } }).args).toHaveProperty('readings');
  });

  // 2026-12-05 (the owner: "is it better to use weekday range instead, eg: mon-fri, fri-sat?") — a pursuit's Days of
  //   week in words, under Yours's name for them, not the list of names the call carries ("Days: 2: Sat, Sun").
  it('shows a pursuit\'s Days of week in words: a run of three or more, the week read round, the rest one by one', () => {
    const days = (list: unknown, tool = 'work.update') => tier1CallDetails(tool, { kind: 'asset', id: 'p1', days: list }).args;
    expect(days(['sat', 'sun'])).toEqual({ Pursuit: 'p1', 'Days of week': 'Sat, Sun' });
    expect(days(['mon', 'tue', 'wed', 'thu', 'fri'])).toEqual({ Pursuit: 'p1', 'Days of week': 'Mon–Fri' });
    expect(days(['sun', 'mon', 'tue', 'wed', 'thu'])['Days of week']).toBe('Sun–Thu');
    expect(days(['fri', 'sat'])['Days of week']).toBe('Fri, Sat');
    expect(days(['mon', 'wed', 'fri'])['Days of week']).toBe('Mon, Wed, Fri');
    expect(days(['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'])['Days of week']).toBe('Every day');
    // 2026-12-16 (D-342) — a new pursuit's type is its title's to say ("Add a pursuit").
    expect(tier1CallDetails('work.create', { kind: 'asset', type: 'pursuit', title: 'Long run', days: ['sat'] }).args)
      .toEqual({ title: 'Long run', 'Days of week': 'Sat' });
    // One that is not a set of days keeps its row as the call has it, so nothing it carries is hidden.
    expect(days(['sat', 'sat'])).toEqual({ Pursuit: 'p1', days: ['sat', 'sat'] });
    expect(days(['weekend'])).toEqual({ Pursuit: 'p1', days: ['weekend'] });
    // Another kind's `days` is its own.
    expect(tier1CallDetails('work.update', { kind: 'task', id: 't1', days: ['sat'] }).args).toEqual({ Task: 't1', days: ['sat'] });
  });

  it('leaves what it cannot name as the call has it', () => {
    // A kind no title names keeps its row.
    expect(tier1CallDetails('work.update', { kind: 'invoice', id: 'b1' })).toEqual({ args: { kind: 'invoice', id: 'b1' } });
    expect(tier1CallDetails('memory.forget', { id: 'm1' }, { id: { m1: 'M' } })).toEqual({ args: { id: 'm1' }, labels: { id: { m1: 'M' } } });
    // Only a work tool's title says its kind.
    expect(tier1CallDetails('calendar.create', { kind: 'task', id: 'x' })).toEqual({ args: { kind: 'task', id: 'x' } });
    // A key the new name would overwrite keeps its own name, so no value is hidden.
    expect(tier1CallDetails('work.update', { kind: 'asset', id: 'a1', Thing: 'x' }).args).toEqual({ id: 'a1', Thing: 'x' });
    // Names read off a stored hold that are not a record name nothing.
    expect(tier1CallDetails('work.update', { kind: 'asset', id: 'a1' }, null as never)).toEqual({ args: { Thing: 'a1' } });
  });
});

// 2026-12-16 (D-342 §81; the pursuits demo's fifth year) — a pursuit, and a milestone on its path, are no things the owner
//   owns. On the wedding's evening the milestone's ending was put to the owner as "Change a thing you own", its card
//   naming it a "Thing", just after they wrote "Mum cried. Thirty years after I stopped playing."
describe('tier1CallTitle — a pursuit\'s or a milestone\'s change, by what it is (D-342 §81)', () => {
  const ending = (ended_as: string) => ({ kind: 'asset', id: 'm1', ended_as });
  const MILESTONE = { kind: { asset: 'Milestone' } };
  const PURSUIT = { kind: { asset: 'Pursuit' } };

  it('names an ending by the record it is, in Yours\'s words for it (Reached, Let go)', () => {
    expect(tier1CallTitle('work.update', ending('reached'), MILESTONE)).toBe('Mark a milestone reached');
    expect(tier1CallTitle('work.update', ending('let_go'), MILESTONE)).toBe('Let a milestone go');
    expect(tier1CallTitle('work.update', ending('reached'), PURSUIT)).toBe('Mark a pursuit reached');
    expect(tier1CallTitle('work.update', { kind: 'asset', id: 'p1', attributes: { where_i_am: 'Unit 5' } }, PURSUIT)).toBe('Change a pursuit');
    expect(tier1CallTitle('work.update', { kind: 'asset', id: 'm1', dates: { target_on: '2027-09-18' } }, MILESTONE)).toBe('Change a milestone');
  });

  it('without its record\'s name, an argument only a pursuit takes says it is one; any other thing stays a thing', () => {
    expect(tier1CallTitle('work.update', ending('reached'))).toBe('Mark a pursuit reached');
    expect(tier1CallTitle('work.update', ending('let_go'))).toBe('Let a pursuit go');
    for (const extra of [{ end_pause: true }, { how_often: 'weekly' }, { days: ['sat'] }, { evening: false }, { milestone: true }, { private: true }]) {
      expect(tier1CallTitle('work.update', { kind: 'asset', id: 'p1', ...extra }), JSON.stringify(extra)).toBe('Change a pursuit');
    }
    expect(tier1CallTitle('work.update', { kind: 'asset', id: 'a1', readings: {} })).toBe('Change a thing you own');
    expect(tier1CallTitle('work.update', { kind: 'asset', id: 'a1', place: 'Garage' }, { id: { a1: 'Family car' } })).toBe('Change a thing you own');
    // Names read off a stored hold that are no pursuit's name nothing.
    for (const labels of [{ kind: { asset: 'Car' } }, { kind: 'Milestone' }, { kind: { task: 'Milestone' } }, null, ['Milestone']]) {
      expect(tier1CallTitle('work.update', { kind: 'asset', id: 'a1', place: 'Garage' }, labels), JSON.stringify(labels)).toBe('Change a thing you own');
    }
    // Another kind keeps its own words, whatever it is given.
    expect(tier1CallTitle('work.update', { kind: 'task', id: 't1', pursuit_ids: ['p1'] }, PURSUIT)).toBe('Change a task');
    expect(tier1CallTitle('work.update', { kind: 'commitment', id: 'c1', private: true })).toBe('Change a commitment');
  });

  // The arguments a pursuit alone takes are the ones its tool says so of, so one added there names a pursuit here too:
  //   `milestone_ideas` (§50) was left out of the list first written, and a pursuit's change to it read "Change a thing
  //   you own".
  it('names a pursuit by every argument its tool says only a pursuit takes', () => {
    const schema = TIER1_TOOL_DESCRIPTORS['work.update']!.arg_schema as { properties: Record<string, { description?: string }> };
    const properties = schema.properties;
    const pursuits = Object.keys(properties).filter((key) => /^(Pursuits only|Occasions and pursuits)\b/u.test(properties[key]!.description ?? ''));
    expect(pursuits).toEqual(expect.arrayContaining(['ended_as', 'end_pause', 'how_often', 'days', 'evening', 'milestone_ideas', 'milestone', 'private']));
    for (const key of pursuits) {
      expect(tier1CallTitle('work.update', { kind: 'asset', id: 'p1', [key]: true }), key).toMatch(/ a pursuit\b/u);
    }
  });

  it('adds a milestone as one, and counts several', () => {
    expect(tier1CallTitle('work.create', { kind: 'asset', type: PURSUIT_CLASS_ID, title: 'Play at the wedding', milestone: true })).toBe('Add a milestone');
    expect(tier1CallTitle('work.create', { kind: 'asset', type: PURSUIT_CLASS_ID, title: 'Learn piano' })).toBe('Add a pursuit');
    expect(tier1CallTitle('work.create', { kind: 'asset', title: 'Road bike', milestone: true })).toBe('Add a thing you own');
    expect(tier1CallsTitle('Mark a milestone reached', 2)).toBe('Mark 2 milestones reached');
    expect(tier1CallsTitle('Let a pursuit go', 3)).toBe('Let 3 pursuits go');
  });

  // 2026-12-23 — it was the first call's title: a dentist's visit under "Add a weekly calendar event", a booking moved under
  //   "Cancel a booking".
  it('names several calls by a title that is true of each', () => {
    const titled = (tool: string, ...calls: Array<Record<string, unknown>>) => tier1SharedTitle(calls.map((args) => ({ tool, args })));
    const football = { summary: 'Football', repeat_weekly_on: ['tue'] }, dentist = { summary: 'Dentist' };
    expect(titled('calendar.create', football, { ...football, repeat_weekly_on: ['thu'] })).toBe('Add a weekly calendar event');
    expect(titled('calendar.create', football, dentist)).toBe('Add a calendar event');
    expect(titled('calendar.create', dentist, football)).toBe('Add a calendar event');
    expect(titled('calendar.create', football, football, { summary: 'Rent', repeat_monthly_on: ['1'] })).toBe('Add a calendar event');
    const booking = { kind: 'booking' }, fact = { kind: 'mail_fact' };
    expect(titled('work.update', { ...booking, state: 'cancelled' }, { ...booking, starts_at: 1 })).toBe('Change a booking');
    expect(titled('work.update', { kind: 'task', done: true }, { kind: 'task', due_at: 1 })).toBe('Change a task');
    expect(titled('work.update', { ...fact, done: true }, { ...fact, state: 'cancelled' })).toBe('Change a mail fact');
    // The same field in both, set to different things.
    expect(titled('work.update', { ...fact, state: 'no_show' }, { ...fact, state: 'cancelled' })).toBe('Change a mail fact');
    expect(titled('work.create', { kind: 'asset', type: PURSUIT_CLASS_ID, milestone: true }, { kind: 'asset', type: PURSUIT_CLASS_ID })).toBe('Add a pursuit');
    // By the names each one's ask was given, and none for a tool that has no title of its own.
    const asset = (noun: string | undefined, change: Record<string, unknown>) => ({ tool: 'work.update', args: { kind: 'asset', ...change }, ...(noun ? { labels: { kind: { asset: noun } } } : {}) });
    expect(tier1SharedTitle([asset('Milestone', { id: '1', ended_as: 'reached' }), asset('Milestone', { id: '2', ended_as: 'reached' })])).toBe('Mark a milestone reached');
    expect(tier1SharedTitle([asset('Milestone', { id: '1', title: 'x' }), asset('Milestone', { id: '2', ended_as: 'reached' })])).toBe('Change a milestone');
    expect(tier1SharedTitle([asset('Milestone', { id: '1', title: 'x' }), asset('Pursuit', { id: '2', title: 'y' })])).toBe('Change a pursuit');
    expect(tier1SharedTitle([asset('Pursuit', { id: '1', title: 'x' }), asset(undefined, { id: '2', place: 'Garage' })])).toBe('Change a thing you own');
    expect([titled('some/tool', {}, {}), titled('calendar.create')]).toEqual([undefined, undefined]);
    expect(['Add a weekly calendar event', 'Add a monthly calendar event', 'Add a repeating calendar event', 'Change a calendar event'].map((title) => tier1CallsTitle(title, 3)))
      .toEqual(['Add 3 weekly calendar events', 'Add 3 monthly calendar events', 'Add 3 repeating calendar events', 'Change 3 calendar events']);
  });

  it('names the record on its card as what it is, and a message names it by its name alone', () => {
    expect(tier1CallDetails('work.update', ending('reached'), { id: { m1: 'Play at Ciara’s wedding' }, ...MILESTONE, ended_as: { reached: 'Reached' } }))
      .toEqual({ args: { Milestone: 'm1', ended_as: 'reached' },
        labels: { Milestone: { m1: 'Play at Ciara’s wedding' }, ended_as: { reached: 'Reached' } } });
    expect(tier1CallDetails('work.update', ending('reached')).args).toEqual({ Pursuit: 'm1', ended_as: 'reached' });
    expect(tier1CallDetails('work.update', { kind: 'asset', id: 'a1', place: 'Garage' }).args).toEqual({ Thing: 'a1', place: 'Garage' });
    expect([isTier1RecordLabel('Milestone'), isTier1RecordLabel('Pursuit'), isTier1RecordLabel('Thing'), isTier1RecordLabel('ended_as')])
      .toEqual([true, true, true, false]);
  });
});

// 2026-12-16 (D-342; the owner: "do the still open items") — a held call's details by the card's names in a message too:
//   Telegram, Slack and email printed "ended_as: Reached" and "how_often: Weekly" where the card said "Ended as: Reached".
describe('a held call\'s details by the card\'s names, and a pursuit\'s rows in Yours\'s words (D-342, 2026-12-16)', () => {
  it('names an argument as the card does, and a key every object has is no label', () => {
    expect(['ended_as', 'how_often', 'due_at', 'title', 'startAt', 'dates.target_on', '__'].map(tier1DetailLabel))
      .toEqual(['Ended as', 'How often', 'Due', 'Title', 'Start At', 'Dates target on', 'Detail']);
    // A plain object's own keys only: before, `constructor` read the object's own function as its label.
    expect([tier1DetailLabel('constructor'), tier1DetailLabel('toString')]).toEqual(['Constructor', 'To String']);
  });

  it('a new milestone leaves its type and its flag to its title, and names its target date', () => {
    const args = { kind: 'asset', type: PURSUIT_CLASS_ID, title: 'Play at Ciara’s wedding', milestone: true, belongs_to: 'p1',
      dates: { target_on: '2027-09-18' } };
    expect(tier1CallTitle('work.create', args)).toBe('Add a milestone');
    expect(tier1CallDetails('work.create', args, { belongs_to: { p1: 'Play the piano again' } }).args)
      .toEqual({ title: 'Play at Ciara’s wedding', 'Part of': 'p1', 'Target date': 'Sat 18 Sep 2027' });
  });

  it('a pursuit\'s change names its target date, and dates it cannot read alone stay as they are', () => {
    const update = { kind: 'asset', id: 'p1', how_often: 'weekly', dates: { target_on: '2027-06-30' } };
    expect(tier1CallDetails('work.update', update).args).toEqual({ Pursuit: 'p1', how_often: 'weekly', 'Target date': 'Wed 30 Jun 2027' });
    const two = { kind: 'asset', id: 'p1', how_often: 'weekly', dates: { target_on: '2027-06-30', started_on: '2026-12-20' } };
    expect(tier1CallDetails('work.update', two).args).toEqual({ Pursuit: 'p1', how_often: 'weekly', dates: two.dates });
  });

  it('a change to a milestone shows its type and its flag: on a change they are what changes', () => {
    const unmark = { kind: 'asset', id: 'm1', type: PURSUIT_CLASS_ID, milestone: false };
    expect(tier1CallDetails('work.update', unmark, { kind: { asset: 'Milestone' } }).args)
      .toEqual({ Milestone: 'm1', type: PURSUIT_CLASS_ID, milestone: false });
  });

  it('a pursuit\'s own facts read by the names Yours gives them; attributes it cannot name stay as they are', () => {
    const named = { kind: { asset: 'Pursuit' } };
    expect(tier1CallDetails('work.update', { kind: 'asset', id: 'p1', attributes: { where_i_am: 'Just pieces, no scales' } }, named).args)
      .toEqual({ Pursuit: 'p1', 'Where I am': 'Just pieces, no scales' });
    expect(tier1CallDetails('work.update', { kind: 'asset', id: 'p1', attributes: { why: 'For Mum', horizon: null } }, named).args)
      .toEqual({ Pursuit: 'p1', Why: 'For Mum', Horizon: null });
    const mixed = { kind: 'asset', id: 'p1', attributes: { where_i_am: 'Pieces', colour: 'red' } };
    expect(tier1CallDetails('work.update', mixed, named).args).toEqual({ Pursuit: 'p1', attributes: mixed.attributes });
    expect(tier1CallDetails('work.update', { kind: 'asset', id: 'p1', attributes: {} }, named).args).toEqual({ Pursuit: 'p1', attributes: {} });
    const own = { kind: 'asset', id: 'p1', attributes: { constructor: 'x' } };
    expect(tier1CallDetails('work.update', own, named).args).toEqual({ Pursuit: 'p1', attributes: own.attributes });
    expect(tier1CallDetails('work.update', { kind: 'asset', id: 'a1', attributes: { where_i_am: 'Garage' } }).args)
      .toEqual({ Thing: 'a1', attributes: { where_i_am: 'Garage' } });
  });

  it('a thing the owner owns keeps its type and its dates', () => {
    const passport = { kind: 'asset', type: 'passport', title: 'Passport', dates: { target_on: '2030-01-01' } };
    expect(tier1CallDetails('work.create', passport).args).toEqual({ type: 'passport', title: 'Passport', dates: passport.dates });
  });

  it('shows each field by the words given, each still read by its own key', () => {
    const block = renderBatchItemsBlock([{ summary: '', args_preview: { ended_as: 'reached', due_at: 1798875000000 } }],
      { ended_as: { reached: 'Reached' } }, undefined, tier1DetailLabel);
    // The due date still reads as a date: the words change its name, not how its value is read.
    expect(block.split('\n').map((line) => line.trim())).toEqual(['Ended as: Reached', 'Due: 02 Jan 2027, 07:30 UTC']);
    expect(renderBatchItemsBlock([{ summary: '', args_preview: { ended_as: 'reached' } }])).toBe('  ended_as: reached');
    // The ids folded on one line, and the fields not set or left empty, by the same words.
    const rest = { contact_id: 'c1', deal_id: 'd1', note: 'Call back', due_at: null, location: '' };
    expect(renderBatchItemsBlock([{ summary: '', args_preview: rest }], undefined, undefined, tier1DetailLabel).split('\n'))
      .toEqual(['  Note: Call back', '  ids: Contact id: c1 · Deal id: d1', '  not set: Due', '  empty: Location']);
    // Several calls: what they share, what each has, and calls that are one and the same.
    const a = { summary: '', args_preview: { ended_as: 'reached', how_often: 'weekly', title: 'A' } };
    const b = { summary: '', args_preview: { ended_as: 'reached', how_often: 'weekly', title: 'B' } };
    expect(renderBatchItemsBlock([a, b], undefined, undefined, tier1DetailLabel).split('\n'))
      .toEqual(['  All 2 share: Ended as: reached · How often: weekly', '  1. Title: A', '  2. Title: B']);
    expect(renderBatchItemsBlock([a, a], undefined, undefined, tier1DetailLabel).split('\n'))
      .toEqual(['  All 2 are the same call:', '  Ended as: reached', '  How often: weekly', '  Title: A']);
  });
});

// 2026-12-23 (the owner, of Chat's card for several writes: yes to "I'd show those details there too") — a task's text was its
//   "Message", its pursuits their ids, a promise "Promised for at: 2027-01-15", and a change's new name a second "Title".
describe('a write\'s fields in the owner\'s words, alone and among several (2026-12-23)', () => {
  /** Each row as an approval words it. */
  const rows = ({ args, labels }: ReturnType<typeof tier1CallDetails>): string[] =>
    Object.entries(args).map(([key, value]) => `${tier1DetailLabel(key)}: ${approvalValueLabel(labels, key, value) ?? String(value)}`);
  const said = (tool: string, args: Record<string, unknown>, labels?: Record<string, Record<string, string>>) => rows(tier1CallDetails(tool, args, labels));

  it('says how often even without saved labels and keeps the chosen days on their own row', () => {
    for (const [how_often, words] of Object.entries({
      slowly: 'Slowly: every other week, more as a date gets close', weekly: 'Every week',
      daily: 'Every day there is room for it', monthly: 'Once a month', off: 'Off',
    })) {
      const args = { kind: 'asset', how_often, days: ['tue', 'thu'] };
      expect(said('work.update', { ...args, id: 'p1' })).toEqual(['Pursuit: p1', 'How often: ' + words, 'Days of week: Tue, Thu']);
      expect(said('work.create', { ...args, type: 'pursuit', title: 'Learn piano' })).toContain('How often: ' + words);
    }
  });

  it('names what a new task, promise, project and saved fact carry', () => {
    expect(said('work.create', { kind: 'task', title: 'Practise scales', body: 'Both hands', pursuit_ids: ['p1', 'p2'] }, { pursuit_ids: { p1: 'Play the piano', p2: 'Read music' } }))
      .toEqual(['Title: Practise scales', 'Details: Both hands', 'Counts toward: Play the piano, Read music']);
    expect(said('work.create', { kind: 'task', title: 'Practise scales', pursuit_ids: ['p1'] })[1]).toBe('Counts toward: p1');
    const promise = { kind: 'commitment', title: 'Send the quote' };
    expect(said('work.create', { ...promise, direction: 'outbound', promised_for_at: '2027-01-15', counterparty_email: 'anna@example.com' }))
      .toEqual(['Title: Send the quote', 'Promised by: You', 'Promised for: Fri 15 Jan 2027', 'With: anna@example.com']);
    expect(['inbound', 'internal'].map((direction) => said('work.create', { ...promise, direction })[1])).toEqual(['Promised by: Them', 'Promised by: Your own team']);
    expect(said('work.create', { kind: 'project', title: 'Kitchen', target_completion_at: '2027-03-01' })).toEqual(['Title: Kitchen', 'Target date: Mon 1 Mar 2027']);
    expect(said('memory.write', { summary: 'Mia is allergic to nuts', body: 'She carries an EpiPen.' })).toEqual(['Summary: Mia is allergic to nuts', 'Details: She carries an EpiPen.']);
    // The server's words for a value win; with none, a time stays as the call has it.
    const at = '2027-01-15T10:00:00+01:00';
    expect(said('work.create', { ...promise, promised_for_at: at }, { promised_for_at: { [at]: 'Fri 15 Jan 2027, 10:00' } })[1]).toBe('Promised for: Fri 15 Jan 2027, 10:00');
    expect(said('work.create', { ...promise, promised_for_at: at })[1]).toBe(`Promised for: ${at}`);
    // An email's text is still its message, and another tool's field of the same name keeps its value.
    expect(said('case.reply', { body: 'We open at 9' })).toEqual(['Message: We open at 9']);
    expect(said('some/tool', { direction: 'inbound', on: '2027-01-15' })).toEqual(['Direction: inbound', 'On: 2027-01-15']);
  });

  it('says of a change what is new, and what it takes away', () => {
    const change = (args: Record<string, unknown>, labels: Record<string, Record<string, string>> = {}) => said('work.update', { id: 'x1', ...args }, { id: { x1: 'Haircut' }, ...labels }).slice(1);
    // Done or not after all, its title has said ("Tick a task off", "Reopen a task").
    expect(change({ kind: 'task', title: 'Read chapters 3 and 4', done: false })).toEqual(['New name: Read chapters 3 and 4']);
    expect(change({ kind: 'note', title: 'Chapter 3', done: false })).toEqual(['New name: Chapter 3', 'Done: No']);
    expect(change({ kind: 'task', done: true, done_on: '2026-12-22' })).toEqual(['Done on: Tue 22 Dec 2026']);
    expect(change({ kind: 'booking', state: 'no_show' })).toEqual(['New status: no-show']);
    expect(change({ kind: 'booking', starts_at: '10:00', ends_at: '11:00' })).toEqual(['New start: 10:00', 'New end: 11:00']);
    expect(change({ kind: 'occasion', on: '2027-03-05', time: '10:30', alert_minutes_before: 120, no_next: true })).toEqual(['New date: Fri 5 Mar 2027', 'New time: 10:30', 'Alert: 2 hours before', 'Next one: There is none']);
    expect(change({ kind: 'task', clear_due_at: true, clear_pursuits: true })).toEqual(['Due: no due date', 'Counts toward: no pursuit']);
    expect(change({ kind: 'task', clear_due_at: true }, { clear_due_at: { true: 'Mon 11 Jan → no due date' } })).toEqual(['Due: Mon 11 Jan → no due date']);
    expect(change({ kind: 'commitment', clear_promised_for_at: true })).toEqual(['Promised for: no date']);
    expect(change({ kind: 'project', clear_target_completion_at: true })).toEqual(['Target date: no date']);
    // `false` takes nothing away.
    expect(change({ kind: 'task', clear_due_at: false })).toEqual(['Clear due at: false']);
  });

  it('names a saved fact to forget or to replace, and a contact\'s birthday, in words', () => {
    expect(said('memory.forget', { memory_id: 'm1' }, { memory_id: { m1: 'Mia likes tea' } })).toEqual(['Saved fact: Mia likes tea']);
    expect(said('memory.write', { summary: 'Mia works at Example Ltd', replaces: 'm1', despite_revoked: 'm2' }, { replaces: { m1: 'Mia works at Northwind' }, despite_revoked: { m2: 'Mia is a lawyer' } }))
      .toEqual(['Summary: Mia works at Example Ltd', 'Replaces: Mia works at Northwind', 'You marked this wrong: Mia is a lawyer']);
    expect(tier1CallsTitle('Forget a saved fact', 2)).toBe('Forget 2 saved facts');
    expect(said('contact.write', { birthday: '--02-29', anniversary: '1990-03-04' })).toEqual(['Birthday: 29 Feb', 'Anniversary: 4 Mar 1990']);
    expect(said('contact.write', { birthday: 'in March' })).toEqual(['Birthday: in March']);
  });

  it('puts the record first, wherever the call has it', () => {
    expect(said('contact.write', { email: 'ana@example.com', name: 'Ana Ruiz' })).toEqual(['Name: Ana Ruiz', 'Email: ana@example.com']);
    // A new name is what a change sets, so its record is still the contact.
    expect(said('contact.write', { name: 'Sam O’Neill', target_id: 'c1' }, { target_id: { c1: 'Sam' } })).toEqual(['Contact: Sam', 'New name: Sam O’Neill']);
    expect(said('work.create', { due_at: 1, title: 'Pay rent', kind: 'task' }, { due_at: { 1: 'Fri 8 Jan' } })).toEqual(['Title: Pay rent', 'Due: Fri 8 Jan']);
  });

  // A schedule read "Recipe id: acme/weekly-report · Mode: recurring · Cron expression: 0 8 * * 1", a pause "Schedule id: ps_1 · Expected revision: 3".
  it('says what a schedule runs and when, by the names the server gives, and nothing the tool does not act on', () => {
    const weekly = { recipe_id: 'acme/weekly-report', mode: 'recurring', cron_expression: '0 8 * * 1' };
    const named = { recipe_id: { 'acme/weekly-report': 'Weekly report' }, cron_expression: { '0 8 * * 1': 'Every Monday at 08:00' } };
    expect(said('recipe.schedule', weekly, named)).toEqual(['Recipe: Weekly report', 'Runs: Every Monday at 08:00']);
    // The tool reads the date of a one-off and the repeat of a repeat, whatever else the call carries.
    const both = { ...weekly, run_at: '2027-01-15T08:00:00+01:00' }, dated = { ...named, run_at: { [both.run_at]: 'Fri 15 Jan 2027, 08:00, once' } };
    expect(said('recipe.schedule', { ...both, mode: 'one_shot', enabled: false }, dated)).toEqual(['Recipe: Weekly report', 'Runs: Fri 15 Jan 2027, 08:00, once', 'Status: Off until you turn it on']);
    expect(said('recipe.schedule', { ...both, enabled: true }, dated)).toEqual(['Recipe: Weekly report', 'Runs: Every Monday at 08:00']);
    expect(said('recipe.stop', { recipe_id: 'acme/weekly-report' }, named)).toEqual(['Recipe: Weekly report']);
    // A new request: its times before its text, which can be long and is cut in a message.
    const request = { prompt: 'Summarise my day.', title: 'Morning summary', mode: 'recurring', time_zone: 'Europe/Madrid', cron_expression: '30 7 * * 1-5', notify_on_done: true };
    expect(said('schedule.run_prompt', request, { cron_expression: { '30 7 * * 1-5': 'Every weekday at 07:30' } }))
      .toEqual(['Title: Morning summary', 'Runs: Every weekday at 07:30', 'Notifies you when it finishes: Yes', 'Request: Summarise my day.']);
    // A change says which request, and what is new of it.
    const target = { schedule_id: 'ps_1', expected_revision: 3 }, one = { schedule_id: { ps_1: 'Morning summary, every weekday at 07:30' } };
    expect(said('schedule.update', { ...target, title: 'Day ahead', prompt: 'What is on today?', notify_on_done: false, cron_expression: '0 8 * * *' }, { ...one, cron_expression: { '0 8 * * *': 'Every day at 08:00' } }))
      .toEqual(['Scheduled request: Morning summary, every weekday at 07:30', 'New name: Day ahead', 'New times: Every day at 08:00', 'Notifies you when it finishes: No', 'New request: What is on today?']);
    expect(said('schedule.update', { ...target, time_zone: 'Europe/Dublin' }, { ...one, time_zone: { 'Europe/Dublin': 'Every weekday at 07:30 (Europe/Dublin)' } }))
      .toEqual(['Scheduled request: Morning summary, every weekday at 07:30', 'New times: Every weekday at 07:30 (Europe/Dublin)']);
    for (const tool of ['schedule.pause', 'schedule.resume', 'schedule.remove']) expect(said(tool, target, one)).toEqual(['Scheduled request: Morning summary, every weekday at 07:30']);
  });

  it('says a schedule\'s times and their clock from the call itself where the server gave no words, as on an approval kept from before', () => {
    expect(said('recipe.schedule', { recipe_id: 'acme/weekly-report', mode: 'recurring', cron_expression: '0 8 * * 1' })).toEqual(['Recipe: acme/weekly-report', 'Runs: Monday at 8:00 AM']);
    // It takes no clock, so one sent anyway is not said to be its.
    expect(said('recipe.schedule', { recipe_id: 'acme/weekly-report', mode: 'recurring', cron_expression: '0 8 * * 1', time_zone: 'Asia/Tokyo' })).toEqual(['Recipe: acme/weekly-report', 'Runs: Monday at 8:00 AM']);
    expect(said('schedule.run_prompt', { title: 'Morning summary', prompt: 'x', mode: 'recurring', cron_expression: '30 7 * * 1-5', time_zone: 'Europe/Madrid' }))
      .toEqual(['Title: Morning summary', 'Runs: Weekdays at 7:30 AM (Europe/Madrid)', 'Request: x']);
    expect(said('schedule.run_prompt', { title: 'Call Ann', prompt: 'x', mode: 'one_shot', run_at: '2027-01-15T08:00:00+01:00', time_zone: 'Europe/Madrid' })[1]).toBe('Runs: 2027-01-15T08:00:00+01:00 (Europe/Madrid)');
    expect(said('schedule.update', { schedule_id: 'ps_1', expected_revision: 3, time_zone: 'Europe/Dublin' })).toEqual(['Scheduled request: ps_1', 'New times: Europe/Dublin']);
    expect(said('schedule.pause', { schedule_id: 'ps_1', expected_revision: 3 })).toEqual(['Scheduled request: ps_1']);
  });

  // ⛔ An approval that leaves out what a call carries asks for a yes to something else.
  it('shows an argument it does not know as the call has it, and all of a call that is not Recued\'s own', () => {
    expect(said('schedule.run_prompt', { title: 'Morning summary', prompt: 'x', model_source_id: 'slot_2' })).toEqual(['Title: Morning summary', 'Request: x', 'Model source id: slot_2']);
    expect(said('schedule.create', { mode: 'recurring', cron_expression: '0 8 * * 1', room: '4B' })).toEqual(['Mode: recurring', 'Cron expression: 0 8 * * 1', 'Room: 4B']);
  });

  it('counts several of them, and a message names each by its name alone', () => {
    expect(['Schedule a recipe', 'Stop a recipe', 'Schedule an AI request', 'Pause a scheduled request', 'Remove a scheduled request'].map((title) => tier1CallsTitle(title, 2)))
      .toEqual(['Schedule 2 recipes', 'Stop 2 recipes', 'Schedule 2 AI requests', 'Pause 2 scheduled requests', 'Remove 2 scheduled requests']);
    expect(isTier1RecordLabel('Recipe') && isTier1RecordLabel('Scheduled request')).toBe(true);
  });

  it('lists several under a title true of each, and says on each what that title does not', () => {
    const task = (args: Record<string, unknown>) => ({ tool: 'work.update', args: { kind: 'task', ...args } });
    const listed = (...calls: Parameters<typeof tier1CallsDetails>[0]) => { const { title, each } = tier1CallsDetails(calls); return [title, ...each.map((one) => rows(one).join(' · '))]; };
    expect(listed(task({ id: 'a', done: true }), task({ id: 'b', title: 'B2' }))).toEqual(['Change a task', 'Task: a · Done: Yes', 'Task: b · New name: B2']);
    expect(listed(task({ id: 'a', done: true }), task({ id: 'b', done: true }))).toEqual(['Tick a task off', 'Task: a', 'Task: b']);
    const pursuit = { tool: 'work.create', args: { kind: 'asset', type: PURSUIT_CLASS_ID, title: 'Learn Spanish' } };
    const milestone = { tool: 'work.create', args: { ...pursuit.args, title: 'Order food in Spanish', milestone: true } };
    expect(listed(pursuit, milestone)).toEqual(['Add a pursuit', 'Title: Learn Spanish', 'Title: Order food in Spanish · Milestone: Yes']);
    expect(listed(milestone, milestone)[1]).toBe('Title: Order food in Spanish');
    // Two days' records: each says its day.
    const day = (on: string) => ({ tool: 'episode.record', args: { day: on, records: [{ title: 'Ran 5 km', outcome: 'done' }] } });
    expect(listed(day('2026-12-22'), day('2026-12-21')).slice(1)).toEqual(['Day: Tue 22 Dec 2026 · Done: Ran 5 km', 'Day: Mon 21 Dec 2026 · Done: Ran 5 km']);
    expect(isTier1RecordLabel('Day') && isTier1RecordLabel('Saved fact')).toBe(true);
    // Each keeps what its save meets, and its own names.
    const { each } = tier1CallsDetails([{ tool: 'memory.write', args: { summary: 'Mia is Dana’s sister' }, conflicts: [{ kind: 'contradicts', memory_id: 'm1', summary: 'Mia is Dana’s daughter' }] },
      { tool: 'memory.write', args: { summary: 'Mia likes tea' } }]);
    expect(each.map(({ args }) => args.Contradicts)).toEqual(['"Mia is Dana’s daughter"', undefined]);
    expect(tier1CallsDetails([]).title).toBeUndefined();
  });
});
