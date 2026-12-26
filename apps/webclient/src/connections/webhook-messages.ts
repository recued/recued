/** A webhook's messages, and the card above them as fresh as they are.
 *
 *  ⛔ The card is read with the page and its messages when the owner opens them, so a message that came in between stood
 *  in the list under "Last delivery: none" until they pressed Refresh (a story, 2026-12-22). A message moves more of the
 *  card than that line (its health, what last went wrong, whether its key was ever checked), so the card is read again
 *  rather than given the time from the list. */

import type { WebhookDeliveryListCursor, WebhookIngressView } from '@recued/contracts';

import type { WebhooksDeliveryListCaller, WebhooksListCaller } from './webhooks-panel.js';

export const readWebhookMessages = async (
  { runDeliveryList, runList }: { readonly runDeliveryList: WebhooksDeliveryListCaller; readonly runList: WebhooksListCaller },
  ingressId: string,
  /** The card as it stands. */
  card: Pick<WebhookIngressView, 'health'> | undefined,
  /** Where to go on from, for the messages after the first ones. */
  cursor?: WebhookDeliveryListCursor,
): Promise<{
  readonly messages: Awaited<ReturnType<WebhooksDeliveryListCaller>>;
  /** Every webhook read again, where the messages hold one the card has not heard of. Null: the card is right, or could
   *  not be read again, and the messages are shown all the same. */
  readonly listed: Awaited<ReturnType<WebhooksListCaller>> | null;
}> => {
  const messages = await runDeliveryList({ ingress_id: ingressId, limit: 10, ...(cursor !== undefined ? { cursor } : {}) });
  const lastKnown = card?.health.last_delivery_at ?? 0;
  const newer = cursor === undefined && messages.deliveries.some(({ received_at }) => received_at > lastKnown);
  return { messages, listed: newer ? await runList().catch(() => null) : null };
};
