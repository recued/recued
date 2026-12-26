/** 2026-11-30 (the owner: "a pursuit or any kind, is actually just a tool call away, from any where and whenever, so it
 *  may not be part of the daily suggestion, but I did it anyway and ask the AI to record it", then "go ahead and do all
 *  three") — what the chat is given to link a record to the pursuit it was toward: the owner's pursuits, each with its
 *  ref, on every turn of the app's chat, and since D-412 slice 3 on a messenger turn whose message came from the
 *  connection's enrolled owner (the owner: "enrolled sender only for now"). Until D-412 slice 2 a messenger turn was not
 *  aliased (D-213 §5), so the egress dropped every lookup part on it: a capture of the replay's Telegram request showed
 *  none arrived. The server's own link by name, which is the same from every door, is in `d-343-episode-record.test.ts`;
 *  the words it matches, here.
 *
 *  Measured before it (the anytime replay, 30 runs): a pursuit the message named was linked 9 of 9 times from the app's
 *  chat and 4 of 9 from Telegram; one it did not name ("Went for a 5k", "scales", "Duolingo") 0 of 12. */
import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type ExecutionSource, type SituationFact } from '@recued/contracts';
import { piiEgress } from '@recued/gateway';
import type { EntityPromptPart, TurnContext } from '@recued/middleware';
import { createContractStore, type ContractStore } from '../storage/contract-store.js';
import { createContractDefinitionStore } from '../storage/contract-definition-store.js';
import { createSituationQuery } from '../situations/query.js';
import { createSituationAccess } from '../situations/access.js';
import { createSituationPrefetch, PREFETCH_PURSUITS_SHOWN, PURSUITS_BLOCK_HEADER, SITUATION_PREFETCH_MIDDLEWARE_ID } from '../situations/prefetch.js';
import { createMetaFieldPrivacyResolver } from '../meta-field-privacy-resolver.js';
import { CANONICAL_PII_ENTITY_PRIVACY_TAGS } from '../canonical-pii-schemas.js';
import { renderEntityPartsForEgress, type PiiEgressPlan } from '../chat-pii-egress.js';
import { createRetainablePromptPartValidator } from '../chat-pii-source.js';
import { namedIn, namesAnother, telling } from '../situations/record-links.js';
import { markMessengerOwnerVerified } from '../messenger-owner-turn.js';

const at = Date.parse('2026-11-07T12:00:00Z');
const appChat: ExecutionSource = { channel: 'chat', actor: 'user_self', user_id: 'owner', chat_session_id: 's' };
const telegram: ExecutionSource = { channel: 'messenger', actor: 'user_self', vendor: 'telegram', from: 'owner' } as ExecutionSource;
let db: Database.Database; let contracts: ContractStore;
beforeEach(() => { db = new Database(':memory:'); contracts = createContractStore(db, { now: () => at }); });
afterEach(() => db.close());

const fact = (id: string, title: string): SituationFact => ({ ref: { collection: 'asset', id }, title, kind: 'asset_rule', basis: 'declared',
  when: { from: at, to: at + 86_400_000 }, act_by: at, people: [], subjects: [], related: [], evidence: [{ collection: 'asset', id }],
  updated_at: at, consequence: 'routine' });
const PURSUITS = [{ id: 'piano-id', name: 'Learn piano', private: false, evening: false }, { id: 'run-id', name: 'Run a half marathon', private: false, evening: true },
  { id: 'journal-id', name: 'Therapy journal', private: true, evening: false }];
const accessWith = (facts: SituationFact[] = [], pursuits = PURSUITS) => createSituationAccess({ contracts, now: () => at, isVaultUnlocked: () => true,
  query: createSituationQuery({ now: () => at, sources: [{ id: 'assets', collection: 'asset', verb_op: 'core.work-entity.read', read: vi.fn(() => facts) }],
    sourceForCollection: collection => ({ verb_op: 'core.work-entity.read', collection }) }),
  closingPursuits: () => pursuits });
/** A turn's prompt as the chat takes it: each part stamped and checked by the validator the orchestrator installs.
 *  `enrolled`: a messenger turn whose message came from the connection's enrolled owner (D-412 slice 3). */
