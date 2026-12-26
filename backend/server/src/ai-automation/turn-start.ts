/** D-410 slice 3 — the case's turn, queued in its Chat as a turn of the chat's own queue, under the source the host
 *  filled from the dish (§15.1). Not `chat.send`: that path is the owner's, and runs as `user_self`. The case's email
 *  is attached as the turn's mail reference (read for it before its first round, and shown in the Chat with the
 *  turn's own row); the message is Recued's own; the model is the one the dish chose, pinned. */
import type { ChatModelSourceId } from '@recued/contracts';
import type { ChatRpcDeps } from '../chat-handler.js';
import type { AiAutomationTurnSource } from '@recued/contracts';
import { aiAutomationModelPref } from './ai-automation-service.js';

/** D-410 slice 12g, its second part, its third step — a comment's case's turn (ruling 35): no email is attached, since
 *  its case has none; it reads its thread with `case.comment`. Queued in the case's own Chat, under the source the host
 *  filled, on the dish's model. `ended` settles once that turn is over, however it ended. */
export const startAiAutomationCommentTurn = async (
  chat: ChatRpcDeps,
  args: {
    readonly session_id: string;
    readonly title: string;
    readonly message: string;
    readonly source: AiAutomationTurnSource;
    readonly model_source_id: ChatModelSourceId;
  },
  now: () => number = Date.now,
): Promise<{ turn_id: string; ended: Promise<void> }> => {
  if (!chat.store.getSession(args.session_id)) chat.store.createSession({ id: args.session_id, title: args.title, now: now() });
  return new Promise<{ turn_id: string; ended: Promise<void> }>((resolve, reject) => {
    let accepted = false;
    let over: () => void = () => undefined;
    const ended = new Promise<void>((done) => { over = done; });
    chat.orchestrator.runTurn({
      session_id: args.session_id,
      message: args.message,
      picker_state: { current: 'self' },
      mail_refs: [],
      automation_source: args.source,
      model_pref: aiAutomationModelPref(args.model_source_id),
      on_accepted: (ack) => { accepted = true; resolve({ turn_id: ack.turn_id, ended }); },
    }).then((full) => {
      if (!accepted) resolve({ turn_id: full.turn_id, ended });
    }).catch((error: unknown) => {
      if (!accepted) reject(error instanceof Error ? error : new Error(String(error)));
      else console.error('[ai-automation] comment case turn failed after it was accepted', error instanceof Error ? error.name : '');
    }).finally(() => { over(); });
  });
};

export const startAiAutomationTurn = async (
  chat: ChatRpcDeps,
  args: {
    readonly session_id: string;
    readonly title: string;
    readonly message: string;
    readonly mail_ref: { readonly slug: string; readonly record_id: string };
    readonly source: AiAutomationTurnSource;
    readonly hiring_call?: import('./hiring.js').HiringCall;
    readonly model_source_id: ChatModelSourceId;
    /** D-410 slice 10 — the sender's earlier emails the turn answers too, attached after its own: the reply answers the
     *  first attached. One no longer in its mailbox is left out. */
    readonly earlier?: ReadonlyArray<{ readonly slug: string; readonly record_id: string }>;
  },
  now: () => number = Date.now,
): Promise<{ turn_id: string }> => {
  const attached = chat.pickedMail?.({ slug: args.mail_ref.slug, record_id: args.mail_ref.record_id }) ?? null;
  if (attached === null) throw new Error('The case\'s email is no longer in its mailbox.');
  const earlier = (args.earlier ?? []).flatMap((ref) => {
    const one = chat.pickedMail?.({ slug: ref.slug, record_id: ref.record_id }) ?? null;
    return one === null ? [] : [one];
  });
  if (!chat.store.getSession(args.session_id)) chat.store.createSession({ id: args.session_id, title: args.title, now: now() });
  return new Promise<{ turn_id: string }>((resolve, reject) => {
    let accepted = false;
    chat.orchestrator.runTurn({
      session_id: args.session_id,
      message: args.message,
      picker_state: { current: 'self' },
      mail_refs: [attached, ...earlier],
      automation_source: args.source,
      model_pref: aiAutomationModelPref(args.model_source_id),
      // A hiring turn has just one call. Wait for the gate, so failure can surface
      // the email to the owner instead of disappearing behind a queue acknowledgement.
      ...(args.hiring_call !== undefined ? {
        hiring_procedure: args.hiring_call,
      } : { on_accepted: (ack) => { accepted = true; resolve({ turn_id: ack.turn_id }); } }),
    }).then((full) => {
      if (args.hiring_call !== undefined && chat.orchestrator.turnQueue?.completed(full.turn_id) === false) {
        throw new Error('The hiring procedure needs the owner.');
      }
      if (!accepted) resolve({ turn_id: full.turn_id });
    }).catch((error: unknown) => {
      if (!accepted) reject(error instanceof Error ? error : new Error(String(error)));
      else console.error('[ai-automation] case turn failed after it was accepted', error instanceof Error ? error.name : '');
    });
  });
};
