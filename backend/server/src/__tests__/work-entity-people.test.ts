/** `work.read` and `work.search` name a task's assignee and a note's or a project's related contacts beside each
 *  contact's id, as they name a commitment's counterparty (`work-commitment-counterparty.test.ts`), so a model asked
 *  "Who is this task assigned to?" can say, and can look them up (`contact.read` by the id).
 *
 *  The owner, 2026-11-27, offered it as the same gap the counterparty had: "do #1 & #2". Each appears only by the
 *  holder's rule (both contact grants, and the contact within the contract's reach), and leaves the server aliased:
 *  an unstamped name rides through the privacy egress as it is, since only values the session already aliased are
 *  matched in untagged results. */

import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ChatDispatchContext } from '@recued/contracts';
import { piiEgress } from '@recued/gateway';
import { createWorkEntityStore, ensureWorkEntitySchema, type WorkEntityStore } from '../storage/work-entity-store.js';
import { autoRegisterRecuedBuiltinSources } from '../work-entity-source-boot.js';
import { createWorkEntityResolver } from '../work-entity-resolver.js';
import { runWorkEntityReadTool, runWorkEntitySearchTool, type WorkEntityReadToolsDeps } from '../work-entity-read-tools.js';
import { PEOPLE_HINT } from '../chat-people-hint.js';
import { CANONICAL_PII_ENTITY_PRIVACY_TAGS } from '../canonical-pii-schemas.js';
import { createContactStore, type ContactStore } from '../storage/contact-store.js';
import { situationPersonName } from '../situations/model-projection.js';
import { createPiiEgressPlanForSession, wrapExecuteAiCallForPii } from '../chat-pii-egress.js';
import { createMetaFieldPrivacyResolver } from '../meta-field-privacy-resolver.js';
import { createContactKnownValueIndexBuilder } from '../chat-recall-index.js';

const NOW = Date.parse('2026-11-27T12:00:00Z');
const ctx = { execution_source: { channel: 'user', actor: 'user_self', user_id: 'owner', client_token_id: 'fixture' } } as ChatDispatchContext;
let db: Database.Database; let work: WorkEntityStore; let contacts: ContactStore;
beforeEach(() => {
  db = new Database(':memory:'); ensureWorkEntitySchema(db); work = createWorkEntityStore(db); autoRegisterRecuedBuiltinSources(work);
  contacts = createContactStore(db);
});
afterEach(() => db.close());

type Reach = 'owner' | 'no contact grants' | 'contact out of reach';
/** The read scope's shape (`createReadScope`): the owner's, a contract without contact grants, or one restricted to
 *  spheres that hold the records but not their contacts, except those named in `inReach`. `cleanWork` is left as it
 *  is, so the reads' own rule is what keeps a contact out. */
const scope = (kind: Reach, inReach: readonly string[] = []) => ({ limited: kind === 'contact out of reach',
  context: { owner: kind !== 'contact out of reach', grants: { isVerbOpGranted: () => kind !== 'no contact grants',
    isCollectionReadGranted: (collection: string) => collection !== 'contact' || kind !== 'no contact grants', isTopicReadGranted: () => true } },
  allows: (ref: { collection: string; id: string }) => ref.collection !== 'contact' || inReach.includes(ref.id),
  cleanWork: <T,>(row: T) => row });
const deps = (kind?: Reach, inReach?: readonly string[]): WorkEntityReadToolsDeps => ({ getResolver: () => createWorkEntityResolver(work),
  getTargetedReadDeps: () => undefined, isCollectionReadGranted: () => true, isVerbOpGranted: () => true, personName: situationPersonName(contacts),
  ...(kind ? { getReadScope: () => scope(kind, inReach) as never } : {}) });

const contact = (name: string, email: string): string => contacts.upsertManual({ email, name }, 1).contact_id!;
const seed = () => {
  const marta = contact('Marta Lind', 'marta.lind@example.test');
  const jonas = contact('Jonas Berg', 'jonas.berg@example.test');
  const assigned = work.writeTask({ source_id: 'recued.task', title: 'Fix the garden gate latch', assigned_contact_id: marta }, NOW);
  // The Tasks screen's "assign" saves the contact's email as the assignee (`task-bulk-actions.ts`).
  const byEmail = work.writeTask({ source_id: 'recued.task', title: 'Oil the garden gate hinges', assigned_contact_id: 'jonas.berg@example.test' }, NOW);
  const unassigned = work.writeTask({ source_id: 'recued.task', title: 'Paint the garden gate' }, NOW);
  const note = work.writeNote({ source_id: 'recued.note', title: 'Gate code', body: 'The side gate code changes on Monday.',
    related_contact_ids: [marta, jonas] }, NOW);
  const bare = work.writeNote({ source_id: 'recued.note', title: 'Gate paint', body: 'Two coats of the green.' }, NOW);
  const project = work.writeProject({ source_id: 'recued.project', title: 'Garden gate repair', related_contact_ids: [jonas] }, NOW);
  return { marta, jonas, assigned, byEmail, unassigned, note, bare, project };
};
type Person = { contact_id: string; name?: string };
type Row = { id: string; __entity?: string; assigned_contact_id?: string; assigned_contact_name?: string;
  related_contacts?: Person[]; related_contacts_more?: number };
