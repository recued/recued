import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OWNER_CONTRACT_ID, parseSituationQueryInput, ownerOnlyAdjustedAuthorDefault, SITUATION_QUERY_SCHEMA, SITUATION_TOOL_MAX_ITEMS, TIER1_TOOL_DESCRIPTORS,
  type ExecutionSource, type SituationFact, type SituationResult } from '@recued/contracts';
import { piiEgress } from '@recued/gateway';
import type { EntityPromptPart, TurnContext } from '@recued/middleware';
import { createContractStore, type ContractStore } from '../storage/contract-store.js';
import { createContractDefinitionStore } from '../storage/contract-definition-store.js';
import { createContractGrantEntryStore } from '../storage/contract-grant-entry-store.js';
import { createSituationQuery, SituationScanBoundError } from '../situations/query.js';
import { createSituationAccess, type SituationAccess } from '../situations/access.js';
import { createSituationPrefetch, renderSituationPrefetch, SITUATION_PREFETCH_MAX_BYTES, SITUATION_PREFETCH_MIDDLEWARE_ID } from '../situations/prefetch.js';
import { situationModelProjection, situationPersonName } from '../situations/model-projection.js';
import { situationAssetDetails } from '../situations/asset-details.js';
import { createMetaFieldPrivacyResolver, createMetaFieldPrivacyResolverFromLocalManifestStore } from '../meta-field-privacy-resolver.js';
import { CANONICAL_PII_CATALOG_MANIFESTS, CANONICAL_PII_ENTITY_PRIVACY_TAGS, CANONICAL_PII_ENTITY_SCHEMAS } from '../canonical-pii-schemas.js';
import { createPiiEgressPlanForSession, renderEntityPartsForEgress, wrapExecuteAiCallForPii, type PiiEgressPlan } from '../chat-pii-egress.js';
import { createRetainablePromptPartValidator } from '../chat-pii-source.js';
import { createChatOrchestrator } from '../chat-orchestrator.js';
import { createChatStore, ensureChatSchema } from '../storage/chat-store.js';
import { createLocalManifestStore } from '../ingredient-authoring/local-manifest-store.js';
import { buildChatTier1Handlers, type ChatToolHandlerDeps } from '../chat-tool-handlers.js';
import { createChatStreamMiddlewares, type ChatStreamMiddlewareDeps } from '../chat-stream-middleware.js';
import { createKernelAdapter } from '@recued/ingredients';
import { createContactStore } from '../storage/contact-store.js';
import { createSituationNamedPeople, createSituationPeopleFor } from '../situations/named-people.js';
import { createContactKnownValueIndexBuilder } from '../chat-recall-index.js';
import { writeFileSync } from 'node:fs';
import { groundingCorpusFromPacket, ungroundedArgumentsInCall } from '../tool-argument-grounding.js';

const at = Date.parse('2026-10-17T12:00:00Z');
const owner: ExecutionSource = { channel: 'chat', actor: 'user_self', user_id: 'owner', chat_session_id: 's' };
const input = { time: { from: at, to: at + 86_400_000 } };
const fact = (id: string, patch: Partial<SituationFact> = {}): SituationFact => ({ ref: { collection: 'asset', id }, title: 'Passport',
  kind: 'asset_rule', basis: 'declared', when: input.time, act_by: at, people: [], subjects: [], related: [],
  evidence: [{ collection: 'asset', id }], updated_at: at, consequence: 'routine', ...patch });
let db: Database.Database; let contracts: ContractStore;
beforeEach(() => { db = new Database(':memory:'); contracts = createContractStore(db, { now: () => at }); });
afterEach(() => db.close());
const drive = (facts = [fact('a')]) => {
  const read = vi.fn(() => facts);
  const query = createSituationQuery({ now: () => at, sources: [{ id: 'assets', collection: 'asset', verb_op: 'core.work-entity.read', read }],
    sourceForCollection: collection => ({ verb_op: 'core.work-entity.read', collection }) });
  return { read, access: createSituationAccess({ contracts, query, now: () => at, isVaultUnlocked: () => true }) };
};
const grant = (id: string, entry: string, value: boolean) => createContractGrantEntryStore(contracts).set(id, entry, value, at);
const door = (spheres?: ('personal' | 'professional')[]): Extract<ExecutionSource, { channel: 'mcp' }> => {
  const def = createContractDefinitionStore(contracts, { now: () => at }).mint({ minted_by: 'owner', display_name: 'Work door', scope: {},
    ...(spheres ? { read_spheres: spheres } : {}) });
  return { channel: 'mcp', actor: 'contracted_user', agent_id: 'agent', tool_call_id: 'call', mcp_token_id: 'token', contract_id: def.contract_id };
};
/** A contribution taken as the chat takes it (`pipeline.ts`): stamped with the
 *  middleware that made it and checked by the validator the orchestrator installs.
 *  A bare push stood in here while the chat refused every lookup (2026-10-23). */
const context = (text: string, source: ExecutionSource = owner) => {
  const parts: EntityPromptPart[] = []; const validate = createRetainablePromptPartValidator();
  const contribute = (part: Omit<EntityPromptPart, 'source'>) => {
    const stamped = { ...part, source: SITUATION_PREFETCH_MIDDLEWARE_ID } as EntityPromptPart; validate(stamped); parts.push(stamped);
  };
  const ctx = { source, history: [{ role: 'user', text }], prompt: { contribute } } as unknown as TurnContext;
  return { ctx, parts };
};
/** The lookup's budget is real time, which a loaded machine can spend before a
 *  correct lookup finishes: six copies of this file run at once failed 5 times,
 *  each with no block (2026-10-21). A test not about the budget holds the clock
 *  still, so the budget's timer never fires and no time passes. The budget tests
 *  run on the real clock. */
const clockStill = async (run: () => Promise<void> | void): Promise<void> => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
  try { await run(); } finally { vi.useRealTimers(); }
};
const prefetch = async (access: SituationAccess, text: string) => {
  const result = context(text); await clockStill(() => createSituationPrefetch({ getAccess: () => access }).prompt!(result.ctx)); return result.parts;
};

