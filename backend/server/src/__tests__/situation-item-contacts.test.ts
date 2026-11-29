/** 2026-11-27 — a situation item names each of its people who is one of the owner's contacts by the id `contact.read`
 *  takes, beside the name (`who.contacts`, `situationItemForModel`), in the chat's lookup and in `situation.query`, and
 *  the lookup's block says once how to read them (`PEOPLE_HINT`, `chat-people-hint.ts`).
 *
 *  Live (qwen3.7-plus), given a picked note's person by name alone and asked "What is their email address?", the
 *  model searched contacts by the name and, beside a second contact of that name, asked which one; each right answer
 *  read the note with `work.read` first, for the id. */
import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ExecutionSource, SituationFact, SituationItem } from '@recued/contracts';
import { piiEgress } from '@recued/gateway';
import type { EntityPromptPart, TurnContext } from '@recued/middleware';
import { createContractStore, type ContractStore } from '../storage/contract-store.js';
import { createSituationQuery } from '../situations/query.js';
import { createSituationAccess, type SituationAccess } from '../situations/access.js';
import { renderSituationPrefetch, SITUATION_PREFETCH_MAX_BYTES, SITUATION_PREFETCH_MIDDLEWARE_ID } from '../situations/prefetch.js';
import { SITUATION_ITEM_CONTACTS_MAX, situationItemForModel, situationModelProjection, situationPersonName } from '../situations/model-projection.js';
import { createSituationNamedPeople } from '../situations/named-people.js';
import { PEOPLE_HINT } from '../chat-people-hint.js';
import { createContactStore, type ContactStore } from '../storage/contact-store.js';
import { createChatStreamMiddlewares, type ChatStreamMiddlewareDeps } from '../chat-stream-middleware.js';
import { createRetainablePromptPartValidator } from '../chat-pii-source.js';
import { createChatOrchestrator } from '../chat-orchestrator.js';
import { createChatStore, ensureChatSchema } from '../storage/chat-store.js';
import { createLocalManifestStore } from '../ingredient-authoring/local-manifest-store.js';
import { createMetaFieldPrivacyResolver, createMetaFieldPrivacyResolverFromLocalManifestStore } from '../meta-field-privacy-resolver.js';
import { CANONICAL_PII_CATALOG_MANIFESTS, CANONICAL_PII_ENTITY_PRIVACY_TAGS, CANONICAL_PII_ENTITY_SCHEMAS } from '../canonical-pii-schemas.js';
import { createPiiEgressPlanForSession, renderEntityPartsForEgress, wrapExecuteAiCallForPii } from '../chat-pii-egress.js';
import { createContactKnownValueIndexBuilder } from '../chat-recall-index.js';
import { buildChatTier1Handlers, type ChatToolHandlerDeps } from '../chat-tool-handlers.js';

const at = Date.parse('2026-11-27T12:00:00Z');
const owner: ExecutionSource = { channel: 'chat', actor: 'user_self', user_id: 'owner', chat_session_id: 's' };
const NOTE = '0000000a-e827-4bc6-ae61-688aaf92f647';
const TASK = '0000000b-e827-4bc6-ae61-688aaf92f647';
type Who = SituationItem['who'];
type Row = { ref: { id: string }; who: Who };

let db: Database.Database; let contracts: ContractStore; let store: ContactStore;
beforeEach(() => { db = new Database(':memory:'); contracts = createContractStore(db, { now: () => at }); store = createContactStore(db); });
afterEach(() => db.close());

/** The contact a picked note and task name, and a second contact of her name elsewhere. */
const seedMartas = () => ({
  marta: store.upsertManual({ email: 'marta.lind@northwind.example.test', name: 'Marta Lind', company: 'Northwind Freight' }, at),
  namesake: store.upsertManual({ email: 'marta.lind@harbor.example.test', name: 'Marta Lind', company: 'Harbor Dental' }, at),
});
const record = (collection: string, id: string, title: string, people: string[], when?: SituationFact['when']): SituationFact => ({ ref: { collection, id },
  title, kind: collection, basis: 'declared', people, subjects: [], related: [], evidence: [{ collection, id }], updated_at: at, consequence: 'routine',
  ...(when ? { when } : {}) });