const read = async (kind: 'task' | 'note' | 'project', id: string, reach?: Reach, inReach?: readonly string[]) => {
  const result = await runWorkEntityReadTool(deps(reach, inReach), { kind, id }, ctx);
  expect(result.ok).toBe(true);
  return result;
};
const entityOf = (result: Awaited<ReturnType<typeof read>>): Row => (result.ok ? (result.result as { entity: Row }).entity : { id: '' });
const search = async (kind: 'task' | 'note' | 'project', query: string, reach: Reach = 'owner', inReach?: readonly string[]): Promise<Row[]> => {
  const result = await runWorkEntitySearchTool(deps(reach, inReach), { kind, query }, ctx);
  expect(result.ok).toBe(true);
  return result.ok ? (result.result as { entities: Row[] }).entities : [];
};
// A row's id is qualified (`we1:<kind>:<source>:local:<id>`); the local id ends it.
const rowOf = (rows: Row[], id: string): Row | undefined => rows.find(row => row.id.endsWith(`:${id}`));

describe('work.read / work.search — a task\'s assignee', () => {
  it('names the assignee beside the id to a caller within reach, in a read and a search row', async () => {
    const { marta, assigned } = seed();
    expect(entityOf(await read('task', assigned.id, 'owner'))).toMatchObject({ __entity: 'task', assigned_contact_id: marta,
      assigned_contact_name: 'Marta Lind' });
    expect(rowOf(await search('task', 'garden gate latch'), assigned.id)).toMatchObject({ __entity: 'task', assigned_contact_id: marta,
      assigned_contact_name: 'Marta Lind' });
  });

  it('names an assignee saved by email, as the Tasks screen saves one', async () => {
    const { byEmail } = seed();
    expect(entityOf(await read('task', byEmail.id, 'owner'))).toMatchObject({ __entity: 'task',
      assigned_contact_id: 'jonas.berg@example.test', assigned_contact_name: 'Jonas Berg' });
  });

  it('shows neither, nor its stamp, without both contact grants, outside the reach, with no scope, or with no assignee', async () => {
    const { assigned, unassigned } = seed();
    for (const reach of ['no contact grants', 'contact out of reach', undefined] as const) {
      const text = JSON.stringify(await read('task', assigned.id, reach));
      expect(text, String(reach)).not.toContain('Marta Lind');
      expect(text, String(reach)).not.toContain('assigned_contact');
      expect(text, String(reach)).not.toContain('__entity');
    }
    const bare = JSON.stringify(await read('task', unassigned.id, 'owner'));
    expect(bare).not.toContain('assigned_contact');
    expect(bare).not.toContain('__entity');
  });
});

