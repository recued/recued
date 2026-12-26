/** D-410 ruling 16, part 5c — A COLLEAGUE'S ANSWER, AND THE RUN IT CONTINUES (spec §3.8).
 *
 *  ⛔⛔ CONTINUED, NOT APPROVED. The answer is recorded, then the held run is continued as a peer's answer continues one
 *  (D-234 `resumePeerHold`): its step re-runs with no approved target, and the gate reads the answer as it reads any
 *  evidence. Never the owner's resumer: that one records an APPROVAL (its time, what it teaches, the grants it mints,
 *  and the target the gate then honours), and a colleague's yes is evidence, not the owner's word. So a yes still meets
 *  the op's own settings: where the op asks every time, the gate asks the owner next.
 *
 *  ⛔ ONCE. The ask is the continuation's journal: claimed first-wins before anything runs, and a process that stops
 *  after its claim leaves the run in doubt rather than running it again (D-234's fence, `claimContinuation`). One that
 *  could not start (the server still starting) is left unclaimed, and the sweep continues it later.
 *
 *  The sweep also ends what nobody answered: an ask past its time expires, and its run continues so the gate refuses
 *  the action, saying so. Who an answer is from is the caller's to prove (5c-2: the reply's own sender authentication);
 *  the store takes it only from one of the people named, never one the action is for, and only the first.
 *
 *  A colleague who wrote back something other than an answer is no silence (the owner, 2026-12-25): the owner is told at
 *  once, in the colleague's words, and the ask waits with no time limit until one of the two decides. */
import type { NotificationMessage } from '@recued/notification';

import type {
  OwnerCheckPersonAnswerOutcome,
  OwnerCheckPersonAsk,
  OwnerCheckPersonAskStore,
} from './storage/owner-check-person-store.js';
import type { PeerHoldResumeOutcome } from './peer-hold-resumer.js';

export interface OwnerCheckPersonAnswersDeps {
  readonly store: Pick<OwnerCheckPersonAskStore, 'answer' | 'expireDue' | 'markContinued' | 'toContinue' | 'toDeliver' | 'get'
    | 'withdraw' | 'noteUnreadReply'>;
  /** Part 5c-2 — email an ask to the colleagues it names who have not had it (`owner-check-person-mail.ts`). The sweep
   *  tries again only asks older than `retryAfterMs`, by when their hold's anchor is durable. Absent: none is emailed. */
  readonly deliver?: (ask_id: string) => Promise<{ readonly sent: number; readonly failed?: string }>;
  /** Part 5c-3 — a test ask holds no run: its answer, its lapse, or its email going at last goes to the check's test
   *  instead (`owner-check-person-tests.ts`). Absent: it is only kept. */
  readonly onTestAsk?: (ask: OwnerCheckPersonAsk) => void;
  /** Continue the run an ask holds, its ask as the journal: `resumePeerHold({ run_id, gated_step_id, exchange_ref:
   *  ask_id }, { …, outbox: store })`. Throws when it could not start, so the sweep tries again. */
  readonly continueHold: (ask: OwnerCheckPersonAsk) => Promise<PeerHoldResumeOutcome>;
  /** D-410 ruling 22, step 3a — told how a hold's ask ended (their answer, their silence, the owner's stop), once, to keep
   *  it as a decision of the chain it held. Never what continues the hold; best effort. */
  readonly decided?: (ask: OwnerCheckPersonAsk) => void;
  /** 2026-12-25 — tell the owner what a colleague wrote back, opening Approvals. Best effort. Absent: only the wait
   *  itself shows it. */
  readonly tellOwner?: (notice: OwnerCheckPersonNotice) => unknown;
  readonly now?: () => number;
  /** How long an answered ask is left to its answer's own continuation before the sweep takes it up. */
  readonly retryAfterMs?: number;
}

/** A notice about a colleague's ask. */
export interface OwnerCheckPersonNotice {
  readonly ask_id: string;
  readonly message: NotificationMessage;
}

/** What a colleague wrote, on one line and bounded, as the owner's notice quotes it. */
const WROTE_BACK_MAX = 300;
const quoted = (text: string): string => {
  const line = text.replace(/\s+/gu, ' ').trim();
  return line === '' ? '' : `“${line.length > WROTE_BACK_MAX ? `${line.slice(0, WROTE_BACK_MAX - 1)}…` : line}”`;
};

/** The owner's notice that a colleague wrote back something other than an answer: their words, what they were asked to
 *  approve (without the op's own name, or the account), and what can happen now. ⛔ It never says they asked something:
 *  "Approved, thanks" is no answer either. */
export const colleagueWroteBackNotice = (
  ask: Pick<OwnerCheckPersonAsk, 'from' | 'details' | 'unread_reply'>,
): NotificationMessage => {
  const rows = ask.details.flatMap((row) => (row.label === 'What' ? [row.value.split(':')[0]!.trim()]
    : row.label === 'Account' ? [] : [`${row.label}: ${row.value}`]));
  const words = quoted(ask.unread_reply?.text ?? '');
  const they = ask.from.length > 1 ? 'one of the people you asked replies' : 'they reply';
  return {
    title: `${ask.unread_reply?.by ?? 'A colleague'} wrote back about an approval`,
    text: `${words !== '' ? words : 'Recued found no words of their own in the reply: read it in your mailbox.'}\n\n`
      + `${rows.length > 0 ? `They were asked to approve: ${rows.join(', ')}. ` : ''}It now waits with no time limit, until `
      + `${they} with just Approve or Do not approve. If they asked you something, answer them yourself. On Approvals you can `
      + 'remind them, or stop waiting.',
  };
};

