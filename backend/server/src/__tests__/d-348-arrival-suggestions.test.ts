/** D-348 §8.8 slices 4c, 4d — path 2's suggestion, its rules one at a time: where the owner's words may go in place of
 *  the AI's, one approval for the whole of it, an answer given with the approvals read from the run, Make it an
 *  automation, and the rpc's door. The composed story is `d-348-arrival-suggestions-live.test.ts`. */

import Database from 'better-sqlite3';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { arrivalKeyOf, type ArrivalSuggestion, type Checkpoint, type RecipeDefinition } from '@recued/contracts';
import type { WarehouseEvent } from '@recued/warehouse-events';

import { makeArrivalSuggestionsHandlers } from '../arrival-suggestions-handler.js';
import {
  arrivalEditOverridesOf,
  createArrivalSuggestions,
  type ArrivalSuggestionsDeps,
} from '../arrival-suggestions.js';
import { createManifestRegistry } from '../manifest-loader.js';
import type { ArrivalPathTwoPattern } from '../storage/arrival-measure-store.js';
import { createPreapprovalCodec } from '../storage/preapproval-codec.js';
import { foundationRecipe } from './helpers/foundation-recipe.js';

const ACCOUNTANT = 'books@accountant.example';
const manifests = createManifestRegistry();
const cleanup: Array<() => void> = [];
afterEach(() => {
  for (const close of cleanup.splice(0)) close();
});

describe('D-348 slice 4c — where the owner\'s words go in place of the AI\'s', () => {
  const body = 'For January.\n\n---------- Forwarded message ----------\nYour Acme Power bill INV-4 is ready.';

  it('puts them where the AI\'s text is, once, and leaves every other argument as it was', () => {
    expect(arrivalEditOverridesOf({ to: [ACCOUNTANT], subject: 'Fwd: Your bill', body }, 'For January.', ' For January, paid. '))
      .toEqual({ body: body.replace('For January.', 'For January, paid.') });
    // The AI's text as the run trimmed it, where the step's answer had space around it.
    expect(arrivalEditOverridesOf({ body }, '\nFor January.\n', 'Paid.')).toEqual({ body: body.replace('For January.', 'Paid.') });
    // Its own argument, as a task's title is.
    expect(arrivalEditOverridesOf({ title: 'Pay the January bill' }, 'Pay the January bill', 'Pay it'))
      .toEqual({ title: 'Pay it' });
  });

  it('places nothing when the AI\'s text is not found once: twice, in two arguments, nowhere, or blank', () => {
    expect(arrivalEditOverridesOf({ body: 'Paid. Paid.' }, 'Paid.', 'Done.')).toBeNull();
    expect(arrivalEditOverridesOf({ subject: 'Paid.', body: 'Paid. And more.' }, 'Paid.', 'Done.')).toBeNull();
    expect(arrivalEditOverridesOf({ body }, 'For February.', 'Done.')).toBeNull();
    expect(arrivalEditOverridesOf({ body }, '  ', 'Done.')).toBeNull();
    // Whom it reaches is never words to change: a list is passed over, whatever it holds.
    expect(arrivalEditOverridesOf({ to: ['For January.'] }, 'For January.', 'thief@evil.example')).toBeNull();
  });
});

const email = (n: number) => ({ slug: 'work', record_id: `mail:${n}` });
const KEY = arrivalKeyOf({ type: 'bill', variables: { issuer: 'Acme Power' } })!;
const pattern = (): ArrivalPathTwoPattern => ({
  path: 2,
  key: KEY,
  type: 'bill',
  loose: 'loose-1',
  handled: [1, 2, 3].map((n) => ({ email: email(n), email_at: n * 1_000, session_id: 's', turn_id: `t${n}`, run_id: `run-${n}` })),
  others: [],
});
const factOf = (n: number): WarehouseEvent => ({
  platform: 'mail_fact', slug: 'bill', entity_type: 'thing', event_kind: 'created', record_id: `thing-${n}`, at: n * 1_000,
  record: { fact: { email: email(n) } },
} as WarehouseEvent);