describe('work.read / work.search — a note\'s or a project\'s related contacts', () => {
  it('names each related contact beside its id, in a read and a search row, a note\'s and a project\'s', async () => {
    const { marta, jonas, note, project } = seed();
    const both = [{ contact_id: marta, name: 'Marta Lind' }, { contact_id: jonas, name: 'Jonas Berg' }];
    expect(entityOf(await read('note', note.id, 'owner'))).toMatchObject({ __entity: 'note', related_contacts: both });
    expect(rowOf(await search('note', 'gate code'), note.id)).toMatchObject({ __entity: 'note', related_contacts: both });
    expect(entityOf(await read('project', project.id, 'owner'))).toMatchObject({ __entity: 'project',
      related_contacts: [{ contact_id: jonas, name: 'Jonas Berg' }] });
    expect(rowOf(await search('project', 'garden gate repair'), project.id)).toMatchObject({ __entity: 'project',
      related_contacts: [{ contact_id: jonas, name: 'Jonas Berg' }] });
  });

  it('names only the contacts within reach, and never counts one outside it', async () => {
    const { marta, jonas, note } = seed();
    const entity = entityOf(await read('note', note.id, 'contact out of reach', [jonas]));
    expect(entity.related_contacts).toEqual([{ contact_id: jonas, name: 'Jonas Berg' }]);
    expect(entity.related_contacts_more).toBeUndefined();
    expect(JSON.stringify(entity)).not.toContain(marta);
    expect(JSON.stringify(entity)).not.toContain('Marta Lind');
  });

  it('a search row names five and counts the rest; a read names them all, each once', async () => {
    const ids = ['Ada', 'Ben', 'Cleo', 'Dag', 'Eva', 'Finn', 'Gus'].map(name => contact(`${name} Holm`, `${name.toLowerCase()}@example.test`));
    const minutes = work.writeNote({ source_id: 'recued.note', title: 'Board meeting minutes', body: 'Agreed the budget.',
      related_contact_ids: [...ids, ids[0]!] }, NOW);
    const row = rowOf(await search('note', 'board meeting minutes'), minutes.id);
    expect(row?.related_contacts?.map(person => person.contact_id)).toEqual(ids.slice(0, 5));
    expect(row?.related_contacts_more).toBe(2);
    const entity = entityOf(await read('note', minutes.id, 'owner'));
    expect(entity.related_contacts?.map(person => person.contact_id)).toEqual(ids);
    expect(entity.related_contacts_more).toBeUndefined();
    // Outside the reach, the second is neither named nor counted: five of the six within it, and one more.
    const scoped = rowOf(await search('note', 'board meeting minutes', 'contact out of reach', ids.filter((_, i) => i !== 1)), minutes.id);
    expect(scoped?.related_contacts?.map(person => person.contact_id)).toEqual([ids[0], ...ids.slice(2, 6)]);
    expect(scoped?.related_contacts_more).toBe(1);
    expect(JSON.stringify(scoped)).not.toContain(ids[1]);
  });

  it('shows none, nor its stamp, without both contact grants, outside the reach, with no scope, or with none related', async () => {
    const { note, bare } = seed();
    for (const reach of ['no contact grants', 'contact out of reach', undefined] as const) {
      const text = JSON.stringify(await read('note', note.id, reach));
      expect(text, String(reach)).not.toMatch(/Marta Lind|Jonas Berg/u);
      expect(text, String(reach)).not.toContain('related_contacts');
      expect(text, String(reach)).not.toContain('__entity');
    }
    const none = JSON.stringify(await read('note', bare.id, 'owner'));
    expect(none).not.toContain('related_contacts');
    expect(none).not.toContain('__entity');
  });
});

// The owner, told the model read the person by the id only 7 of 16 times when asked for their email, searching by
// the name instead and finding both of a namesake pair: "add it" (2026-11-27).
describe('work.read / work.search — how to read a person named in the result', () => {
  type Hinted = { people_hint?: string };
  const hintOf = (result: Awaited<ReturnType<typeof runWorkEntityReadTool>>): string | undefined =>
    result.ok ? (result.result as Hinted).people_hint : undefined;

  it('says once, in a read or a search naming a person: an assignee, related contacts, a counterparty', async () => {
    const { marta, assigned, note, project } = seed();
    for (const [kind, id] of [['task', assigned.id], ['note', note.id], ['project', project.id]] as const) {
      expect(hintOf(await read(kind, id, 'owner')), kind).toBe(PEOPLE_HINT);
    }
    const owed = work.writeCommitment({ source_id: 'recued.commitment', statement: 'Pay for the gate parts', direction: 'outbound',
      derivation: 'user_declared', promised_at: NOW, counterparty_contact_id: marta }, NOW);
    expect(hintOf(await runWorkEntityReadTool(deps('owner'), { kind: 'commitment', id: owed.id }, ctx))).toBe(PEOPLE_HINT);
    // Once a search, however many of its rows name someone: two tasks here do.
    const searched = await runWorkEntitySearchTool(deps('owner'), { kind: 'task', query: 'garden gate' }, ctx);
    expect(hintOf(searched)).toBe(PEOPLE_HINT);
    expect(JSON.stringify(searched).split('contact.read with the contact id').length).toBe(2);
  });

  it('says nothing where no person is named: no one assigned, no contact grants, a booking, a search naming no one', async () => {
    const { marta, assigned, unassigned, bare } = seed();
    expect(hintOf(await read('task', unassigned.id, 'owner'))).toBeUndefined();
    expect(hintOf(await read('note', bare.id, 'owner'))).toBeUndefined();
    for (const reach of ['no contact grants', 'contact out of reach', undefined] as const) {
      expect(hintOf(await read('task', assigned.id, reach)), String(reach)).toBeUndefined();
    }
    // A booking's counterparty is a bare id with no name beside it.
    const booking = work.writeBooking({ source_id: 'recued.booking', title: 'Gate repair visit', counterparty_contact_id: marta }, NOW);
    const booked = await runWorkEntityReadTool(deps('owner'), { kind: 'booking', id: booking.id }, ctx);
    expect(JSON.stringify(booked)).toContain(marta);
    expect(hintOf(booked)).toBeUndefined();
    expect(hintOf(await runWorkEntitySearchTool(deps('owner'), { kind: 'task', query: 'paint' }, ctx))).toBeUndefined();
  });
});

