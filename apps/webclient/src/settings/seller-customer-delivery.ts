import type {
  SellerCustomer, SellerCustomerClaim, SellerManualCustomerIssueResponse,
  SellerManualCustomerReissueTokenResponse,
} from '@recued/contracts';
import { formatClientDateTime } from '@recued/ui-shared';

import { sellerDetailAddress } from './seller-navigation.js';
import { paintSecretLink, secretToggleLabel, toggleSecretLink } from '../shell/secret-on-screen.js';

type Receipt = {
  customer: SellerCustomer;
  packageName: string;
  title: string;
  message: string;
  failed: boolean;
  sent: boolean;
  onRecord: boolean;
  claim: SellerCustomerClaim | null;
  expired: boolean;
};

/** A claim belongs to a single delivery on this page. Never put it in a
 *  draft, a list preview, the route, or a durable success/error message. */
export const createCustomerDelivery = (doc: Document, onDone: () => void) => {
  let receipt: Receipt | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let panel: HTMLElement | null = null;

  const clear = (): void => {
    clearTimeout(timer);
    if (receipt) receipt.claim = null;
    receipt = null;
    panel?.remove();
    panel = null;
  };

  const accept = (
    response: SellerManualCustomerIssueResponse | SellerManualCustomerReissueTokenResponse,
  ): void => {
    clear();
    const { customer, claim_email_delivery: email, claim } = response;
    const tier = response.overview.tiers.find(t => t.tier_id === customer.tier_id);
    const extended = 'result' in response && response.result === 'extended';
    receipt = {
      customer,
      packageName: tier ? `${tier.display_name} · ${tier.entitlement_key}` : customer.tier_id,
      title: extended ? 'Access extended' : 'result' in response ? 'Access created' : 'Token replaced',
      message: extended
        ? 'This customer already has access. No new link was issued or emailed.'
        : email?.status === 'failed'
          ? `Access is active. Email failed (${email.error_code}). Deliver the link manually.`
          : email?.status === 'sent' ? `Access link emailed to ${customer.email}.`
          : 'Share this single-use link privately with the customer.',
      failed: email?.status === 'failed',
      sent: email?.status === 'sent',
      onRecord: !('result' in response),
      claim: extended ? null : claim,
      expired: false,
    };
  };

  // A fresh overview never supplies the secret. Drop the old one if the
  // customer or their credentials have since been replaced or closed.
  const reconcile = (rows: readonly SellerCustomer[]): void => {
    if (receipt === null) return;
    const { customer } = receipt;
    const next = rows.find(row => row.customer_id === customer.customer_id);
    if (!next || next.access_state === 'closed' || next.contract_id !== customer.contract_id
      || next.inbound_token_id !== customer.inbound_token_id || next.mcp_token_id !== customer.mcp_token_id
      || next.source_customer_id !== customer.source_customer_id || next.door_id !== customer.door_id
      || next.lifecycle_source !== customer.lifecycle_source || next.email !== customer.email
      || next.tier_id !== customer.tier_id) {
      clearTimeout(timer);
      receipt.claim = null;
      receipt.expired = false;
      receipt.title = 'Customer access changed';
      receipt.message = 'This delivery no longer matches the current record. Review the customer before sharing access.';
    }
  };

  const render = (host: HTMLElement, statusAttr: string, rowAttr: string): void => {
    if (!receipt) return;
    clearTimeout(timer);
    const current = receipt;
    const { customer } = current;
    const card = doc.createElement('section');
    panel = card;
    card.className = 'seller-section customer-receipt';
    card.setAttribute(statusAttr, '');
    card.setAttribute('data-kind', current.failed ? 'error' : 'success');
    card.setAttribute('role', current.failed ? 'alert' : 'status');
    card.tabIndex = -1;
    host.appendChild(card);
    const title = doc.createElement('h4');
    title.textContent = current.title;
    card.appendChild(title);
    const identity = doc.createElement(current.onRecord ? 'strong' : 'a');
    identity.setAttribute(rowAttr, customer.customer_id);
    if (!current.onRecord) identity.setAttribute('href', sellerDetailAddress('customers', customer.customer_id).hash);
    identity.textContent = [customer.email, customer.source_customer_id, current.packageName].filter(Boolean).join(' · ');
    card.appendChild(identity);
    const message = doc.createElement('p');
    card.appendChild(message);
    const link = doc.createElement('code');
    link.tabIndex = 0;
    const expiry = doc.createElement('p');
    const actions = doc.createElement('div');
    actions.className = 'customer-actions';
    const copy = doc.createElement('button');
    copy.type = 'button';
    copy.setAttribute('data-recued-seller-copy-link', '');
    copy.textContent = 'Copy link';
    // The link paints its server's address and a mask until Show (`../shell/secret-on-screen.ts`).
    const show = doc.createElement('button');
    show.type = 'button';
    show.setAttribute('data-recued-seller-show-link', '');
    show.textContent = secretToggleLabel(false, 'the link');
    show.addEventListener('click', () => toggleSecretLink(link, show));
    const feedback = doc.createElement('span');
    feedback.setAttribute('role', 'status');
    const expiredText = 'This link has expired. Review customer access before replacing the token.';
    message.textContent = current.expired ? expiredText : current.message;
    const expire = (): void => {
      if (panel !== card || !current.claim) return;
      const remaining = current.claim.expires_at - Date.now();
      if (remaining > 0) {
        timer = setTimeout(expire, Math.min(remaining, 2_147_483_647));
        return;
      }
      current.claim = null;
      current.expired = true;
      paintSecretLink(link, '');
      link.remove();
      copy.remove();
      show.remove();
      expiry.remove();
      feedback.textContent = '';
      message.textContent = expiredText;
    };
    if (current.claim) {
      paintSecretLink(link, current.claim.claim_url);
      expiry.textContent = `Expires ${formatClientDateTime(current.claim.expires_at)}. Copy before leaving this page.`;
      card.appendChild(link);
      card.appendChild(expiry);
      actions.appendChild(copy);
      actions.appendChild(show);
      copy.addEventListener('click', async () => {
        if (panel !== card || !current.claim || copy.disabled) return;
        if (current.claim.expires_at <= Date.now()) { expire(); return; }
        copy.disabled = true;
        try {
          const clipboard = doc.defaultView?.navigator.clipboard;
          if (!clipboard) throw new Error('Clipboard unavailable');
          await clipboard.writeText(current.claim.claim_url);
          if (current.claim) feedback.textContent = 'Link copied.';
        } catch {
          if (current.claim) feedback.textContent = 'Select the link above and copy it manually.';
        } finally {
          copy.disabled = false;
        }
      });
      expire();
    }
    const done = doc.createElement('button');
    done.setAttribute('data-recued-seller-delivery-done', '');
    done.type = 'button';
    done.textContent = 'Done';
    done.addEventListener('click', () => {
      if (panel !== card) return;
      clear();
      onDone();
    });
    actions.appendChild(done);
    actions.appendChild(feedback);
    card.appendChild(actions);
  };

  return {
    accept, render, reconcile, clear,
    active: () => receipt !== null,
    needsDelivery: () => !!receipt?.claim && !receipt.sent && receipt.claim.expires_at > Date.now(),
    focus: () => panel?.focus?.(),
  };
};
