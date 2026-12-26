import { RpcError } from '@recued/contracts';
import type { NotificationBlock } from '@recued/notification';
import { createAskLandingEditApproval } from './ask-landing-edit-approval.js';
import { isAskEditWindowClosed, isAskLinkExpired } from './ask-landing-port.js';
import { PAUSED_APPROVAL_REFUSAL } from './pause-approval.js';
import {
  findReceptionHoldItem,
  handleReceptionInboxApprove,
  type ReceptionInboxDeps,
} from './reception-inbox-handler.js';

/** Why the funnel would not release it, for an owner on the page. ⛔ The page says yes to no unchecked file: it cannot show
 *  one, so the app asks (2026-12-26: "The request could not be approved." was all it said). */
const NOT_RELEASED: Readonly<Record<string, string>> = {
  attachment_unscanned: 'Nobody has checked this file for viruses. Open the request in the app, look at the file, and approve it there.',
  attachment_flagged: 'The virus check flagged this file. Open the request in the app, look at the file, and decide there.',
  attachment_scan_pending: 'Recued is checking the file for viruses. Try again in a moment.',
  server_paused: PAUSED_APPROVAL_REFUSAL,
};

/** The production join between the public form and the inbox approval
 *  funnel. The ask capability stays distinct from a paired app caller. */
export const createAskLandingInboxApproval = (deps: {
  inbox: ReceptionInboxDeps;
  submitAnswer: NotificationBlock['submitAnswer'];
} & Pick<Parameters<typeof createAskLandingEditApproval>[0], 'timeZone' | 'getBatch'>
): ReturnType<typeof createAskLandingEditApproval> => createAskLandingEditApproval({
  findHoldItem: hold_id => findReceptionHoldItem(deps.inbox, hold_id),
  ...(deps.timeZone !== undefined ? { timeZone: deps.timeZone } : {}),
  ...(deps.getBatch !== undefined ? { getBatch: deps.getBatch } : {}),
  approve: ({ hold_id, edits, ask_id, via, allow }) =>
    handleReceptionInboxApprove(
      {
        ...deps.inbox,
        // Carry this form's validated channel without changing the shared
        // app callback. The inbox still verifies the ask/hold binding before
        // releasing; the URL capability has the same role as on plain POSTs.
        submitPreparedAnswer: (id, option, prepare) =>
          deps.submitAnswer({ ask_id: id, option, via, landing_capability: true }, {
            prepare: async current => {
              const data = await prepare();
              const now = deps.inbox.now();
              if (isAskLinkExpired(current, now) || isAskEditWindowClosed(current, now)) {
                throw new Error('This decision link can no longer be used to edit the request.');
              }
              return data;
            },
          }),
      },
      { hold_id, edits, ...(allow === true ? { allow } : {}) },
      { ask_landing: { ask_id } },
    ).then(({ released, reason }) => ({ released, ...(reason !== undefined ? { reason } : {}) }), (error: unknown) => {
      const message = error instanceof RpcError ? NOT_RELEASED[error.code] : undefined;
      if (message === undefined) throw error;
      return { released: false, message };
    }),
});
