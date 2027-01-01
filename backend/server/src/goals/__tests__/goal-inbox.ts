/** The owner's mail for tests of goals that count it or wait for it (D-444): the store that keeps what is read from emails,
 *  and mailboxes whose emails a test puts there, deletes and corrects. */
import Database from 'better-sqlite3';
import { afterEach } from 'vitest';

import type { CollectionHealth, CollectionRecord, GoalMailNumber, MailFactTypeSpec, MailFactValue } from '@recued/contracts';
import type { WarehouseEvent } from '@recued/warehouse-events';

import { createMailFactStore } from '../../storage/mail-fact-store.js';
import { createGoalMailNumbers } from '../goal-mail-number.js';
import type { GoalCounted } from '../goal-store.js';
import { at, TZ } from './goal-world.js';

export const QUOTES: MailFactTypeSpec = {
  id: 'custom_quotes', name: 'Quote answers', description: 'What clients say of our quotes.', identity: [['quote_no']], states: [], notices: [],
  variables: [
    { name: 'quote_no', kind: 'id', required: false }, { name: 'answer', kind: 'enum', required: true, values: ['yes', 'no'] },
    { name: 'total', kind: 'money', required: false }, { name: 'seats', kind: 'number', required: false },
  ],
};
export const YES: GoalMailNumber = { kind: 'mail', type: 'custom_quotes', where: { answer: 'yes' }, measure: 'Quote answers (answer: yes)', since: '2027-01-04' };
export const ANY: GoalMailNumber = { kind: 'mail', type: 'custom_quotes', measure: 'Quote answers', since: '2027-01-04' };
export const TOTAL: GoalMailNumber = { ...YES, add_up: { variable: 'total', currency: 'EUR' } };
export const LAST = '2027-01-31'; export const NOW = at('2027-01-20');
export const eur = (amount: string, currency = 'EUR'): MailFactValue => ({ amount, currency });

const files: Database.Database[] = [];
afterEach(() => { for (const file of files.splice(0)) file.close(); });

interface Email { readonly from?: string; readonly direction?: string; readonly box?: string; readonly message_id?: string; readonly thing?: string | null; readonly template?: string | null;
  readonly ai?: 'waiting' | 'not_read'; readonly position?: number; readonly came_in?: true }