const accessOver = (facts: SituationFact[]): SituationAccess => createSituationAccess({ contracts, now: () => at, isVaultUnlocked: () => true,
  query: createSituationQuery({ now: () => at, namedPeople: createSituationNamedPeople(store),
    sources: ['task', 'note', 'calendar'].map(collection => ({ id: collection, collection, verb_op: 'core.work-entity.read',
      read: () => facts.filter(item => item.ref.collection === collection) })),
    sourceForCollection: collection => ({ verb_op: 'core.work-entity.read', collection }) }) });
/** The lookup's budget is real time; a test not about it holds the clock, as `d-325-situation-tool-prefetch` does. */
const clockStill = async (run: () => Promise<unknown>): Promise<void> => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
  try { await run(); } finally { vi.useRealTimers(); }
};
/** The chat's own lookup (`createChatStreamMiddlewares`), so its people's names are the ones the chat wires, each
 *  contribution checked as the chat checks it. */
const lookup = async (access: SituationAccess, text: string) => {
  const middleware = createChatStreamMiddlewares({ getSituationAccess: () => access, getContactStore: () => store } as unknown as ChatStreamMiddlewareDeps)
    .find(entry => entry.id === SITUATION_PREFETCH_MIDDLEWARE_ID)!;
  const parts: EntityPromptPart[] = []; const validate = createRetainablePromptPartValidator();
  const ctx = { source: owner, history: [{ role: 'user', text }], prompt: { contribute: (part: Omit<EntityPromptPart, 'source'>) => {
    const stamped = { ...part, source: SITUATION_PREFETCH_MIDDLEWARE_ID } as EntityPromptPart; validate(stamped); parts.push(stamped);
  } } } as unknown as TurnContext;
  await clockStill(async () => middleware.prompt!(ctx));
  return { parts, rows: parts.flatMap(part => part.payload) as unknown as Row[], block: parts.map(part => part.render(part.payload)).join('\n') };
};
// As the webclient sends it (`apps/webclient/src/chat/record-context.ts`), its words cut to a sentence.
const addRecords = (question: string, kind: string, id: string, title: string): string => `${question}\n\nUse the exact owner-selected `
  + `saved-record references below as context.\n${JSON.stringify({ kind: 'recued.records_question', version: 1,
    records: [{ record: { kind, id, source_id: `recued.${kind}`, source_record_id: null, created_at: at }, title }] })}`;
const rowsOf = (block: string): string[] => block.split('\n').filter(line => line.startsWith('{'));
const timesIn = (text: string, part: string): number => text.split(part).length - 1;
const plan = () => createPiiEgressPlanForSession({ ledgerStore: piiEgress.createSessionLedgerStore(),
  resolver: createMetaFieldPrivacyResolver({ getEntitySchemas: () => [], getEntityPrivacyTags: () => CANONICAL_PII_ENTITY_PRIVACY_TAGS }),
  getContactKnownValueIndex: createContactKnownValueIndexBuilder(() => store) }, 's', 'chat');

