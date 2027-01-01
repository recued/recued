/** D-432 §4, §5 — the lines on an automation's steps: what another of the owner's automations does with the same thing,
 *  in the owner's words, and everything that is no conflict and stays unsaid. A wrong warning is worse than a missed one,
 *  so each kind stands here beside its near misses. */
import { describe, expect, it } from 'vitest';

import { DEAL, DEAL_CHANGED, MAIL, NEW_MAIL, aiOn, conflictsOf, linesOf, step, taskOfFile, type Automation, type Step } from './owners-automations.js';

const setsDeal = (id: string, properties: Record<string, unknown>, more: Partial<Automation> = {}): Automation => ({
  id, on: [DEAL_CHANGED], steps: [step(`set_${id}`, 'acme.crm.deal.update', { deal_id: DEAL, properties })], ...more,
});
const lastFinishes = 'Both start at the same time, and the last one to finish decides.';

describe('two automations set the same field of one record', () => {
  it('each says so on its own step, by the name the app gives the field', () => {
    const both = [setsDeal('a', { dealstage: 'won' }), setsDeal('b', { dealstage: 'on hold', amount: 5 })];
    expect(linesOf(both, 'a')).toEqual([`set_a: “Auto b” also sets the deal stage of the same deal. ${lastFinishes}`]);
    expect(linesOf(both, 'b')).toEqual([`set_b: “Auto a” also sets the deal stage of the same deal. ${lastFinishes}`]);
  });

  it('names two or three fields, then counts the rest', () => {
    const set = (id: string, value: string, fields: readonly string[]) => setsDeal(id, Object.fromEntries(fields.map((field) => [field, value])));
    const three = ['dealstage', 'amount', 'next_step'], five = [...three, 'priority', 'owner_name'];
    expect(linesOf([set('a', 'x', three), set('b', 'y', three)], 'a')[0]).toContain('also sets the deal stage, the amount and the next step of the same deal.');
    expect(linesOf([set('a', 'x', five), set('b', 'y', five)], 'a')[0]).toContain('also sets the deal stage, the amount and 3 more fields of the same deal.');
  });

  it('is silent when they set different fields, or the same field to the same thing', () => {
    expect(linesOf([setsDeal('a', { dealstage: 'won' }), setsDeal('b', { amount: 5 })], 'a')).toEqual([]);
    expect(linesOf([setsDeal('a', { dealstage: 'won' }), setsDeal('b', { dealstage: 'won' })], 'a')).toEqual([]);
  });

  it('counts the same words of two different events as two values', () => {
    const names = (id: string, on: string) => setsDeal(id, { dealname: '{{context.event.payload.record.name}}' }, { on: [on] });
    expect(linesOf([names('a', DEAL_CHANGED), names('b', DEAL_CHANGED)], 'a')).toEqual([]);
    expect(linesOf([names('a', DEAL_CHANGED), names('b', 'data.connection.api.acme.deal.**.created')], 'a')).toEqual(['set_a: “Auto b” can set the dealname of the same deal too. The last one to run decides.']);
  });

  it('says it once for a step, whatever else of the other sets it too', () => {
    const twice: Automation = { ...setsDeal('b', { dealstage: 'lost' }), steps: [
      step('first', 'acme.crm.deal.update', { deal_id: DEAL, properties: { dealstage: 'lost' } }), step('second', 'acme.crm.deal.update', { deal_id: DEAL, properties: { amount: 1 } }),
    ] };
    expect(linesOf([setsDeal('a', { dealstage: 'won', amount: 5 }), twice], 'a')).toEqual([
      `set_a: “Auto b” also sets the deal stage of the same deal. ${lastFinishes}`, `set_a: “Auto b” also sets the amount of the same deal. ${lastFinishes}`]);
    const mails: Automation = { id: 'm', on: [NEW_MAIL], steps: [step('one', 'core.mail.get', MAIL), step('two', 'core.mail.move', { ...MAIL, folder: 'A' })] };
    const drop: Automation = { id: 'd', on: [NEW_MAIL], steps: [step('drop', 'core.mail.delete', MAIL)] };
    expect(linesOf([drop, mails], 'd')).toHaveLength(1);
  });

  it('meets a copy step by step, each its own twin', () => {
    const at = (id: string, dealstage: string): Step => step(id, 'acme.crm.deal.update', { deal_id: DEAL, properties: { dealstage } });
    const two: Automation = { id: 'a', on: [DEAL_CHANGED], variables: { first: { type: 'string' }, last: { type: 'string' } }, settings: { first: '1', last: '2' },
      steps: [at('open', '{{config.first}}'), at('shut', '{{config.last}}')] };
    const copy: Automation = { ...two, id: 'b', copyOf: 'a', settings: { first: '3', last: '4' } };
    expect(linesOf([two, copy], 'a').map((line) => line.split(':')[0])).toEqual(['open', 'shut']);
  });

  it('tells two kinds of thing with one number apart', () => {
    const deal: Automation = { id: 'a', clock: true, steps: [step('deal', 'acme.crm.deal.update', { deal_id: '41', properties: { status: 'won' } })] };
    const ticket: Automation = { id: 'b', clock: true, steps: [step('ticket', 'acme.crm.ticket.update', { ticket_id: '41', status: 'waiting' })] };
    expect(linesOf([deal, ticket], 'a')).toEqual([]);
  });

  it('is silent when one of them only reads it', () => {
    const reads: Automation = { id: 'b', on: [DEAL_CHANGED], steps: [step('look', 'acme.crm.deal.read', { deal_id: DEAL }), step('all', 'acme.crm.deal.search', {})] };
    expect(linesOf([setsDeal('a', { dealstage: 'won' }), reads], 'a')).toEqual([]);
    expect(linesOf([setsDeal('a', { dealstage: 'won' }), reads], 'b')).toEqual([]);
  });

  it('knows a state set by name and one set by its own action for the same: closing is setting the status to closed', () => {
    const ticket = (id: string, op: string, args: Record<string, unknown>): Automation => ({ id, on: [DEAL_CHANGED], steps: [step(id, `acme.crm.ticket.${op}`, { ticket_id: DEAL, ...args })] });
    expect(linesOf([ticket('a', 'close', {}), ticket('b', 'update', { status: 'closed' })], 'a')).toEqual([]);
    expect(linesOf([ticket('a', 'close', {}), ticket('b', 'update', { status: 'waiting' })], 'a')).toEqual([`a: “Auto b” also sets the status of the same ticket. ${lastFinishes}`]);
  });

  it('says only that it can, where one looks its records up or they start on different events', () => {
    const weekly: Automation = { id: 'w', clock: true, steps: [
      step('deals', 'acme.crm.deal.search', {}),
      step('park', 'acme.crm.deal.update', { deal_id: '{{item.id}}', properties: { dealstage: 'stale' } }, { foreach: '{{step.deals.result.results}}' }),
    ] };
    const both = [setsDeal('a', { dealstage: 'won' }), weekly];
    expect(linesOf(both, 'a')).toEqual(['set_a: “Auto w” can set the deal stage of the same deal too. The last one to run decides.']);
    expect(linesOf(both, 'w')).toEqual(['park: “Auto a” can set the deal stage of the same deal too. The last one to run decides.']);
    const onNew = setsDeal('n', { dealstage: 'new' }, { on: ['data.connection.api.acme.deal.**.created'] });
    expect(linesOf([setsDeal('a', { dealstage: 'won' }), onNew], 'a')).toEqual(['set_a: “Auto n” can set the deal stage of the same deal too. The last one to run decides.']);
  });

  it('is silent when one makes such records itself: those it looks up are its own', () => {
    const own: Automation = { id: 'w', clock: true, steps: [
      step('make', 'acme.crm.deal.create', { properties: { dealname: 'Mine' } }), step('deals', 'acme.crm.deal.search', {}),
      step('park', 'acme.crm.deal.update', { deal_id: '{{item.id}}', properties: { dealstage: 'stale' } }, { foreach: '{{step.deals.result.results}}' }),
    ] };
    expect(linesOf([setsDeal('a', { dealstage: 'won' }), own], 'a')).toEqual([]);
  });

  it('knows a record a setting names: the same one, or two', () => {
    const fixed = (id: string, deal_id: string, dealstage: string): Automation => ({
      id, clock: true, variables: { deal: { type: 'string' } }, settings: { deal: deal_id },
      steps: [step(`set_${id}`, 'acme.crm.deal.update', { deal_id: '{{config.deal}}', properties: { dealstage } })],
    });
    expect(linesOf([fixed('a', '41', 'won'), fixed('b', '41', 'lost')], 'a')).toEqual(['set_a: “Auto b” also sets the deal stage of the same deal. The last one to run decides.']);
    expect(linesOf([fixed('a', '41', 'won'), fixed('b', '42', 'lost')], 'a')).toEqual([]);
    expect(linesOf([fixed('a', '41', 'won'), setsDeal('c', { dealstage: 'lost' })], 'a')).toEqual([]);
  });

  it('reads a setting left as the recipe has it, and one the group gives', () => {
    const fixed = (id: string, more: Partial<Automation>): Automation => ({
      id, clock: true, variables: { deal: { type: 'string', default: '41' } },
      steps: [step(`set_${id}`, 'acme.crm.deal.update', { deal_id: '{{config.deal}}', properties: { dealstage: id } })], ...more,
    });
    expect(linesOf([fixed('a', {}), fixed('b', { settings: { deal: '41' } })], 'a')).toHaveLength(1);
    const grouped = conflictsOf([fixed('a', {}), fixed('b', { dish: { group_id: 'g' } })]);
    expect(grouped.reader.of('a')!.conflicts).toHaveLength(1);
    const { world, reader } = conflictsOf([fixed('a', {}), fixed('b', { dish: { group_id: 'g' } })], { simulation: { ...simulationWith({ deal: '42' }) } });
    expect(world.dishes[1]!.group_id).toBe('g');
    expect(reader.of('a')!.conflicts).toEqual([]);
  });

  it('is silent when the two are signed in to different accounts of the app', () => {
    const both = (a: string | undefined, b: string | undefined): Automation[] => [
      setsDeal('a', { dealstage: 'won' }, a === undefined ? {} : { dish: { connections: { 'acme-crm': a } } }),
      setsDeal('b', { dealstage: 'lost' }, b === undefined ? {} : { dish: { connections: { 'acme-crm': b } } }),
    ];
    expect(linesOf(both('eu', 'us'), 'a')).toEqual([]);
    expect(linesOf(both('eu', 'eu'), 'a')).toHaveLength(1);
    // Neither chose: both use the default one. The server says which that is where one of them chose.
    expect(linesOf(both(undefined, undefined), 'a')).toHaveLength(1);
    const accountsOf = (name: string) => (dish: { connections?: Record<string, string> }) => new Map(Object.entries(dish.connections ?? { 'acme-crm': name }));
    expect(linesOf(both('eu', undefined), 'a', { accountsOf: accountsOf('eu') })).toHaveLength(1);
    expect(linesOf(both('eu', undefined), 'a', { accountsOf: accountsOf('us') })).toEqual([]);
  });

  it('is silent when no one event can start both: another mailbox, another value of what narrows them', () => {
    const task = (id: string, on: string, filter?: Record<string, string>): Automation => ({
      id, on: [on], ...(filter !== undefined ? { filter } : {}), steps: [step(id, 'core.work-entity.task.create', { title: '{{context.event.payload.record.subject}}' })],
    });
    expect(linesOf([task('a', 'data.mail.sales.**.created'), task('b', 'data.mail.**.created')], 'a')).toHaveLength(1);
    expect(linesOf([task('a', 'data.mail.sales.**.created'), task('b', 'data.mail.jobs.**.created')], 'a')).toEqual([]);
    expect(linesOf([task('a', NEW_MAIL, { 'record.folder': 'INBOX' }), task('b', NEW_MAIL, { 'record.folder': 'Bills' })], 'a')).toEqual([]);
    expect(linesOf([task('a', NEW_MAIL, { 'record.folder': 'INBOX' }), task('b', NEW_MAIL, { 'record.list': 'x' })], 'a')).toHaveLength(1);
  });
});