describe('work.read — the people leave the server aliased', () => {
  /** A `work.read` result as a later round sends it to the model, through the chat's real egress plan, as
   *  `work-commitment-counterparty.test.ts` takes a counterparty. */
  const sent = async (question: string, result: unknown): Promise<string> => {
    const plan = createPiiEgressPlanForSession({ ledgerStore: piiEgress.createSessionLedgerStore(),
      resolver: createMetaFieldPrivacyResolver({ getEntitySchemas: () => [], getEntityPrivacyTags: () => CANONICAL_PII_ENTITY_PRIVACY_TAGS }),
      getContactKnownValueIndex: createContactKnownValueIndexBuilder(() => contacts) }, 's', 'chat');
    let packet = '';
    await wrapExecuteAiCallForPii(async (_manifest, request) => { packet = String(request['llm.prompt']); return { body: { response: 'ok', events: [], tool_calls: [] } }; }, plan)(
      {} as never, { 'llm.prompt': JSON.stringify({ user_message: question,
        prior_tool_calls: [{ tool_name: 'work.read', tier: 1, args: {}, status: 'ok', result }] }) });
    return packet;
  };
  type Packet = { user_message: string; prior_tool_calls: Array<{ result: { entity: Row } }> };

  it('a task\'s assignee: the name as the same alias as the person in the question, and the id as an id', async () => {
    const { marta, assigned } = seed();
    const owned = await read('task', assigned.id, 'owner');
    const text = await sent('Has Marta Lind fixed the latch yet?', owned.ok ? owned.result : {});
    expect(text).not.toMatch(/Marta Lind|marta\.lind@example\.test/u);
    expect(text).not.toContain(marta);
    expect(text).not.toContain('__entity');
    const packet = JSON.parse(text) as Packet;
    const entity = packet.prior_tool_calls[0]!.result.entity;
    expect(entity.assigned_contact_name).toMatch(/^pii\.Person\d+$/u);
    expect(entity.assigned_contact_id).toMatch(/^pii\./u);
    expect(packet.user_message).toBe(`Has ${entity.assigned_contact_name} fixed the latch yet?`);
  });

  it('an assignee saved by email: the email never leaves as it is', async () => {
    const { byEmail } = seed();
    const owned = await read('task', byEmail.id, 'owner');
    const text = await sent('Who is oiling the hinges?', owned.ok ? owned.result : {});
    expect(text).not.toMatch(/Jonas Berg|jonas\.berg@example\.test/u);
    const entity = (JSON.parse(text) as Packet).prior_tool_calls[0]!.result.entity;
    expect(entity.assigned_contact_name).toMatch(/^pii\.Person\d+$/u);
    expect(entity.assigned_contact_id).toMatch(/^pii\./u);
  });

  it('a note\'s related contacts: each name and id aliased, the question\'s person as the same alias', async () => {
    const { marta, jonas, note } = seed();
    const owned = await read('note', note.id, 'owner');
    const text = await sent('Did Jonas Berg get the new gate code?', owned.ok ? owned.result : {});
    expect(text).not.toMatch(/Marta Lind|Jonas Berg|@example\.test/u);
    expect(text).not.toContain(marta);
    expect(text).not.toContain(jonas);
    expect(text).not.toContain('__entity');
    const packet = JSON.parse(text) as Packet;
    const people = packet.prior_tool_calls[0]!.result.entity.related_contacts ?? [];
    expect(people).toHaveLength(2);
    for (const person of people) {
      expect(person.name).toMatch(/^pii\.Person\d+$/u);
      expect(person.contact_id).toMatch(/^pii\./u);
    }
    expect(packet.user_message).toBe(`Did ${people[1]!.name} get the new gate code?`);
  });
});