describe('a situation item names its people on file by the id contact.read takes', () => {
  const itemOf = (people: string[]): SituationItem => {
    const unknown = { verdict: 'unknown' as const, basis: 'declared' as const, evidence: [] };
    return { ref: { collection: 'note', id: NOTE }, kind: 'note', what: { value: 'Gate code', verdict: 'match', basis: 'declared', evidence: [] },
      when: { value: null, ...unknown }, where: { value: null, ...unknown }, who: { value: people, ...unknown },
      reasons: ['related'], basis: 'declared', evidence: [], consequence: 'routine', updated_at: at };
  };

  it('beside each name, once each and at most 5; never for a person no longer on file or one the owner marked', () => {
    const { marta } = seedMartas();
    const jonas = store.upsertManual({ email: 'jonas.berg@example.test', name: 'Jonas Berg' }, at);
    const marked = store.upsertManual({ email: 'leo@example.test', name: 'Leo Marsh', privacy_marks: ['hidden'] }, at,
      { origin_actor: 'user_self', origin_surface: 'client_rpc' });
    const name = situationPersonName(store);
    const item = situationItemForModel(itemOf([marta.contact_id!, 'no-such-contact', jonas.email, marta.contact_id!, marked.contact_id!]), name);
    expect(item.who.value).toEqual(['Marta Lind', 'no-such-contact', 'Jonas Berg', 'Marta Lind', marked.contact_id]);
    // A task's assignee can be an email (the Tasks screen's "assign" saves one), which contact.read takes too.
    expect(item.who.contacts).toEqual([{ contact_id: marta.contact_id, name: 'Marta Lind' }, { contact_id: jonas.email, name: 'Jonas Berg' }]);
    const many = Array.from({ length: 7 }, (_, n) => store.upsertManual({ email: `guest${n}@example.test`, name: `Guest ${n}` }, at).contact_id!);
    const crowded = situationItemForModel(itemOf(many), name);
    expect(crowded.who.value).toHaveLength(7);
    expect(crowded.who.contacts!.map(contact => contact.contact_id)).toEqual(many.slice(0, SITUATION_ITEM_CONTACTS_MAX));
    // None without a name: a caller that wires no names (the background brief), or no one on file.
    expect(situationItemForModel(itemOf([marta.contact_id!])).who).not.toHaveProperty('contacts');
    expect(situationItemForModel(itemOf(['no-such-contact', marked.contact_id!]), name).who).not.toHaveProperty('contacts');
    expect(situationModelProjection({ clusters: [{ id: 'c', subjects: [], span: null, items: [itemOf([marta.contact_id!])], omitted: 0 }],
      omitted: 0, ambiguous: [] }).clusters[0]!.items[0]!.who).not.toHaveProperty('contacts');
  });

  it('the lookup gives a picked note\'s and task\'s person by id, the namesake by neither, and says once how to read them', async () => {
    const { marta, namesake } = seedMartas();
    const access = accessOver([record('note', NOTE, 'Gate code', [marta.contact_id!]), record('task', TASK, 'Fix the garden gate latch', [marta.email])]);
    const note = await lookup(access, addRecords('What is their email address?', 'note', NOTE, 'Gate code'));
    expect(note.rows.find(row => row.ref.id === NOTE)?.who.contacts).toEqual([{ contact_id: marta.contact_id, name: 'Marta Lind' }]);
    expect(timesIn(note.block, PEOPLE_HINT)).toBe(1);
    // The task names her by the email it was assigned with.
    const task = await lookup(access, addRecords('What is their email address?', 'task', TASK, 'Fix the garden gate latch'));
    expect(task.rows.find(row => row.ref.id === TASK)?.who.contacts).toEqual([{ contact_id: marta.email, name: 'Marta Lind' }]);
    expect(timesIn(task.block, PEOPLE_HINT)).toBe(1);
    for (const { block } of [note, task]) {
      expect(block).not.toContain(namesake.contact_id!); expect(block).not.toContain(namesake.email);
    }
  });

  it('a block naming no contact on file says nothing of reading one', async () => {
    seedMartas();
    const access = accessOver([record('note', NOTE, 'Gate code', []), record('task', TASK, 'Fix the garden gate latch', ['no-such-contact'])]);
    const { rows, block } = await lookup(access, 'What is the gate code, and who fixes the gate latch?');
    expect(rows.map(row => row.ref.id).sort()).toEqual([NOTE, TASK]);
    for (const row of rows) expect(row.who).not.toHaveProperty('contacts');
    expect(block).not.toContain(PEOPLE_HINT);
  });
});