/** The group's own settings, for the one test that needs them. */
function simulationWith(group: Record<string, unknown>) {
  return { installed: () => true, stored: () => [], vendorEntities: () => [], groupOverlay: () => group, recipeAiAutomation: () => false, shorthand: () => null, now: () => 1 };
}

describe('what two automations keep under one name', () => {
  const keeps = (id: string, key: string, more: Partial<Automation> = {}): Automation => ({
    id, on: [NEW_MAIL], steps: [step('keep', 'core.storage.shared.write', { key, value: { by: id } })], ...more,
  });
  it('is said where the recipes name the same one', () => {
    expect(linesOf([keeps('a', 'data.shared.count.total'), keeps('b', 'data.shared.count.total')], 'a'))
      .toEqual(['keep: “Auto b” keeps a value under the same name. The last one to run decides what it says.']);
    expect(linesOf([keeps('a', 'data.shared.count.total'), keeps('b', 'data.shared.other.total')], 'a')).toEqual([]);
  });
  it('is by agreement where the name comes from the email: two parts of one pack share their notes on it', () => {
    const key = 'data.shared.seen.{{context.event.payload.record_id}}';
    expect(linesOf([keeps('a', key), keeps('b', key)], 'a')).toEqual([]);
  });
  it('is said once of a copy, whose notes make the other pass emails over', () => {
    const key = 'data.shared.seen.{{context.event.payload.record_id}}';
    const twoNotes = [step('keep', 'core.storage.shared.write', { key, value: 1 }), step('late', 'core.storage.shared.write', { key: 'data.shared.seen.last', value: 1 })];
    expect(linesOf([keeps('a', key, { steps: twoNotes }), keeps('b', key, { steps: twoNotes, copyOf: 'a' })], 'a'))
      .toEqual(['keep: “Auto b” is a copy of this automation and keeps its notes in the same place. What one of them has handled, the other can pass over.']);
  });
  it('is silent between copies that name them after a setting of their own', () => {
    const own = (id: string, more: Partial<Automation> = {}): Automation => keeps(id, 'data.shared.seen.{{config.shop}}', { variables: { shop: { type: 'string' } }, settings: { shop: id }, ...more });
    expect(linesOf([own('a'), own('b', { copyOf: 'a' })], 'a')).toEqual([]);
  });
});