export interface OwnerCheckPersonAnswerResult {
  readonly outcome: OwnerCheckPersonAnswerOutcome;
  /** What the continuation did, when it ran. */
  readonly continued?: PeerHoldResumeOutcome;
  /** Why it could not start yet: the sweep continues it later. */
  readonly deferred?: string;
}

export interface OwnerCheckPersonAnswers {
  /** A colleague's answer, from an address the caller proved. Recorded, then its run continued. */
  answer(input: { readonly ask_id: string; readonly by: string; readonly answer: 'yes' | 'no' }): Promise<OwnerCheckPersonAnswerResult>;
  /** Expire what nobody answered in time, continue every run an answer or an expiry left waiting, and email again
   *  what could not be emailed. */
  sweep(): Promise<{ readonly expired: number; readonly continued: number; readonly emailed: number }>;
  /** Part 5c-3 — the owner stopped waiting (Approvals' Cancel): the ask is withdrawn and its run continued, so the gate
   *  refuses the action, saying so; one that could not continue yet, the sweep continues. `cancelled: false` when it no
   *  longer waits (answered, lapsed, or stopped already). */
  cancel(ask_id: string): Promise<{ readonly cancelled: boolean; readonly continued?: PeerHoldResumeOutcome; readonly deferred?: string }>;
  /** A reply from an address the caller proved that named no answer (2026-12-05; it had been only logged): kept on the
   *  ask while it is open, for the owner to see in Approvals, and for a test ask in the check's test too. One that holds
   *  an action has no time limit from then on, and the owner is told what they wrote (2026-12-25); an `automatic` reply
   *  (out of office) is only kept. False when nothing was. */
  unread(input: { readonly ask_id: string; readonly by: string; readonly text: string; readonly automatic?: boolean }): boolean;
}

export const createOwnerCheckPersonAnswers = (deps: OwnerCheckPersonAnswersDeps): OwnerCheckPersonAnswers => {
  const now = deps.now ?? Date.now;
  const retryAfterMs = deps.retryAfterMs ?? 60_000;
  const continueOnce = async (ask: OwnerCheckPersonAsk): Promise<Omit<OwnerCheckPersonAnswerResult, 'outcome'>> => {
    // Part 5c-3 — a test ask continues nothing: its answer or lapse is the check's test's to record.
    if (ask.kind === 'test') {
      try { deps.onTestAsk?.(ask); } catch { /* the next sweep records it */ return {}; }
      deps.store.markContinued(ask.ask_id);
      return {};
    }
    try {
      const continued = await deps.continueHold(ask);
      // Continued, or its run had moved on (cancelled, ended, held elsewhere): either way nothing is left to continue.
      deps.store.markContinued(ask.ask_id);
      return { continued };
    } catch (error) {
      return { deferred: error instanceof Error && error.message.length > 0 ? error.message : String(error) };
    }
  };
  // D-410 ruling 22, step 3a — how a hold's ask ended, kept as a decision of its chain; never in the way of continuing it.
  const decided = (ask: OwnerCheckPersonAsk): void => {
    if (ask.kind !== 'hold') return;
    try { deps.decided?.(ask); } catch { /* a history line: the hold continues all the same */ }
  };
  return {
    cancel: async (ask_id) => {
      const ask = deps.store.withdraw(ask_id);
      if (ask === undefined) return { cancelled: false };
      decided(ask);
      return { cancelled: true, ...(await continueOnce(ask)) };
    },
    unread: (input) => {
      const automatic = input.automatic === true;
      if (!deps.store.noteUnreadReply(input.ask_id, { by: input.by, at: now(), text: input.text }, { automatic })) return false;
      const ask = deps.store.get(input.ask_id);
      // A test ask's round is the check's test: it says whose reply could not be read.
      if (ask?.kind === 'test') {
        try { deps.onTestAsk?.(ask); } catch { /* shown when the round next changes */ }
      } else if (ask !== undefined && !automatic && deps.tellOwner !== undefined) {
        const tell = deps.tellOwner;
        void (async () => { await tell({ ask_id: ask.ask_id, message: colleagueWroteBackNotice(ask) }); })()
          .catch(() => { /* Approvals shows it all the same */ });
      }
      return true;
    },
    answer: async (input) => {
      const outcome = deps.store.answer(input);
      if (outcome.kind !== 'answered') return { outcome };
      decided(outcome.ask);
      return { outcome, ...(await continueOnce(outcome.ask)) };
    },
    sweep: async () => {
      const expired = deps.store.expireDue();
      for (const ask of expired) decided(ask);
      let continued = 0;
      const seen = new Set<string>();
      for (const ask of [...expired, ...deps.store.toContinue(now() - retryAfterMs)]) {
        if (seen.has(ask.ask_id)) continue;
        seen.add(ask.ask_id);
        if ((await continueOnce(ask)).continued !== undefined) continued += 1;
      }
      let emailed = 0;
      if (deps.deliver !== undefined) {
        for (const ask of deps.store.toDeliver(now() - retryAfterMs)) {
          try { emailed += (await deps.deliver(ask.ask_id)).sent; } catch { /* kept on the ask by the mailer; next sweep */ }
          // Part 5c-3 — a test ask that went at last no longer says it could not be emailed.
          if (ask.kind === 'test') {
            const latest = deps.store.get(ask.ask_id);
            try { if (latest !== undefined) deps.onTestAsk?.(latest); } catch { /* the next change records it */ }
          }
        }
      }
      return { expired: expired.length, continued, emailed };
    },
  };
};