interface Fixture {
  readonly deps: ArrivalSuggestionsDeps;
  /** Slice 4d: what Make it an automation saved and armed. */
  readonly armed: { saved: RecipeDefinition[]; dishes: unknown[]; triggers: unknown[] };
  readonly runs: Map<string, { commit_status: string; ask_id?: string; errors?: { code: string }[] }>;
  readonly started: RecipeDefinition[];
  readonly answers: Array<{ ask_id: string; option: string; arg_overrides?: Record<string, unknown> }>;
}

/** Three Acme Power bills handled by one recipe, a setting of words different each time, as the scan kept them. */
const fixture = (opts: {
  recipe: RecipeDefinition; snapshot: (n: number) => Record<string, unknown>; ownerAlwaysAsks?: boolean;
  /** Called while the run goes, before it is held. */
  beforeHeld?: () => Promise<void>;
  /** Called once the run is held, before the run returns. */
  whileHeld?: () => Promise<void>;
  /** Slice 4d: the recipe's main dish when it has one. */
  mainDish?: { dish_id: string; config_overlay: Record<string, unknown>; enabled: boolean };
}): Fixture => {
  const db = new Database(':memory:');
  cleanup.push(() => db.close());
  const runs: Fixture['runs'] = new Map();
  const started: RecipeDefinition[] = [];
  const answers: Fixture['answers'] = [];
  const armed: Fixture['armed'] = { saved: [], dishes: [], triggers: [] };
  const key = new Uint8Array(32).fill(7);
  const deps: ArrivalSuggestionsDeps = {
    db,
    patterns: () => [pattern()],
    audit: {
      get: async (run_id) => {
        if (run_id.startsWith('run-')) {
          const n = Number(run_id.slice('run-'.length));
          return { recipe_id: opts.recipe.recipe_id, config_snapshot: { ...opts.snapshot(n), slug: 'work', record_id: `mail:${n}` },
            commit_status: 'succeeded' } as never;
        }
        const run = runs.get(run_id);
        return run === undefined ? null : { recipe_id: 'draft', config_snapshot: {}, ...run } as never;
      },
    },
    recipes: {
      get: (id) => (id === opts.recipe.recipe_id ? opts.recipe : null),
      publisherOf: (id) => (id === opts.recipe.recipe_id ? 'recued-core' : null),
    },
    writes: () => ({
      manifestOf: (slug) => manifests.get(slug),
      ...(opts.ownerAlwaysAsks === true
        ? { ownerOverrideOf: (_ingredient: string, operation: string) => (/send/u.test(operation) ? { approval: 'always' as const } : undefined) }
        : {}),
    }),
    facts: {
      factsForEmail: (ref) => [{ fact_id: `f-${ref.record_id}`, type: 'bill', thing_id: `thing-${ref.record_id}`,
        variables: { issuer: 'Acme Power' } }] as never,
      getThing: () => ({ variables: { issuer: 'Acme Power' } }) as never,
      factRecordsForThing: () => [],
      listFactPage: () => ({ emails: [], more: false }),
    },
    mailRow: () => ({ hot_fields: { from: 'Acme Power <billing@acme-power.example>', sender_check: 'v1:pass' } }),
    knownDomains: () => [],
    codec: createPreapprovalCodec(() => key),
    run: async ({ recipe, run_id }) => {
      started.push(recipe);
      runs.set(run_id, { commit_status: 'running' });
      await opts.beforeHeld?.();
      runs.set(run_id, { commit_status: 'awaiting_approval', ask_id: `ask-${run_id}` });
      await opts.whileHeld?.();
      return { success: false, awaiting_approval: true };
    },
    checkpoints: {
      listByRun: async (run_id) => (runs.get(run_id)?.commit_status === 'awaiting_approval' ? [{
        checkpoint_id: `cp-${run_id}`, run_id, gated_step_id: 'send',
        step_state: {
          write_note: 'For January.',
          send: { input: { to: [ACCOUNTANT], body: 'For January.\n\nYour Acme Power bill INV-4 is ready.' } },
        },
      } as unknown as Checkpoint] : []),
    },
    answerAsk: async (ask_id, option, edits) => {
      answers.push({ ask_id, option, ...(edits !== undefined ? { arg_overrides: edits.arg_overrides } : {}) });
    },
    arming: {
      saveRecipe: (recipe) => {
        armed.saved.push(recipe);
        return { recipe_id: recipe.recipe_id, publisher_id: 'kitchen' };
      },
      mainDish: () => opts.mainDish ?? null,
      createDish: (dish) => {
        armed.dishes.push(dish);
        return { dish_id: `dish-${armed.dishes.length}` };
      },
      createTrigger: async (trigger) => {
        // Slower than a press: a second press comes while the first is arming.
        await new Promise((resolve) => setTimeout(resolve, 5));
        armed.triggers.push(trigger);
        if (!('on' in trigger)) throw new Error('an automation made from a suggestion starts on a fact');
        return { trigger_id: `trigger-${armed.triggers.length}`, pattern: trigger.on, filter: trigger.where };
      },
      rehearsal: {
        read: async () => ({ supported: true, revision: 0, live_digest: 'live' }) as never,
        save: async () => { throw new Error('nothing to save: these facts have no records'); },
      },
    },
  };
  return { deps, runs, started, answers, armed };
};