describe('one email, two of the same', () => {
  const read = step('mail', 'core.mail.get', MAIL);
  const answers = (id: string, to: unknown, more: Partial<Automation> = {}): Automation => ({
    id, on: [NEW_MAIL], steps: [read, step(`send_${id}`, 'core.mail.send', { to: [to], subject: 'Hello', body: id })], ...more,
  });
  it('says that whoever wrote can get two messages, however each recipe names them', () => {
    const both = [answers('a', '{{step.mail.record.hot_fields.from}}'), answers('b', '{{context.event.payload.record.from}}')];
    expect(linesOf(both, 'a')).toEqual(['send_a: “Auto b” also writes to the person who wrote this email. They can get two messages.']);
    expect(linesOf(both, 'b')).toEqual(['send_b: “Auto a” also writes to the person who wrote this email. They can get two messages.']);
  });
  it('is silent when one writes to an address of its own, or on another event', () => {
    expect(linesOf([answers('a', '{{context.event.payload.record.from}}'), answers('b', 'me@example.com')], 'a')).toEqual([]);
    expect(linesOf([answers('a', 'me@example.com'), answers('b', 'me@example.com')], 'a')).toEqual([]);
    expect(linesOf([answers('a', '{{context.event.payload.record.from}}'), answers('b', '{{context.event.payload.record.from}}', { on: ['data.mail.**.updated'] })], 'a')).toEqual([]);
  });

  const makes = (id: string, args: Record<string, unknown>, more: Partial<Automation> = {}): Automation => ({
    id, on: [NEW_MAIL], steps: [read, step(`make_${id}`, 'core.work-entity.task.create', args)], ...more,
  });
  const subject = { title: '{{step.mail.record.hot_fields.subject}}' };
  it('says that both make a task of it', () => {
    expect(linesOf([makes('a', subject), makes('b', { ...subject, priority: 'high' })], 'a'))
      .toEqual(['make_a: “Auto b” also makes a task from the same email, with the same title. You can end up with two.']);
  });
  it('knows a name by what its app calls it, and one record made under one number', () => {
    const deal = (id: string, more: Record<string, unknown> = {}): Automation => ({ id, on: [NEW_MAIL], steps: [read,
      step(`make_${id}`, 'acme.crm.deal.create', { properties: { dealname: '{{step.mail.record.hot_fields.subject}}', stage: id }, ...more })] });
    expect(linesOf([deal('a'), deal('b')], 'a')).toEqual(['make_a: “Auto b” also makes a deal from the same email, with the same deal name. You can end up with two.']);
    const camel = { properties: { displayName: '{{step.mail.record.hot_fields.subject}}' } };
    expect(linesOf([deal('a', camel), deal('b', camel)], 'a')).toEqual(['make_a: “Auto b” also makes a deal from the same email, with the same display name. You can end up with two.']);
    const numbered = { deal_id: '{{context.event.payload.record_id}}' };
    expect(linesOf([deal('a', numbered), deal('b', numbered)], 'a')).toEqual([]);
  });
  it('is silent when all that is the same is when it came, or whom it is for', () => {
    const at = { due_at: '{{step.mail.record.hot_fields.received_at}}', assigned_contact_id: '{{step.mail.record.hot_fields.from}}' };
    expect(linesOf([makes('a', { title: 'Answer it', ...at }), makes('b', { title: 'File it', ...at })], 'a')).toEqual([]);
  });
  it('is silent when the tasks say different things, a fixed one, or are made once by one key', () => {
    expect(linesOf([makes('a', subject), makes('b', { title: 'Call back {{step.mail.record.hot_fields.subject}}' })], 'a')).toEqual([]);
    expect(linesOf([makes('a', { title: 'Look at the inbox' }), makes('b', { title: 'Look at the inbox' })], 'a')).toEqual([]);
    const once = { ...subject, idempotency_key: 'mail-{{context.event.payload.record_id}}' };
    expect(linesOf([makes('a', once), makes('b', once)], 'a')).toEqual([]);
  });
});

