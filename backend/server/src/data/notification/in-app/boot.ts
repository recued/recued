/** In-app channel boot — wires the kernel `notification-send` in_app
 *  dispatcher.
 *
 *  Selects the user's enrolled `connection.notification.<name>` record
 *  with `subtype: 'in-app'` at call time, then routes through the
 *  shared connection-notification handler. The handler emits onto the
 *  broadcast bus via the boot-wired `emitInApp` callback — no HTTP,
 *  no auth, no creds. See `packages/ingredients/src/connection-notification.ts`
 *  `sendInApp` for the emit path.
 *
 *  The rpc-side channel id is `in_app` (underscore — D-122 P4.5 closed
 *  channel list) while the connection-row subtype is `in-app` (dash —
 *  D-125 P1.1 row contract). The boot keeps both labels explicit so
 *  the underscore/dash mismatch never leaks to recipe authors. */

import { randomUUID } from 'node:crypto';
import type { NotificationChannelDispatcher, NotificationPayload } from '../../../notification-handler.js';
import { buildSubtypeDispatcher } from '../../../notification-dispatchers.js';
import type { NotificationChannelBootDeps } from '../../notification-channel-registry.js';

/** ⛔ D-312 — IN-APP IS BUILT IN. It needed an enrolled in-app connection like
 *  the other channels, but it has nothing to enroll: no credentials, and its only
 *  destination is this server's own paired clients. A fresh server had none, so
 *  the 218 shipped recipes whose channel setting defaulted to in-app reported
 *  "Could not send to: in_app" until the owner found Connections → Apps & APIs →
 *  Add Connection → Notification → In-app. An enrolled one is still used; with none,
 *  the notification goes out on the broadcast bus directly.
 *
 *  ⚠ The built-in path writes no `connection_notification` audit row: that row
 *  names the connection it went through, and there is none. The run that sent
 *  it records the step and its `delivered_to`.
 *
 *  ⛔ A RECIPE'S NOTICE IS KEPT (2026-12-24). In-app reached only the apps open at that
 *  moment, as a toast of six seconds: a shop's morning summary, sent at 7:30, was gone when the
 *  owner opened the app at 8:00. Kept as Recued's own notices are (`notification_fired`), the
 *  app shows it once when the owner is back (`notice-catch-up.ts`), and the Bridge lists it.
 *  Only a recipe's: a reminder stays in the reminder list, the Agenda in "Your day". */
export const bootInAppChannel = (
  deps: NotificationChannelBootDeps,
): NotificationChannelDispatcher => {
  const enrolled = buildSubtypeDispatcher(deps);
  return async (payload) => {
    const result = await enrolled(payload);
    if (result.ok) {
      // It went out through the owner's in-app connection, which carries no id: the app matches
      // the two by their words, as with every notice written down after it is sent.
      await keepRecipeNotice(deps, payload);
      return result;
    }
    if (result.reason !== 'NO_CONNECTION_BOUND' || deps.emitInApp === undefined) return result;
    // Kept first: the history is where the app's toast and its catch-up meet.
    const activity_id = await keepRecipeNotice(deps, payload);
    deps.emitInApp({
      text: payload.text,
      ...(payload.title !== undefined ? { title: payload.title } : {}),
      ...(payload.link_url !== undefined ? { link_url: payload.link_url } : {}),
      ...(payload.mentions?.length ? { mentions: payload.mentions } : {}),
    }, activity_id);
    return { ok: true };
  };
};

/** Keep a recipe's notice, and say under which id. Undefined ⇒ not a recipe's, nowhere to keep
 *  it, or it could not be kept: none of them holds the notice back. */
const keepRecipeNotice = async (
  deps: Pick<NotificationChannelBootDeps, 'auditLog'>,
  payload: NotificationPayload,
): Promise<string | undefined> => {
  if (deps.auditLog === undefined || payload.source_recipe_id === undefined) return undefined;
  const activity_id = `recipe-notice:${randomUUID()}`;
  try {
    await deps.auditLog.logActivity({
      activity_id,
      timestamp: Date.now(),
      action: 'notification_fired',
      target: payload.source_recipe_id,
      detail: JSON.stringify({
        ...(payload.title !== undefined ? { title: payload.title } : {}),
        text: payload.text,
        ...(payload.link_url !== undefined ? { link_url: payload.link_url } : {}),
      }),
    });
    return activity_id;
  } catch {
    return undefined;
  }
};