describe('the contacts an item names reach the model as an id and a name, and the id reads that contact', () => {
  it('through the chat\'s own privacy egress: the id as an id alias, the name as the alias who.value gives it', async () => {
    const { marta } = seedMartas();
    const access = accessOver([record('note', NOTE, 'Gate code', [marta.contact_id!])]);
    const chatDb = new Database(':memory:'); ensureChatSchema(chatDb);
    const chatStore = createChatStore(chatDb); chatStore.setRollingBriefEnabled(false);
    const sent: string[] = []; let ids = 0;
    const orchestrator = createChatOrchestrator({ chatStore, broadcast: { emit: () => undefined },
      registry: { list: () => [], listByTier: () => [], getByName: () => null, dispatch: async () => ({ ok: false, reason: 'not_implemented' }),
        subscribeRefresh: () => () => undefined },
      selfSignature: { server_kind: 'recued', version: '1.0.0', instance_id: 'inst-test' }, mintId: () => `id-${++ids}`,
      getSituationAccess: () => access, getContactStore: () => store,
      // The privacy egress as the composition root wires it (`wire-chat-orchestrator.ts`).
      piiLedgerStore: piiEgress.createSessionLedgerStore(),
      fieldPrivacyResolver: createMetaFieldPrivacyResolverFromLocalManifestStore(createLocalManifestStore(chatDb),
        CANONICAL_PII_ENTITY_SCHEMAS, CANONICAL_PII_CATALOG_MANIFESTS, CANONICAL_PII_ENTITY_PRIVACY_TAGS),
      getContactKnownValueIndex: createContactKnownValueIndexBuilder(() => store),
      executeAiCall: async (_manifest, request) => {
        sent.push(String(request['llm.prompt'])); return { body: { response: 'ok', events: [], tool_calls: [] } };
      } });
    chatStore.createSession({ id: 's', now: at });
    try {
      await clockStill(() => orchestrator.runTurn({ session_id: 's', message: addRecords('What is their email address?', 'note', NOTE, 'Gate code'),
        picker_state: { current: 'self' } }));
    } finally { chatDb.close(); }
    expect(sent).toHaveLength(1);
    const block = ((JSON.parse(sent[0]!) as { prefetch_context?: string[] }).prefetch_context ?? []).join('\n');
    const row = JSON.parse(rowsOf(block)[0]!) as Row;
    expect(row.who.value).toEqual([expect.stringMatching(/^pii\.Person\d+$/u)]);
    // ⛔ An id tagged as a name minted a person alias of its own, beside the name's (2026-10-23).
    expect(row.who.contacts).toEqual([{ contact_id: expect.stringMatching(/^pii\.Id\d+$/u), name: row.who.value![0] }]);
    expect(block).toContain(PEOPLE_HINT);
    expect(sent[0]).not.toMatch(/Marta Lind|marta\.lind@/u);
    expect(sent[0]).not.toContain(marta.contact_id!);
  });

  it('its alias in the model\'s contact.read comes back as the contact\'s own id, or the email a task was assigned with', async () => {
    const { marta } = seedMartas();
    const access = accessOver([record('note', NOTE, 'Gate code', [marta.contact_id!]), record('task', TASK, 'Fix the garden gate latch', [marta.email])]);
    for (const [kind, id, title, real] of [['note', NOTE, 'Gate code', marta.contact_id!], ['task', TASK, 'Fix the garden gate latch', marta.email]] as const) {
      const { parts } = await lookup(access, addRecords('What is their email address?', kind, id, title));
      // The lookup's parts go to the wrapper, which renders them inside the request, as the chat sends them.
      let block = ''; let alias = ''; let name = '';
      const answer = await wrapExecuteAiCallForPii(async (_manifest, request) => {
        block = ((JSON.parse(String(request['llm.prompt'])) as { prefetch_context?: string[] }).prefetch_context ?? []).join('\n');
        const row = rowsOf(block).map(line => JSON.parse(line) as Row & { kind: string }).find(entry => entry.kind === kind)!;
        alias = row.who.contacts![0]!.contact_id; name = row.who.contacts![0]!.name;
        return { body: { response: '', events: [], tool_calls: [{ tool: 'contact.read', args: { target_id: alias } }] } };
      }, plan(), undefined, parts)({} as never, { 'llm.prompt': JSON.stringify({ user_message: 'What is their email address?' }) });
      expect(block, kind).not.toContain(real); expect(block, kind).not.toContain('Marta Lind');
      expect(name, kind).toMatch(/^pii\.Person\d+$/u); expect(alias, kind).not.toBe(name);
      if (kind === 'note') expect(alias).toMatch(/^pii\.Id\d+$/u);
      expect(JSON.stringify(answer), kind).toContain(`"target_id":"${real}"`);
    }
  });

  it('situation.query names them the same way, each id an id alias beside the name\'s', async () => {
    const { marta } = seedMartas();
    // A tool's read names a time; the note is in it.
    const handlers = buildChatTier1Handlers({ getSituationAccess: () => accessOver([record('note', NOTE, 'Gate code', [marta.contact_id!],
      { from: at, to: at + 3_600_000 })]), getContactStore: () => store } as unknown as ChatToolHandlerDeps);
    const args = { time: { from: at, to: at + 86_400_000 }, text: 'Gate code' };
    const tool = await handlers['situation.query']!(args, { execution_source: owner } as never) as { ok: true; result: unknown };
    let sent = '';
    await wrapExecuteAiCallForPii(async (_manifest, request) => { sent = String(request['llm.prompt']); return { body: { response: 'ok', events: [], tool_calls: [] } }; },
      plan())({} as never, { 'llm.prompt': JSON.stringify({ user_message: 'What is the gate code?',
      prior_tool_calls: [{ tool_name: 'situation.query', tier: 1, args, status: 'ok', result: tool.result }] }) });
    const item = (JSON.parse(sent) as { prior_tool_calls: Array<{ result: { clusters: Array<{ items: Row[] }> } }> })
      .prior_tool_calls[0]!.result.clusters[0]!.items[0]!;
    expect(item.who.value).toEqual([expect.stringMatching(/^pii\.Person\d+$/u)]);
    expect(item.who.contacts).toEqual([{ contact_id: expect.stringMatching(/^pii\.Id\d+$/u), name: item.who.value![0] }]);
    expect(sent).not.toMatch(/Marta Lind|marta\.lind@/u); expect(sent).not.toContain(marta.contact_id!);
    // Each is tagged in its own right: the name is aliased here even without its tag, since `who.value` names it too.
    const resolver = createMetaFieldPrivacyResolver({ getEntitySchemas: () => [], getEntityPrivacyTags: () => CANONICAL_PII_ENTITY_PRIVACY_TAGS });
    const fields = resolver(situationModelProjection(await accessOver([record('note', NOTE, 'Gate code', [marta.contact_id!], { from: at, to: at + 3_600_000 })])
      .read(args, owner), situationPersonName(store)) as never).filter(field => field.path.includes('contacts'));
    expect(fields.map(field => [field.path.replace(/^.*who\./u, 'who.'), field.kind]).sort())
      .toEqual([['who.contacts.0.contact_id', 'external_id'], ['who.contacts.0.name', 'name']]);
  });

  it('the chat takes a row\'s contacts only as an id and a name', async () => {
    const { marta } = seedMartas();
    const { parts } = await lookup(accessOver([record('note', NOTE, 'Gate code', [marta.contact_id!])]),
      addRecords('What is their email address?', 'note', NOTE, 'Gate code'));
    const part = parts[0]!;
    const naming = (contacts: unknown): EntityPromptPart => ({ ...part,
      payload: part.payload.map(row => ({ ...row, who: { ...(row.who as Record<string, unknown>), contacts } })) }) as EntityPromptPart;
    const takes = (contacts: unknown): boolean => { try { createRetainablePromptPartValidator()(naming(contacts)); return true; } catch { return false; } };
    expect(takes([{ contact_id: marta.contact_id, name: 'Marta Lind' }])).toBe(true);
    expect(takes([{ contact_id: marta.contact_id, name: 'Marta Lind', email: marta.email }])).toBe(false);
    expect(takes([{ contact_id: 7, name: 'Marta Lind' }])).toBe(false);
    expect(takes('Marta Lind')).toBe(false);
  });
});

