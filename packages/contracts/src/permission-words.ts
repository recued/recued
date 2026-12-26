/** What a permission a pack or a recipe asks for lets it do, in a person's words: one list for the app and the
 *  marketplace.
 *
 *  ⛔ The marketplace's page had words for these codes and the app's install page printed the codes: the same pack asked
 *  to "Send notifications" on one and for `notification_send` on the other (a story, 2026-12-22). */

import { BULK_PACK_INSTALL_PERMISSION } from './bulk-pack.js';
import {
  AUDIT_READ_PERMISSION,
  CONNECTION_READ_PERMISSION_PREFIX,
  ENRICHMENT_WRITE_PERMISSION,
  MAIL_SEND_PERMISSION,
  MEMORY_READ_PERMISSION,
  NOTIFICATION_SEND_PERMISSION,
} from './memory.js';
import { signInLabel } from './operation-phrase.js';

const WORDS: Readonly<Record<string, string>> = {
  [MEMORY_READ_PERMISSION]: 'Read your memory',
  [AUDIT_READ_PERMISSION]: 'Read the log of what ran',
  [ENRICHMENT_WRITE_PERMISSION]: 'Save facts it works out about your records',
  read_enrichment: 'Read the facts worked out about your records',
  [NOTIFICATION_SEND_PERMISSION]: 'Send notifications',
  [MAIL_SEND_PERMISSION]: 'Send email',
  read_contact: 'Read your contacts',
  read_calendar: 'Read your calendar',
  read_mail: 'Read your mail',
};

const CONNECTION_WRITE_PERMISSION_PREFIX = 'write_connection_';

/** The words for one declared code, or null for the one every install grants by itself
 *  (`install_bulk_pack`), which tells nobody anything.
 *
 *  ⛔ `Object.hasOwn`, not an index or `in`: a code is a publisher's text, and a bare lookup finds `toString` and
 *  `constructor` on the prototype.
 *
 *  @param serviceName how the page writes a service's name; without one, as its sign-in is called. */
export const permissionWords = (
  code: string,
  serviceName: (vendor: string) => string = (vendor) => signInLabel(vendor, vendor, []),
): string | null => {
  if (code === BULK_PACK_INSTALL_PERMISSION) return null;
  if (Object.hasOwn(WORDS, code)) return WORDS[code]!;
  const service = (prefix: string): string | null =>
    code.startsWith(prefix) && code.length > prefix.length ? serviceName(code.slice(prefix.length)) : null;
  const read = service(CONNECTION_READ_PERMISSION_PREFIX);
  if (read !== null) return `Read your ${read} connection`;
  const write = service(CONNECTION_WRITE_PERMISSION_PREFIX);
  if (write !== null) return `Write to your ${write} connection`;
  const words = code.replace(/[_-]+/g, ' ').trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
};
