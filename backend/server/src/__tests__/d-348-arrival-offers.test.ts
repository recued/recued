/** D-348 §8 slice 2 — path 1's offer: what it refuses, which dish arming uses, and who may answer it.
 *
 *  The composed drive is `d-348-arrival-offers-live.test.ts` (real sync, real runs, real scan, real rehearsal). This
 *  file covers what that story never meets: §8.5's floors as the count kept them and as the owner's contacts make
 *  them now, the owner's "always ask" ruling, a main dish the offer does not fit, two presses at once, and the rpc's
 *  paired-owner check. The recipe is the shipped "Forward an email" and its writes are read from the real kernel
 *  manifests; the facts, runs and mail rows are small doubles of the stores the scan already read. */

import Database from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';
import { ARRIVAL_OFFER_ASK_WHY, arrivalKeyOf, type KnownSenderDomain, type RecipeDefinition } from '@recued/contracts';

import { makeArrivalOffersHandlers } from '../arrival-offers-handler.js';
import { arrivalOfferIdOf as createArrivalOffersIdOf, createArrivalOffers, type ArrivalOfferArming, type ArrivalOffersDeps } from '../arrival-offers.js';
import { createManifestRegistry } from '../manifest-loader.js';
import type { ArrivalPathOnePattern } from '../storage/arrival-measure-store.js';
import { foundationRecipe } from './helpers/foundation-recipe.js';

const FORWARD = 'forward-mail';
const ACCOUNTANT = 'books@accountant.example';
const ACTOR = JSON.stringify(['token-1', 'webclient']);
const check = (): void => {};
const manifests = createManifestRegistry();
const cleanup: Array<() => void> = [];
afterEach(() => {
  for (const close of cleanup.splice(0)) close();
});

const email = (n: number) => ({ slug: 'work', record_id: `mail:${n}` });
const KEY = arrivalKeyOf({ type: 'bill', variables: { issuer: 'Acme Power' } })!;
/** Bills 1 to 3 are Acme Power's; 4 to 6, Beta Gas's. */
const issuerOf = (record_id: string): string => (Number(record_id.slice('mail:'.length)) > 3 ? 'Beta Gas' : 'Acme Power');

const pattern = (over: Partial<ArrivalPathOnePattern> = {}): ArrivalPathOnePattern => ({
  key: KEY,
  type: 'bill',
  strict: 'strict-1',
  handled: [1, 2, 3].map((n) => ({ email: email(n), email_at: n * 1_000, session_id: 's', turn_id: `t${n}`, run_id: `run-${n}` })),
  others: [],
  ...over,
});

interface Fixture {
  readonly deps: ArrivalOffersDeps;
  readonly known: KnownSenderDomain[];
  readonly rows: Map<string, Record<string, unknown>>;
  readonly made: { dishes: Array<{ name: string; config_overlay: Record<string, unknown> }>; triggers: number };
}