describe('one takes away what the other works on', () => {
  const gone: Automation = { id: 'd', on: [NEW_MAIL], steps: [step('drop', 'core.mail.delete', MAIL)] };
  const files: Automation = { id: 'f', on: [NEW_MAIL], steps: [step('file', 'core.mail.move', { ...MAIL, folder: 'Bills' })] };
  it('is said on both', () => {
    expect(linesOf([gone, files], 'f')).toEqual(['file: “Auto d” deletes the same email. If it goes first, this step does not find it.']);
    expect(linesOf([gone, files], 'd')).toEqual(['drop: “Auto f” works on the same email, which this step deletes. If this goes first, “Auto f” does not find it.']);
  });
  it('knows two folders for one email: the last one decides', () => {
    const other: Automation = { ...files, id: 'g', steps: [step('put', 'core.mail.move', { ...MAIL, folder: 'News' })] };
    expect(linesOf([files, other], 'f')).toEqual([`file: “Auto g” also sets the folder of the same email. ${lastFinishes}`]);
  });
  it('knows a task one only looks at and the other deletes', () => {
    const on = ['data.work.task.item.updated'];
    const looks: Automation = { id: 'l', on, steps: [step('look', 'core.work-entity.get', { kind: 'task', id: DEAL })] };
    const drops: Automation = { id: 'd', on, steps: [step('drop', 'core.work-entity.task.delete', { id: DEAL })] };
    expect(linesOf([looks, drops], 'l')).toEqual(['look: “Auto d” deletes the same task. If it goes first, this step does not find it.']);
  });
  it('knows a new file that one puts elsewhere and the other opens', () => {
    const on = ['data.file.**.created'];
    const place = { slug: '{{context.event.payload.slug}}', path: '{{context.event.payload.record.path}}' };
    const puts: Automation = { id: 'p', on, steps: [step('put', 'core.storage.file.move', { from_slug: place.slug, from_path: place.path, to_slug: 'bills', to_path: 'a.pdf' })] };
    const opens: Automation = { id: 'o', on, steps: [step('open', 'core.storage.file.read', place)] };
    expect(linesOf([puts, opens], 'o')).toEqual(['open: “Auto p” moves or deletes the same file. If it goes first, this step does not find it.']);
    expect(linesOf([puts, opens], 'p')).toEqual(['put: “Auto o” works on the same file, which this step moves or deletes. If this goes first, “Auto o” does not find it.']);
  });
  it('knows a file that a start fills in for the one its event names, and not one the owner picked (D-427 §3.5)', () => {
    const byEvent = taskOfFile('a', {}, '{{context.event.payload.record_id}}');
    const filled = taskOfFile('b', { fills: 'file' });
    const twice = (id: string, other: string): string[] => [`make_${id}: “Auto ${other}” also makes a task from the same file, with the same title. You can end up with two.`];
    expect(linesOf([byEvent, filled], 'a')).toEqual(twice('a', 'b'));
    expect(linesOf([byEvent, filled], 'b')).toEqual(twice('b', 'a'));
    expect(linesOf([filled, taskOfFile('c', { fills: 'file' })], 'c')).toEqual(twice('c', 'b'));
    expect(linesOf([byEvent, taskOfFile('b')], 'a')).toEqual([]);
    expect(linesOf([byEvent, { ...filled, on: ['data.file.receipts.file.created'] }], 'a')).toEqual([]);
  });
  it('is silent when each works on the email of its own event', () => {
    expect(linesOf([gone, { ...files, on: ['data.mail.**.updated'] }], 'f')).toEqual([]);
  });
  it('is silent when both delete it', () => {
    expect(linesOf([gone, { ...gone, id: 'e' }], 'd')).toEqual([]);
  });
});

