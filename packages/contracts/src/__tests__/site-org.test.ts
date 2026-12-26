/** D-423 P3c — is a page its email's sender's own (`site-org.ts`)? A code is offered for one tap only there, so what this holds
 *  above all is what it says no to. */
import { describe, expect, it } from 'vitest';

import { isSendersSite, siteOrgOf } from '../site-org.js';

describe('D-423 — whose a host is', () => {
  it.each([
    ['online.bank.example', 'bank.example'], ['bank.example', 'bank.example'], ['MX1.Bank.CO.UK', 'bank.co.uk'], ['a.b.shop.com.au', 'shop.com.au'],
    // A country's own second level, in that country alone: `web.de` and `info.nl` are names of their own.
    ['sso.gov.pl', 'sso.gov.pl'], ['www.praxis.gv.at', 'praxis.gv.at'], ['mail.web.de', 'web.de'], ['www.info.nl', 'info.nl'],
    ['127.0.0.1', '127.0.0.1'], ['localhost', 'localhost'], ['', ''],
  ])('%s belongs to %s', (host, org) => { expect(siteOrgOf(host)).toBe(org); });
});

describe('D-423 — is this page the sender’s own?', () => {
  it.each([
    ['no-reply@mail.bank.example', 'online.bank.example'], ['bank.example', 'bank.example'], ['a@notify.bank.co.uk', 'www.bank.co.uk.'],
    ['account-security-noreply@accountprotection.microsoft.com', 'login.live.com'], ['security@facebookmail.com', 'www.facebook.com'],
    ['account-update@amazon.com', 'www.amazon.co.uk'], ['no-reply@accounts.google.com', 'accounts.google.com'], ['no-reply@zendesk.com', 'www.zendesk.com'],
  ])('yes: %s on %s', (from, host) => { expect(isSendersSite(from, host)).toBe(true); });

  it.each([
    ['a look-alike', 'no-reply@bank.example', 'bank-example.test'], ['the name as a part of another', 'no-reply@bank.example', 'bank.example.evil.test'],
    ['the name behind another word', 'no-reply@bank.example', 'mybank.example'],
    ['another shop under the same country’s suffix', 'a@one.co.uk', 'two.co.uk'], ['a company’s name in another country', 'a@amazon.com', 'amazon.example'],
    // Under the company's own name, and anyone's to put up.
    ['a form anyone can make', 'no-reply@accounts.google.com', 'docs.google.com'], ['a site anyone can make', 'no-reply@google.com', 'sites.google.com'],
    ['a help desk under its provider’s name', 'no-reply@zendesk.com', 'bank-help.zendesk.com'], ['a form at a provider', 'no-reply@typeform.com', 'form.typeform.com'],
    ['no address', '', 'bank.example'], ['a sender with no domain', 'root@localhost', 'localhost'], ['no host', 'a@bank.example', ''],
  ])('no: %s', (_what, from, host) => { expect(isSendersSite(from, host)).toBe(false); });
});