describe('the lookup\'s byte cap holds with the contacts and the line saying how to read them', () => {
  it('counts the people line inside the cap, so a block naming a contact never runs over it', () => {
    const plain = Buffer.byteLength(renderSituationPrefetch([{ v: '' }], 1, false), 'utf8') - Buffer.byteLength('{"v":""}', 'utf8');
    const named = (pad: number) => ({ who: { value: ['pii.Person1'], contacts: [{ contact_id: 'pii.Id1', name: 'pii.Person1' }] }, v: 'x'.repeat(pad) });
    const base = Buffer.byteLength(JSON.stringify(named(0)), 'utf8') + 1;
    // Three rows naming a contact that fill the cap to within 10 bytes under the header without the people line.
    const room = SITUATION_PREFETCH_MAX_BYTES - 10 - plain; const each = Math.floor(room / 3);
    const rows = [each, each, room - 2 * each].map(size => named(size - base));
    const block = renderSituationPrefetch(rows, 3, false);
    expect(Buffer.byteLength(block, 'utf8')).toBeLessThanOrEqual(SITUATION_PREFETCH_MAX_BYTES);
    expect(timesIn(block, PEOPLE_HINT)).toBe(1);
    expect(rowsOf(block)).toHaveLength(2);
    expect(block).toContain('Shown here: 2 of the 3 matching items on file. 1 is not listed; situation.query returns every match.');
  });

  it('skips a row only the people line leaves no room for, and still shows a smaller one after it', () => {
    const plain = Buffer.byteLength(renderSituationPrefetch([{ v: '' }], 1, false), 'utf8') - Buffer.byteLength('{"v":""}', 'utf8');
    const line = Buffer.byteLength(`${PEOPLE_HINT}\n`, 'utf8');
    const counted = Buffer.byteLength('Shown here: 2 of the 3 matching items on file. 1 is not listed; situation.query returns every match.\n', 'utf8');
    const named = (pad: number) => ({ who: { value: ['pii.Person1'], contacts: [{ contact_id: 'pii.Id1', name: 'pii.Person1' }] }, v: 'x'.repeat(pad) });
    const base = Buffer.byteLength(JSON.stringify(named(0)), 'utf8') + 1;
    const sized = (bytes: number) => named(bytes - base);
    // `first` and `small` fit with the people line and the count line; `second` fits beside `first` only without the
    // people line. Counted without it, all three were kept and two then given up for the count line, `small` with them.
    const small = 50 + base; const first = SITUATION_PREFETCH_MAX_BYTES - plain - line - counted - small - 10;
    const second = SITUATION_PREFETCH_MAX_BYTES - small - 5 - plain - first;
    expect(plain + first + second + small).toBeLessThanOrEqual(SITUATION_PREFETCH_MAX_BYTES);
    expect(plain + line + first + second).toBeGreaterThan(SITUATION_PREFETCH_MAX_BYTES);
    const block = renderSituationPrefetch([sized(first), sized(second), sized(small)], 3, false);
    expect(rowsOf(block).map(row => Buffer.byteLength(row, 'utf8') + 1)).toEqual([first, small]);
    expect(Buffer.byteLength(block, 'utf8')).toBeLessThanOrEqual(SITUATION_PREFETCH_MAX_BYTES);
  });

  it('a row with no room for its contacts keeps its place without them, and the block then says nothing of them', async () => {
    // A meeting whose every attendee is a contact: `who.value` names them all, `who.contacts` the first 5.
    const guests = Array.from({ length: 600 }, (_, n) => store.upsertManual({ email: `guest${n}@example.test`,
      name: `Guest ${String(n).padStart(4, '0')}` }, at).contact_id!);
    const meeting = (count: number) => lookup(accessOver([record('calendar', 'bench-cal:offsite', 'Team offsite', guests.slice(0, count))]),
      'What is planned for the team offsite?');
    const bytes = async (count: number) => {
      const { rows, block } = await meeting(count);
      expect(rows).toHaveLength(1); expect(rows[0]!.who.contacts).toHaveLength(SITUATION_ITEM_CONTACTS_MAX);
      return Buffer.byteLength(block, 'utf8');
    };
    // Each guest adds the same bytes to the row (`"Guest 0001",`), so the size the row would have is known.
    const first = await bytes(10); const step = await bytes(11) - first;
    const over = 10 + Math.ceil((SITUATION_PREFETCH_MAX_BYTES + 1 - first) / step);
    expect(first + (over - 10) * step).toBeGreaterThan(SITUATION_PREFETCH_MAX_BYTES);
    const { rows, block } = await meeting(over);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.who.value).toHaveLength(over);
    expect(rows[0]!.who).not.toHaveProperty('contacts');
    expect(block).not.toContain(PEOPLE_HINT);
    expect(Buffer.byteLength(block, 'utf8')).toBeLessThanOrEqual(SITUATION_PREFETCH_MAX_BYTES);
  });
});