describe('D-325 one situation tool and independent bounded prefetch', () => {
  it('keeps native rule requests private, groundable and reversible through lookup and tool egress', async () => {
    const root = { kind: 'rule' as const, asset_id: 'private-asset-identifier', rule_id: 'private-rule-identifier' };
    const { access } = drive([fact(root.asset_id, { title: 'Inspect pump', ref: { collection: 'asset', id: root.asset_id, field: `rules.${root.rule_id}` }, context: { root } })]);
    const resolver = createMetaFieldPrivacyResolver({ getEntitySchemas: () => [], getEntityPrivacyTags: () => CANONICAL_PII_ENTITY_PRIVACY_TAGS });
    const plan = createPiiEgressPlanForSession({ ledgerStore: piiEgress.createSessionLedgerStore(), resolver }, 'graph-reference', 'chat');
    const parts = await prefetch(access, 'Inspect pump');
    const block = renderEntityPartsForEgress(parts, plan).join('\n');
    const row = JSON.parse(block.split('\n').find(line => line.startsWith('{'))!) as { context: { root: typeof root } };
    expect(row.context.root.asset_id).not.toBe(root.asset_id); expect(row.context.root.rule_id).not.toBe(root.rule_id);
    const args = { context: row.context };
    expect(ungroundedArgumentsInCall(args, groundingCorpusFromPacket(JSON.stringify({ prefetch: block })))).toEqual([]);
    expect(ungroundedArgumentsInCall({ context: { root: { ...row.context.root, rule_id: 'fabricated-rule-id' } } }, block)).not.toEqual([]);
    const native = await access.read(input, owner);
    let toolRoot: typeof root | undefined;
    const answer = await wrapExecuteAiCallForPii(async (_manifest, request) => {
      const sent = JSON.parse(String(request['llm.prompt'])) as { prior_tool_calls: Array<{ result: SituationResult }> };
      toolRoot = sent.prior_tool_calls[0]!.result.clusters[0]!.items[0]!.context!.root as typeof root;
      expect(toolRoot).toEqual(row.context.root);
      return { body: { response: '', events: [], tool_calls: [{ tool: 'situation.query', args: { context: { root: toolRoot } } }] } };
    }, plan)({} as never, { 'llm.prompt': JSON.stringify({ prior_tool_calls: [{ tool_name: 'situation.query', result: situationModelProjection(native) }] }) });
    expect(JSON.stringify(answer)).toContain(root.asset_id); expect(JSON.stringify(answer)).toContain(root.rule_id);
    expect(native.clusters[0]!.items[0]!.context).toEqual({ root });
  });
  it('gives a reminder whose id is a word by that word, which the AI can send back', async () => {
    // D-167, 2026-12-24: hidden, "service" was gone from the reminder's own title too.
    const root = { kind: 'rule' as const, asset_id: 'private-asset-identifier', rule_id: 'service' };
    const { access } = drive([fact(root.asset_id, { title: 'Service pump', ref: { collection: 'asset', id: root.asset_id, field: 'rules.service' }, context: { root } })]);
    const resolver = createMetaFieldPrivacyResolver({ getEntitySchemas: () => [], getEntityPrivacyTags: () => CANONICAL_PII_ENTITY_PRIVACY_TAGS });
    const plan = createPiiEgressPlanForSession({ ledgerStore: piiEgress.createSessionLedgerStore(), resolver }, 'worded-reminder', 'chat');
    const block = renderEntityPartsForEgress(await prefetch(access, 'Service pump'), plan).join('\n');
    const row = JSON.parse(block.split('\n').find(line => line.startsWith('{'))!) as { what: { value: string }; context: { root: typeof root } };
    expect(row.what.value).toBe('Service pump'); expect(row.context.root.rule_id).toBe('service'); expect(row.context.root.asset_id).not.toBe(root.asset_id);
    const corpus = groundingCorpusFromPacket(JSON.stringify({ prefetch: block }));
    expect(ungroundedArgumentsInCall({ context: row.context }, corpus)).toEqual([]);
    expect(ungroundedArgumentsInCall({ context: { root: { ...row.context.root, rule_id: 'inspection' } } }, corpus)).not.toEqual([]);
  });
  it('qualifies bounded matching on versioned golden and held-out prompts, including known irrelevant name hits', async () => {
    const rows = [fact('passport-ana', { title: 'Passport · Ana' }), fact('passport-child', { title: 'Passport · Child' }),
      fact('boiler', { title: 'Boiler service' }), fact('insurance', { title: 'Travel insurance', place: { key: 'city:lisbon', name: 'Lisbon' } })];
    const corpus = [
      ['golden', 'When should I renew my passport?', true, true], ['golden', 'Is the boiler service due?', true, true],
      ['golden', 'Check travel insurance for Lisbon', true, true], ['golden', 'Explain quantum mechanics', false, false],
      ['golden', 'What is the population of Lisbon?', true, false], ['golden', 'Please draft a recipe for soup', false, false],
      ['held_out', 'Show my passport expiry', true, true], ['held_out', 'Any boiler service I should arrange?', true, true],
      ['held_out', 'What is on file for Lisbon?', true, true], ['held_out', 'Translate good morning into French', false, false],
      ['held_out', 'Define passport for a school essay', true, false], ['held_out', 'Summarize photos from last time', false, false],
    ] as const;
    const receipts = [];
    for (const [split, prompt, expectedHit, relevant] of corpus) {
      const { access } = drive(rows); const started = performance.now(); const parts = await prefetch(access, prompt); const lookup_ms = performance.now() - started;
      expect(parts.length > 0, prompt).toBe(expectedHit);
      const resolver = createMetaFieldPrivacyResolver({ getEntitySchemas: () => [], getEntityPrivacyTags: () => CANONICAL_PII_ENTITY_PRIVACY_TAGS });
      const plan: PiiEgressPlan = { active: true, ledger: piiEgress.createSessionLedgerStore().getOrCreate(prompt), resolver,
        summary: { value: { mode: 'alias', scope_kind: 'session', counts: {} } } };
      const block = renderEntityPartsForEgress(parts, plan, [prompt]).join('\n');
      expect(Buffer.byteLength(block, 'utf8')).toBeLessThanOrEqual(SITUATION_PREFETCH_MAX_BYTES);
      expect(parts.reduce((sum, part) => sum + part.payload.length, 0)).toBeLessThanOrEqual(3);
      receipts.push({ version: 'd325-prefetch.v1', split, prompt, expected_hit: expectedHit, relevant, lookup_ms, block, bytes: Buffer.byteLength(block, 'utf8'),
        items: parts.reduce((sum, part) => sum + part.payload.length, 0) });
    }
    if (process.env.D325_PREFETCH_REPORT) writeFileSync(process.env.D325_PREFETCH_REPORT, JSON.stringify(receipts, null, 2));
  });
  it('resolves people from the local name index only behind contact grants and sphere fences, retaining ambiguity', async () => {
    const contacts = createContactStore(db); contacts.upsertManual({ email: 'ana@example.test', name: 'Ana Morgan' }, at);
    contacts.upsertManual({ email: 'ana2@example.test', name: 'Ana Smith' }, at);
    const ids = ['ana@example.test', 'ana2@example.test'].map(email => contacts.get(email)!.contact_id ?? email);
    const named = vi.fn(createSituationNamedPeople(contacts)); let contactRead = true;
    const query = createSituationQuery({ now: () => at, namedPeople: named,
      sourceForCollection: collection => ({ collection, verb_op: collection === 'contact' ? 'core.contact.resolve' : 'core.work-entity.read' }),
      sources: [{ id: 'assets', collection: 'asset', verb_op: 'core.work-entity.read', read: () => ids.map((id, index) => fact(`document-${index}`, { title: `Document ${index}`, people: [id], sphere: 'professional' })) }] });
    const context = { owner: true, grants: { isVerbOpGranted: () => true, isCollectionReadGranted: (collection: string) => collection !== 'contact' || contactRead, isTopicReadGranted: () => true } };
    const input = { time: at, text: 'What should Ana prepare?', surface: 'prefetch' as const };
    const result = await query(input, context); expect(result.clusters.flatMap(row => row.items)).toHaveLength(2); expect(result.ambiguous[0]!.choices).toHaveLength(2);
    named.mockClear(); contactRead = false; expect((await query(input, context)).clusters).toEqual([]); expect(named).not.toHaveBeenCalled();
    contactRead = true; expect((await query(input, { ...context, owner: false, spheres: ['professional'], referenceSphere: ref => ref.collection === 'contact' ? 'personal' : 'professional' })).clusters).toEqual([]);
    expect((await query({ ...input, text: 'Unrelated aardvark' }, context)).clusters).toEqual([]);
  });
  it('defaults only the owner on, preserving the author-default data.asset axis', () => {
    for (const entry of ['core.situation.read', 'core.situation.prefetch', 'primitive.situation.query']) {
      expect(ownerOnlyAdjustedAuthorDefault(entry, OWNER_CONTRACT_ID, true)).toBe(true);
      expect(ownerOnlyAdjustedAuthorDefault(entry, 'door', true)).toBe(false);
    }
    expect(ownerOnlyAdjustedAuthorDefault('data.asset', 'door', true)).toBe(true);
  });
  it('keeps episodes and occasions the owner’s until a contract is given them explicitly', async () => {
    // ⛔ Their source op is the tool grant itself, and `data.episode` / `data.occasion`
    // defaulted to allowed, so granting a door the tool handed it the owner's history.
    const item = (collection: 'episode' | 'occasion', id: string) => fact(id, { ref: { collection, id }, title: id, evidence: [{ collection, id }] });
    const episodes = vi.fn(() => [item('episode', 'dinner')]); const occasions = vi.fn(() => [item('occasion', 'anniversary')]);
    const query = createSituationQuery({ now: () => at, sources: [
      { id: 'episodes', collection: 'episode', verb_op: 'core.situation.read', read: episodes },
      { id: 'occasions', collection: 'occasion', verb_op: 'core.situation.read', read: occasions }],
    sourceForCollection: collection => ({ verb_op: 'core.situation.read', collection }) });
    const access = createSituationAccess({ contracts, query, now: () => at, isVaultUnlocked: () => true });
    const source = door(); grant(source.contract_id, 'core.situation.read', true);
    expect((await access.read(input, source)).clusters).toEqual([]);
    expect(episodes).not.toHaveBeenCalled(); expect(occasions).not.toHaveBeenCalled();
    expect((await access.read(input, owner)).clusters.flatMap(cluster => cluster.items)).toHaveLength(2);
    grant(source.contract_id, 'data.episode', true);
    expect((await access.read(input, source)).clusters.flatMap(cluster => cluster.items.map(row => row.ref.id))).toEqual(['dinner']);
  });
  it('requires the tool grant and both source axes before a record or count is read', async () => {
    const { access, read } = drive(); const source = door();
    await expect(access.read(input, source)).rejects.toThrow(/core.situation.read/); expect(read).not.toHaveBeenCalled();
    grant(source.contract_id, 'core.situation.read', true);
    // Work itself is separately owner-default-only.
    expect(await access.read(input, source)).toEqual({ looked_at: [], clusters: [], omitted: 0, ambiguous: [] }); expect(read).not.toHaveBeenCalled();
    grant(source.contract_id, 'core.work-entity.read', true); grant(source.contract_id, 'data.asset', false);
    expect((await access.read(input, source)).omitted).toBe(0); expect(read).not.toHaveBeenCalled();
    grant(source.contract_id, 'data.asset', true); expect((await access.read(input, source)).clusters).toHaveLength(1);
  });
  it('uses the live contract sphere restriction and withholds unknowns before counts', async () => {
    const { access } = drive([fact('work', { sphere: 'professional' }), fact('home', { sphere: 'personal' }), fact('unknown')]);
    const source = door(['professional']); grant(source.contract_id, 'core.situation.read', true); grant(source.contract_id, 'core.work-entity.read', true);
    const result = await access.read(input, source);
    expect(result.clusters.flatMap(cluster => cluster.items.map(item => item.ref.id))).toEqual(['work']); expect(result.omitted).toBe(0);
    createContractDefinitionStore(contracts).setReadSpheres(source.contract_id, []);
    expect((await access.read(input, source)).clusters).toHaveLength(0);
    createContractDefinitionStore(contracts).setReadSpheres(source.contract_id, null);
    expect((await access.read(input, source)).clusters).toHaveLength(3);
  });
  it('does not turn a dead door, bound owner sentinel, or missing source into owner access', async () => {
    const { access, read } = drive(); const source = door();
    grant(source.contract_id, 'core.situation.read', true);
    createContractDefinitionStore(contracts).revoke(source.contract_id, 'owner revoked');
    for (const candidate of [source, { ...source, contract_id: OWNER_CONTRACT_ID }, { ...owner, contract_id: source.contract_id }, undefined]) {
      await expect(access.read(input, candidate)).rejects.toThrow(/governing|authenticated/);
    }
    expect(read).not.toHaveBeenCalled();
  });
  it('honors owner revokes for authenticated owner recipes and direct HID', async () => {
    const { access } = drive();
    const scheduled: ExecutionSource = { channel: 'schedule', actor: 'system', cron: '* * * * *', source_recipe: 'fixture', contract_id: OWNER_CONTRACT_ID };
    expect((await access.read(input, scheduled)).clusters).toHaveLength(1);
    grant(OWNER_CONTRACT_ID, 'core.situation.read', false);
    await expect(access.read(input, scheduled)).rejects.toThrow(/core.situation.read/);
    await expect(access.read(input, { channel: 'user', actor: 'user_self', user_id: 'owner', client_token_id: 'paired' })).rejects.toThrow(/core.situation.read/);
  });
  it('keeps alias and tool grants independent in both directions', async () => {
    const { access } = drive(); grant(OWNER_CONTRACT_ID, 'core.situation.read', false);
    expect(await prefetch(access, 'What about my passport?')).toHaveLength(1);
    grant(OWNER_CONTRACT_ID, 'core.situation.read', true); grant(OWNER_CONTRACT_ID, 'core.situation.prefetch', false);
    expect(await prefetch(access, 'passport')).toEqual([]);
    expect((await access.read(input, owner)).clusters).toHaveLength(1);
  });
  it('adds no part on a miss or prose-only message, and matches a named place in a full sentence', async () => {
    const { access } = drive([fact('trip', { title: 'Hotel booking', place: { key: 'city:lisbon', name: 'Lisbon' } })]);
    expect(await prefetch(access, 'the and for')).toEqual([]); expect(await prefetch(access, 'Unrelated aardvark')).toEqual([]);
    const parts = await prefetch(access, "What's the population of Lisbon?");
    expect(parts).toHaveLength(1); expect(parts[0]!.render(parts[0]!.payload)).toContain('Hotel booking');
    expect(parts[0]!.payload[0]!.where).toMatchObject({ verdict: 'match', value: { name: 'Lisbon' } });
  });
  it('never prefetches episodes or last-time suggestions and keeps ambiguity explicit', async () => {
    const { access } = drive([fact('a'), fact('b'), fact('last', { last_time: true })]);
    const parts = await prefetch(access, 'Passport'); expect(parts[0]!.payload).toHaveLength(2);
    expect(parts[0]!.payload.every(row => row.ambiguous === true)).toBe(true);
    expect(JSON.stringify(parts)).not.toContain('last_time');
  });
  it('returns within the budget, aborts the lookup, and contributes nothing late', async () => {
    let signal: AbortSignal | undefined;
    const access = { prefetch: (_text: string, _source: unknown, pending: AbortSignal) => { signal = pending; return new Promise(() => {}); } } as SituationAccess;
    const { ctx, parts } = context('Passport');
    await createSituationPrefetch({ getAccess: () => access, budget_ms: 5 }).prompt!(ctx);
    expect(signal?.aborted).toBe(true); expect(parts).toEqual([]);
  });
  it('waits for a lookup slower than the old 125 ms, since a miss costs the model a tool round', async () => {
    // Before occasions were indexed, a large warehouse at background priority took about 420 ms.
    const { access } = drive();
    const slow = { ...access, prefetch: (text: string, source: ExecutionSource | undefined, signal: AbortSignal) =>
      new Promise(resolve => setTimeout(resolve, 450)).then(() => access.prefetch(text, source, signal)) } as SituationAccess;
    const { ctx, parts } = context('Passport');
    await createSituationPrefetch({ getAccess: () => slow }).prompt!(ctx);
    expect(parts).toHaveLength(1);
  });
  it('stops a scan that blocks synchronously at the next stage once the budget passes', async () => {
    // A never-settling promise cannot show this: a timer only fires between
    // synchronous chunks, so each source here holds the thread past the budget.
    const read: string[] = [];
    const query = createSituationQuery({ now: () => at, sources: ['a', 'b', 'c', 'd', 'e'].map(id => ({ id, collection: 'asset', verb_op: 'core.work-entity.read',
      read: () => { read.push(id); const until = performance.now() + 30; while (performance.now() < until); return [fact(id)]; } })),
      sourceForCollection: collection => ({ verb_op: 'core.work-entity.read', collection }) });
    const { ctx, parts } = context('Passport');
    await createSituationPrefetch({ getAccess: () => createSituationAccess({ contracts, query, now: () => at, isVaultUnlocked: () => true }), budget_ms: 10 }).prompt!(ctx);
    expect(parts).toEqual([]); expect(read.length).toBeLessThanOrEqual(2);
  });
  it('gives each group a floor row before any group gets a second row', async () => {
    // 2026-10-24v: Ana's group of three (her passport's clock, its entry check, the trip) filled the
    // block and pushed out the floor clock of the passport the message named.
    const trip = { collection: 'asset', id: 'trip' };
    const { access } = drive([fact('t1', { subjects: [trip], consequence: 'floor' }), fact('t2', { subjects: [trip] }),
      fact('t3', { subjects: [trip] }), fact('other', { consequence: 'floor' })]);
    const parts = await prefetch(access, 'Passport');
    const ids = parts[0]!.payload.map(row => (row.ref as { id: string }).id);
    expect(new Set(ids.slice(0, 2))).toEqual(new Set(['t1', 'other'])); expect(ids[2]).toBe('t2');
  });
  it('gives a group\'s second floor item a row before another group\'s ordinary item', async () => {
    // Live family-trip run, 2026-10-25: the trip's two short passports were floor items in one group,
    // and the second lost its row to two ordinary items of another trip, matched on the word "trip".
    const lisbon = { collection: 'booking', id: 'lisbon' }; const tokyo = { collection: 'booking', id: 'tokyo' };
    const { access } = drive([fact('s1', { subjects: [lisbon], consequence: 'floor' }), fact('s2', { subjects: [lisbon], consequence: 'floor' }),
      fact('a3', { subjects: [lisbon] }), fact('b1', { subjects: [tokyo] }), fact('c1')]);
    const parts = await prefetch(access, 'Passport');
    expect(parts[0]!.payload.map(row => (row.ref as { id: string }).id)).toEqual(['s1', 's2', 'a3']);
  });
  it('ranks a named person first among items of their kind, and never above another floor clock', async () => {
    // Floor clocks: Ana's due now (1,100), Lena's and Maya's next year (1,010 each, before Maya's
    // bonus); Maya's dinner, an ordinary item, is tomorrow (99). Hers must beat Ana's nearer clock,
    // and her dinner must stay below every floor clock, Lena's included.
    const DAY = 86_400_000; const far = { from: at + 200 * DAY, to: at + 201 * DAY };
    const facts = [fact('ana', { consequence: 'floor', people: ['ana'] }), fact('lena', { consequence: 'floor', people: ['lena'], when: far, act_by: far.from }),
      fact('maya', { consequence: 'floor', people: ['maya'], when: far, act_by: far.from }),
      fact('dinner', { title: 'Passport dinner', people: ['maya'], when: { from: at + DAY, to: at + DAY + 3_600_000 }, act_by: at + DAY })];
    const query = createSituationQuery({ now: () => at, sources: [{ id: 'assets', collection: 'asset', verb_op: 'core.work-entity.read', read: () => facts }],
      sourceForCollection: collection => ({ verb_op: 'core.work-entity.read', collection }), namedPeople: text => /maya/iu.test(text) ? [{ id: 'maya', name: 'Maya' }] : [] });
    const context = { owner: true, grants: { isVerbOpGranted: () => true, isCollectionReadGranted: () => true, isTopicReadGranted: () => true } };
    const first = (result: Awaited<ReturnType<typeof query>>) => result.clusters.map(cluster => cluster.items[0]!.ref.id);
    const window = { from: at, to: at + 14 * DAY };
    expect(first(await query({ time: window, surface: 'prefetch', text: 'Maya passport', limit_clusters: 5, limit_items: 3 }, context)))
      .toEqual(['maya', 'ana', 'lena', 'dinner']);
    // Asked for by the tool: hers first again. Lena's, neither asked for nor due, is not read.
    expect(first(await query({ time: window, people: ['maya'], limit_clusters: 5, limit_items: 3 }, context))).toEqual(['maya', 'ana', 'dinner']);
  });
  it('caps structured bytes and items without using a generic middleware switch', async () => {
    const { access } = drive(Array.from({ length: 30 }, (_, i) => fact(String(i), { title: `Passport ${i}` })));
    const parts = await prefetch(access, 'Passport'); expect(parts[0]!.payload.length).toBeLessThanOrEqual(3);
    expect(Buffer.byteLength(JSON.stringify(parts[0]!.payload))).toBeLessThanOrEqual(SITUATION_PREFETCH_MAX_BYTES);
  });
  it('says how many matching items it left out, so a capped list does not read as all of them', async () => {
    // D-167: a model given a block stopped calling tools, so three rows of five
    // read as the five unless the block says otherwise.
    const rowsOf = (block: string) => block.split('\n').filter(line => line.startsWith('{'));
    const parts = await prefetch(drive(Array.from({ length: 5 }, (_, i) => fact(`p${i}`, { title: `Passport ${i}` }))).access, 'Passport');
    const block = parts[0]!.render(parts[0]!.payload); const shown = rowsOf(block).length;
    expect(shown).toBeGreaterThan(0); expect(shown).toBeLessThan(5);
    // It names the tool, which returns every match since it stopped capping a group at three.
    expect(block).toContain(`Shown here: ${shown} of the 5 matching items on file. ${5 - shown} ${5 - shown === 1 ? 'is' : 'are'} not listed; situation.query returns every match.`);
    const all = await prefetch(drive([fact('a'), fact('b', { title: 'Passport · Child' })]).access, 'Passport');
    const whole = all[0]!.render(all[0]!.payload);
    expect(rowsOf(whole)).toHaveLength(2); expect(whole).not.toMatch(/Shown here|not listed|too large/);
  });
  it('measures the rows it showed apart from everything the message matched', async () => {
    const measured: Array<[string, number]> = []; const result = context('Passport');
    await clockStill(() => createSituationPrefetch({ getAccess: () => drive(Array.from({ length: 5 }, (_, i) => fact(`p${i}`, { title: `Passport ${i}` }))).access,
      measure: (name, value) => { measured.push([name, value]); } }).prompt!(result.ctx));
    const shown = result.parts[0]!.payload.length; expect(shown).toBeLessThan(5);
    expect(measured.filter(([name]) => name.endsWith('_items'))).toEqual([['prefetch.shown_items', shown], ['prefetch.matched_items', 5]]);
  });
  it('counts nothing as shown when the chat refuses the rows', async () => {
    const measured: Array<[string, string | undefined]> = [];
    const ctx = { source: owner, history: [{ role: 'user', text: 'Passport' }],
      prompt: { contribute: () => { throw new Error('chat-pii-source: refused'); } } } as unknown as TurnContext;
    await clockStill(() => createSituationPrefetch({ getAccess: () => drive().access,
      measure: (name, _value, labels) => { measured.push([name, labels.outcome]); } }).prompt!(ctx));
    expect(measured).toEqual([['prefetch.lookup_ms', 'withheld']]);
  });
  it('says when a source was too large to search in full', async () => {
    const query = createSituationQuery({ now: () => at, sources: [
      { id: 'assets', collection: 'asset', verb_op: 'core.work-entity.read', read: () => [fact('a')] },
      { id: 'tasks', collection: 'task', verb_op: 'core.work-entity.read', read: () => { throw new SituationScanBoundError('over the bound'); } }],
    sourceForCollection: collection => ({ verb_op: 'core.work-entity.read', collection }) });
    const parts = await prefetch(createSituationAccess({ contracts, query, now: () => at, isVaultUnlocked: () => true }), 'Passport');
    const block = parts[0]!.render(parts[0]!.payload);
    expect(block).toContain('Some sources were too large to search in full, so more may match.'); expect(block).not.toContain('Shown here');
  });
  it('keeps the count line inside the byte cap, counting a row it displaces', () => {
    const rowsOf = (block: string) => block.split('\n').filter(line => line.startsWith('{'));
    const header = Buffer.byteLength(renderSituationPrefetch([{ v: '' }], 1, false), 'utf8') - Buffer.byteLength('{"v":""}', 'utf8');
    // Three rows that fill the cap to within 10 bytes; each line is its JSON plus a newline.
    const room = SITUATION_PREFETCH_MAX_BYTES - 10 - header; const each = Math.floor(room / 3);
    const rows = [each, each, room - 2 * each].map(size => ({ v: 'x'.repeat(size - 9) }));
    expect(rowsOf(renderSituationPrefetch(rows, 3, false))).toHaveLength(3);
    const block = renderSituationPrefetch(rows, 4, true);
    expect(Buffer.byteLength(block, 'utf8')).toBeLessThanOrEqual(SITUATION_PREFETCH_MAX_BYTES);
    expect(rowsOf(block)).toHaveLength(2);
    expect(block).toContain('Shown here: 2 of the 4 matching items on file. 2 are not listed; situation.query returns every match.');
    expect(block).toContain('Some sources were too large to search in full');
    // A row too large for the cap is skipped, and counted as not listed.
    const skipped = renderSituationPrefetch([{ v: 'a' }, { v: 'x'.repeat(SITUATION_PREFETCH_MAX_BYTES) }, { v: 'b' }], 3, false);
    expect(rowsOf(skipped)).toHaveLength(2); expect(skipped).toContain('Shown here: 2 of the 3 matching items on file. 1 is not listed; situation.query returns every match.');
  });
  it('aliases structured values at the real egress gather and drops them without an effective privacy plan', async () => {
    const { access } = drive([fact('passport-private-id', { title: 'Passport for Sam Rivera', people: ['Sam Rivera'],
      place: { key: 'label:14 cedar avenue', name: '14 Cedar Avenue' } })]);
    const parts = await prefetch(access, 'Passport');
    const resolver = createMetaFieldPrivacyResolver({ getEntitySchemas: () => [], getEntityPrivacyTags: () => CANONICAL_PII_ENTITY_PRIVACY_TAGS });
    const plan: PiiEgressPlan = { active: true, ledger: piiEgress.createSessionLedgerStore().getOrCreate('s'), resolver,
      summary: { value: { mode: 'alias', scope_kind: 'session', counts: {} } } };
    const rendered = renderEntityPartsForEgress(parts, plan).join('\n');
    expect(rendered).not.toContain('14 Cedar Avenue'); expect(rendered).not.toContain('Sam Rivera'); expect(rendered).not.toContain('passport-private-id');
    expect(rendered).toContain('pii.'); expect(rendered).not.toContain('__entity');
    expect(Buffer.byteLength(rendered, 'utf8')).toBeLessThanOrEqual(SITUATION_PREFETCH_MAX_BYTES);
    expect(renderEntityPartsForEgress(parts, undefined)).toEqual([]);
    expect(renderEntityPartsForEgress(parts, { ...plan, resolver: piiEgress.noopFieldPrivacyResolver })).toEqual([]);
    const result = situationModelProjection(await access.read(input, owner));
    expect(resolver(result as never).some(field => field.path.endsWith('who.value') && field.kind === 'name')).toBe(true);
  });
  it('shows each asset’s own fields, which give way before their item does', async () => {
    const full = situationAssetDetails({ class_id: 'travel_passport', status: 'active', dates: { expires_on: '2031-04-01', issued_on: '2021-04-01' }, readings: {},
      settings: { travel_document: true, holder_required: true, sensitive: true, nationality: 'CN' },
      attributes: Object.fromEntries(Array.from({ length: 40 }, (_, index) => [`note_${index}_${'n'.repeat(60)}`, 'é'.repeat(400)])) });
    expect(full.left_out).toHaveLength(6);
    // One traveller's documents: one group, whose three rows the block may show.
    const ids = ['a', 'b', 'c', 'd', 'e'];
    const { access } = drive(ids.map(id => fact(id, { title: `Passport ${id}`, people: ['contact-ana'], details: full })));
    const parts = await prefetch(access, 'Passport'); const rows = parts[0]!.payload as Array<{ details?: { settings?: unknown; left_out?: string[] } }>;
    expect(rows).toHaveLength(3);
    const block = parts[0]!.render(parts[0]!.payload);
    expect(block.split('\n').filter(line => line.startsWith('{'))).toHaveLength(3);
    expect(block).toContain('Shown here: 3 of the 5 matching items on file.');
    expect(rows[0]!.details).toMatchObject({ left_out: full.left_out }); expect(block).toContain('"nationality":"CN"');
    // A row with no room for its details still says what its asset holds.
    const lean = rows.filter(row => !row.details?.settings);
    expect(lean.length).toBeGreaterThan(0);
    for (const row of lean) expect(row.details).toEqual({ class_id: 'travel_passport', status: 'active', left_out: ['dates', 'settings', 'attributes'] });
  });
  it('scans a typed attribute as content, so a name aliased elsewhere in the turn is aliased there too', async () => {
    const { access } = drive([fact('passport', { title: 'Passport', people: ['Sam Rivera'], details: { status: 'active',
      settings: { nationality: 'CN' }, attributes: { lent_to: 'Lent to Sam Rivera', copies: 2 } } })]);
    const parts = await prefetch(access, 'Passport');
    const resolver = createMetaFieldPrivacyResolver({ getEntitySchemas: () => [], getEntityPrivacyTags: () => CANONICAL_PII_ENTITY_PRIVACY_TAGS });
    const plan: PiiEgressPlan = { active: true, ledger: piiEgress.createSessionLedgerStore().getOrCreate('s'), resolver,
      summary: { value: { mode: 'alias', scope_kind: 'session', counts: {} } } };
    const rendered = renderEntityPartsForEgress(parts, plan).join('\n');
    expect(rendered).not.toContain('Sam Rivera'); expect(rendered).toContain('"lent_to":"Lent to pii.');
    expect(rendered).toContain('"copies":2'); expect(rendered).toContain('"nationality":"CN"');
    expect(rendered).not.toContain('__entity');
  });
  it('keeps a trip’s destination country and days in view while its place is aliased', async () => {
    const stay: SituationFact = { ...fact('stay'), ref: { collection: 'booking', id: 'stay' }, kind: 'booking', title: 'Hotel Okura stay',
      place: { key: 'label:hotel okura', name: 'Hotel Okura' }, evidence: [{ collection: 'booking', id: 'stay' }],
      trip: { subject: { collection: 'booking', id: 'stay' }, travellers: [], destination_country: 'JP', entry_on: '2026-10-18', exit_on: '2026-10-25' } };
    const query = createSituationQuery({ now: () => at, sources: [{ id: 'bookings', collection: 'booking', verb_op: 'core.work-entity.read', read: () => [stay] }],
      sourceForCollection: collection => ({ verb_op: 'core.work-entity.read', collection }) });
    const parts = await prefetch(createSituationAccess({ contracts, query, now: () => at, isVaultUnlocked: () => true }), 'Hotel Okura');
    const resolver = createMetaFieldPrivacyResolver({ getEntitySchemas: () => [], getEntityPrivacyTags: () => CANONICAL_PII_ENTITY_PRIVACY_TAGS });
    const plan: PiiEgressPlan = { active: true, ledger: piiEgress.createSessionLedgerStore().getOrCreate('s'), resolver,
      summary: { value: { mode: 'alias', scope_kind: 'session', counts: {} } } };
    const rendered = renderEntityPartsForEgress(parts, plan).join('\n');
    // A country is not an address: the place stays aliased, the country does not.
    expect(rendered).not.toContain('Hotel Okura');
    expect(rendered).toContain('"trip":{"destination_country":"JP","entry_on":"2026-10-18","exit_on":"2026-10-25"}');
  });
  it('names the kind of check in its ref, never the trip or the traveller it is against', async () => {
    // A check's field holds the record it is against, where no privacy tag reaches it:
    // `trip_document:<traveller>` held a contact's email on the way to the model.
    const traveller = 'ana.lin@example.test';
    const noPassport: SituationFact = { ...fact('stay-private-id'), ref: { collection: 'booking', id: 'stay-private-id', field: `trip_document:${traveller}` },
      kind: 'travel_validity', title: 'Trip · no passport on file for the traveller', people: [traveller], evidence: [{ collection: 'booking', id: 'stay-private-id' }] };
    const passport = fact('passport-private-id', { ref: { collection: 'asset', id: 'passport-private-id', field: 'trip_validity:booking:stay-private-id' },
      kind: 'travel_validity', title: 'Passport · Entry validity needs checking', people: [traveller],
      evidence: [{ collection: 'asset', id: 'passport-private-id' }, { collection: 'booking', id: 'stay-private-id' }] });
    const query = createSituationQuery({ now: () => at, sources: [
      { id: 'assets', collection: 'asset', verb_op: 'core.work-entity.read', read: () => [passport] },
      { id: 'bookings', collection: 'booking', verb_op: 'core.work-entity.read', read: () => [noPassport] }],
    sourceForCollection: collection => ({ verb_op: 'core.work-entity.read', collection }) });
    const access = createSituationAccess({ contracts, query, now: () => at, isVaultUnlocked: () => true });
    const tool = situationModelProjection(await access.read(input, owner));
    expect(tool.clusters.flatMap(cluster => cluster.items.map(item => item.ref.field)).sort()).toEqual(['trip_document', 'trip_validity']);
    const parts = await prefetch(access, 'Is the trip passport ready?');
    expect(parts[0]!.payload.map(row => (row.ref as { field?: string }).field).sort()).toEqual(['trip_document', 'trip_validity']);
    const resolver = createMetaFieldPrivacyResolver({ getEntitySchemas: () => [], getEntityPrivacyTags: () => CANONICAL_PII_ENTITY_PRIVACY_TAGS });
    const plan: PiiEgressPlan = { active: true, ledger: piiEgress.createSessionLedgerStore().getOrCreate('s'), resolver,
      summary: { value: { mode: 'alias', scope_kind: 'session', counts: {} } } };
    const rendered = renderEntityPartsForEgress(parts, plan).join('\n');
    expect(rendered).toContain('"field":"trip_document"');
    expect(rendered).not.toMatch(/ana\.lin|stay-private-id|passport-private-id/u);
  });
  it('rejects caller-forged surface, owner, sphere, recall, and malformed bounds', () => {
    for (const patch of [{ surface: 'digest' }, { include_last_time: true }, { owner: true }, { spheres: ['personal'] },
      { time: { from: at, to: at - 1 } }, { limit_items: 0 }, { limit_clusters: 1.5 }, { people: 'owner' }, { subjects: [{ collection: 'asset' }] }]) {
      expect(() => parseSituationQueryInput({ ...input, ...patch })).toThrow(/Invalid situation/);
    }
    // A caller may ask for fewer, never be held to three a group and five groups.
    expect(parseSituationQueryInput({ ...input, limit_items: 50, limit_clusters: 50 })).toMatchObject({ limit_items: 50, limit_clusters: 50 });
    // The schema the model reads says the same, and the description states the one bound there is.
    expect(SITUATION_QUERY_SCHEMA.properties.limit_items).not.toHaveProperty('maximum');
    expect(SITUATION_QUERY_SCHEMA.properties.limit_clusters).not.toHaveProperty('maximum');
    expect(TIER1_TOOL_DESCRIPTORS['situation.query'].description).toContain(`for every match, up to ${SITUATION_TOOL_MAX_ITEMS} items a call`);
  });
  it('registers one real native handler, with an explicit non-retriable permission refusal', async () => {
    const { access } = drive(); const handlers = buildChatTier1Handlers({ getSituationAccess: () => access } as ChatToolHandlerDeps);
    const ctx = { execution_source: owner } as never;
    expect(await handlers['situation.query']!(input, ctx)).toMatchObject({ ok: true, result: { clusters: [{ items: [{ what: { value: 'Passport' } }] }] } });
    grant(OWNER_CONTRACT_ID, 'core.situation.read', false);
    expect(await handlers['situation.query']!(input, ctx)).toMatchObject({ ok: true, result: { refused: true, hint: expect.stringContaining('do not retry') } });
  });
  it('names an item\'s people as the alias the model was asked about, never as an alias of their id', async () => {
    // `who` holds contact ids under a `name` tag: each id minted a person alias of its own.
    // Live (2026-10-24), asked about Ana Lin as `pii.Person2`, the model met her records as
    // `pii.Person1` and, with `who: match`, said they were someone else's.
    const store = createContactStore(db); const ana = store.upsertManual({ email: 'ana.lin@example.test', name: 'Ana Lin' }, at);
    const record = 'b6c1f0e2-asset';
    const query = createSituationQuery({ now: () => at, peopleFor: createSituationPeopleFor(store), sources: [{ id: 'assets', collection: 'asset',
      verb_op: 'core.work-entity.read', read: () => [fact(record, { title: 'Renew · Ana’s passport', people: [ana.contact_id!] })] }],
    sourceForCollection: collection => ({ verb_op: 'core.work-entity.read', collection }) });
    const access = createSituationAccess({ contracts, query, now: () => at, isVaultUnlocked: () => true });
    const handlers = buildChatTier1Handlers({ getSituationAccess: () => access, getContactStore: () => store } as unknown as ChatToolHandlerDeps);
    const tool = await handlers['situation.query']!({ ...input, people: ['Ana Lin'] }, { execution_source: owner } as never) as { ok: true; result: unknown };
    // Each send is a fresh session: what the model is sent, and the result as it reads it.
    const send = async (user_message: string) => {
      const plan = createPiiEgressPlanForSession({ ledgerStore: piiEgress.createSessionLedgerStore(),
        resolver: createMetaFieldPrivacyResolver({ getEntitySchemas: () => [], getEntityPrivacyTags: () => CANONICAL_PII_ENTITY_PRIVACY_TAGS }),
        getContactKnownValueIndex: createContactKnownValueIndexBuilder(() => store) }, 's', 'chat');
      let sent = '';
      await wrapExecuteAiCallForPii(async (_manifest, request) => { sent = String(request['llm.prompt']); return { body: { response: 'ok', events: [], tool_calls: [] } }; }, plan)(
        {} as never, { 'llm.prompt': JSON.stringify({ user_message,
          prior_tool_calls: [{ tool_name: 'situation.query', tier: 1, args: { people: ['Ana Lin'] }, status: 'ok', result: tool.result }] }) });
      const packet = JSON.parse(sent) as { user_message: string; prior_tool_calls: Array<{ result: { clusters: Array<{ items: Array<{
        who: { value: string[]; verdict: string }; what: { value: string } }> }> } }> };
      return { sent, user_message: packet.user_message, item: packet.prior_tool_calls[0]!.result.clusters[0]!.items[0]! };
    };
    for (const question of ['Ana Lin flies to Tokyo on November 1. Does she have what she needs?', 'Does she have what she needs for Tokyo on November 1?']) {
      const { sent, user_message, item } = await send(question);
      expect(sent, question).not.toMatch(/Ana Lin|ana\.lin@example\.test/u);
      expect(sent, question).not.toContain(ana.contact_id!);
      expect(item.who.verdict, question).toBe('match');
      expect(item.who.value, question).toEqual([expect.stringMatching(/^pii\.Person\d+$/u)]);
      expect(item.what.value, question).toBe('Renew · Ana’s passport');
      // Named in the question too: the item's person is the one asked about, by one alias.
      if (question.startsWith('Ana Lin')) expect(user_message).toBe(`${item.who.value[0]} flies to Tokyo on November 1. Does she have what she needs?`);
    }
  });

  it('names the lookup block\'s people too, from the chat\'s own middleware list', async () => {
    const store = createContactStore(db); const ana = store.upsertManual({ email: 'ana.lin@example.test', name: 'Ana Lin' }, at);
    const { access } = drive([fact('b6c1f0e2-asset', { title: 'Renew · Ana’s passport', people: [ana.contact_id!] })]);
    const lookup = createChatStreamMiddlewares({ getSituationAccess: () => access, getContactStore: () => store } as unknown as ChatStreamMiddlewareDeps)
      .find(middleware => middleware.id === SITUATION_PREFETCH_MIDDLEWARE_ID)!;
    const result = context('Is the passport ready?'); await clockStill(() => lookup.prompt!(result.ctx));
    expect(result.parts[0]!.payload.map(row => (row.who as { value: string[] }).value)).toEqual([['Ana Lin']]);
  });

  it('names an ambiguity as the model can read it: the name it passed, not an alias of its own', async () => {
    // An ambiguity's `name` (a `people` entry, or a title its text matched) was tagged
    // `external_id`: a name became an opaque id the model could tie to no one.
    const store = createContactStore(db);
    const lin = store.upsertManual({ email: 'ana.lin@example.test', name: 'Ana Lin' }, at);
    const smith = store.upsertManual({ email: 'ana.smith@example.test', name: 'Ana Smith' }, at);
    const query = createSituationQuery({ now: () => at, peopleFor: createSituationPeopleFor(store), sources: [{ id: 'assets', collection: 'asset',
      verb_op: 'core.work-entity.read', read: () => [fact('a1b2-asset', { title: 'Renew · passport', people: [lin.contact_id!] }),
        fact('c3d4-asset', { title: 'Renew · visa', people: [smith.contact_id!] })] }],
    sourceForCollection: collection => ({ verb_op: 'core.work-entity.read', collection }) });
    const access = createSituationAccess({ contracts, query, now: () => at, isVaultUnlocked: () => true });
    const handlers = buildChatTier1Handlers({ getSituationAccess: () => access, getContactStore: () => store } as unknown as ChatToolHandlerDeps);
    const tool = await handlers['situation.query']!({ ...input, people: ['Ana'] }, { execution_source: owner } as never) as { ok: true; result: unknown };
    const plan = createPiiEgressPlanForSession({ ledgerStore: piiEgress.createSessionLedgerStore(),
      resolver: createMetaFieldPrivacyResolver({ getEntitySchemas: () => [], getEntityPrivacyTags: () => CANONICAL_PII_ENTITY_PRIVACY_TAGS }),
      getContactKnownValueIndex: createContactKnownValueIndexBuilder(() => store) }, 's', 'chat');
    let sent = '';
    await wrapExecuteAiCallForPii(async (_manifest, request) => { sent = String(request['llm.prompt']); return { body: { response: 'ok', events: [], tool_calls: [] } }; }, plan)(
      {} as never, { 'llm.prompt': JSON.stringify({ user_message: 'Does Ana have her passport?',
        prior_tool_calls: [{ tool_name: 'situation.query', tier: 1, args: { people: ['Ana'] }, status: 'ok', result: tool.result }] }) });
    expect(sent).not.toMatch(/Ana Lin|Ana Smith/u);
    const result = (JSON.parse(sent) as { prior_tool_calls: Array<{ result: { ambiguous: Array<{ name: string }>;
      clusters: Array<{ items: Array<{ who: { value: string[] } }> }> } }> }).prior_tool_calls[0]!.result;
    expect(result.ambiguous).toEqual([expect.objectContaining({ name: 'Ana' })]);
    const people = result.clusters.flatMap(cluster => cluster.items.map(item => item.who.value[0]));
    expect(people).toHaveLength(2); expect(new Set(people).size).toBe(2);
    // An alias may carry the owner's own word for the person as a tail (`pii.Person1.ana`).
    for (const alias of people) expect(alias).toMatch(/^pii\.Person\d+(?:\.\S+)?$/u);
  });

  it('keeps the id for a person no longer on file or marked by the owner, and names the rest as the store does', () => {
    const store = createContactStore(db); const name = situationPersonName(store);
    const ana = store.upsertManual({ email: 'ana.lin@example.test', name: 'Ana Lin' }, at);
    const nameless = store.upsertManual({ email: 'no.name@example.test' }, at);
    const marked = store.upsertManual({ email: 'leo@example.test', name: 'Leo Marsh', privacy_marks: ['hidden'] }, at,
      { origin_actor: 'user_self', origin_surface: 'client_rpc' });
    // A contact saved without a name is named from its address, as the owner sees it.
    expect([ana, nameless, marked].map(contact => name(contact.contact_id!))).toEqual(['Ana Lin', nameless.name, undefined]);
    expect(nameless.name).toBeTruthy();
    expect(name('ana.lin@example.test')).toBe('Ana Lin');
    expect(name('no-such-contact')).toBeUndefined();
    expect(situationPersonName(undefined)(ana.contact_id!)).toBeUndefined();
  });

  it('forwards only the engine source through the recipe kernel', async () => {
    const { access } = drive(); const read = vi.fn((raw, source) => access.read(raw, source));
    const adapter = createKernelAdapter({ situationQuery: read });
    const call = { slug: 'situation-query', input, output: {}, risk_tier: 'read', manifest_version: 1, stepMeta: { execution_source: owner } } as never;
    expect(await adapter(call)).toMatchObject({ clusters: [{ items: [{ what: { value: 'Passport' } }] }] });
    expect(read).toHaveBeenCalledWith(input, owner, undefined);
  });

  it('takes a recipe read reservation only from host metadata', async () => {
    const read = vi.fn(async () => ({ clusters: [], omitted: 0, ambiguous: [] }));
    const adapter = createKernelAdapter({ situationQuery: read });
    const reservation = {}, forged = {};
    const raw = { ...input, contract_dispatch_reservation: forged,
      origin_execution_source: { ...owner, contract_id: 'forged-door' } };
    const call = { slug: 'situation-query', input: raw, output: {}, risk_tier: 'read', manifest_version: 1,
      stepMeta: { execution_source: owner, contract_dispatch_reservation: reservation } };
    await adapter(call as never);
    expect(read).toHaveBeenLastCalledWith(raw, owner, reservation);
    await adapter({ ...call, stepMeta: { execution_source: owner } } as never);
    expect(read).toHaveBeenLastCalledWith(raw, owner, undefined);
  });
});