const turn = async (access: ReturnType<typeof accessWith>, text: string, source: ExecutionSource, enrolled = false) => {
  const parts: EntityPromptPart[] = []; const validate = createRetainablePromptPartValidator();
  const contribute = (part: Omit<EntityPromptPart, 'source'>) => {
    const stamped = { ...part, source: SITUATION_PREFETCH_MIDDLEWARE_ID } as EntityPromptPart; validate(stamped); parts.push(stamped);
  };
  const state = new Map<string, unknown>(); if (enrolled) markMessengerOwnerVerified(state);
  const ctx = { source, state, history: [{ role: 'user', text }], prompt: { contribute } } as unknown as TurnContext;
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
  try { await createSituationPrefetch({ getAccess: () => access }).prompt!(ctx); } finally { vi.useRealTimers(); }
  return parts;
};
const egress = (parts: readonly EntityPromptPart[]) => {
  const resolver = createMetaFieldPrivacyResolver({ getEntitySchemas: () => [], getEntityPrivacyTags: () => CANONICAL_PII_ENTITY_PRIVACY_TAGS });
  const plan: PiiEgressPlan = { active: true, ledger: piiEgress.createSessionLedgerStore().getOrCreate('s'), resolver,
    summary: { value: { mode: 'alias', scope_kind: 'session', counts: {} } } };
  return renderEntityPartsForEgress(parts, plan).join('\n');
};

describe('2026-11-30 — the words a record of a day is linked by', () => {
  it('keeps the words that tell one thing from another, one common ending off', () => {
    expect([...telling('30 minutes of piano')]).toEqual(['piano']);
    expect([...telling('Skipped my run today, too tired.')]).toEqual(['run']);
    expect([...telling('Meditated')]).toEqual([...telling('Meditate 10 minutes a day')]);
    expect([...telling('running')]).toEqual(['run']);
    expect(telling('Went for a 5k').size).toBe(0);
  });
  it('names a pursuit by any word of its name and an event by every word of its title, one candidate or none', () => {
    const pursuits = [{ name: 'Learn piano' }, { name: 'Run a half marathon' }, { name: 'Learn Spanish' }];
    expect(namedIn('30 minutes of piano', pursuits)?.name).toBe('Learn piano');
    expect(namedIn('Spanish lesson', pursuits)?.name).toBe('Learn Spanish');
    expect(namedIn('Skipped my run', pursuits)?.name).toBe('Run a half marathon');
    // Not by meaning: a 5 km run names no pursuit, and two named are no link.
    expect(namedIn('Went for a 5k', pursuits)).toBeUndefined();
    expect(namedIn('Piano, then a run', pursuits)).toBeUndefined();
    const events = [{ name: 'Spanish conversation group' }, { name: 'Team stand-up' }];
    expect(namedIn('Went to the Spanish conversation group', events, true)?.name).toBe('Spanish conversation group');
    expect(namedIn('Spanish lesson', events, true)).toBeUndefined();
    expect(namedIn('Stand-up done', events, true)).toBeUndefined();
  });
  // 2026-12-12 (the owner: "build", of D-342 §57's watch-out) — "back", "into" and "onto" named a pursuit with one in
  //   its name in lines about other things.
  it('links a record by neither "back", "into" nor "onto", and still by a name\'s other words (2026-12-12)', () => {
    expect([...telling('Get back into climbing')]).toEqual(['climb']);
    const pursuits = [{ name: 'Get back into climbing' }, { name: 'Run a half marathon' }, { name: 'Learn Spanish' },
      { name: 'Get onto the national team' }];
    expect(namedIn('Back pain, skipped the gym', pursuits)).toBeUndefined();
    expect(namedIn('Turned the gym session into stretching', pursuits)).toBeUndefined();
    expect(namedIn('Moved the call onto Friday', pursuits)).toBeUndefined();
    expect(namedIn('Climbing', pursuits)?.name).toBe('Get back into climbing');
    expect(namedIn('An hour at the climbing wall', pursuits)?.name).toBe('Get back into climbing');
  });
});

