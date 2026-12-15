/** Where each call that stopped to wait stands now — for the model's next turn.
 *
 *  ⛔⛔ WITHOUT THIS THE MODEL REPORTS ITS OWN STALE SENTENCE AS THE STATE OF THE
 *  WORLD. A held call ends its turn with "I've queued it, it is waiting for your
 *  approval". The approval lands later, elsewhere, and the run settles through
 *  `createChatRunSettledSink` — whose row is deliberately kept OUT of model recall
 *  (a late result had no PII candidate pass; D-259 Slice 4). So nothing tells the
 *  next turn it settled, and the newest thing the model has said about it is
 *  "queued". Live 2026-10-04: a door unlocked after approval, the owner asked "Is
 *  the kitchen door unlocked now?" and the model answered "Not yet. The request is
 *  still waiting for your approval."
 *
 *  🔑 OUTCOME ONLY, NEVER THE RESULT. The state of a call (waiting, finished, not
 *  run because the owner refused it, failed, stopped part-way) is display metadata
 *  on the call record, not the encrypted result, so the recall decision above
 *  stands: the model learns THAT it happened, and reads the current state with a
 *  tool if it needs WHAT happened.
 *
 *  Rides in `in_flight_context` (the dynamic tail, outside the cacheable prefix,
 *  inside the PII alias scan — recipe names can carry personal text). Absent when
 *  this chat has no call that waited, so such a turn is byte-identical to before. */

import type { ChatToolCallRecord, ExecutionSource } from '@recued/contracts';
import type { ChatToolCallTracker } from './storage/chat-tool-call-store.js';
import { isOwnAppChatSource, isOwnScheduledConversationSource } from './chat-carries-on.js';

/** Bounded: a long chat with many approvals must not grow every turn's tail. */
export const WAITED_CALLS_CONTEXT_MAX = 5;
const LINE_MAX = 512;

/** ⚠ WHY IT NAMES THE BRIEF. Live 2026-10-04 (Qwen, n=1): with a lead saying only
 *  "newer than anything said about them earlier", the model still answered from
 *  the running brief (`context.brief`, whose findings said "awaiting approval" and
 *  whose note says "Work from it") and from its own "queued" reply: two older
 *  sources outvoted one newer line. See the prompt-optimization log, 2026-10-04. */
export const WAITED_CALLS_CONTEXT_LEAD =
  'Calls in this chat that had to wait, and where each stands now. This supersedes what earlier '
  + 'messages and the running brief say about them: a call shown here as went ahead and finished '
  + 'did run, after its wait. Their results are not shown here.';

const stateText = (call: ChatToolCallRecord): string | null => {
  // D-410 ruling 22 — a call that waited for a colleague: their wait, their no or their silence, never the owner's.
  if (call.colleague !== undefined) {
    const check = `"${call.colleague.name}"`;
    if (call.state === 'held') return `still waiting for a colleague's approval (${check})`;
    if (call.state === 'failed' && call.denied === true) {
      return call.colleague.answer === 'withdrawn' ? `did not run, the owner stopped waiting for ${check}`
        : `did not run, the colleague asked for ${check} said no`;
    }
    if (call.state === 'failed' && call.expired === true) return `did not run, no answer came in time for ${check}`;
  }
  switch (call.state) {
    case 'held': return 'still waiting';
    case 'succeeded': return 'went ahead and finished';
    case 'failed': return call.denied === true ? 'did not run, the owner refused it'
      // D-337 slice R — not "failed": it never ran, and no one said no.
      : call.expired === true ? 'did not run, no one answered its approval in time'
      : 'went ahead but failed';
    case 'interrupted': return 'stopped part-way, outcome unknown';
    // Running again after its go-ahead: the in-flight lines already carry it.
    case 'running': return null;
  }
};

export const renderWaitedCallsContext = (
  calls: readonly ChatToolCallRecord[],
): string | undefined => {
  const lines = [...calls]
    .filter((call) => call.held_at !== undefined)
    .sort((a, b) => a.started_at - b.started_at)
    .flatMap((call) => {
      const state = stateText(call);
      if (state === null) return [];
      const line = [
        ...(call.run_id !== undefined ? [`run=${call.run_id}`] : []),
        `recipe=${call.tool_name}`,
        `state=${state}`,
        `asked_at=${call.started_at}`,
        ...(call.state === 'held' ? [] : [`settled_at=${call.updated_at}`]),
      ].join('; ');
      return [line.length <= LINE_MAX ? line : `${line.slice(0, LINE_MAX - 1)}…`];
    });
  if (lines.length === 0) return undefined;
  return [WAITED_CALLS_CONTEXT_LEAD, ...lines].join('\n');
};

/** The conversations that keep a durable call record: the owner's own app chat, and a scheduled
 *  conversation (`chat-orchestrator.ts` writes one for no other source). A scheduled
 *  conversation is "just a normal chat where the user prompt injected on schedule" (the owner,
 *  D-337 ruling 3): its turns were told nothing of its calls that waited until 2026-11-01. */
const ownChatSessionOf = (source: ExecutionSource): string | undefined => {
  if (!isOwnAppChatSource(source) && !isOwnScheduledConversationSource(source)) return undefined;
  const session = (source as { chat_session_id?: unknown }).chat_session_id;
  return typeof session === 'string' && session.length > 0 ? session : undefined;
};

/** The owner's own conversations only — the same boundary as the durable call record itself.
 *
 *  D-337 — not a call this chat has carried on from (`delivered`): its continuation put the call
 *  and its outcome in front of the model, so the model said what became of it after the wait,
 *  and it is in front of it now if that turn is this one. Listing it again only repeats its
 *  state. A continuation that failed delivered nothing, and its call stays listed. */
export const buildWaitedCallsContext = (
  tracker: Pick<ChatToolCallTracker, 'listWaited'> | undefined,
  source: ExecutionSource,
  delivered?: (session_id: string) => ReadonlySet<string>,
): string | undefined => {
  if (tracker === undefined) return undefined;
  const session = ownChatSessionOf(source);
  if (session === undefined) return undefined;
  let skip: ReadonlySet<string> = new Set();
  try {
    skip = delivered?.(session) ?? skip;
  } catch { /* every call stays listed */ }
  // Read past the ones skipped, so the newest calls still listed fill the lines.
  const calls = tracker.listWaited(session,
    skip.size === 0 ? WAITED_CALLS_CONTEXT_MAX : WAITED_CALLS_CONTEXT_MAX * 4)
    .filter((call) => call.run_id === undefined || !skip.has(call.run_id))
    .slice(0, WAITED_CALLS_CONTEXT_MAX);
  return renderWaitedCallsContext(calls);
};

/** The live-work block and this one share the field; either may be absent. */
export const joinInFlightContexts = (
  ...parts: ReadonlyArray<string | undefined>
): string | undefined => {
  const present = parts.filter((part): part is string => part !== undefined && part.length > 0);
  return present.length === 0 ? undefined : present.join('\n');
};