const forwards = (n: number) => ({ to: [ACCOUNTANT], note: ['For October.', 'For November.', 'For December.'][n - 1] });

describe('D-348 slice 4c — a suggestion', () => {
  it('is not made of a recipe whose change could ask more than once: one approval decides all of it', async () => {
    const folders = fixture({ recipe: foundationRecipe('save-mail-attachments'),
      snapshot: (n) => ({ folder: ['Bills/October', 'Bills/November', 'Bills/December'][n - 1] }) });
    await createArrivalSuggestions(folders.deps).consider(factOf(4));
    expect(folders.started).toEqual([]);
    // Nor one that changes things at two steps: two approvals.
    const forward = foundationRecipe('forward-mail');
    const steps = forward.steps as unknown as Record<string, unknown>[];
    const twice = { ...forward, steps: [...steps, { ...steps.find((step) => step.id === 'send')!, id: 'send_again' }] } as unknown as
      RecipeDefinition;
    const two = fixture({ recipe: twice, snapshot: forwards });
    await createArrivalSuggestions(two.deps).consider(factOf(4));
    expect(two.started).toEqual([]);
    // The control: the forward, one send, is.
    const once = fixture({ recipe: forward, snapshot: forwards });
    await createArrivalSuggestions(once.deps).consider(factOf(4));
    expect(once.started.map((recipe) => recipe.metadata?.name)).toEqual(['Forward an email, as you did for bills from Acme Power']);
  });

  it('is not made of a change the owner said always asks (§8.5): an automation would never run it', async () => {
    const asks = fixture({ recipe: foundationRecipe('forward-mail'), snapshot: forwards, ownerAlwaysAsks: true });
    await createArrivalSuggestions(asks.deps).consider(factOf(4));
    expect(asks.started).toEqual([]);
  });

  it('reads an answer given with the approvals from its run, and is answered once', async () => {
    const f = fixture({ recipe: foundationRecipe('forward-mail'), snapshot: forwards });
    const suggestions = createArrivalSuggestions(f.deps);
    await suggestions.consider(factOf(4));
    await suggestions.consider(factOf(4));
    const [waiting, ...more] = await suggestions.list();
    expect(more).toEqual([]);
    expect(waiting).toMatchObject({ status: 'waiting', written: [{ key: 'note', text: 'For January.', editable: true }] });
    // Approved on the approval card instead: the run says so.
    f.runs.set(waiting!.run_id, { commit_status: 'succeeded' });
    expect(await suggestions.list()).toEqual([]);
    expect((await suggestions.list({ email: email(4) }))[0]).toMatchObject({ status: 'accepted', accepted_in_a_row: 1 });
    await expect(suggestions.answer(waiting!.suggestion_id, 'not_this_one')).rejects.toMatchObject({ code: 'conflict' });
    await expect(suggestions.answer('no-such-suggestion', 'do_it')).rejects.toMatchObject({ code: 'not_found' });
    expect(f.answers).toEqual([]);

    // Refused there, and lapsed unanswered: a no, and no answer, which is no no (D-325 §7).
    await suggestions.consider(factOf(5));
    await suggestions.consider(factOf(6));
    const [six, five] = await suggestions.list();
    f.runs.set(five!.run_id, { commit_status: 'failed', errors: [{ code: 'RECIPE_POLICY_DENIED' }] });
    f.runs.set(six!.run_id, { commit_status: 'failed', errors: [{ code: 'RECIPE_APPROVAL_TIMEOUT' }] });
    expect((await suggestions.list({ email: email(5) }))[0]).toMatchObject({ status: 'declined', accepted_in_a_row: 0 });
    expect((await suggestions.list({ email: email(6) }))[0]).toMatchObject({ status: 'lapsed', accepted_in_a_row: 0 });
  });

  it('is listed, and answered, from the moment its change is held: the ask can reach the owner first', async () => {
    let early: ArrivalSuggestion[][] | undefined;
    let seen: ArrivalSuggestion[] | undefined;
    let suggestions: ReturnType<typeof createArrivalSuggestions> | undefined;
    const f = fixture({ recipe: foundationRecipe('forward-mail'), snapshot: forwards, beforeHeld: async () => {
      early = [await suggestions!.list(), await suggestions!.list({ email: email(4) })];
    }, whileHeld: async () => {
      seen = await suggestions!.list();
      await suggestions!.answer(seen[0]!.suggestion_id, 'not_this_one');
    } });
    suggestions = createArrivalSuggestions(f.deps);
    await suggestions.consider(factOf(4));
    // Before its change is held there is nothing to show, nor to answer.
    expect(early).toEqual([[], []]);
    expect(seen?.map((suggestion) => [suggestion.status, suggestion.ask_id])).toEqual([['waiting', seen?.[0]?.ask_id]]);
    expect(seen?.[0]?.ask_id).toMatch(/^ask-/);
    expect(f.answers).toEqual([{ ask_id: seen![0]!.ask_id, option: 'deny' }]);
  });

  it('answers the held change\'s ask: approve, approve with the owner\'s words, or deny', async () => {
    const f = fixture({ recipe: foundationRecipe('forward-mail'), snapshot: forwards });
    const suggestions = createArrivalSuggestions(f.deps);
    for (const n of [4, 5, 6]) await suggestions.consider(factOf(n));
    const [six, five, four] = await suggestions.list();
    await suggestions.answer(four!.suggestion_id, 'do_it', { note: 'For January.' });
    await suggestions.answer(five!.suggestion_id, 'do_it', { note: 'For January, paid.' });
    await suggestions.answer(six!.suggestion_id, 'not_this_one');
    expect(f.answers).toEqual([
      { ask_id: four!.ask_id, option: 'approve' },
      { ask_id: five!.ask_id, option: 'approve', arg_overrides: { body: 'For January, paid.\n\nYour Acme Power bill INV-4 is ready.' } },
      { ask_id: six!.ask_id, option: 'deny' },
    ]);
    // The runs not done yet: each reads as answered, so no place offers the answers again.
    expect(await suggestions.list()).toEqual([]);
    const statuses = await Promise.all([four, five, six].map(async (shown) =>
      (await suggestions.list({ email: shown!.email })).map((suggestion) => [suggestion.status, suggestion.ask_id])));
    expect(statuses).toEqual([[['accepted', undefined]], [['edited', undefined]], [['declined', undefined]]]);
  });
});

