/**
 * D-315 §4.3 — one model call through the chat's privacy layer, outside a chat
 * turn. The owner's standard for background AI is the chat's (ruling 30, and
 * D-316): *"the same full alias like passing a mail to chat"*.
 *
 * It is the chat's own seam, as the llm_gateway uses it for a stateless call
 * (`createPiiEgressPlanForSession` + `wrapExecuteAiCallForPii`):
 *   - the whole packet is aliased as a turn's is — a tool result against the
 *     whole warehouse's contacts, a record's tagged fields, the owner's prose;
 *   - on a ledger of its own, never a chat session's, so one call is one
 *     numbering and nothing crosses into a conversation;
 *   - the answer is mapped back before the caller sees it.
 *
 * D-410 slice 4a — `createSessionPrivateAiCall`: the same call on a COPY of one
 * chat session's ledger, for a pass over text that session's model wrote. That
 * text comes back with the real values restored (D-167), and a fresh ledger
 * knows only what this call's own packet tags: a value the session's model was
 * shown as an alias (a record a lookup returned) would go out raw. On the copy,
 * the ledger scan finds it and it goes out as that alias again — the forward
 * mirror the chat applies to its own restored args (`aliasArgsForEgress`).
 * A copy, never the live ledger: nothing the call allocates enters the
 * conversation, as with recipe drafting (`execution-case-draft-egress.ts`).
 *
 * ⛔ Whatever fails before the model is called is the privacy layer's, and is
 * raised as `ChatPiiPrivacyError`: no call was made, and the caller must be
 * able to say so rather than blame the model.
 */

import { randomUUID } from 'node:crypto';

import { piiEgress } from '@recued/gateway';

import {
  ChatPiiPrivacyError,
  createPiiEgressPlanForSession,
  wrapExecuteAiCallForPii,
} from './chat-pii-egress.js';
import type { ExecuteChatAiCall } from './chat-orchestrator.js';
import type { RecallResolver } from './chat-recall-index.js';

export interface PrivateAiCallDeps {
  /** The model call itself (`executeLLM` with the server's config). */
  readonly execute: ExecuteChatAiCall;
  /** The live `MetaField.privacy` resolver the chat turn uses. */
  readonly resolver: piiEgress.FieldPrivacyResolver;
  /** The whole-warehouse contact index a tool result is aliased against. */
  readonly getContactKnownValueIndex?: () => RecallResolver | undefined;
  /** D-410 slice 4a — the ledger the call starts from, copied when it runs
   *  (`stageLedgerForRequest`) and never written back. Absent: an empty one. */
  readonly seedLedger?: SessionLedger;
}

type SessionLedger = ReturnType<piiEgress.SessionLedgerStore['getOrCreate']>;

/** A store holding one ledger, whatever the session id asked for. */
const storeOf = (ledger: SessionLedger): piiEgress.SessionLedgerStore => ({
  getOrCreate: () => ledger,
  get: () => ledger,
  drop: () => undefined,
  size: () => 1,
});

export const createPrivateAiCall = (deps: PrivateAiCallDeps): ExecuteChatAiCall =>
  async (manifest, input, opts) => {
    const plan = createPiiEgressPlanForSession(
      {
        ledgerStore: deps.seedLedger !== undefined
          ? storeOf(piiEgress.stageLedgerForRequest(deps.seedLedger))
          : piiEgress.createSessionLedgerStore(),
        resolver: deps.resolver,
        ...(deps.getContactKnownValueIndex !== undefined
          ? { getContactKnownValueIndex: deps.getContactKnownValueIndex }
          : {}),
      },
      `private-ai:${randomUUID()}`,
      'chat',
    );
    let called = false;
    const real: ExecuteChatAiCall = (m, i, o) => {
      opts?.before_provider_call?.();
      called = true;
      return deps.execute(m, i, o);
    };
    try {
      return await wrapExecuteAiCallForPii(real, plan)(manifest, input, opts);
    } catch (error) {
      if (!called && !(error instanceof ChatPiiPrivacyError)) {
        throw new ChatPiiPrivacyError(error instanceof Error ? error.message : String(error));
      }
      throw error;
    }
  };

/** D-410 slice 4a — a private call on a copy of one chat session's ledger (see
 *  the header). Undefined when the session has no ledger in this process: then
 *  nothing says which of the text's values its model was shown as aliases, and
 *  the caller makes no call. */
export const createSessionPrivateAiCall = (
  deps: Omit<PrivateAiCallDeps, 'seedLedger'> & {
    /** The chat's live session ledgers: read, never written. */
    readonly sessionLedgers: Pick<piiEgress.SessionLedgerStore, 'get'>;
  },
) => (session_id: string): ExecuteChatAiCall | undefined => {
  const live = deps.sessionLedgers.get(session_id);
  if (live === undefined) return undefined;
  return createPrivateAiCall({
    execute: deps.execute,
    resolver: deps.resolver,
    ...(deps.getContactKnownValueIndex !== undefined
      ? { getContactKnownValueIndex: deps.getContactKnownValueIndex }
      : {}),
    seedLedger: live,
  });
};