describe('a place the owner typed stays as typed in their own messages', () => {
  /** One packet through the chat's egress wrapper; returns what the model was sent. */
  const sendThroughEgress = async (packet: Record<string, unknown>, options: { parts?: readonly EntityPromptPart[];
    seed?: Record<string, string>; recalled?: readonly piiEgress.CandidateValueSeed[] } = {}) => {
    const { recalled } = options;
    const plan = createPiiEgressPlanForSession({ ledgerStore: piiEgress.createSessionLedgerStore(),
      resolver: createMetaFieldPrivacyResolver({ getEntitySchemas: () => [], getEntityPrivacyTags: () => CANONICAL_PII_ENTITY_PRIVACY_TAGS }),
      // The cross-session recall reharvest, wired as the chat orchestrator wires it: these are
      // the values it read from the earlier sessions a recall returned.
      ...(recalled ? { createCandidateContributor: () => ({ contribute: async () => ({ candidates: recalled, partial: false,
        joined_source_session_ids: [], decrypted_rows: 0, decrypted_bytes: 0 }) }),
      getRecallJoinedPieces: () => [], hasRegisteredRecall: () => true } : {}) },
    's', 'chat', recalled ? new Map() as TurnContext['state'] : undefined);
    // Values a lookup or tool result put in the session ledger earlier: key = privacy kind.
    if (options.seed) piiEgress.aliasPacketForEgress({ ledger: plan.ledger, packet: options.seed, mode: 'alias',
      resolver: () => Object.keys(options.seed!).map(kind => ({ path: kind, kind: kind as 'address' })) });
    let sent = '';
    await wrapExecuteAiCallForPii(async (_manifest, request) => { sent = String(request['llm.prompt']); return { body: { response: 'ok', events: [], tool_calls: [] } }; },
      plan, undefined, options.parts ?? [])({} as never, { 'llm.prompt': JSON.stringify(packet) });
    // No hold mark ever reaches the model.
    expect(sent).not.toMatch(/[\uE000-\uE003]/u);
    return JSON.parse(sent) as { user_message: string; chat_tail: Array<{ role: string; content: string }>; prefetch_context?: string[];
      recall_context?: unknown };
  };
  /** A recall of an earlier session, as `recall_context` carries it. */
  const recalledSession = (text: string) => [{ tool_name: 'memory.search', tier: 1, args: {}, status: 'ok', started_at: at, completed_at: at,
    result: { entries: [{ output_string: text, run_id: 'r1' }] } }];

  it('keeps the place in the question while the lookup block aliases the record\'s place', async () => {
    // Measured (D-325 bench, 2026-10-21): this went out as "Which country is pii.Address1 the capital of?".
    const question = 'Which country is Lisbon the capital of?';
    const parts = await prefetch(drive([fact('insurance', { title: 'Travel insurance', place: { key: 'city:lisbon', name: 'Lisbon' } })]).access, question);
    expect(parts).toHaveLength(1);
    const sent = await sendThroughEgress({ chat_tail: [], user_message: question }, { parts });
    expect(sent.user_message).toBe(question);
    expect(JSON.stringify(sent.prefetch_context)).not.toContain('Lisbon');
    expect(JSON.stringify(sent.prefetch_context)).toMatch(/pii\.Address\d/u);
  });

  it('keeps it when a tool result, not the block, seeded the place in the same request', async () => {
    // The direct pass seeds the result's place and used to content-scan the
    // question in the same call, before any hold could see the place.
    const question = 'Recommend some sights to see in Porto';
    const sent = await sendThroughEgress({ chat_tail: [], user_message: question, prior_tool_calls: [{ tool_name: 'work.read', tier: 1, status: 'ok',
      args: { kind: 'asset', id: 'cover' }, started_at: at, completed_at: at,
      result: { entity: { title: 'Car insurance', anchors: [{ __entity: 'asset_anchor', kind: 'place', name: 'Porto' }] } } }] });
    expect(sent.user_message).toBe(question);
    expect(JSON.stringify(sent)).toMatch(/"name":"pii\.Address\d"/u);
  });
  it('still aliases every other kind the owner types, and a longer value that contains the place', async () => {
    const sent = await sendThroughEgress({ chat_tail: [], user_message: 'Email ana@acme.com and Ana Silva at Lisbon Insurance Ltd about Lisbon' },
      { seed: { email: 'ana@acme.com', name: 'Ana Silva', org: 'Lisbon Insurance Ltd', address: 'Lisbon' } });
    expect(sent.user_message).not.toMatch(/ana@acme\.com|Ana Silva|Lisbon Insurance Ltd/u);
    expect(sent.user_message).toMatch(/ about Lisbon$/u);
  });

  it('keeps it in the owner\'s earlier turns, not in the assistant\'s', async () => {
    const sent = await sendThroughEgress({ chat_tail: [{ role: 'user', content: 'I fly to Lisbon on Friday.' },
      { role: 'assistant', content: 'Your travel insurance covers Lisbon.' }], user_message: 'What should I pack?' }, { seed: { address: 'Lisbon' } });
    expect(sent.chat_tail[0]!.content).toBe('I fly to Lisbon on Friday.');
    expect(sent.chat_tail[1]!.content).not.toContain('Lisbon');
  });

  it('leaves a place touching an email to the content pass, so the email is aliased whole', async () => {
    const sent = await sendThroughEgress({ chat_tail: [], user_message: 'Write to lisbon@acme.com today' },
      { seed: { email: 'ana@acme.com', address: 'Lisbon' } });
    expect(sent.user_message).not.toMatch(/acme\.com|lisbon@/iu);
  });

  it('keeps it when a recall of an earlier session brought the place, which the ledger did not hold', async () => {
    // Probe (2026-10-21): the recall reharvest ran before the hold, so this went
    // out as "Which country is pii.Address1 the capital of?" after the fix above.
    const question = 'Which country is Lisbon the capital of?';
    const sent = await sendThroughEgress({ chat_tail: [{ role: 'user', content: 'I fly to Lisbon on Friday.' },
      { role: 'assistant', content: 'Your travel insurance covers Lisbon.' }], user_message: question,
    recall_context: recalledSession('Booked the Lisbon trip insurance.') }, { recalled: [{ kind: 'address', value: 'Lisbon' }] });
    expect(sent.user_message).toBe(question);
    expect(sent.chat_tail[0]!.content).toBe('I fly to Lisbon on Friday.');
    expect(sent.chat_tail[1]!.content).not.toContain('Lisbon');
    expect(JSON.stringify(sent.recall_context)).not.toContain('Lisbon');
    expect(JSON.stringify(sent.recall_context)).toMatch(/pii\.Address\d/u);
  });

  it('still aliases a recalled name the owner types, and a recalled value that contains the place', async () => {
    const sent = await sendThroughEgress({ chat_tail: [], user_message: 'Did Ana Silva at Lisbon Insurance Ltd answer about Lisbon?',
      recall_context: recalledSession('Ana Silva wrote from Lisbon Insurance Ltd.') },
    { recalled: [{ kind: 'name', value: 'Ana Silva' }, { kind: 'org', value: 'Lisbon Insurance Ltd' }, { kind: 'address', value: 'Lisbon' }] });
    expect(sent.user_message).not.toMatch(/Ana Silva|Lisbon Insurance Ltd/u);
    expect(sent.user_message).toMatch(/ about Lisbon\?$/u);
  });
});