describe('an automation that Recued\'s AI works the emails for', () => {
  const task: Automation = { id: 't', on: [NEW_MAIL], steps: [step('make', 'core.work-entity.task.create', { title: '{{context.event.payload.record.subject}}' })] };
  it('takes new emails before the owner\'s other automations, and both pages say it', () => {
    expect(linesOf([aiOn('ai', [NEW_MAIL]), task], 't')).toEqual([
      'start: “Auto ai” takes new emails first. One it takes does not start this automation. One it leaves, like an email sent automatically, still does.']);
    expect(linesOf([aiOn('ai', [NEW_MAIL]), task], 'ai')).toEqual(['start: “Auto t” starts on new emails too. One this automation takes does not start it.']);
  });
  it('names the mailbox it is given, by its address', () => {
    const onOne = aiOn('ai', ['data.mail.help.**.created']);
    expect(linesOf([onOne, task], 't')[0]).toMatch(/^start: “Auto ai” takes new emails to help@example\.com first\./u);
    expect(linesOf([onOne, { ...task, on: ['data.mail.jobs.**.created'] }], 't')).toEqual([]);
    const chosen = aiOn('ai', [NEW_MAIL], { dish: { ai_automation: { ...onOne.dish!.ai_automation!, inbox: { slug: 'jobs', receive_incarnation: 'one' } } } });
    expect(linesOf([chosen, task], 't')[0]).toContain('takes new emails to jobs@example.com first.');
  });
  it('holds nothing back while it is off, has no model or runs by its steps, nor what starts on something else', () => {
    expect(linesOf([aiOn('ai', [NEW_MAIL], { off: true }), task], 't')).toEqual([]);
    const { model_source_id: _none, ...noModel } = aiOn('ai', [NEW_MAIL]).dish!.ai_automation!;
    expect(linesOf([aiOn('ai', [NEW_MAIL], { dish: { ai_automation: noModel as never } }), task], 't')).toEqual([]);
    expect(linesOf([aiOn('ai', [NEW_MAIL], { dish: { ai_automation: { ...noModel, model_source_id: 'slot_1', switched_over: false } as never } }), task], 't')).toEqual([]);
    expect(linesOf([aiOn('ai', [NEW_MAIL]), { ...task, on: ['data.file.**.created'] }], 't')).toEqual([]);
  });
  it('does not know of one that looks emails up by itself and answers them: whoever wrote can get two answers', () => {
    const hourly = (slug: string, to = '{{item.from}}'): Automation => ({ id: 'h', clock: true, steps: [
      step('new_mail', 'core.mail.email.list', { slug }),
      step('reply', 'core.mail.send', { to: [to], subject: 'Re', body: 'Hi' }, { foreach: '{{step.new_mail.records}}' }),
    ] });
    const onHelp = aiOn('ai', ['data.mail.help.**.created']);
    expect(linesOf([onHelp, hourly('help')], 'h')).toEqual(['reply: “Auto ai” answers new emails to help@example.com too. Whoever wrote can get two answers.']);
    expect(linesOf([onHelp, hourly('help')], 'ai'))
      .toEqual(['start: “Auto h” looks for new emails to help@example.com by itself and answers them too. Whoever wrote can get two answers.']);
    expect(linesOf([onHelp, hourly('jobs')], 'h')).toEqual([]);
    // It sends those emails on, to someone they name or to one address.
    expect(linesOf([onHelp, hourly('help', '{{item.cc}}')], 'h')).toEqual([]);
    expect(linesOf([onHelp, hourly('help', 'me@example.com')], 'h')).toEqual([]);
  });
  it('leaves two such automations on one mailbox to their own pages', () => {
    expect(linesOf([aiOn('ai', [NEW_MAIL]), aiOn('bo', [NEW_MAIL])], 'ai')).toEqual([]);
  });
});