/** Three Acme Power bills forwarded to the accountant, each with its own run, as the scan kept them. */
const fixture = (opts: {
  patterns?: ArrivalPathOnePattern[];
  recipe?: RecipeDefinition;
  ownerAlwaysAsks?: boolean;
  main?: { dish_id: string; enabled: boolean; config_overlay: Record<string, unknown> } | null;
  slowTrigger?: Promise<void>;
} = {}): Fixture => {
  const db = new Database(':memory:');
  cleanup.push(() => db.close());
  const recipe = opts.recipe ?? foundationRecipe(FORWARD);
  // The issuer is on file themself: their own emails made them a contact.
  const known: KnownSenderDomain[] = [{ domain: 'acme-power.example', first_seen: 0, added_at: 0, kept: false }];
  const rows = new Map<string, Record<string, unknown>>(
    [1, 2, 3].map((n) => [`mail:${n}`, { from: 'Acme Power <billing@acme-power.example>', sender_check: 'v1:pass' }]));
  const made: Fixture['made'] = { dishes: [], triggers: 0 };
  const arming: ArrivalOfferArming = {
    mainDish: () => (opts.main === undefined ? null : opts.main),
    createDish: (dish) => {
      made.dishes.push({ name: dish.name, config_overlay: dish.config_overlay });
      return { dish_id: `dish-${made.dishes.length}` };
    },
    createTrigger: async () => {
      await opts.slowTrigger;
      made.triggers++;
      return { trigger_id: `trigger-${made.triggers}`, pattern: 'data.mail_fact.bill.thing.*', filter: { 'record.issuer': 'Acme Power' } };
    },
    rehearsal: {
      read: async () => ({ supported: false, reason: 'Not in this test.' }) as never,
      save: async () => { throw new Error('not saved here'); },
    },
  };
  const deps: ArrivalOffersDeps = {
    db,
    patterns: () => opts.patterns ?? [pattern()],
    audit: {
      get: async (run_id) => {
        const n = Number(run_id.slice('run-'.length));
        return { recipe_id: FORWARD, config_snapshot: { ...email(n), to: [ACCOUNTANT], cc: [], note: '' } };
      },
    },
    recipes: { get: (id) => (id === recipe.recipe_id ? recipe : null), publisherOf: (id) => (id === recipe.recipe_id ? 'recued-core' : null) },
    writes: () => ({
      manifestOf: (slug) => manifests.get(slug),
      ...(opts.ownerAlwaysAsks === true
        ? { ownerOverrideOf: (_ingredient: string, operation: string) => (/send/u.test(operation) ? { approval: 'always' as const } : undefined) }
        : {}),
    }),
    facts: {
      factsForEmail: (ref) => [{ fact_id: `f-${ref.record_id}`, type: 'bill', thing_id: `thing-${ref.record_id}`,
        variables: { issuer: issuerOf(ref.record_id) } }] as never,
      getThing: (thing_id) => ({ variables: { issuer: issuerOf(thing_id.slice('thing-'.length)) } }) as never,
      factRecordsForThing: () => [],
      listFactPage: () => ({ emails: [], more: false }),
    },
    mailRow: (_slug, record_id) => {
      const hot_fields = rows.get(record_id);
      return hot_fields === undefined ? null : { hot_fields };
    },
    knownDomains: () => known,
    arming,
  };
  return { deps, known, rows, made };
};

describe('D-348 slice 2 — what path 1 never offers (§8.5)', () => {
  it('offers the three forwards, and nothing once any of their emails meets a floor, as counted or as it is now', async () => {
    const plain = fixture();
    const [offer] = await createArrivalOffers(plain.deps).list();
    expect(offer).toMatchObject({ recipe_id: FORWARD, key_value: 'Acme Power', settings: [{ key: 'to', value: ACCOUNTANT }] });

    // As the count found it: one of the three failed the sender check when it was counted.
    const counted = pattern();
    const stored = fixture({ patterns: [{ ...counted, handled: counted.handled.map((h, i) => (i === 1 ? { ...h, floor: 'auth_failed' } : h)) }] });
    expect(await createArrivalOffers(stored.deps).list()).toEqual([]);

    // As it is now: the second email's sender check failed since.
    const failed = fixture();
    failed.rows.set('mail:2', { from: 'billing@acme-power.example', sender_check: 'v1:fail' });
    expect(await createArrivalOffers(failed.deps).list()).toEqual([]);

    // A contact the owner added since makes the issuer's domain a lookalike of one they know.
    const lookalike = fixture();
    const offers = createArrivalOffers(lookalike.deps);
    expect(await offers.list()).toHaveLength(1);
    lookalike.known.push({ domain: 'acme-powers.example', first_seen: 0, added_at: 0, kept: true });
    expect(await offers.list()).toEqual([]);
  });

  it('offers nothing when the owner set its send to ask every time, or the recipe cannot take the email from a fact', async () => {
    expect(await createArrivalOffers(fixture({ ownerAlwaysAsks: true }).deps).list()).toEqual([]);
    // The same recipe without the step that reads the fact's email.
    const shipped = foundationRecipe(FORWARD);
    const recipe = { ...shipped, steps: shipped.steps.filter((step) => step.id !== 'email') } as RecipeDefinition;
    expect(await createArrivalOffers(fixture({ recipe }).deps).list()).toEqual([]);
  });

  it('D-348 A10, D-416 — lists a write the email picks among what still asks, and says so', async () => {
    const shipped = foundationRecipe(FORWARD);
    const recipe = { ...shipped, steps: [...(shipped.steps as unknown as Record<string, unknown>[]), {
      id: 'remember', op: 'core.storage.shared.write',
      args: { key: 'forwarded.{{context.event.payload.record.issuer}}', value: 'yes' },
    }] } as unknown as RecipeDefinition;
    const [offer] = await createArrivalOffers(fixture({ recipe }).deps).list();
    expect(offer?.asks.map((ask) => ask.why)).toEqual([ARRIVAL_OFFER_ASK_WHY.outside, ARRIVAL_OFFER_ASK_WHY.email_picks]);
    // The control: the shipped forward's one write is its send, which reaches someone.
    const [plain] = await createArrivalOffers(fixture().deps).list();
    expect(plain?.asks.map((ask) => ask.why)).toEqual([ARRIVAL_OFFER_ASK_WHY.outside]);
  });

  it('offers nothing for a run of another recipe among the three, or a pattern with a handling it cannot name', async () => {
    const other = fixture();
    const get = other.deps.audit.get;
    const deps: ArrivalOffersDeps = { ...other.deps, audit: { get: async (run_id) => (run_id === 'run-3'
      ? { recipe_id: 'save-mail-attachments', config_snapshot: { ...email(3), to: [ACCOUNTANT], cc: [], note: '' } } : get(run_id)) } };
    expect(await createArrivalOffers(deps).list()).toEqual([]);
    const counted = pattern();
    const unnamed = fixture({ patterns: [{ ...counted, handled: counted.handled.map((h, i) => (i === 0 ? { ...h, run_id: undefined } : h)) }] });
    expect(await createArrivalOffers(unnamed.deps).list()).toEqual([]);
  });
});

