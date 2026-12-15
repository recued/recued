/** D-410 ruling 16, part 5c-3 — A COLLEAGUE'S YES, TESTED BEFORE IT VOUCHES (spec §3.8; §3.4, rule 10).
 *
 *  A check of the owner's vouches only once its test stands; until then what it lets through runs on the owner's word.
 *  A data check is tested on an example. A colleague's yes has nothing of the call to vary, since they see the action
 *  whole, so its test is a test ask: the owner sends one to each colleague the check names, and each colleague's reply,
 *  proven theirs exactly as a real reply is (their address, their domain's DMARC, the notification mailbox,
 *  `wire-inbound-email-answer.ts`), proves the path a real ask will take.
 *
 *  D-410 RULING 22, STEP 2 — IT IS THE CHECK'S PRACTICE, AND ITS FIRST APPROVE SETS THE CHECK UP. The owner: "the first
 *  approval should in the setup process, dry-run or sim-play but the approval is real and once user done the first
 *  approval then the setup is completed (changing it will do it again)". Writing a colleague's check, or changing whom it
 *  asks or how long it waits, sends it (`owner-check-rpc.ts`); renaming the check does not, as its test is kept for what
 *  it reads (`ownerCheckDefinitionHash`), never its name. A "Do not approve" is that colleague declining the role: shown
 *  to the owner, never counted as setup. It fails only when none of them approved: each declined, gave no answer in time,
 *  or could not be emailed, saying whose. (It was proven only once EACH of them approved; one approval now proves the
 *  path a real ask takes, and the others' are shown as still to come.) */
import {
  OWNER_CHECK_PERSON_HOURS, operationTermsOf, ownerCheckDefinitionHash, ownerCheckPersonActionRows,
  type IngredientManifest, type OwnerCheck, type OwnerCheckColleagueTrial, type StoredOwnerCheckTest,
} from '@recued/contracts';

import type { OwnerCheckPersonAsk, OwnerCheckPersonAskStore } from './storage/owner-check-person-store.js';
import type { OwnerCheckTestStore } from './storage/owner-check-test-store.js';

export interface OwnerCheckPersonTestsDeps {
  readonly store: Pick<OwnerCheckPersonAskStore, 'startTest' | 'testRound'>;
  readonly tests: Pick<OwnerCheckTestStore, 'keep' | 'get'>;
  /** Email a test ask (`owner-check-person-mail.ts`). Absent: none is sent, and the test cannot pass. */
  readonly deliver?: (ask_id: string) => Promise<{ readonly sent: number; readonly failed?: string }>;
  /** The check's pack, for the words of its op. */
  readonly manifestOf?: (slug: string) => IngredientManifest | null | undefined;
  readonly now?: () => number;
}

export interface OwnerCheckPersonTests {
  /** Send a test ask to each colleague the check names; the test waits for their answers. */
  start(check: OwnerCheck): Promise<StoredOwnerCheckTest>;
  /** A test ask was answered, lapsed, or emailed at last: the check's test, as its round now stands. Only while the
   *  round is still the check's test: one the owner sent again, removed with its check, or that was withdrawn is left. */
  record(ask: OwnerCheckPersonAsk): void;
}

