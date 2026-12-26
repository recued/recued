/** D-410 slice 10, part 2 — what a call held for its time (Notify first) is to its automation's items, on this server:
 *  read from its checkpoint, let go as nobody's approval, made to ask with its own ask, or stopped as the owner's no.
 *
 *  Its ask instead is the one any raw hold raises again after a restart (`raisePreflightAsk` over `rawHoldAskContext`,
 *  as the boot sweep raises it): its receipt then points at it, so it no longer goes on its own (`goUnstopped`); an ask
 *  already raised for it and not yet linked is linked, never raised twice. Its Stop is the owner's Deny, through the
 *  release a hold with no ask takes (`createNoAskRelease`), with the DECORATED resumer every answer takes. */
import { isGatedActionTerminal, type Checkpoint } from '@recued/contracts';
import {
  buildPreflightAsk, preflightAskHoldsCheckpoint, raisePreflightAsk, type PreflightNotifier, type PreflightResumer,
} from '@recued/gateway';
import type { NotificationBlock, NotificationMessage } from '@recued/notification';
import type { CheckpointStore } from '@recued/storage';
import type { GatedActionStore } from '../gated-action-store.js';
import { rawHoldAskContext } from '../preflight-boot-sweep.js';
import type { ServerPreflightResumer } from '../preflight-resumer.js';
import { createNoAskRelease } from '../reception-inbox-no-ask-release.js';
import { notifyFirstWaitWords, notifyFirstWhenLine, type AiAutomationNotifyHolds } from './notify-first.js';

export interface AiAutomationNotifyHoldsDeps {
  /** The undecorated resumer's go of a hold nobody stopped. */
  readonly goUnstopped: ServerPreflightResumer['goUnstopped'];
  /** The DECORATED resumer, the one every answer takes: a Stop is the owner's Deny. */
  readonly resumer: PreflightResumer;
  readonly checkpointStore: Pick<CheckpointStore, 'get' | 'delete'>;
  readonly gatedActionStore: Pick<GatedActionStore, 'getByCheckpoint' | 'linkApproval'>;
  readonly block: PreflightNotifier & Pick<NotificationBlock, 'listUnresolvedAsks'>;
}

/** The row of an ask that says what its Deny does (`aiAutomationAskRows`), and what a notice calls it: nothing there is
 *  denied, and its Stop is the owner's no. */
const DENY_ROW = 'If you deny';
const STOP_ROW = 'If you stop it';

/** The checkpoint without what its ask offers beside Approve (a site's pass, a trigger's pre-approval, Always allow, Allow
 *  in this chat, Allow this session, an op's own setting): a notice is answered Stop or Stop all, so it offers none, and
 *  says what a Stop does where an ask says what a Deny does. */
const withoutOffers = (checkpoint: Checkpoint): Checkpoint => {
  const context = checkpoint.preflight_context;
  if (context === undefined) return checkpoint;
  const {
    browser_pass: _pass, trigger_preapproval: _trigger, chain_rule_offer: _chain, kind_grant: _kind,
    session_grant: _session, owner_override_offer: _override, ...rest
  } = context as typeof context & { readonly session_grant?: unknown; readonly owner_override_offer?: unknown };
  const rows = rest.ai_automation_rows;
  return { ...checkpoint, preflight_context: { ...rest,
    ...(Array.isArray(rows) ? { ai_automation_rows: rows.map((row) => row?.label === DENY_ROW ? { ...row, label: STOP_ROW } : row) } : {}) } };
};

/** An ask's message as a notice says it: titled with when it goes, and closing with "This goes … unless you stop it."
 *  where the ask asks "Approve?". */
export const notifyFirstNoticeOf = (ask: NotificationMessage, wait_ms: number): NotificationMessage => {
  const when = notifyFirstWhenLine(wait_ms);
  const titled = (title: string | undefined): string => title !== undefined && title.startsWith('Approve: ')
    ? `Goes ${notifyFirstWaitWords(wait_ms)}: ${title.slice('Approve: '.length)}`
    : `Goes ${notifyFirstWaitWords(wait_ms)} unless you stop it`;
  const closed = (text: string): string => {
    const at = text.lastIndexOf('\n\nApprove');
    return `${at >= 0 && !text.slice(at + 2).includes('\n') ? text.slice(0, at) : text}\n\n${when}`;
  };
  return {
    title: titled(ask.title),
    text: closed(ask.text),
    ...(ask.link_url !== undefined ? { link_url: ask.link_url } : {}),
    ...(ask.plain !== undefined ? { plain: { title: titled(ask.plain.title ?? ask.title), text: closed(ask.plain.text) } } : {}),
  };
};

/** What a call held for its time does, as its ask says it: its title after "Approve: " ("Reply to an email"), else its
 *  title, else the first line of what it says. */
export const notifyFirstWhatOf = (ask: NotificationMessage): string => {
  const what = (ask.title ?? '').replace(/^\s*Approve:\s*/u, '').trim();
  return what !== '' ? what : ask.text.split('\n').map((line) => line.trim()).find((line) => line !== '') ?? '';
};

export const createAiAutomationNotifyHolds = (deps: AiAutomationNotifyHoldsDeps): AiAutomationNotifyHolds => {
  const stop = createNoAskRelease({ resumer: deps.resumer, checkpointStore: deps.checkpointStore });
  /** Its hold's own ask, without what that offers beside Approve, and not saying that it waits for a yes. */
  const askOf = (checkpoint: Checkpoint): NotificationMessage => {
    const raw = checkpoint.raw_op;
    if (raw === undefined) throw new Error('A call held for its time is a raw hold.');
    const plain = withoutOffers(checkpoint);
    return buildPreflightAsk({ checkpoint: plain, context: rawHoldAskContext(plain, raw), goes_unless_stopped: true }).message;
  };
  return {
    checkpoint: (checkpoint_id) => deps.checkpointStore.get(checkpoint_id),
    go: (checkpoint) => deps.goUnstopped(checkpoint),
    askInstead: async (checkpoint) => {
      const raw = checkpoint.raw_op;
      if (raw === undefined) return 'gone';
      const action = await deps.gatedActionStore.getByCheckpoint(checkpoint.checkpoint_id);
      if (action !== null && isGatedActionTerminal(action.status)) return 'gone';
      if (action?.current_ask_id !== undefined) return 'asked';
      // An ask raised for it before a restart, its link to the receipt not yet kept, is the one.
      const open = (await deps.block.listUnresolvedAsks())
        .find((ask) => preflightAskHoldsCheckpoint(ask, checkpoint.checkpoint_id));
      const ask_id = open?.ask_id
        ?? (await raisePreflightAsk(deps.block, { checkpoint, context: rawHoldAskContext(checkpoint, raw) })).ask_id;
      if (action !== null) await deps.gatedActionStore.linkApproval(action.action_ref, action.action_ref, ask_id);
      return 'asked';
    },
    stop: (checkpoint) => stop(checkpoint, { kind: 'deny' }),
    notice: (checkpoint, wait_ms) => notifyFirstNoticeOf(askOf(checkpoint), wait_ms),
    what: (checkpoint) => notifyFirstWhatOf(askOf(checkpoint)),
  };
};
