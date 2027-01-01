/** 2026-12-25 — every page the server names on a notice or a question is one the app opens. A notice whose page the app's
 *  list did not know showed no "Open", and nothing said so: backups, a connection to sign in to, a due follow-up, a
 *  scheduled prompt's answer, each for as long as it had shipped. The addresses are read from the server's own code. */
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CUSTOMER_FOLLOWUP_QUEUES, customerFollowupsPlace } from '@recued/contracts';
import { packsPlace, UPDATES_PLACE } from '../../../../backend/server/src/ask-landing-answer-link.js';
import { authenticationRepairHash } from '../../../../backend/server/src/authentication-alert-runtime.js';
import { documentArrivalMessage, versionArrivalMessage } from '../../../../backend/server/src/reception-document-arrivals.js';
import { safeNotifyLink } from '../notify-toasts.js';
import { parseShellRoute, parseSourceRecordAddress } from '../shell/route.js';

const SERVER = join(__dirname, '../../../../backend/server/src');
const SURFACES = 'approvals|automation|chat|connections|contracts|data|logs|mail|packs|reception|recipes|settings|today|views|yours';

/** Every address of a page of the app written in the server's code, each `${…}` in it as one id. */
const written = (): Map<string, string[]> => {
  const found = new Map<string, string[]>();
  for (const entry of readdirSync(SERVER, { recursive: true, withFileTypes: true })) {
    const file = join(entry.parentPath, entry.name);
    const at = relative(SERVER, file);
    if (!entry.isFile() || !/(?<!\.test)\.ts$/u.test(entry.name) || /(?:^|\/)(?:__tests__|dev)\//u.test(at)) continue;
    // No notice's: the buttons of the list in Settings → Updates, held to the app by `after-update-points-shipped.test.ts`.
    if (at === 'after-update/points.ts') continue;
    const code = readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//gu, '').replace(/(?:^|\s)\/\/ .*$/gmu, '');
    for (const [, , place] of code.matchAll(new RegExp(`(['"\`])(#(?:${SURFACES})(?:/(?:\\$\\{[^}]*\\}|[^'"\`\\\\\\s$])*)?)\\1`, 'gu'))) {
      const one = place!.replace(/\$\{[^}]*\}/gu, 'id-1');
      // A saved view's id has a form of its own, and the list holds it to it.
      const key = one === '#views/id-1' ? '#views/view_00000000-0000-4000-8000-000000000001' : one;
      found.set(key, [...found.get(key) ?? [], at]);
    }
  }
  return found;
};

/** Addresses in the server's code that no notice and no question carries: what each is instead. */
const NOT_A_NOTICES: Readonly<Record<string, string>> = {
  '#connections/': 'the start of a repair’s address: built below',
  '#connections/others/review-access/api/': 'the start of a repair’s address: built below',
  '#data/files/': 'the start of a repair’s address: built below',
  '#data/records/id-1/id-1/id-1/id-1': 'a handed-in document’s: built below',
  '#data/mail/record/': 'the start of an email’s address, in an answer’s sources',
  '#data/id-1/record/id-1/id-1': 'an email’s or event’s, in the task made from a reminder',
  '#data/files/record/received/id-1': 'a file’s, in a note or an answer’s sources',
  '#data/files/record/received/id-1/preview': 'a file’s, in a case',
  '#data/note/id-1': 'a note’s, in another note',
  '#settings/ai-models': 'a line of the selling overview',
  '#recipes/': 'the start of a recipe’s address, which a recipe’s own notice brings along: opened below',
};

describe('the pages the server names', () => {
  it('each opens in the app, or is known not to be a notice’s', () => {
    const places = written();
    // The scan reads what it should: three it must find, one of them in a template.
    for (const known of ['#settings/backup', '#today', '#automation/goals/id-1']) expect(places.has(known)).toBe(true);
    const dropped = [...places].filter(([place]) => safeNotifyLink(place) !== place && !(place in NOT_A_NOTICES));
    expect(dropped).toEqual([]);
    // And the exceptions are still there, and still need to be.
    for (const place of Object.keys(NOT_A_NOTICES)) expect([place, places.has(place), safeNotifyLink(place)]).toEqual([place, true, undefined]);
  });

  it.each([
    ...CUSTOMER_FOLLOWUP_QUEUES.map(customerFollowupsPlace),
    authenticationRepairHash({ kind: 'connection', name: 'hubspot_main' } as never),
    authenticationRepairHash({ kind: 'collection', platform: 'mail', slug: 'work' }),
    authenticationRepairHash({ kind: 'collection', platform: 'calendar', slug: 'home' }),
    authenticationRepairHash({ kind: 'file_source', source_id: 'drive 1/a' }),
    authenticationRepairHash({ kind: 'oauth_apps' }),
    authenticationRepairHash(),
    packsPlace(), packsPlace('rental/book'), UPDATES_PLACE,
    documentArrivalMessage([{ client_name: 'Ada', documents: [{ id: 'nk 1', label: 'Lease', endpoint_id: 'e1' }] }]).hash,
    '#chat/session/s%201/plan/p-1', '#settings/seller/tiers/detail/tier%20day%2F1/customers', '#recipes/review-ticket-reply-closure-lifecycle-zendesk',
  ])('opens %s', (place) => {
    expect(safeNotifyLink(place)).toBe(place);
  });

  it('opens the version somebody sent on that file’s page', () => {
    const { hash } = versionArrivalMessage([{ record_id: 'file:abc', filename: 'Lease.pdf', endpoint_id: 'e1' }]);
    expect(safeNotifyLink(hash)).toBe(hash);
    expect(parseSourceRecordAddress(parseShellRoute(hash)))
      .toEqual({ tab: 'files', collectionSlug: 'received', recordId: 'file:abc', newVersion: true });
  });

  it.each([
    '#reception/followups/', '#reception/followups/refund', '#reception/followups/payment/x', '#connections/mail/../../settings',
    '#connections/calendar/a/b', '#data/files/remote%3A', '#data/files/other', '#chat/session/s1/answer/', '#chat/session/s1/answer/a/b',
    '#data/files/record/received/f1/new-version/x', '#data/files/record/work/f1/new-version',
    '#settings/seller/tiers/detail/t1', '#settings/backup/x', '#automation/schedules/x', '#packs/../settings', '#settings/server',
  ])('opens nothing beyond those: %s', (place) => {
    expect(safeNotifyLink(place)).toBeUndefined();
  });
});
