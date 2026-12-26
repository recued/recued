// No composed test has an IMAP mailbox. Check that the server and the local mail
// fixture wire every reader to the same checker-pin store.
import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

describe('⛔ D-410 ruling 28 — the server\'s one pin store reaches every reader: the composition is read, since no composed test has an IMAP mailbox', () => {
  const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8');
  it('made once, beside the chat door\'s, and handed to the mail stack, the rpc and the AI automation', () => {
    const context = read('../serve/compose-collection-context.ts');
    expect(context.match(/createMailCheckerPinStore\(db\)/gu)).toHaveLength(1);
    // The mail stack: each IMAP message's check reads it, and a deleted mailbox's pin goes with it.
    expect(context).toMatch(/\n\s*\.\.\.\(mailCheckerPins \? \{ checkerPins: mailCheckerPins \} : \{\}\),\n/u);
    expect(context).toMatch(/\n\s*mailCheckerPins\?\.forgetMailbox\(slug\);\n/u);
    expect(read('../composition/bin/wire-mail-stack.ts')).toMatch(/\n\s*senderCheck: mailboxSenderCheck\(deps\.checkerPins\),\n/u);
    const listeners = read('../serve/compose-listeners.ts');
    // The rpc's `collection.mail.checker_pin.*`.
    expect(listeners).toMatch(/\n\s*\.\.\.\(collection\.mailCheckerPins \? \{ mailCheckerPins: collection\.mailCheckerPins \} : \{\}\),\n/u);
    // The AI automation's: inside its composition, as the composed tests' server hands it.
    const call = listeners.indexOf('? composeAiAutomation({');
    const pinsAt = listeners.indexOf('...(collection.mailCheckerPins ? { checkerPins: collection.mailCheckerPins } : {}),', call);
    expect(call).toBeGreaterThan(-1);
    expect(pinsAt).toBeGreaterThan(call);
    expect(listeners.slice(call, pinsAt)).not.toMatch(/\n {6}\}\)\n/u);
    // 2026-12-24 — whether the mailbox a tenant's email reached is one of them, which its notice says.
    expect(read('../serve/compose-ai-automation.ts')).toMatch(new RegExp('\\n\\s*unpinnedMailbox: \\(slug\\) => unpinnedImapMailboxes\\('
      + 'mailboxes\\(\\)\\.filter\\(\\(box\\) => box\\.slug === slug\\), input\\.checkerPins\\)\\.length > 0,\\n', 'u'));
    expect(read('./helpers/mail-facts-live-server.ts'))
      .toMatch(/\n\s*\.\.\.\(collection\.mailCheckerPins \? \{ checkerPins: collection\.mailCheckerPins \} : \{\}\),\n/u);
  });
});
