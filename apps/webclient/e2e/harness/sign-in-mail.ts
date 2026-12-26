/** D-423 — UI-only fixture for the line on an app's contract page about sign-in codes in the owner's mail. On with
 *  `?sign_in_mail=1`, beside `?caller_preapprovals=1`, which lists the contract. The choice is kept in this tab's sessionStorage,
 *  so a reload reads it back. What the server counts and what the app is then told: `backend/server/src/__tests__/d-423-*.test.ts`. */
import type { ContractCallsView, SignInMailChoice, SignInMailView } from '@recued/contracts';

const KEY = 'recued-test-sign-in-mail';

export const signInMailDemoReply = (method: string, args: unknown): { result: unknown } | null => {
  if (new URLSearchParams(location.search).get('sign_in_mail') === null) return null;
  if (method === 'collection.contract.signInMail') {
    const sign_in_mail = (sessionStorage.getItem(KEY) ?? 'ask_first') as SignInMailChoice;
    return { result: { reads_mail: true, sign_in_mail, found: { emails: 14, days: 30 } } satisfies SignInMailView };
  }
  // The block below the line, on the same page: what the app did lately.
  if (method === 'collection.contract.calls') {
    return { result: { more: false, calls: [
      { id: '3', at: Date.UTC(2026, 11, 24, 9), target: 'mail.search', outcome: 'held' }, { id: '2', at: Date.UTC(2026, 11, 24, 8), target: 'contact.search', outcome: 'ok' },
      { id: '1', at: Date.UTC(2026, 11, 24, 8), target: 'contact.search', outcome: 'ok' }] } satisfies ContractCallsView };
  }
  if (method !== 'collection.contract.setSignInMail') return null;
  sessionStorage.setItem(KEY, (args as { sign_in_mail: SignInMailChoice }).sign_in_mail);
  return { result: {} };
};