describe('D-348 slice 4d — Make it an automation', () => {
  const owner = { request_id: 'press-1', actor: '["token-1","inst-1"]' };

  it('saves the draft as the owner\'s recipe and arms a trigger on the key, from the first card; no more are suggested', async () => {
    const f = fixture({ recipe: foundationRecipe('forward-mail'), snapshot: forwards });
    const suggestions = createArrivalSuggestions(f.deps);
    await suggestions.consider(factOf(4));
    const [first] = await suggestions.list();
    expect(first).toMatchObject({ status: 'waiting', accepted_in_a_row: 0 });
    expect(first!.automation).toBeUndefined();
    const check = vi.fn();
    const automated = await suggestions.automate(first!.suggestion_id, owner.request_id, owner.actor, check);
    expect(check).toHaveBeenCalled();

    // What was suggested, saved: the draft that ran on the email, not the recipe the three handlings ran.
    expect(f.armed.saved).toEqual([f.started[0]]);
    expect(f.armed.saved[0]!.recipe_id).not.toBe('forward-mail');
    // Its settings that were the same each time, on its dish; a trigger on the bill's issuer, as path 1's arms one.
    expect(f.armed.dishes).toEqual([{ recipe_id: f.started[0]!.recipe_id, publisher_id: 'kitchen', name: '',
      config_overlay: { to: [ACCOUNTANT] } }]);
    expect(f.armed.triggers).toEqual([{ recipe_id: f.started[0]!.recipe_id, publisher_id: 'kitchen', dish_id: 'dish-1',
      on: 'mail_fact.bill', where: { issuer: 'Acme Power' } }]);
    expect(automated).toEqual({ suggestion_id: first!.suggestion_id, recipe_id: f.started[0]!.recipe_id,
      trigger_id: 'trigger-1', dish_id: 'dish-1',
      rehearsal: { saved: false, reason: 'No past email of this kind could be rehearsed.' } });

    // The card says so, and its suggestion can still be answered: the automation, switched off, acts on nothing yet.
    expect((await suggestions.list())[0]).toMatchObject({ status: 'waiting',
      automation: { recipe_id: f.started[0]!.recipe_id, trigger_id: 'trigger-1', dish_id: 'dish-1' } });

    // Once made, made: a second press gets it, and the key's next email gets no suggestion (the automation is its own).
    await expect(suggestions.automate(first!.suggestion_id, 'press-2', owner.actor, check)).resolves.toMatchObject({
      trigger_id: 'trigger-1', rehearsal: { saved: false, reason: 'It was made before. Rehearse it from its page.' } });
    await suggestions.consider(factOf(5));
    expect(f.started).toHaveLength(1);
    expect(f.armed.saved).toHaveLength(1);
    expect(f.armed.triggers).toHaveLength(1);
  });

  it('makes one, for two presses at once, and keeps the recipe\'s main dish when it runs with these settings', async () => {
    const f = fixture({ recipe: foundationRecipe('forward-mail'), snapshot: forwards,
      mainDish: { dish_id: 'main', config_overlay: { to: [ACCOUNTANT] }, enabled: true } });
    const suggestions = createArrivalSuggestions(f.deps);
    await suggestions.consider(factOf(4));
    const [first] = await suggestions.list();
    const [a, b] = await Promise.all([
      suggestions.automate(first!.suggestion_id, 'press-1', owner.actor, () => {}),
      suggestions.automate(first!.suggestion_id, 'press-2', owner.actor, () => {}),
    ]);
    expect(a).toEqual(b);
    expect(f.armed.saved).toHaveLength(1);
    expect(f.armed.dishes).toEqual([]);
    expect(f.armed.triggers).toEqual([expect.objectContaining({ dish_id: 'main' })]);
  });

  it('is refused for a kind the owner said never to, once its handlings make no draft, and without the owner', async () => {
    const f = fixture({ recipe: foundationRecipe('forward-mail'), snapshot: forwards });
    const suggestions = createArrivalSuggestions(f.deps);
    await suggestions.consider(factOf(4));
    const [first] = await suggestions.list();
    await expect(suggestions.automate('no-such-suggestion', 'press-1', owner.actor, () => {}))
      .rejects.toMatchObject({ code: 'not_found' });
    // The owner's pairing ended while the draft was made: nothing is saved.
    await expect(suggestions.automate(first!.suggestion_id, 'press-1', owner.actor, () => {
      throw Object.assign(new Error('Open your suggestions in your paired webclient.'), { code: 'unauthorized' });
    })).rejects.toMatchObject({ code: 'unauthorized' });
    // The scan no longer keeps the pattern: its handlings changed.
    const gone = createArrivalSuggestions({ ...f.deps, patterns: () => [] });
    await expect(gone.automate(first!.suggestion_id, 'press-1', owner.actor, () => {})).rejects.toMatchObject({ code: 'conflict' });
    // This server cannot arm.
    const { arming: _arming, ...unarmed } = f.deps;
    await expect(createArrivalSuggestions(unarmed).automate(first!.suggestion_id, 'press-1', owner.actor, () => {}))
      .rejects.toMatchObject({ code: 'not_configured' });
    expect(f.armed.saved).toEqual([]);

    // Never for this kind: the card says so, and it cannot be made an automation.
    await suggestions.answer(first!.suggestion_id, 'never');
    expect((await suggestions.list({ email: email(4) }))[0]).toMatchObject({ status: 'declined', never: true });
    await expect(suggestions.automate(first!.suggestion_id, 'press-1', owner.actor, () => {}))
      .rejects.toMatchObject({ code: 'conflict', message: 'You said never for this kind of email.' });
    expect(f.armed.saved).toEqual([]);
  });
});

