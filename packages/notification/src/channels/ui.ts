/** D-158 P0 / D-163 P0 — the always-on `ui` channel (A.4 / A.7).
 *
 *  `ui` is the one channel that is always enabled and cannot be
 *  disabled (D-158 N.4). It renders in the webclient via the D-121
 *  broadcast bus.
 *
 *  D-163 N.7 unwinds the historical slice-4 UI/Bridge coupling — Bridge
 *  is now a first-class `'notify-only'` channel (`channels/bridge.ts`)
 *  with its own Settings row, install CTA, and readiness probe.
 *  `createUiChannel` becomes a clean inline-only adapter again.
 *
 *  Because nothing in `packages/` may import `backend/`, the bus is
 *  reached through an injected `UiBusSink` — `backend/server/` adapts
 *  each `UiNotificationEvent` to a D-121 `ServerEvent`. This is the same
 *  injected-narrow-seam pattern D-160's `ChatBusSink` uses.
 *
 *  Spec: D-158 § A.4 / A.7 + D-163 § N.7.
 */

import type { Channel } from './channel.js';
import type { AskOption, NotificationMessage } from '../types.js';

/** The `ui`-channel broadcast event (A.7). The `ui` channel emits one
 *  of these onto the injected bus sink; `backend/server/` adapts it to
 *  a D-121 `ServerEvent` at wire time.
 *
 *  A.7 fixes this *shape*; the D-121 wire-kind naming is O-1, a P0
 *  wiring decision. P0 resolves O-1 as a dedicated `notification.*`
 *  event family — NOT an overload of D-125's pre-existing `notification`
 *  `ServerEvent` kind, which is the `notification-send` ingredient's
 *  in-app delivery, a separate concern from this block. The three
 *  subkinds:
 *   - `notification.notify`      — a one-way card; no response affordance.
 *   - `notification.ask`         — an interactive card carrying `ask_id`
 *                                  + `options`; the webclient renders
 *                                  response buttons and posts the chosen
 *                                  option back as an inbound reply.
 *   - `notification.ask_closed`  — resolves a card once the ask is
 *                                  answered or closed on another channel.
 *   - `notification.ask_listed`  — D-410 slice 10, part 3: an ask that is
 *                                  listed and sent nowhere (`listed_only`);
 *                                  the app's lists read again, and nothing
 *                                  shows a notice of it. */
export type UiNotificationEvent =
  | { kind: 'notification.notify'; message: NotificationMessage; persisted_activity_id?: string }
  | {
      kind: 'notification.ask';
      ask_id: string;
      reminder?: true;
      message: NotificationMessage;
      options: readonly AskOption[];
      /** D-234 § 234.4e/f — so the in-app card can render the reason field and
       *  the readable body on the LIVE frame, not only after the next history
       *  re-fetch. ⛔ Carried HERE and not on `message`: this bus is the owner's
       *  own paired clients, where a channel adapter's payload is not. */
      note_prompt?: 'optional' | 'required';
      body?: string;
      resource_review?: import('@recued/contracts').ResourceReview;
    }
  /** D-410 ruling 23, step 23f — `note`: why it closed, when the owner is to be told (`ChannelClose.tell`). */
  | { kind: 'notification.ask_closed'; ask_id: string; note?: string }
  /** D-410 slice 10, part 3 — a listed ask (`AskExtras.listed_only`): only its id, for the lists to read again. */
  | { kind: 'notification.ask_listed'; ask_id: string };

/** Emits a `ui` event onto the D-121 broadcast bus. `backend/server/`
 *  supplies a sink that adapts each event to a `ServerEvent` and fans
 *  it out to every paired client. */
export type UiBusSink = (event: UiNotificationEvent) => void;

export interface UiChannelOptions {
  /** The D-121 bus seam — always present (`ui` is always-on). */
  busSink: UiBusSink;
}

/** Create the always-on `ui` channel. The webclient renders the bus
 *  events; an inbound `ui` reply (a webclient HID response) is funnelled
 *  into the block's `submitAnswer` by `backend/server/` over the pair-
 *  authenticated bus, not through this adapter.
 *
 *  D-163 N.7 — `ui` is `'inline'`: the webclient card renders both the
 *  ask body and the option buttons. Bridge OS notifications are a
 *  separate channel (`channels/bridge.ts`); they no longer ride
 *  underneath `ui`. */
export const createUiChannel = (opts: UiChannelOptions): Channel => {
  return {
    name: 'ui',
    capability: 'inline',
    // D-163 amendment / D-167 § "Channel ownership signal" — the
    // webclient renders the card and Recued performs restore-on-display,
    // so Recued owns the LLM↔user boundary here.
    owns_llm_egress: true,

    async deliverNotify(message, extras) {
      opts.busSink({ kind: 'notification.notify',
        message: extras?.ui_link_url ? { ...message, link_url: extras.ui_link_url } : message,
        ...(extras ? { persisted_activity_id: extras.persisted_activity_id } : {}),
      });
    },

    async deliverAsk(ask_id, message, options, extras) {
      // D-410 slice 10, part 3 — a listed ask is no card on any surface until a list reads it: never `notification.ask`,
      // which a Bridge shows as a notice.
      if (extras?.listed_only === true) {
        opts.busSink({ kind: 'notification.ask_listed', ask_id });
        return;
      }
      opts.busSink({
        kind: 'notification.ask', ask_id, message, options,
        ...(extras?.note_prompt !== undefined
          ? { note_prompt: extras.note_prompt }
          : {}),
        ...(extras?.body !== undefined ? { body: extras.body } : {}),
        ...(extras?.resource_review ? { resource_review: extras.resource_review } : {}),
        ...(extras?.reminder ? { reminder: true } : {}),
      });
    },

    async closeAsk(ask_id, note, close) {
      // D-410 ruling 23, step 23f — with why, when the owner is to be told: the card says it where the ask was.
      const told = close?.tell === true && typeof note === 'string' && note.trim() !== '' ? note.trim() : undefined;
      opts.busSink({ kind: 'notification.ask_closed', ask_id, ...(told !== undefined ? { note: told } : {}) });
    },
  };
};
