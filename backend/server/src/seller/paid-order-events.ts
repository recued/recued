/** D-196 §4.7 — an order was paid: the event that starts the recipe that gives what was bought.
 *
 *  Sent for every order the store confirms paid (`SellerOrderStore.onPaid`): once, after the payment is saved, never
 *  for a renewal, whose own recipe does it all in one run. Its path says through whom it was paid and what it sells
 *  (`data.paid_order.stripe.pass.created`), so a recipe starts only on the orders it can give; its `record_id` is the
 *  order's handle, by which the recipe reads the order again. Nothing of the buyer rides on it.
 *
 *  Told once, so what comes while Recued is paused or restarting is kept and started after (`isToldOnce`). An order paid
 *  while its recipe is off starts nothing, then or later: it stays Paid in the owner's list, who runs the recipe by hand. */
import { PAID_ORDER_EVENT_PLATFORM, paidOrderSells, type SellerOrder } from '@recued/contracts';
import type { WarehouseEventBus } from '@recued/warehouse-events';

export const emitPaidOrderEvent = (bus: Pick<WarehouseEventBus, 'emit'>, order: SellerOrder): void => {
  if (order.provider === null || order.paid_at === null) return;
  bus.emit({
    platform: PAID_ORDER_EVENT_PLATFORM,
    slug: order.provider,
    entity_type: paidOrderSells(order),
    event_kind: 'created',
    record_id: order.order_handle,
    at: order.paid_at,
    record: {
      offer_id: order.offer_id,
      entitlement_key: order.entitlement_key,
      amount_minor: order.amount_minor,
      currency: order.currency,
    },
  });
};