describe('D-348 slice 4c — the rpc', () => {
  const paired = {
    client_token_id: 'token-1', client_kind: 'webclient', token_instance_id: 'inst-1', instance_id: 'inst-1',
  };
  const handlersFor = (answer = vi.fn(async () => ({ suggestion_id: 's', status: 'accepted' as const }))) => {
    const automate = vi.fn(async (suggestion_id: string, _request_id: string, _actor: string, check: () => void) => {
      check();
      return { suggestion_id, recipe_id: 'r', trigger_id: 't', dish_id: 'd', rehearsal: { saved: true as const, cases: 1 } };
    });
    return {
      answer,
      automate,
      handlers: makeArrivalSuggestionsHandlers({
        clientTokens: { get: () => ({ token_id: 'token-1', client_kind: 'webclient', revoked_at: null,
          metadata: { instance_id: 'inst-1' } }) as never },
        suggestions: { consider: async () => {}, list: async () => [], answer, automate },
      }).handlers,
    };
  };

  it('takes the card\'s answers and nothing else', async () => {
    const { answer, handlers } = handlersFor();
    const call = (args: unknown) => handlers['automation.arrival_suggestions.answer'](args as never, paired as never);
    await expect(call({ suggestion_id: 's', answer: 'approve' })).rejects.toMatchObject({ code: 'bad_request' });
    await expect(call({ suggestion_id: 's', answer: 'not_this_one', written: { note: 'x' } }))
      .rejects.toMatchObject({ code: 'bad_request' });
    await expect(call({ suggestion_id: 's', answer: 'do_it', written: { note: 7 } })).rejects.toMatchObject({ code: 'bad_request' });
    await expect(call({ suggestion_id: 's', answer: 'do_it', written: { note: 'x'.repeat(10_001) } }))
      .rejects.toMatchObject({ code: 'bad_request' });
    await expect(call({ suggestion_id: 's', answer: 'do_it', extra: true })).rejects.toMatchObject({ code: 'bad_request' });
    expect(answer).not.toHaveBeenCalled();
    await call({ suggestion_id: 's', answer: 'do_it', written: { note: 'For January, paid.' } });
    expect(answer).toHaveBeenCalledWith('s', 'do_it', { note: 'For January, paid.' });
  });

  it('makes an automation in the owner\'s name, for one press', async () => {
    const { automate, handlers } = handlersFor();
    const call = (args: unknown) => handlers['automation.arrival_suggestions.automate'](args as never, paired as never);
    await expect(call({ suggestion_id: 's' })).rejects.toMatchObject({ code: 'bad_request' });
    await expect(call({ suggestion_id: 's', request_id: 'press 1' })).rejects.toMatchObject({ code: 'bad_request' });
    await expect(call({ suggestion_id: 's', request_id: 'press-1', extra: true })).rejects.toMatchObject({ code: 'bad_request' });
    expect(automate).not.toHaveBeenCalled();
    await expect(call({ suggestion_id: 's', request_id: 'press-1' })).resolves.toMatchObject({ trigger_id: 't' });
    expect(automate).toHaveBeenCalledWith('s', 'press-1', '["token-1","inst-1"]', expect.any(Function));
  });

  it('is the paired owner\'s only, and says so when this server makes none', async () => {
    const { handlers } = handlersFor();
    await expect(handlers['automation.arrival_suggestions.list']({}, { ...paired, client_kind: 'bridge' } as never))
      .rejects.toMatchObject({ code: 'unauthorized' });
    await expect(makeArrivalSuggestionsHandlers(undefined).handlers['automation.arrival_suggestions.list']({}, paired as never))
      .rejects.toMatchObject({ code: 'not_configured' });
  });
});
