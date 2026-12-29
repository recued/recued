/** D-432 §3 — how one step is read: what it does to which thing, which one, and which fields. Everything the comparison says
 *  stands on this, so each reading that would make it say something untrue has a test here. */
import { describe, expect, it } from 'vitest';

import { recipeTouches, type StepTouch } from '../step-touches.js';
import { MAIL, OPS, recipeOf, step, type Step } from './owners-automations.js';

const touches = (steps: readonly Step[], settings: Record<string, unknown> = {}): StepTouch[] => recipeTouches(recipeOf({ id: 'x', steps }), settings, OPS);
const read = (steps: readonly Step[], id: string, settings?: Record<string, unknown>) => {
  const found = touches(steps, settings).find((each) => each.step_id === id);
  return found === undefined ? undefined : {
    does: found.does, thing: found.thing, which: found.which?.as,
    fields: Object.fromEntries([...found.fields].map(([name, value]) => [name, value?.as])),
  };
};
const one = (op: string, args: Record<string, unknown>) => read([step('s', op, args)], 's');
const RECORD = '{{context.event.payload.record_id}}';

describe('what an action does', () => {
  it.each([
    ['a task made', 'core.work-entity.task.create', { title: 'Call' }, { does: 'makes', thing: 'core.work-entity.task', which: undefined, fields: { title: '"Call"' } }],
    ['a task changed', 'core.work-entity.task.update', { id: RECORD, state: 'done', due_at: 5 }, { does: 'sets', thing: 'core.work-entity.task', which: 'event.record', fields: { status: '"done"', due_at: '5' } }],
    ['a promise put before the owner', 'core.work-entity.commitment.propose', { direction: 'owed_by_me', statement: 'Call' }, { does: 'makes', thing: 'core.work-entity.commitment', fields: { statement: '"Call"' } }],
    ['an email looked at', 'core.mail.get', MAIL, { does: 'reads', thing: 'core.mail', which: 'event.record' }],
    ['a task looked at', 'core.work-entity.get', { kind: 'task', id: RECORD }, { does: 'reads', thing: 'core.work-entity.task', which: 'event.record' }],
    ['an email put in a folder: it keeps its place in Recued', 'core.mail.move', { ...MAIL, folder: 'Bills' }, { does: 'sets', thing: 'core.mail', fields: { folder: '"Bills"' } }],
    ['an email deleted', 'core.mail.delete', MAIL, { does: 'removes', thing: 'core.mail', fields: {} }],
    ['a deal changed, by the app\'s own names', 'acme.crm.deal.update', { deal_id: '41', properties: { dealstage: 'won' }, 'body.properties.amount': 5 },
      { does: 'sets', thing: 'acme-crm-catalog.deal', which: '"41"', fields: { dealstage: '"won"', amount: '5' } }],
    ['a ticket closed', 'acme.crm.ticket.close', { ticket_id: '7' }, { does: 'sets', thing: 'acme-crm-catalog.ticket', which: '"7"', fields: { status: '"closed"' } }],
    ['a deal of whichever CRM is connected', 'core.crm.deal.update', { id: '41', stage: 'won' }, { does: 'sets', thing: 'core.crm.deal', which: '"41"', fields: { stage: '"won"' } }],
  ])('%s', (_what, op, args, expected) => {
    expect(one(op, args)).toMatchObject(expected);
  });

  it.each([
    ['a word to an AI app that waits', 'core.notification.recipe-callback', { topic: 'x' }],
    ['a note Recued keeps on a record', 'core.memory.annotation.create', { target: RECORD, key: 'k', value: 'x' }],
    ['a scan\'s verdict, which settles itself: one flag is enough', 'core.storage.file.set-scan-status', { record_id: RECORD, status: 'clean' }],
    ['a copy of a file, which never replaces one', 'core.storage.file.save-to-folder', { file_id: RECORD, folder: 'Bills' }],
    ['a comment, which stands beside another\'s', 'acme.crm.ticket.add_comment', { ticket_id: '7', text: 'Hi' }],
    ['the hand-over to Recued\'s AI', 'core.mail.hand-to-ai-automation', MAIL],
    ['an action this server does not know', 'acme.crm.deal.unknown', { deal_id: '41' }],
  ])('leaves out %s', (_what, op, args) => {
    expect(one(op, args)).toBeUndefined();
  });

  it('leaves out an AI step, and a change that names nothing it is on', () => {
    expect(read([{ id: 's', ingredient: 'ai-classify', input: { llm: { data: 'x', categories: ['a'] } } }], 's')).toBeUndefined();
    expect(one('acme.crm.deal.update', { properties: { dealstage: 'won' } })).toBeUndefined();
  });
});

