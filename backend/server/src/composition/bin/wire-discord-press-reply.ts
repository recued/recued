/** D-177 N.10 (2026-12-27) — whoever presses a button in Discord is told what its message cannot show: that the request had
 *  closed with no answer, or that the second tap it needs could not be asked for. Until then Discord alone said nothing.
 *
 *  Both ways in acknowledge a press without a word (`connections/providers/discord-provider.ts`,
 *  `messenger-ingress/local-runners.ts`), so this is no acknowledgement: like Slack's entry it posts only when there is
 *  something to say, as a follow-up to the press that is shown to the one who pressed and no one else.
 *
 *  ⛔ A FOLLOW-UP CAN COME TOO EARLY. Neither way in waits for its acknowledgement, and a press on a closed request is
 *  settled in milliseconds. Until Discord has the acknowledgement it knows no such address (404), so a 404 is tried again
 *  for about as long as one may still arrive: Discord gives it three seconds. Any other refusal stands.
 *
 *  ⛔ THE PRESS'S TOKEN IS A CREDENTIAL: for 15 minutes it posts as the owner's app, and the address holds it. No error
 *  from here carries it.
 *
 *  Best-effort like its neighbours: the dispatcher catches every throw. */

import { discardResponseBody, fetchOriginPinned } from '@recued/ingredients';

import { redactCredential } from '../../messenger-ingress/local-runners.js';

const DISCORD_ORIGIN = 'https://discord.com';

/** Discord's `EPHEMERAL` message flag. ⛔ Without it everybody in the channel reads the reply. */
const ONLY_THE_PRESSER = 64;

/** What is waited before each further try after a 404: 2.5 seconds in all. */
const PAUSES_MS = [300, 700, 1_500] as const;

/** For all tries together. The next events of a Gateway connection wait for this one. */
const DISCORD_PRESS_REPLY_TIMEOUT_MS = 5_000;

export interface ComposeDiscordPressReplyDeps {
  /** Test-only fetch override. Defaults to `globalThis.fetch`. */
  fetchImpl?: typeof fetch;
  /** Test-only timeout override. Defaults to `DISCORD_PRESS_REPLY_TIMEOUT_MS`. */
  timeoutMs?: number;
}

/** The Telegram ack's shape, so it sits in the dispatcher's per-vendor table. */
export type DiscordPressReply = (
  payload: unknown,
  connection_name: string,
  text?: string,
) => Promise<void>;

/** Where a press takes its follow-ups; null for anything that is not a press. */
const followUpOf = (payload: unknown): { url: string; token: string } | null => {
  if (payload === null || typeof payload !== 'object') return null;
  const { application_id, token } = payload as { application_id?: unknown; token?: unknown };
  if (typeof application_id !== 'string' || !/^\d{1,25}$/u.test(application_id)) return null;
  if (typeof token !== 'string' || token === '') return null;
  return { url: `${DISCORD_ORIGIN}/api/v10/webhooks/${application_id}/${encodeURIComponent(token)}`, token };
};

export const composeDiscordPressReply = (
  deps: ComposeDiscordPressReplyDeps = {},
): DiscordPressReply => {
  const fetchImpl = deps.fetchImpl ?? globalThis.fetch;
  const timeoutMs = deps.timeoutMs ?? DISCORD_PRESS_REPLY_TIMEOUT_MS;

  return async (payload, _connection_name, text) => {
    if (!text) return;
    const followUp = followUpOf(payload);
    if (followUp === null) return;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const post = async (): Promise<number> => {
      const response = await fetchOriginPinned(
        fetchImpl,
        followUp.url,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json; charset=utf-8' },
          body: JSON.stringify({ content: text, flags: ONLY_THE_PRESSER }),
          signal: controller.signal,
        },
        DISCORD_ORIGIN,
      );
      discardResponseBody(response);
      return response.status;
    };
    try {
      let status = await post();
      for (const pause of PAUSES_MS) {
        if (status !== 404) break;
        await new Promise<void>((resolve) => { setTimeout(resolve, pause); });
        status = await post();
      }
      if (status < 200 || status > 299) throw new Error(`http ${status}`);
    } catch (error) {
      // ⛔ A new error, without the old one as its cause: a network stack may repeat the address it was given.
      throw new Error(`Discord press reply: ${redactCredential(error instanceof Error ? error.message : String(error), followUp.token)}`);
    } finally {
      clearTimeout(timer);
    }
  };
};