export const inbox = (types: readonly MailFactTypeSpec[] = [QUOTES], state = { now: NOW }) => {
  const db = new Database(':memory:'); files.push(db);
  const store = createMailFactStore(db, { now: () => NOW });
  for (const type of types) store.saveCustomType(type);
  const rows = new Map<string, CollectionRecord>(); const health: Record<string, Partial<CollectionHealth> | undefined> = {};
  const boxes = [{ slug: 'work', accountEmail: 'me@studio.example', receiveCapable: true }];
  const asked = { reads: 0 };
  const box = (one: { slug: string; accountEmail: string; receiveCapable: boolean }) => ({ ...one,
    get: (record_id: string) => { asked.reads += 1; return rows.get(`${one.slug}/${record_id}`) ?? null; },
    health: () => ({ state: 'idle', auth_state: 'healthy', last_indexed_at: state.now - 60_000, pending_queue_size: 0, error_count_24h: 0, ...health[one.slug] }) as CollectionHealth });
  const numbers = createGoalMailNumbers({ facts: () => store, mailboxes: () => boxes.map(box) as never, timeZone: () => TZ, now: () => state.now });
  let made = 0;
  /** An email that was read, on a day: what it says, and by default a thing of its own. */
  const came = (id: string, day: string, variables: Record<string, MailFactValue | null>, over: Email = {}): void => {
    const slug = over.box ?? 'work'; const email_at = day.includes('T') ? Date.parse(`${day}:00+01:00`) : at(day);
    rows.set(`${slug}/${id}`, { record_id: id, source_id: id, received_at: email_at, modified_at: email_at, size_bytes: 1, hot_fields: { from: over.from ?? 'anna@client.example',
      direction: over.direction ?? 'inbound', rfc_message_id: over.message_id ?? `${id}@client.example`, ...(over.came_in === true ? { came_in: true } : {}) } });
    const all = { quote_no: null, answer: null, total: null, seats: null, ...variables }; const thing_id = over.ai === 'waiting' ? null : over.thing === undefined ? `thing_${id}` : over.thing;
    if (thing_id !== null && store.getThing(thing_id) === null) {
      store.saveThing({ thing_id, type: 'custom_quotes', identity_keys: [], variables: all, passes: {}, variable_email_at: {}, last_email_at: email_at, missing: [], complete: true, created_at: email_at, updated_at: email_at });
    }
    store.insertFact({ fact_id: `fact_${String(made += 1)}`, type: 'custom_quotes', template_id: over.template === undefined ? 'mtpl_1' : over.template, email: { slug, record_id: id }, email_at,
      position: over.position ?? 0, identity_keys: all.quote_no === null ? [] : [`quote_no=${String(all.quote_no)}`],
      thing_id, variables: all, passes: {}, data: null, missing: all.answer === null ? ['answer'] : [], refused: [],
      complete: all.answer !== null, source_hash: 'h', revision: 1, created_at: email_at,
      ...(over.ai === 'waiting' ? { ai: { state: 'waiting' as const, since: email_at } } : over.ai === 'not_read' ? { ai: { state: 'not_read' as const, reason: 'No model.', at: email_at } } : {}) });
  };
  /** Its owner deletes an email: what was read from it goes with it, and a thing with its last. */
  const deleted = (id: string, slug = 'work'): void => {
    rows.delete(`${slug}/${id}`); const things = store.factRecordsForEmail({ slug, record_id: id }).flatMap((fact) => fact.thing_id ?? []);
    db.prepare('DELETE FROM mail_fact WHERE email_slug=? AND email_record_id=?').run(slug, id);
    for (const thing of things) if (store.factsForThing(thing).length === 0) store.deleteThing(thing);
  };
  const corrected = (id: string, variables: Record<string, MailFactValue | null>): void => {
    const [fact] = store.factRecordsForEmail({ slug: 'work', record_id: id });
    store.updateFact({ ...fact!, variables: { ...fact!.variables, ...variables }, revision: fact!.revision + 1 });
  };
  /** The owner says which emails are of a kind, and what to read from them. */
  const template = (type = 'custom_quotes', active = true): void => {
    const { template_id } = store.createTemplate({ origin: { kind: 'owner' }, definition: { type, name: 'What clients answer', match: { from: { domains: ['client.example'] } }, bindings: [], entrance: { variables: [] } } as never });
    if (!active) store.updateTemplate(template_id, { active: false });
  };
  let kept: readonly GoalCounted[] = [];
  /** The number as a goal reads it, look after look: with what it counted before. */
  const read = (number: GoalMailNumber = YES, target_on = LAST) => {
    const got = numbers.read(number, target_on, kept);
    if (got.counted !== undefined) kept = got.counted;
    return got.reading;
  };
  /** The event of an email that came to say what its thing says now. */
  const event = (id: string, over: Partial<WarehouseEvent> & { record?: Record<string, unknown> } = {}): WarehouseEvent => {
    const [fact] = store.factRecordsForEmail({ slug: 'work', record_id: id });
    return { platform: 'mail_fact', slug: 'custom_quotes', entity_type: 'thing', event_kind: 'created', record_id: fact!.thing_id!, at: state.now, changed_fields: ['answer', 'last_email_at'], ...over,
      record: { ...fact!.variables, complete: true, template: 'mtpl_1', fact: { email: fact!.email, email_at: fact!.email_at }, ...over.record } } as WarehouseEvent;
  };
  return { db, store, boxes, health, asked, numbers, came, deleted, corrected, template, read, event, counted: () => kept };
};