describe('D-348 slice 2 — arming: which dish', () => {
  it('uses the recipe\'s main dish when it runs with the same settings, else makes one named for what it handles', async () => {
    const same = fixture({ main: { dish_id: 'main', enabled: true, config_overlay: { to: [ACCOUNTANT] } } });
    const offers = createArrivalOffers(same.deps);
    const [offer] = await offers.list();
    await expect(offers.arm(offer!.offer_id, 'r1', ACTOR, check)).resolves.toMatchObject({ dish_id: 'main' });
    expect(same.made.dishes).toEqual([]);

    // The main dish forwards to someone else: a dish of its own, so the main one keeps doing what it did.
    const differs = fixture({ main: { dish_id: 'main', enabled: true, config_overlay: { to: ['boss@firm.example'] } } });
    const second = createArrivalOffers(differs.deps);
    await expect(second.arm((await second.list())[0]!.offer_id, 'r1', ACTOR, check)).resolves.toMatchObject({ dish_id: 'dish-1' });
    expect(differs.made.dishes).toEqual([{ name: 'Bills from Acme Power', config_overlay: { to: [ACCOUNTANT] } }]);

    // The owner switched the main dish off: it stays off, and the trigger gets a dish of its own.
    const off = fixture({ main: { dish_id: 'main', enabled: false, config_overlay: { to: [ACCOUNTANT] } } });
    const third = createArrivalOffers(off.deps);
    await expect(third.arm((await third.list())[0]!.offer_id, 'r1', ACTOR, check)).resolves.toMatchObject({ dish_id: 'dish-1' });

    // No main dish yet: the one made is the recipe's main dish (no name), with the forward's settings.
    const none = fixture();
    const fourth = createArrivalOffers(none.deps);
    await expect(fourth.arm((await fourth.list())[0]!.offer_id, 'r1', ACTOR, check)).resolves.toMatchObject({
      dish_id: 'dish-1', rehearsal: { saved: false },
    });
    expect(none.made.dishes).toEqual([{ name: '', config_overlay: { to: [ACCOUNTANT] } }]);
  });

  it('D-417 — carries Check for viruses first when the three ran with it on, and nothing of it when it was off', async () => {
    const ranWith = (check_viruses: boolean) => {
      const f = fixture();
      const get = f.deps.audit.get;
      const deps = { ...f.deps, audit: { get: async (run_id: string) => {
        const entry = (await get(run_id))!;
        return { ...entry, config_snapshot: { ...(entry.config_snapshot as Record<string, unknown>), check_viruses } };
      } } } as ArrivalOffersDeps;
      return { offers: createArrivalOffers(deps), made: f.made };
    };
    // Off is how it starts, and a run's snapshot carries it: nothing the owner chose.
    const off = ranWith(false);
    const [plain] = await off.offers.list();
    expect(plain!.settings.map((setting) => setting.key)).toEqual(['to']);
    await off.offers.arm(plain!.offer_id, 'r1', ACTOR, check);
    expect(off.made.dishes.map((dish) => dish.config_overlay)).toEqual([{ to: [ACCOUNTANT] }]);

    const on = ranWith(true);
    const [checked] = await on.offers.list();
    expect(checked!.settings.map(({ key, label }) => [key, label])).toEqual([['to', 'Forward to'], ['check_viruses', 'Check for viruses first']]);
    await on.offers.arm(checked!.offer_id, 'r1', ACTOR, check);
    expect(on.made.dishes.map((dish) => dish.config_overlay)).toEqual([{ to: [ACCOUNTANT], check_viruses: true }]);
  });

  it('makes one trigger for two presses at once, and the second gets what the first made', async () => {
    let release!: () => void;
    const slow = fixture({ slowTrigger: new Promise<void>((resolve) => { release = resolve; }) });
    const offers = createArrivalOffers(slow.deps);
    const [offer] = await offers.list();
    const first = offers.arm(offer!.offer_id, 'r1', ACTOR, check);
    const second = offers.arm(offer!.offer_id, 'r2', ACTOR, check);
    release();
    const [a, b] = await Promise.all([first, second]);
    expect(slow.made.triggers).toBe(1);
    expect(b).toMatchObject({ trigger_id: a.trigger_id, dish_id: a.dish_id });
  });

  it('refuses an offer the owner said never to, any later way of handling those emails, and a pattern gone', async () => {
    let patterns = [pattern()];
    const fx = fixture();
    const offers = createArrivalOffers({ ...fx.deps, patterns: () => patterns });
    const [offer] = await offers.list();
    offers.never(offer!.offer_id);
    await expect(offers.arm(offer!.offer_id, 'r1', ACTOR, check)).rejects.toMatchObject({ code: 'conflict' });
    // "Never for this kind" (A5): the same bills handled another way later are not offered either, as a dismissed
    // chain is never suggested again for its key. Another issuer's still are.
    const again = pattern({ strict: 'strict-2' });
    const other = pattern({
      key: arrivalKeyOf({ type: 'bill', variables: { issuer: 'Beta Gas' } })!, strict: 'strict-3',
      handled: [4, 5, 6].map((n) => ({ email: email(n), email_at: n * 1_000, session_id: 's', turn_id: `t${n}`, run_id: `run-${n}` })),
    });
    patterns = [again, other];
    expect(await offers.list()).toEqual([expect.objectContaining({ type: 'bill', key_value: 'Beta Gas' })]);
    await expect(offers.arm(createArrivalOffersIdOf(again), 'r2', ACTOR, check)).rejects.toMatchObject({ code: 'conflict' });
    expect(fx.made.triggers).toBe(0);
    const gone = createArrivalOffers({ ...fixture().deps, patterns: () => [] });
    expect(() => gone.never(offer!.offer_id)).toThrow(/This offer is gone/u);
    expect(() => gone.never('not-an-offer')).toThrow(/Choose an offer/u);
  });
});