describe('what the lookup finds reaches the model', () => {
  // Live on the mail realm (2026-10-23): the lookup found a trip's passport check in
  // 9 ms, and the chat refused the rows ("non-core entity id must be namespaced:
  // situation_item"), as it had every hit since the lookup shipped. The turn went on
  // without them, so the model answered that no passport was on file.
  it('sends it in the request a chat turn makes, through the chat\'s own checks and privacy egress', async () => {
    const chatDb = new Database(':memory:'); ensureChatSchema(chatDb);
    const chatStore = createChatStore(chatDb); chatStore.setRollingBriefEnabled(false);
    const { access } = drive([fact('passport-private-id', { title: 'Passport for Sam Rivera', people: ['Sam Rivera'],
      place: { key: 'label:14 cedar avenue', name: '14 Cedar Avenue' } })]);
    const sent: string[] = []; let ids = 0;
    const orchestrator = createChatOrchestrator({ chatStore, broadcast: { emit: () => undefined },
      registry: { list: () => [], listByTier: () => [], getByName: () => null, dispatch: async () => ({ ok: false, reason: 'not_implemented' }),
        subscribeRefresh: () => () => undefined },
      selfSignature: { server_kind: 'recued', version: '1.0.0', instance_id: 'inst-test' }, mintId: () => `id-${++ids}`,
      getSituationAccess: () => access,
      // The privacy egress as the composition root wires it (`wire-chat-orchestrator.ts`).
      piiLedgerStore: piiEgress.createSessionLedgerStore(),
      fieldPrivacyResolver: createMetaFieldPrivacyResolverFromLocalManifestStore(createLocalManifestStore(chatDb),
        CANONICAL_PII_ENTITY_SCHEMAS, CANONICAL_PII_CATALOG_MANIFESTS, CANONICAL_PII_ENTITY_PRIVACY_TAGS),
      executeAiCall: async (_manifest, request) => {
        sent.push(String(request['llm.prompt'])); return { body: { response: 'It runs out next year.', events: [], tool_calls: [] } };
      } });
    chatStore.createSession({ id: 's', now: at });
    try {
      await clockStill(async () => { await orchestrator.runTurn({ session_id: 's', message: 'Is my passport ready?', picker_state: { current: 'self' } }); });
    } finally { chatDb.close(); }
    expect(sent).toHaveLength(1);
    const block = ((JSON.parse(sent[0]!) as { prefetch_context?: string[] }).prefetch_context ?? []).join('\n');
    expect(block).toContain('Matching situations already on file');
    expect(block).toContain('"kind":"asset_rule"');
    // Its name, place and ids reach the model as aliases, as in the tool's result.
    expect(block).not.toMatch(/Sam Rivera|14 Cedar Avenue|passport-private-id/u);
    expect(block).toMatch(/"id":"pii\./u);
  });
});

describe('D-406 follow-up: a contact the owner picked settles its own name in the lookup', () => {
  // Both people's birthdays, each `ambiguous`, under "ask which one before acting": what a contact added in
  // "Add records" brought beside a same-named contact, measured live 2026-11-20 (`chat-picked-contacts.ts`).
  const seed = () => {
    const store = createContactStore(db);
    const lumen = store.upsertManual({ email: 'priya.raman@lumen.example.test', name: 'Priya Raman', company: 'Lumen Studio' }, at);
    const northgate = store.upsertManual({ email: 'p.raman@northgate.example.test', name: 'Priya Raman', company: 'Northgate Freight' }, at);
    const { access } = drive([fact('lumen-birthday', { title: 'Priya Raman · birthday', people: [lumen.contact_id!] }),
      fact('northgate-birthday', { title: 'Priya Raman · birthday', people: [northgate.contact_id!] })]);
    // The chat's own list, so the settlement is the one the chat wires, not one handed in here.
    const lookup = createChatStreamMiddlewares({ getSituationAccess: () => access, getContactStore: () => store } as unknown as ChatStreamMiddlewareDeps)
      .find(middleware => middleware.id === SITUATION_PREFETCH_MIDDLEWARE_ID)!;
    const ask = async (text: string) => {
      const result = context(text); await clockStill(() => lookup.prompt!(result.ctx));
      const rows = result.parts.flatMap(part => part.payload) as Array<{ ref: { id: string }; ambiguous?: boolean }>;
      return { rows: rows.map(row => `${row.ref.id}${row.ambiguous === true ? ' ambiguous' : ''}`).sort(),
        block: result.parts.map(part => part.render(part.payload)).join('\n') };
    };
    return { lumen: lumen.contact_id!, northgate: northgate.contact_id!, ask };
  };
  // As the webclient sends them (`apps/webclient/src/chat/record-context.ts`), each block's words cut to a sentence.
  const addRecords = (question: string, id: string): string => `${question}\n\nUse the exact owner-selected saved-record references `
    + `below as context.\n${JSON.stringify({ kind: 'recued.records_question', version: 1, records: [{ record: { kind: 'contact', id, created_at: at },
      title: 'Priya Raman' }] })}`;
  const chatAboutThis = (question: string, id: string, email: string): string => `${question}\n\nRead the current saved contact using the `
    + `exact contact reference below before answering about them.\n${JSON.stringify({ kind: 'recued.contact_question', version: 1, contact: { id, email } })}`;

  it('the name alone brings both, each ambiguous, as before', async () => {
    const { ask } = seed();
    expect((await ask('When is Priya Raman’s birthday?')).rows).toEqual(['lumen-birthday ambiguous', 'northgate-birthday ambiguous']);
  });

  it('a contact added in "Add records" brings its own item alone, not ambiguous, counted as all there is', async () => {
    const { ask, lumen, northgate } = seed();
    const picked = await ask(addRecords('When is their birthday, and where do they work?', lumen));
    expect(picked.rows).toEqual(['lumen-birthday']);
    expect(picked.block).not.toContain('Shown here');
    expect((await ask(addRecords('When is their birthday, and where do they work?', northgate))).rows).toEqual(['northgate-birthday']);
  });

  it('"Chat about this" on a contact (its id and email) settles it too', async () => {
    const { ask, lumen } = seed();
    expect((await ask(chatAboutThis('When is their birthday?', lumen, 'priya.raman@lumen.example.test'))).rows).toEqual(['lumen-birthday']);
  });

  it('the namesake stays when the owner\'s own words reach it another way, and an id no contact holds changes nothing', async () => {
    const { ask, lumen } = seed();
    expect((await ask(addRecords('When is their birthday, and the Northgate one’s?', lumen))).rows)
      .toEqual(['lumen-birthday ambiguous', 'northgate-birthday ambiguous']);
    expect((await ask(addRecords('When is their birthday?', '0123456789abcdef0123456789abcdef'))).rows)
      .toEqual(['lumen-birthday ambiguous', 'northgate-birthday ambiguous']);
  });
});

describe('D-406 follow-up: a task, note, commitment, booking or event the owner picked settles its own name in the lookup', () => {
  // Both, each `ambiguous`, under "ask which one before acting": what a task or note added in "Add records" brought
  // beside one of the same title, measured live 2026-11-22 (about 30% more reasoning and 3 s a turn than beside none).
  const record = (collection: string, id: string, title: string, patch: Partial<SituationFact> = {}): SituationFact => ({ ref: { collection, id },
    title, kind: collection, basis: 'declared', people: [], subjects: [], related: [], evidence: [{ collection, id }], updated_at: at, consequence: 'routine', ...patch });
  const id = (n: number): string => `${String(n).padStart(8, '0')}-e827-4bc6-ae61-688aaf92f647`;
  const seed = (make: (contact: (name: string) => string) => SituationFact[]) => {
    const store = createContactStore(db);
    const facts = make(name => store.upsertManual({ email: `${name.toLowerCase().replace(/\W+/gu, '.')}@example.test`, name }, at).contact_id!);
    const query = createSituationQuery({ now: () => at, namedPeople: createSituationNamedPeople(store),
      sources: ['task', 'note', 'commitment', 'booking', 'calendar'].map(collection => ({ id: collection, collection, verb_op: 'core.work-entity.read',
        read: () => facts.filter(item => item.ref.collection === collection) })),
      sourceForCollection: collection => ({ verb_op: 'core.work-entity.read', collection }) });
    const access = createSituationAccess({ contracts, query, now: () => at, isVaultUnlocked: () => true });
    // The chat's own list, so the settlement is the one the chat wires, its people's names included.
    const lookup = createChatStreamMiddlewares({ getSituationAccess: () => access, getContactStore: () => store } as unknown as ChatStreamMiddlewareDeps)
      .find(middleware => middleware.id === SITUATION_PREFETCH_MIDDLEWARE_ID)!;
    return async (text: string) => {
      const result = context(text); await clockStill(() => lookup.prompt!(result.ctx));
      const rows = result.parts.flatMap(part => part.payload) as Array<{ ref: { id: string }; ambiguous?: boolean }>;
      // A row by its id's first 8 characters, an event's (`<calendar>:cal:<hex>`) after its last colon.
      return { rows: rows.map(row => `${row.ref.id.replace(/^.*:/u, '').slice(0, 8)}${row.ambiguous === true ? ' ambiguous' : ''}`).sort(),
        block: result.parts.map(part => part.render(part.payload)).join('\n') };
    };
  };
  // As the webclient sends it (`apps/webclient/src/chat/record-context.ts`), its words cut to a sentence.
  const addRecords = (question: string, ...records: Array<{ kind: string; id: string; title: string }>): string => `${question}\n\nUse the exact `
    + `owner-selected saved-record references below as context.\n${JSON.stringify({ kind: 'recued.records_question', version: 1,
      records: records.map(({ kind, id: recordId, title }) => ({ record: { kind, id: recordId, source_id: `recued.${kind}`, source_record_id: null,
        created_at: at }, title })) })}`;
  const task = (n: number) => ({ kind: 'task', id: id(n), title: 'Studio move checklist' });
  // An event, as the lookup keys it and as the webclient sends it: "Add records" (`selectedRecordsWire`) and "Chat
  // about this" (`recordChatMessage`), their words cut to a sentence.
  const event = (hex: string): string => `bench-cal:cal:${hex.repeat(32)}`;
  const addEvent = (question: string, hex: string, slug = 'bench-cal'): string => `${question}\n\nUse the exact owner-selected `
    + `saved-record references below as context.\n${JSON.stringify({ kind: 'recued.records_question', version: 1, records: [{ record: { kind: 'calendar',
      slug, record_id: `cal:${hex.repeat(32)}`, source_id: `event-${hex}`, received_at: at }, title: 'Lease review' }] })}`;
  const chatAboutEvent = (question: string, hex: string): string => `${question}\n\nRead the current saved event in the exact calendar `
    + `referenced below before answering about it.\n${JSON.stringify({ kind: 'recued.calendar_question', version: 1, event: { calendar: 'bench-cal',
      source_id: `event-${hex}`, record_id: `cal:${hex.repeat(32)}` } })}`;

  it('the title alone brings both, each ambiguous, as before', async () => {
    const ask = seed(() => [record('task', id(1), 'Studio move checklist'), record('task', id(2), 'Studio move checklist')]);
    expect((await ask('What is left on the studio move checklist?')).rows).toEqual(['00000001 ambiguous', '00000002 ambiguous']);
  });

  it('a task or a note added in "Add records" brings itself alone, not ambiguous, counted as all there is', async () => {
    const ask = seed(() => [record('task', id(1), 'Studio move checklist'), record('task', id(2), 'Studio move checklist'),
      record('note', id(3), 'Supplier call'), record('note', id(4), 'Supplier call')]);
    const picked = await ask(addRecords('What is left on this?', task(1)));
    expect(picked.rows).toEqual(['00000001']);
    expect(picked.block).not.toContain('Shown here');
    expect((await ask(addRecords('What is left on this?', task(2)))).rows).toEqual(['00000002']);
    expect((await ask(addRecords('What did I note here?', { kind: 'note', id: id(4), title: 'Supplier call' }))).rows).toEqual(['00000004']);
  });

  // Three of one title, where the chat's lookup brings two groups: `first` are changed later, so it brings them.
  const three = (first: number[]) => seed(() => [1, 2, 3].map(n => record('task', id(n), 'Studio move checklist', first.includes(n) ? { updated_at: at + 1 } : {})));

  it('records the owner picked are no ambiguity among themselves, and a third of their title is left out', async () => {
    const ask = three([1, 3]);
    const picked = await ask(addRecords('Compare these two.', task(1), task(3)));
    expect(picked.rows).toEqual(['00000001', '00000003']);
    expect(picked.block).not.toContain('Shown here');
  });

  it('a namesake the lookup did not bring is left out of the count and the ambiguity too', async () => {
    const ask = three([1]);
    expect((await ask('What is left on the studio move checklist?')).block).toContain('Shown here: 2 of the 3 matching items on file.');
    const picked = await ask(addRecords('What is left on this?', task(1)));
    expect(picked.rows).toEqual(['00000001']);
    expect(picked.block).not.toContain('Shown here');
  });

  it('a pick the lookup did not bring still settles its title: its namesakes are not shown in its place', async () => {
    const ask = three([1, 2]);
    expect((await ask(addRecords('What is left on this?', task(3)))).rows).toEqual([]);
  });

  it('a namesake stays when the owner\'s own words reach it another way: a person or a place on it', async () => {
    const people = seed(contact => [record('task', id(1), 'Studio move checklist'),
      record('task', id(2), 'Studio move checklist', { people: [contact('Jonas Weber')] })]);
    expect((await people(addRecords('What is left on this, and on the one Jonas has?', task(1)))).rows).toEqual(['00000001 ambiguous', '00000002 ambiguous']);
    // A word of its title is no other way.
    expect((await people(addRecords('What is left on this studio move?', task(1)))).rows).toEqual(['00000001']);
    // A record of another kind with the title is a namesake as well.
    const place = seed(() => [record('task', id(1), 'Studio move checklist'),
      record('calendar', id(3), 'Studio move checklist', { place: { key: 'label:harbour lofts', name: 'Harbour Lofts' } })]);
    expect((await place(addRecords('What is left on this, and at Harbour Lofts?', task(1)))).rows).toEqual(['00000001 ambiguous', '00000003 ambiguous']);
    expect((await place(addRecords('What is left on this?', task(1)))).rows).toEqual(['00000001']);
  });

  it('an ambiguity between the people a message named is no title: a pick among its choices leaves none of them out', async () => {
    // The pick's title names two Martas. The lookup brings the two records changed later, not the pick.
    const ask = seed(contact => {
      const lind = contact('Marta Lind'); const berg = contact('Marta Berg');
      return [record('task', id(1), 'Call Marta', { people: [lind] }), record('task', id(2), 'Call Marta', { people: [berg], updated_at: at + 1 }),
        record('note', id(3), 'Marta Berg birthday', { people: [berg], updated_at: at + 1 })];
    });
    expect((await ask(addRecords('When should I do this?', { kind: 'task', id: id(1), title: 'Call Marta' }))).rows).toEqual(['00000003 ambiguous']);
  });

  it('a commitment or a booking added in "Add records" brings itself alone', async () => {
    // "Add records" offers both since 2026-11-20 (`LINK_KINDS`), each sent by its work id as a task is.
    const ask = seed(() => [record('booking', id(5), 'Dentist'), record('booking', id(6), 'Dentist'),
      record('commitment', id(7), 'Send the signed lease'), record('commitment', id(8), 'Send the signed lease')]);
    expect((await ask('When is the dentist?')).rows).toEqual(['00000005 ambiguous', '00000006 ambiguous']);
    expect((await ask(addRecords('When is this?', { kind: 'booking', id: id(6), title: 'Dentist' }))).rows).toEqual(['00000006']);
    expect((await ask(addRecords('Who is waiting on this?', { kind: 'commitment', id: id(7), title: 'Send the signed lease' }))).rows)
      .toEqual(['00000007']);
  });

  it('an event added in "Add records", or opened with "Chat about this", brings itself alone', async () => {
    // Measured live 2026-11-27: "What should I bring to this meeting?" beside a same-named event reasoned about 40% more.
    const ask = seed(() => [record('calendar', event('a'), 'Lease review'), record('calendar', event('b'), 'Lease review')]);
    expect((await ask('Help me prepare for the lease review.')).rows).toEqual(['aaaaaaaa ambiguous', 'bbbbbbbb ambiguous']);
    expect((await ask(addEvent('What should I bring to this meeting?', 'b'))).rows).toEqual(['bbbbbbbb']);
    expect((await ask(chatAboutEvent('Help me prepare for the lease review.', 'a'))).rows).toEqual(['aaaaaaaa']);
    // Its record id under another calendar names no event here.
    expect((await ask(addEvent('What should I bring to this meeting?', 'b', 'other-cal'))).rows).toEqual(['aaaaaaaa ambiguous', 'bbbbbbbb ambiguous']);
  });

  it('an id no record holds, or one the owner typed, changes nothing', async () => {
    const ask = seed(() => [record('task', id(1), 'Studio move checklist'), record('task', id(2), 'Studio move checklist')]);
    expect((await ask(addRecords('What is left on this?', task(9)))).rows).toEqual(['00000001 ambiguous', '00000002 ambiguous']);
    expect((await ask(`What is left on the studio move checklist ${id(1)}?`)).rows).toEqual(['00000001 ambiguous', '00000002 ambiguous']);
  });
});