describe('2026-12-24 (D-343 §10.62) — the words of a record filed under another thing', () => {
  /** Things due together, and what a person says of each when it is done. */
  const LISTS: ReadonlyArray<Readonly<Record<string, readonly string[]>>> = [
    { 'Pay City Water bill': ['Paid the water bill', 'Paid City Water', 'Paid the City Water bill'], 'Pay City Gas bill': ['Paid the gas bill', 'Paid City Gas'],
      'Bill: Acme Power': ['Paid the power bill', 'Paid Acme Power'] },
    { 'Service boiler · Boiler': ['Had the boiler serviced', 'Boiler service done'], 'Renew · Passport': ['Renewed my passport', 'Passport renewed'],
      'Renew · Car insurance': ['Renewed the car insurance'], 'Service · Car': ['Had the car serviced'] },
    { 'Haircut with Sam': ['Saw Sam for a haircut'], 'Dentist check-up': ['Dentist check-up done'], 'Massage': ['Had a massage'],
      'Send Ana the contract': ['Sent Ana the contract'], 'Call Ana about the lease': ['Talked to Ana about the lease'] },
  ];

  it('name the one they are about, and nothing where they are filed right', () => {
    for (const list of LISTS) {
      const items = Object.keys(list).map((name) => ({ name }));
      for (const [name, says] of Object.entries(list)) for (const words of says) for (const cited of items) {
        const found = namesAnother(words, cited.name, items.filter((item) => item !== cited))?.name;
        expect(found, `“${words}” under ${cited.name}`).toBe(cited.name === name ? undefined : name);
      }
    }
  });

  it('nothing where they say too little to tell, or two things as well as each other', () => {
    const items = [{ name: 'Pay City Water bill' }, { name: 'Pay City Gas bill' }, { name: 'Book the dentist' }, { name: 'Call the bank about the lost card' }];
    const under = (words: string, cited = 'Pay Acme Power bill') => namesAnother(words, cited, items)?.name;
    for (const words of ['Paid it', 'Paid the bill', 'Paid the City bills', 'Paid water and gas', 'Rang the bank about it', 'Had dinner with Ana', '',
      // One word of a name is not the name.
      'Returned the library books', 'Dentist sorted']) expect(under(words), words).toBeUndefined();
    // They say something of the one cited that the other's name does not.
    expect(under('Paid the Acme bill, and City Water')).toBeUndefined();
    expect(namesAnother('Paid the City bill', 'Pay City Water bill', [{ name: 'Pay City Gas bill' }])).toBeUndefined();
    expect(under('Rang the bank about the card')).toBe('Call the bank about the lost card');
  });
});

describe('2026-11-30 — every turn of the app\'s chat shows their pursuits, each with its ref', () => {
  it('lists them, a private one marked, whatever the message matches', async () => {
    const parts = await turn(accessWith(), 'Went for a 5k this morning.', appChat);
    const block = parts.find(part => part.render(part.payload).startsWith(PURSUITS_BLOCK_HEADER));
    expect(block?.render(block.payload)).toBe(`${PURSUITS_BLOCK_HEADER}\n- Learn piano {"collection":"asset","id":"piano-id"}\n`
      + '- Run a half marathon {"collection":"asset","id":"run-id"}\n- Therapy journal {"collection":"asset","id":"journal-id"} (private)');
    // At the egress, its refs are aliased as every situation item's are.
    const rendered = egress([block!]);
    expect(rendered).toContain(PURSUITS_BLOCK_HEADER);
    expect(rendered).not.toContain('piano-id');
    expect(rendered).toContain('pii.');
  });
  it('on a messenger chat, looks up for a message from its enrolled owner and for no one else (D-412 slice 3)', async () => {
    const access = accessWith([fact('passport', 'Passport')]);
    // The connection's enrolled owner: the pursuits whatever the message, and the passport its words name.
    const enrolled = (await turn(access, 'When does my passport expire?', telegram, true)).map(part => part.render(part.payload)).join('\n');
    expect(enrolled).toContain('Passport'); expect(enrolled).toContain(PURSUITS_BLOCK_HEADER);
    expect((await turn(access, 'Went for a 5k this morning.', telegram, true)).map(part => part.render(part.payload)).join('\n')).toContain(PURSUITS_BLOCK_HEADER);
    // Anyone else in the conversation, or a connection that bound no owner: nothing.
    expect(await turn(access, 'Went for a 5k this morning.', telegram)).toEqual([]);
    expect(await turn(access, 'When does my passport expire?', telegram)).toEqual([]);
  });
  it('shows none to anyone but the owner, none when they have none, and at most a dozen with how many more', async () => {
    const def = createContractDefinitionStore(contracts, { now: () => at }).mint({ minted_by: 'owner', display_name: 'Household', scope: {} });
    // Someone the owner contracted, in the app's chat: no pursuits, by the owner check (the turn's own lookup still runs).
    const household: ExecutionSource = { channel: 'chat', actor: 'contracted_user', user_id: 'sam', chat_session_id: 's2', contract_id: def.contract_id } as ExecutionSource;
    expect((await turn(accessWith(), 'Went for a run.', household)).filter(part => part.render(part.payload).startsWith(PURSUITS_BLOCK_HEADER))).toEqual([]);
    expect(await turn(accessWith([], []), 'Went for a run.', appChat)).toEqual([]);
    const many = Array.from({ length: PREFETCH_PURSUITS_SHOWN + 2 }, (_, n) => ({ id: `p${String(n)}`, name: `Pursuit ${String(n)}`, private: false, evening: false }));
    const [block] = await turn(accessWith([], many), 'Hello.', appChat);
    expect(block!.payload).toHaveLength(PREFETCH_PURSUITS_SHOWN);
    expect(block!.render(block!.payload)).toContain('And 2 more: situation.query with close: true lists them all for a day.');
  });
});