describe('D-348 slice 2 — only the owner\'s paired webclient answers an offer', () => {
  const token = { token_id: 'token-1', client_kind: 'webclient', revoked_at: null, metadata: { instance_id: 'webclient' } };
  const paired = { client_token_id: 'token-1', instance_id: 'webclient', client_kind: 'webclient' };

  it('lists, answers and arms for the paired webclient, as its own actor; refuses any other client', async () => {
    const fx = fixture();
    const offers = createArrivalOffers(fx.deps);
    let actor: string | undefined;
    const arm = offers.arm;
    const handlers = makeArrivalOffersHandlers({
      offers: { ...offers, arm: (offer_id, request_id, who, ownerCheck) => { actor = who; return arm(offer_id, request_id, who, ownerCheck); } },
      clientTokens: { get: (id: string) => (id === 'token-1' ? token : null) } as never,
    }).handlers;
    const { offers: listed } = await handlers['automation.arrival_offers.list']({}, paired as never);
    expect(listed).toHaveLength(1);
    await handlers['automation.arrival_offers.arm']({ offer_id: listed[0]!.offer_id, request_id: 'press-1' }, paired as never);
    expect(actor).toBe(ACTOR);

    for (const client of [
      { ...paired, client_kind: 'bridge' },
      { ...paired, client_token_id: 'token-2' },
      { ...paired, instance_id: 'another-browser' },
      { instance_id: 'webclient', client_kind: 'webclient' },
    ]) {
      await expect(handlers['automation.arrival_offers.list']({}, client as never)).rejects.toMatchObject({ code: 'unauthorized' });
    }
    await expect(handlers['automation.arrival_offers.arm']({ offer_id: listed[0]!.offer_id, request_id: 'bad id!' }, paired as never))
      .rejects.toMatchObject({ code: 'bad_request' });
    await expect(handlers['automation.arrival_offers.list']({ extra: 1 } as never, paired as never)).rejects.toMatchObject({ code: 'bad_request' });
    await expect(makeArrivalOffersHandlers(undefined).handlers['automation.arrival_offers.list']({}, paired as never))
      .rejects.toMatchObject({ code: 'not_configured' });
  });
});
