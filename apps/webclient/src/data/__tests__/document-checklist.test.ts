/** 2026-12-24 — a reminder about missing documents makes a link of its own, so "Share checklist…" can show one the owner never
 *  made, and "Revoke link" can close more than the one it shows. The dialog says both before the owner presses it; that it
 *  paints these lines is in `e2e/document-upload-request.spec.ts`. */
import { expect, it } from 'vitest';

import { checklistLinkNotes } from '../document-checklist.js';

it('says where the link came from and what else “Revoke link” closes, and nothing about a link the owner shared', () => {
  expect(checklistLinkNotes({})).toEqual([]);
  expect(checklistLinkNotes({ from_reminder: true })).toEqual(['Your client got this link in a reminder email.']);
  expect(checklistLinkNotes({ from_reminder: true, older_links: 1 })).toEqual(['Your client got this link in a reminder email.',
    'An older link still works too. “Revoke link” ends both.']);
  expect(checklistLinkNotes({ older_links: 3 })).toEqual(['3 older links still work too. “Revoke link” ends them all.']);
});
