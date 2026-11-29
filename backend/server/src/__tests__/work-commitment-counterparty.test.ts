/** `work.read` and `work.search` name a commitment's counterparty beside its contact id, as an asset's holder is
 *  named, so a model asked "Who is waiting on this?" can say, and can look them up (`contact.read` by the id).
 *
 *  The owner, 2026-11-27: "further look up may be useful if the counterparty is provided?", then "yes go ahead".
 *  Both appear only by the holder's rule (both contact grants, and the contact within the contract's reach), and
 *  leave the server aliased: an unstamped name rides through the privacy egress as it is, since only values the
 *  session already aliased are matched in untagged results. */

import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ChatDispatchContext } from '@recued/contracts';
import { piiEgress } from '@recued/gateway';
import { createWorkEntityStore, ensureWorkEntitySchema, type WorkEntityStore } from '../storage/work-entity-store.js';
import { autoRegisterRecuedBuiltinSources } from '../work-entity-source-boot.js';
import { createWorkEntityResolver } from '../work-entity-resolver.js';
import { runWorkEntityReadTool, runWorkEntitySearchTool, type WorkEntityReadToolsDeps } from '../work-entity-read-tools.js';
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
/** The read scope's shape (`createReadScope`): the owner's, a contract without contact grants, or one restricted
 *  to spheres the counterparty's contact is not in. */
const scope = (kind: Reach) => ({ limited: kind === 'contact out of reach',
  context: { owner: kind !== 'contact out of reach', grants: { isVerbOpGranted: () => kind !== 'no contact grants',
    isCollectionReadGranted: (collection: string) => collection !== 'contact' || kind !== 'no contact grants', isTopicReadGranted: () => true } },
  allows: (ref: { collection: string }) => ref.collection !== 'contact', cleanWork: <T,>(row: T) => row });
const deps = (kind?: Reach): WorkEntityReadToolsDeps => ({ getResolver: () => createWorkEntityResolver(work), getTargetedReadDeps: () => undefined,
  isCollectionReadGranted: () => true, isVerbOpGranted: () => true, personName: situationPersonName(contacts),
  ...(kind ? { getReadScope: () => scope(kind) as never } : {}) });

const seed = () => {
  const marta = contacts.upsertManual({ email: 'marta.lind@example.test', name: 'Marta Lind' }, 1).contact_id!;
  const owed = work.writeCommitment({ source_id: 'recued.commitment', statement: 'Pay the studio deposit', direction: 'outbound',
    derivation: 'user_declared', promised_at: NOW, counterparty_contact_id: marta }, NOW);
  const alone = work.writeCommitment({ source_id: 'recued.commitment', statement: 'Move the studio deposit', direction: 'internal',
    derivation: 'user_declared', promised_at: NOW }, NOW);
  return { marta, owed, alone };
};
type Row = { id: string; __entity?: string; counterparty_contact_id?: string; counterparty_name?: string };
const read = async (id: string, kind?: Reach) => {
  const result = await runWorkEntityReadTool(deps(kind), { kind: 'commitment', id }, ctx);
  expect(result.ok).toBe(true);
  return result;
};

describe('work.read / work.search — a commitment\'s counterparty', () => {
  it('names the counterparty beside the id to a caller within reach, in a read and a search row', async () => {
    const { marta, owed } = seed();
    const owned = await read(owed.id, 'owner');
    expect(owned).toMatchObject({ ok: true, result: { entity: { __entity: 'commitment', counterparty_contact_id: marta, counterparty_name: 'Marta Lind' } } });
    const search = await runWorkEntitySearchTool(deps('owner'), { kind: 'commitment', query: 'studio deposit' }, ctx);
    expect(search.ok).toBe(true);
    // A row's id is qualified (`we1:commitment:<source>:local:<id>`); the local id ends it.
    const rows = (search.ok ? (search.result as { entities: Row[] }).entities : []);
    expect(rows.find(row => row.id.endsWith(`:${owed.id}`))).toMatchObject({ counterparty_contact_id: marta, counterparty_name: 'Marta Lind' });
  });

  it('shows neither, nor its stamp, without both contact grants, outside the reach, with no scope, or with no counterparty', async () => {
    const { owed, alone } = seed();
    for (const kind of ['no contact grants', 'contact out of reach', undefined] as const) {
      const text = JSON.stringify(await read(owed.id, kind));
      expect(text, String(kind)).not.toContain('Marta Lind');
      expect(text, String(kind)).not.toContain('counterparty_');
      expect(text, String(kind)).not.toContain('"__entity":"commitment"');
    }
    const bare = JSON.stringify(await read(alone.id, 'owner'));
    expect(bare).not.toContain('counterparty_');
    expect(bare).not.toContain('__entity');
  });

  it('leaves the server aliased: the name as the same alias as the person in the question, and the id as an id', async () => {
    const { marta, owed } = seed();
    const owned = await read(owed.id, 'owner');
    // Through the chat's real egress plan, as `d-325-asset-native-read.test.ts` takes a holder.
    const plan = createPiiEgressPlanForSession({ ledgerStore: piiEgress.createSessionLedgerStore(),
      resolver: createMetaFieldPrivacyResolver({ getEntitySchemas: () => [], getEntityPrivacyTags: () => CANONICAL_PII_ENTITY_PRIVACY_TAGS }),
      getContactKnownValueIndex: createContactKnownValueIndexBuilder(() => contacts) }, 's', 'chat');
    let sent = '';
    await wrapExecuteAiCallForPii(async (_manifest, request) => { sent = String(request['llm.prompt']); return { body: { response: 'ok', events: [], tool_calls: [] } }; }, plan)(
      {} as never, { 'llm.prompt': JSON.stringify({ user_message: 'Has Marta Lind been paid the deposit?',
        prior_tool_calls: [{ tool_name: 'work.read', tier: 1, args: {}, status: 'ok', result: owned.ok ? owned.result : {} }] }) });
    expect(sent).not.toMatch(/Marta Lind|marta\.lind@example\.test/u);
    expect(sent).not.toContain(marta);
    expect(sent).not.toContain('__entity');
    const packet = JSON.parse(sent) as { user_message: string; prior_tool_calls: Array<{ result: { entity: Row } }> };
    const entity = packet.prior_tool_calls[0]!.result.entity;
    expect(entity.counterparty_name).toMatch(/^pii\.Person\d+$/u);
    expect(entity.counterparty_contact_id).toMatch(/^pii\./u);
    expect(packet.user_message).toBe(`Has ${entity.counterparty_name} been paid the deposit?`);
  });
});