describe('which fields a change writes', () => {
  it('not how the call is made: a retry key, the version it expects, a label beside others', () => {
    expect(one('core.mail.draft.update', { draft_id: 'd', expected_revision: 5, content: { subject: 'S' } })!.fields).toEqual({ 'content.subject': '"S"' });
    expect(one('core.work-entity.task.create', { title: 'T', idempotency_key: 'k' })!.fields).toEqual({ title: '"T"' });
  });
  it('the text of a note, what a file holds however it is handed over, and of a contact only what the last one decides', () => {
    expect(one('core.work-entity.note.update', { id: RECORD, body: 'Hi' })!.fields).toEqual({ body: '"Hi"' });
    const file = { slug: 'notes', path: 'today.md' };
    expect(one('core.storage.file.write', { ...file, body_b64: 'aGk=', mime: 'text/plain' })!.fields).toEqual({ content: '"aGk="' });
    expect(one('core.storage.file.put-ref', { ...file, ref: 'r1' })!.fields).toEqual({ content: '"r1"' });
    expect(one('core.contact.upsert', { email: 'a@example.com', display_name: 'Ana', last_interaction: 5, first_seen: 1 })!.fields).toEqual({ display_name: '"Ana"' });
  });
  it('those a step before it put together, by that step\'s own keys', () => {
    const put = (made: Record<string, unknown>) => read([{ id: 'news', ...made }, step('s', 'acme.crm.deal.update', { deal_id: '41', properties: '{{step.news}}' })], 's')!.fields;
    expect(put({ transform: 'pick', source: { dealstage: 'won', amount: '{{config.price}}' } })).toEqual({ dealstage: '"won"', amount: 'null' });
    expect(put({ transform: 'merge', sources: [{ dealstage: 'won' }, { amount: 5 }] })).toEqual({ dealstage: '"won"', amount: '5' });
  });
  it('a label put on or taken off stands beside another\'s; what is written is, alone, what an address says', () => {
    expect(one('core.mail.move', { ...MAIL, add_labels: ['A'], remove_labels: ['B'] })!.fields).toEqual({});
    expect(one('acme.crm.deal.update', { deal_id: '41', 'query.notify': 'all', properties: { dealstage: 'won' } })!.fields).toEqual({ dealstage: '"won"' });
    expect(one('acme.crm.deal.update', { deal_id: '41', 'query.owner': 'Ana' })!.fields).toEqual({ 'query.owner': '"Ana"' });
  });
  it('one state, however it is said, without the day it was reached', () => {
    expect(one('acme.crm.ticket.update', { ticket_id: '7', status: 'completed', completed_at: 5 })!.fields).toEqual({ status: '"done"' });
    expect(one('core.work-entity.task.update', { id: RECORD, state: 'done' })!.fields).toEqual({ status: '"done"' });
    expect(one('core.work-entity.task.mark-done', { id: RECORD })!.fields).toEqual({ status: '"done"' });
  });
});

