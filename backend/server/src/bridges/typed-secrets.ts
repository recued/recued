/**
 * D-335 slice Z, D-423 P3c — what Recued typed for the owner does not come back from the page.
 *
 * A page hides a field only when its site marks it: many code fields are plain text, and "Show password" makes a
 * password one. The next read carried what Recued had typed to the app, into the run and into the audit. So the
 * command that types a secret says so (`args.secret`, the kind), its text is remembered here for its tab, and every
 * later answer from that tab has it covered before anything else sees it.
 *
 * In memory only, for an hour. A Browser Bridge from 0.0.18 on hides the field itself, for as long as the page is open.
 * ⚠ An address keeps what it holds: the next step's command names the page by it.
 */

import { withoutTyped } from '../typed-text.js';
import type { DispatchOutcome, DispatchRequest } from './dispatcher.js';
import { browserTabKey } from './browser-routing.js';

const KEPT_MS = 60 * 60_000;
const KEPT_AT_MOST = 200;
/** Never read as text: what names a page, and a file's or a picture's bytes. */
const NOT_TEXT = /^(?:page|data|.*url|.*href|.*address)$/u;

interface Typed { readonly bridge?: string; readonly tab?: string; readonly text: string; readonly code: boolean; readonly until: number }

const tabOf = (page: unknown): string | undefined => typeof page === 'string' && page !== '' ? browserTabKey(page) : undefined;

const coverIn = (value: unknown, cover: (text: string) => string): unknown => {
  if (typeof value === 'string') return cover(value);
  if (Array.isArray(value)) return value.map((one) => coverIn(one, cover));
  if (value === null || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value).map(([key, one]) => [key, typeof one === 'string' && NOT_TEXT.test(key) ? one : coverIn(one, cover)]));
};

export interface TypedSecrets {
  /** Before a command goes out: does it type a secret? */
  note(request: DispatchRequest): void;
  /** A browser's answer, with what was typed in its tab covered. */
  covered(request: DispatchRequest, outcome: DispatchOutcome): DispatchOutcome;
}

export const createTypedSecrets = (now: () => number = Date.now): TypedSecrets => {
  let kept: Typed[] = [];
  return {
    note(request) {
      const { secret, value, page } = request.args;
      if (typeof secret !== 'string' || typeof value !== 'string' || value.trim() === '') return;
      const at = now(), tab = tabOf(page);
      kept = [...kept.filter((one) => one.until > at), { ...(request.bridge_id !== undefined ? { bridge: request.bridge_id } : {}),
        ...(tab !== undefined ? { tab } : {}), text: value, code: secret === 'sign-in code', until: at + KEPT_MS }].slice(-KEPT_AT_MOST);
    },
    covered(request, outcome) {
      if (outcome.kind !== 'completed' || kept.length === 0) return outcome;
      const at = now(), { result, bridge_client_token_id } = outcome;
      const tabs = [tabOf(request.args.page), tabOf(result.outputs?.page)].filter((tab) => tab !== undefined);
      // An answer that names no tab can be from any.
      const here = kept.filter((one) => one.until > at && (one.bridge === undefined || one.bridge === bridge_client_token_id)
        && (one.tab === undefined || tabs.length === 0 || tabs.includes(one.tab)));
      if (here.length === 0) return outcome;
      const cover = (text: string): string => here.reduce((read, one) => withoutTyped(read, one.text, one.code), text);
      return { ...outcome, result: { ...result,
        ...(result.outputs !== undefined ? { outputs: coverIn(result.outputs, cover) as Record<string, unknown> } : {}),
        ...(result.error !== undefined ? { error: coverIn(result.error, cover) as typeof result.error } : {}) } };
    },
  };
};
