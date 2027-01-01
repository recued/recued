/** D-443 — which of a buyer's accesses a request means.
 *
 *  Until then a buyer had one access per door for good, so one who cancelled and
 *  subscribed again at Paddle paid and was refused: their access was closed, and a
 *  closed one is never opened again (D-196 §6). Now each purchase has an access of
 *  its own, and a request that says only WHO has to be told WHICH.
 *
 *  The subscription says it exactly. Without one:
 *  - the only open access is the one that is meant;
 *  - with none open it is the newest, so a repeated close stays a no-op and
 *    anything else is refused as "closed";
 *  - with several open nobody can tell, and the request is refused in words.
 *
 *  ⛔ ENDING an access is stricter, because it can't be undone. Once a buyer has had
 *  two subscriptions here, a close that names neither may be the late echo of the
 *  old one (its cancellation, its refund), and would take the access they have just
 *  paid for. It is refused; a subscription that really ended is closed by the daily
 *  check, which asks the provider by subscription. */

import type { SellerCustomer } from '@recued/contracts';

export type CustomerRecordPick =
  | { readonly found: 'one'; readonly customer: SellerCustomer }
  | { readonly found: 'none' }
  /** `reason` finishes "… , so say which". */
  | { readonly found: 'unclear'; readonly reason: string };

const isOpen = (customer: SellerCustomer): boolean => customer.access_state !== 'closed';

/** `records`: everything the buyer holds on the door, the newest first
 *  (`SellerStore.listCustomersBySource`). */
export const pickCustomerRecord = (
  records: readonly SellerCustomer[],
  request: { readonly external_subscription_id: string | null; readonly ending: boolean },
): CustomerRecordPick => {
  const open = records.filter(isOpen);
  const { external_subscription_id: subscription } = request;
  if (subscription !== null) {
    const own = records.find((row) => row.external_subscription_id === subscription);
    if (own !== undefined) return { found: 'one', customer: own };
    // An access that names no subscription (a recipe of the seller's own gave it):
    // the only one this can be about.
    const unnamed = records.filter((row) => row.external_subscription_id === null);
    const meant = unnamed.find(isOpen) ?? unnamed[0];
    return meant === undefined ? { found: 'none' } : { found: 'one', customer: meant };
  }
  if (open.length > 1) {
    return { found: 'unclear', reason: `has ${String(open.length)} open accesses here` };
  }
  const customer = open[0] ?? records[0];
  if (customer === undefined) return { found: 'none' };
  if (request.ending && isOpen(customer)) {
    const others = new Set(records
      .map((row) => row.external_subscription_id)
      .filter((id) => id !== null && id !== customer.external_subscription_id));
    if (others.size > 0) return { found: 'unclear', reason: 'has had more than one subscription here' };
  }
  return { found: 'one', customer };
};