/** A round of test asks, as the check's test keeps it. */
export const personTestOf = (
  round: readonly OwnerCheckPersonAsk[], now: number,
): Omit<StoredOwnerCheckTest, 'withdrawn_at' | 'withdrawn_because'> => {
  const first = round[0];
  if (first === undefined) throw new Error('A round of test asks has none.');
  const colleagues: OwnerCheckColleagueTrial[] = round.map((ask) => ({
    address: ask.from[0] ?? '',
    ...(ask.state === 'yes' ? { answer: 'yes' as const } : ask.state === 'no' ? { answer: 'no' as const } : {}),
    ...(ask.state === 'expired' ? { lapsed: true as const } : {}),
    ...(ask.delivered.length === 0 && ask.delivery_error !== undefined ? { undelivered: ask.delivery_error } : {}),
    ...(ask.state === 'pending' && ask.unread_reply !== undefined
      ? { unread: { at: ask.unread_reply.at, text: ask.unread_reply.text } } : {}),
  }));
  // Ruling 22, step 2 — the first Approve sets it up; it waits while none approved and one has still to answer.
  const proven = round.some((ask) => ask.state === 'yes');
  const failed = !proven && !round.some((ask) => ask.state === 'pending');
  return {
    ingredient_id: first.ingredient_id, operation_id: first.operation_id, check_id: first.check_id,
    definition_hash: first.definition_hash ?? '', proven, at: now,
    result: { proven, tried: [], cannot: [], colleagues, ...(first.test_round !== undefined ? { round: first.test_round } : {}),
      ...(!proven && !failed ? { waits_until: first.expires_at } : {}) },
  };
};

/** The same answers, lapses and emails: nothing for the test to say again (its time stays when it last changed). */
const sameTrial = (a: Pick<StoredOwnerCheckTest, 'proven' | 'result'>, b: Pick<StoredOwnerCheckTest, 'proven' | 'result'>): boolean =>
  a.proven === b.proven && a.result.waits_until === b.result.waits_until
  && JSON.stringify(a.result.colleagues ?? []) === JSON.stringify(b.result.colleagues ?? []);

export const createOwnerCheckPersonTests = (deps: OwnerCheckPersonTestsDeps): OwnerCheckPersonTests => {
  const now = deps.now ?? Date.now;
  const record = (
    ingredient_id: string, operation_id: string, check_id: string, test_round: string | undefined,
  ): StoredOwnerCheckTest | undefined => {
    const current = deps.tests.get(ingredient_id, operation_id, check_id);
    // ⛔ Only while the round is the check's test: a late answer to a round sent again, removed with its check (its test
    // forgotten), or withdrawn would otherwise prove a check nobody tested since.
    if (test_round === undefined || current === undefined || current.withdrawn_at !== undefined
      || current.result.round !== test_round) return undefined;
    const round = deps.store.testRound(ingredient_id, operation_id, check_id, test_round);
    if (round.length === 0) return undefined;
    const next = personTestOf(round, now());
    return sameTrial(current, next) ? current : deps.tests.keep(next);
  };
  return {
    start: async (check) => {
      if (check.source?.kind !== 'person') throw new Error('Only a colleague\'s yes is tested by a test ask.');
      if (check.source.from.length === 0) throw new Error('This check names no colleague to send a test ask to.');
      const manifest = deps.manifestOf?.(check.ingredient_id) ?? undefined;
      const key = Object.entries(manifest?.operations ?? {})
        .find(([, spec]) => (spec as { operation_id?: string }).operation_id === check.operation_id)?.[0];
      const asks = deps.store.startTest({
        ingredient_id: check.ingredient_id, operation_id: check.operation_id, connection_name: '', check_id: check.check_id,
        name: check.name, from: check.source.from, within_hours: check.source.within_hours ?? OWNER_CHECK_PERSON_HOURS,
        // The action in words, as a real ask says it, though no call is made: what it does and in which pack.
        details: ownerCheckPersonActionRows({ terms: key !== undefined ? operationTermsOf(manifest, key) : undefined, args: {},
          pack: manifest?.name ?? check.ingredient_id, operation: check.operation_id, connection: '' }),
        definition_hash: ownerCheckDefinitionHash(check),
      });
      // The round is the check's test from now on, waiting for their answers: an older proof no longer vouches.
      const waiting = deps.tests.keep(personTestOf(asks, now()));
      for (const ask of asks) {
        try { await deps.deliver?.(ask.ask_id); } catch { /* kept on the ask; the sweep sends it again */ }
      }
      return record(check.ingredient_id, check.operation_id, check.check_id, asks[0]!.test_round) ?? waiting;
    },
    record: (ask) => {
      if (ask.kind === 'test') record(ask.ingredient_id, ask.operation_id, ask.check_id, ask.test_round);
    },
  };
};