describe('which one it is', () => {
  const task = (id: string, before: readonly Step[] = [], settings?: Record<string, unknown>) =>
    read([...before, step('s', 'core.work-entity.task.update', { id, title: 'T' })], 's', settings)!.which;
  it('follows a name back to where it comes from', () => {
    expect(task('{{context.event.payload.record.id}}')).toBe('event.record');
    expect(task('{{config.task}}', [], { task: 't1' })).toBe('"t1"');
    expect(task('{{step.t.record.id}}', [step('t', 'core.work-entity.get', { kind: 'task', id: RECORD })])).toBe('event.record');
    expect(task('{{step.t}}', [{ id: 't', transform: 'default', value: '{{config.task}}', fallback: 't2' }], { task: '' })).toBe('"t2"');
    expect(task('{{step.t}}', [{ id: 't', transform: 'coalesce', values: ['{{config.task}}', RECORD] }])).toBe('event.record');
    expect(task('{{step.mine}}', [{ id: 'names', transform: 'defaults', fields: { mine: { value: '{{config.task}}', fallback: 't3' } } }])).toBe('"t3"');
  });
  it('is unknown where the recipe does not show it: what an AI said, what the run itself made, a setting left empty', () => {
    expect(task('{{step.t.category}}', [{ id: 't', ingredient: 'ai-classify', input: { llm: { data: 'x', categories: ['a'] } } }])).toBeUndefined();
    expect(task('{{step.t.record.id}}', [step('t', 'core.work-entity.task.create', { title: 'New' })])).toBe(undefined);
    expect(task('{{config.task}}')).toBeUndefined();
  });
  it('is the event in a calendar, never the calendar; the answer to a form by the answer\'s own name', () => {
    expect(one('core.data.calendar.update', { slug: 'work', source_id: 'e1', patch: { title: 'T' } })).toMatchObject({ which: '"e1"', fields: { title: '"T"' } });
    expect(one('core.data.calendar.create', { slug: 'work', calendar_id: 'main', event: { title: 'T' } })).toMatchObject({ does: 'makes', which: undefined, fields: { 'event.title': '"T"' } });
    expect(one('core.data.form-response.set-state', { submission_id: RECORD, lifecycle_state: 'done' })).toMatchObject({ which: 'event.record', fields: { status: '"done"' } });
  });
  it('is one file, by its id or by its place, and one email, by either way to look at it', () => {
    const place = { slug: '{{context.event.payload.slug}}', path: '{{context.event.payload.record.path}}' };
    const file = { thing: 'core.storage.file', which: 'event.record' };
    expect(one('core.storage.file.get', { slug: place.slug, record_id: RECORD })).toMatchObject({ does: 'reads', ...file });
    expect(one('core.storage.file.read', place)).toMatchObject({ does: 'reads', ...file });
    expect(one('core.storage.csv.rows', { slug: place.slug, record_id: RECORD })).toMatchObject({ does: 'reads', ...file });
    expect(one('core.storage.file.delete', place)).toMatchObject({ does: 'removes', ...file });
    expect(one('core.storage.file.move', { from_slug: place.slug, from_path: place.path, to_slug: 'bills', to_path: 'a.pdf' })).toMatchObject({ does: 'removes', ...file });
    expect(one('core.storage.file.read', { slug: 'notes', path: 'today.md' })!.which).toBe(one('core.storage.file.delete', { slug: 'notes', path: 'today.md' })!.which);
    expect(one('core.storage.file.read', { slug: 'notes', path: 'today.md' })!.which).not.toBe(one('core.storage.file.delete', { slug: 'other', path: 'today.md' })!.which);
    expect(one('core.mail.email.get', MAIL)).toMatchObject({ does: 'reads', thing: 'core.mail', which: 'event.record' });
  });
  it('is another one for each thing a loop goes over, the same for the same list', () => {
    const each = (id: string, list: string) => read([step('open', 'core.work-entity.list', { kind: 'task', parent_project_id: list }),
      step('s', 'core.work-entity.task.update', { id: `{{${id}}}`, title: 'T' }, { foreach: '{{step.open.records}}' })], 's')!.which;
    expect(each('item.id', 'open')).toBe(each('item.id', 'open'));
    expect(each('item.id', 'open')).not.toBe(each('item.id', 'late'));
    expect(each('item.id', 'open')).not.toBe(each('item.parent', 'open'));
  });
});

describe('what its app calls a field', () => {
  it('is kept beside it', () => {
    expect(touches([step('s', 'acme.crm.deal.update', { deal_id: '41', properties: { dealstage: 'won' } })])[0]!.labels).toEqual({ dealstage: 'Deal stage' });
  });
});

describe('whom a message is for', () => {
  const to = (value: unknown, before: readonly Step[] = [], more: Record<string, unknown> = {}) =>
    touches([...before, step('s', 'core.mail.send', { to: value, subject: 'S', body: 'B' }, more)]).find((each) => each.step_id === 's')!.to;
  it('knows the writer of the email that started the run, however it is named', () => {
    const writer = [{ as: 'event.sender', event: true }];
    expect(to(['{{context.event.payload.record.from}}'])).toEqual(writer);
    expect(to('{{context.event.payload.from}}')).toEqual(writer);
    expect(to(['{{step.m.record.hot_fields.from}}'], [step('m', 'core.mail.get', MAIL)])).toEqual(writer);
    expect(to(['{{step.m.record.hot_fields.to}}'], [step('m', 'core.mail.get', MAIL)])[0]!.as).not.toBe('event.sender');
  });
  it('knows the writers of emails a step looked up, and in which mailbox', () => {
    const list = (slug: string) => [step('m', 'core.mail.email.list', { slug })];
    const loop = { foreach: '{{step.m.records}}' };
    expect(to(['{{item.from}}'], list('help'), loop)).toMatchObject([{ mail_in: 'help', wrote: true }]);
    expect(to(['{{item.from}}'], list('{{context.event.payload.slug}}'), loop)).toMatchObject([{ mail_in: '*', wrote: true }]);
    expect(to(['{{item.subject}}'], list('help'), loop)[0]!.wrote).toBeUndefined();
  });
  it('takes no copy for the one it is for', () => {
    const sent = touches([step('s', 'core.mail.send', { to: ['me@example.com'], cc: ['{{context.event.payload.record.from}}'], subject: 'S', body: 'B' })])[0]!;
    expect(sent.to.map(({ as }) => as)).toEqual(['"me@example.com"']);
  });
});