describe('which automations count', () => {
  const a = setsDeal('a', { dealstage: 'won' });
  it('the others only while they are on and something starts them; the one asked about always', () => {
    expect(linesOf([a, setsDeal('b', { dealstage: 'lost' }, { off: true })], 'a')).toEqual([]);
    // Its page describes it with everything that can start it, switched off or not.
    expect(linesOf([a, setsDeal('b', { dealstage: 'lost' }, { off: true })], 'b')).toEqual([`set_b: “Auto a” also sets the deal stage of the same deal. ${lastFinishes}`]);
    expect(linesOf([a, setsDeal('b', { dealstage: 'lost' }, { on: [] })], 'a')).toEqual([]);
    // Switched off itself, one whose rule still stands on starts nothing.
    expect(linesOf([a, setsDeal('b', { dealstage: 'lost' }, { dish: { enabled: false } })], 'a')).toEqual([]);
  });
  it('not one that the other\'s run starts: the owner put them in order', () => {
    const after = setsDeal('b', { dealstage: 'lost' }, { on: ['run.r-a.a.completed'], steps: [step('set_b', 'acme.crm.deal.update', { deal_id: '{{context.event.payload.output.id}}', properties: { dealstage: 'lost' } })] });
    expect(linesOf([a, after], 'a')).toEqual([]);
    expect(linesOf([a, after], 'b')).toEqual([]);
    // A schedule can start it too, switched on or not.
    expect(linesOf([a, { ...after, clock: true }], 'a')).toHaveLength(1);
    expect(linesOf([a, { ...after, clock: true, off: true }], 'b')).toHaveLength(1);
    // Started by another automation's run, it is not in order with this one.
    expect(linesOf([a, { ...after, on: ['run.r-c.c.completed'] }], 'a')).toHaveLength(1);
  });
  it('says what starts it first, then its steps in their order, and answers nothing for one that is gone', () => {
    const both: Automation[] = [
      { id: 'a', on: [NEW_MAIL], steps: [step('first', 'core.mail.move', { ...MAIL, folder: 'A' }), step('second', 'core.work-entity.task.create', { title: '{{context.event.payload.record.subject}}' })] },
      { id: 'b', on: [NEW_MAIL], steps: [step('make', 'core.work-entity.task.create', { title: '{{context.event.payload.record.subject}}' })] },
      { id: 'c', on: [NEW_MAIL], steps: [step('put', 'core.mail.move', { ...MAIL, folder: 'C' })] },
      aiOn('ai', [NEW_MAIL]),
    ];
    expect(linesOf(both, 'a').map((line) => line.split(':')[0])).toEqual(['start', 'first', 'second']);
    expect(conflictsOf(both).reader.of('gone')).toBeNull();
  });
  it('uses the name the owner gave it, else its recipe\'s', () => {
    const answer = conflictsOf([a, setsDeal('b', { dealstage: 'lost' }, { name: ' ' })]).reader.of('a')!;
    expect(answer).toMatchObject({ dish_id: 'a', name: 'Auto a', conflicts: [{ kind: 'same_field', others: [{ dish_id: 'b', name: 'Recipe b' }] }] });
    expect(answer.conflicts[0]!.text).toContain('“Recipe b”');
  });
});
