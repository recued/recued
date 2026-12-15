/** D-410 ruling 28 — an IMAP mailbox's pinned checker: what the owner's email carrying a code comes to
 *  (`checkerPinOutcome`), the store that keeps it (`createMailCheckerPinStore`), and the sender check reading it
 *  (`mailboxSenderCheck`), over a real database. Found by slice 11's forged senders, 2026-12-11: on an IMAP server that
 *  adds no stamp, a pass the sender planted passed. */
import Database from 'better-sqlite3';
import { MAIL_CHECKER_PIN_ATTEMPTS_MAX, MAIL_CHECKER_PIN_CODE_TTL_MS } from '@recued/contracts';
import { afterEach, describe, expect, it } from 'vitest';

import { checkerPinOutcome } from '../checker-pin.js';
import { mailboxSenderCheck, unpinnedImapMailboxes } from '../sender-check.js';
import type { CanonicalMessage } from '../../collections/mail/provider.js';
import { createMailCheckerPinStore } from '../../storage/mail-checker-pin-store.js';

const MAILBOX = 'shop@owner.example';
const OWNER_ELSEWHERE = 'Me <me@personal.example>';
const stamp = (checker: string, result: 'pass' | 'fail', domain = 'personal.example') =>
  `${checker}; spf=${result} smtp.mailfrom=${domain}; dkim=${result} header.i=@${domain}; dmarc=${result} header.from=${domain}`;
const email = (opts: {
  from?: string; subject?: string; text?: string; html?: string; stamp?: string; id?: string;
}): CanonicalMessage => ({
  source_id: opts.id ?? 'uid-1@INBOX', from: opts.from ?? OWNER_ELSEWHERE, to: [MAILBOX], cc: [], subject: opts.subject ?? '',
  body_text: opts.text ?? '', ...(opts.html !== undefined ? { body_html: opts.html } : {}),
  headers: opts.stamp !== undefined ? { 'authentication-results': opts.stamp } : {},
  ...(opts.id !== undefined ? { rfc_message_id: `<${opts.id}>` } : {}),
}) as unknown as CanonicalMessage;

describe('D-410 ruling 28 — what an email carrying a pin\'s code comes to', () => {
  const code = '204811';
  it('no code is mail like any other; a code-shaped subject that is not it, a try', () => {
    expect(checkerPinOutcome(email({ subject: 'Hello', stamp: stamp('mx.mailhost.example', 'pass') }), code, MAILBOX))
      .toEqual({ kind: 'none' });
    expect(checkerPinOutcome(email({ subject: 'Code 999999' }), code, MAILBOX)).toEqual({ kind: 'try' });
    // A longer number is not the code.
    expect(checkerPinOutcome(email({ subject: 'Order 12048112' }), code, MAILBOX)).toEqual({ kind: 'none' });
  });

  it('the code\'s email pins the checker that stamped it, in its subject, its text or its HTML', () => {
    for (const where of [{ subject: `Pin ${code}` }, { text: `the code is ${code}.` }, { html: `<p>Code: <b>${code}</b></p>` }]) {
      expect(checkerPinOutcome(email({ ...where, stamp: stamp('mx.mailhost.example', 'pass') }), code, MAILBOX))
        .toEqual({ kind: 'pinned', checker: 'mx.mailhost.example' });
    }
    // Who stamped it is the proof, not what it found: the owner's other address failing its own check still pins.
    expect(checkerPinOutcome(email({ subject: code, stamp: stamp('mx.mailhost.example', 'fail') }), code, MAILBOX))
      .toEqual({ kind: 'pinned', checker: 'mx.mailhost.example' });
  });

  it('no stamp: the server adds none; its own address, or a stamp by its sending provider alone, pins nothing', () => {
    expect(checkerPinOutcome(email({ subject: code }), code, MAILBOX)).toEqual({ kind: 'no_stamp' });
    expect(checkerPinOutcome(email({ subject: code, from: MAILBOX, stamp: stamp('mx.mailhost.example', 'pass') }), code, MAILBOX))
      .toEqual({ kind: 'failed', failure: 'own_address' });
    expect(checkerPinOutcome(email({ subject: code, stamp: stamp('mx.personal.example', 'pass') }), code, MAILBOX))
      .toEqual({ kind: 'failed', failure: 'foreign_check' });
    // No sender: nobody's proof.
    expect(checkerPinOutcome(email({ subject: code, from: '' }), code, MAILBOX)).toEqual({ kind: 'try' });
  });
});

describe('D-410 ruling 28 — the pin store, and the sender check reading it', () => {
  const dbs: Database.Database[] = [];
  afterEach(() => { for (const db of dbs.splice(0)) db.close(); });
  const fresh = () => {
    const db = new Database(':memory:');
    dbs.push(db);
    let clock = 1_000_000;
    const pins = createMailCheckerPinStore(db, () => clock);
    return { db, pins, tick: (ms: number) => { clock += ms; } };
  };
  const imap = { provider_kind: 'imap' as const, account_email: MAILBOX };
  const customer = (planted: string) => email({ from: 'Ana <ana@shop.example>', subject: 'Hours?', stamp: planted, id: 'c-1@shop.example' });

  it('unpinned, a planted pass reads unknown; the owner\'s code email pins the server\'s checker, and its pass counts', () => {
    const { pins } = fresh();
    const check = mailboxSenderCheck(pins);
    expect(pins.get(MAILBOX)).toEqual({ state: 'unpinned' });
    expect(check(customer(stamp('mx.mailhost.example', 'pass', 'shop.example')), imap)).toBe('unknown');
    const waiting = pins.start(MAILBOX, 'shop');
    expect(waiting).toMatchObject({ state: 'waiting', expires_at: 1_000_000 + MAIL_CHECKER_PIN_CODE_TTL_MS });
    const code = (waiting as { code: string }).code;
    expect(code).toMatch(/^\d{6}$/u);
    // Waiting: still unknown.
    expect(check(customer(stamp('mx.mailhost.example', 'pass', 'shop.example')), imap)).toBe('unknown');
    const own = email({ subject: `Pin ${code}`, stamp: stamp('mx.mailhost.example', 'pass'), id: 'pin-1@personal.example' });
    expect(check(own, imap)).toBe('pass');
    expect(pins.get(MAILBOX)).toEqual({ state: 'pinned', checker: 'mx.mailhost.example', pinned_at: 1_000_000 });
    expect(pins.checkerOf(MAILBOX.toUpperCase())).toBe('mx.mailhost.example');
    // Its own email, by the Message-ID as the mailbox stores it, is the owner's; another is not.
    expect(pins.isPinEmail(MAILBOX, 'pin-1@personal.example')).toBe(true);
    expect(pins.isPinEmail(MAILBOX, 'c-1@shop.example')).toBe(false);
    expect(pins.isPinEmail(MAILBOX, undefined)).toBe(false);
    // Pinned: a pass by the server's checker counts; one in another checker's name does not; a fail still counts.
    expect(check(customer(stamp('mx2.mailhost.example', 'pass', 'shop.example')), imap)).toBe('pass');
    expect(check(customer(stamp('mx.evil.example', 'pass', 'shop.example')), imap)).toBe('unknown');
    expect(check(customer(stamp('mx.evil.example', 'fail', 'shop.example')), imap)).toBe('fail');
    // Another mailbox is pinned apart.
    expect(check(customer(stamp('mx.mailhost.example', 'pass', 'shop.example')), { ...imap, account_email: 'other@owner.example' }))
      .toBe('unknown');
    // Gmail's needs no pin.
    expect(check(customer(stamp('mx.google.com', 'pass', 'shop.example')), { provider_kind: 'gmail', account_email: MAILBOX }))
      .toBe('pass');
  });

  it('a server that adds no stamp is told apart, and nothing passes there', () => {
    const { pins } = fresh();
    const check = mailboxSenderCheck(pins);
    const code = (pins.start(MAILBOX, 'shop') as { code: string }).code;
    expect(check(email({ subject: code }), imap)).toBe('unknown');
    expect(pins.get(MAILBOX)).toEqual({ state: 'no_stamp', at: 1_000_000 });
    expect(check(customer(stamp('mx.mailhost.example', 'pass', 'shop.example')), imap)).toBe('unknown');
  });

  it('a code runs out, and tries spend it; starting again replaces a pin; forgetting drops it', () => {
    const late = fresh();
    const code = (late.pins.start(MAILBOX, 'shop') as { code: string }).code;
    late.tick(MAIL_CHECKER_PIN_CODE_TTL_MS);
    expect(late.pins.get(MAILBOX)).toMatchObject({ state: 'failed', failure: 'expired' });
    expect(late.pins.arrived(email({ subject: code, stamp: stamp('mx.mailhost.example', 'pass') }), MAILBOX)).toBe(false);
    expect(late.pins.checkerOf(MAILBOX)).toBeUndefined();

    const guessed = fresh();
    const real = (guessed.pins.start(MAILBOX, 'shop') as { code: string }).code;
    const wrong = real === '000000' ? '111111' : '000000';
    for (let i = 0; i < MAIL_CHECKER_PIN_ATTEMPTS_MAX; i += 1) {
      expect(guessed.pins.arrived(email({ subject: wrong, stamp: stamp('mx.evil.example', 'pass') }), MAILBOX)).toBe(false);
    }
    expect(guessed.pins.get(MAILBOX)).toMatchObject({ state: 'failed', failure: 'attempts' });
    // Spent: even the right code pins nothing now.
    expect(guessed.pins.arrived(email({ subject: real, stamp: stamp('mx.mailhost.example', 'pass') }), MAILBOX)).toBe(false);
    expect(guessed.pins.checkerOf(MAILBOX)).toBeUndefined();

    const again = fresh();
    const first = (again.pins.start(MAILBOX, 'shop') as { code: string }).code;
    again.pins.arrived(email({ subject: first, stamp: stamp('mx.mailhost.example', 'pass') }), MAILBOX);
    expect(again.pins.checkerOf(MAILBOX)).toBe('mx.mailhost.example');
    again.pins.start(MAILBOX, 'shop');
    expect(again.pins.checkerOf(MAILBOX)).toBeUndefined();
    again.pins.forget(MAILBOX);
    expect(again.pins.get(MAILBOX)).toEqual({ state: 'unpinned' });
    const second = (again.pins.start(MAILBOX, 'shop') as { code: string }).code;
    again.pins.arrived(email({ subject: second, stamp: stamp('mx.mailhost.example', 'pass') }), MAILBOX);
    again.pins.forgetMailbox('shop');
    expect(again.pins.get(MAILBOX)).toEqual({ state: 'unpinned' });
  });

  it('What it does names the IMAP mailboxes whose checker is not pinned, by address, else by name', () => {
    const { pins } = fresh();
    const boxes = [
      { slug: 'shop', accountEmail: MAILBOX, provider: { kind: 'imap' } },
      { slug: 'work', accountEmail: 'me@owner.example', provider: { kind: 'gmail' } },
      { slug: 'old', accountEmail: ' ', provider: { kind: 'imap' } },
    ];
    expect(unpinnedImapMailboxes(boxes, pins)).toEqual([MAILBOX, 'old']);
    expect(unpinnedImapMailboxes(boxes, undefined)).toEqual([MAILBOX, 'old']);
    const code = (pins.start(MAILBOX, 'shop') as { code: string }).code;
    pins.arrived(email({ subject: code, stamp: stamp('mx.mailhost.example', 'pass') }), MAILBOX);
    expect(unpinnedImapMailboxes(boxes, pins)).toEqual(['old']);
  });

  it('a row that does not parse pins nothing', () => {
    const { db, pins } = fresh();
    db.prepare(`INSERT INTO mail_checker_pin (address, slug, state, at) VALUES (?, 'shop', 'pinned', 1)`).run(MAILBOX);
    expect(pins.get(MAILBOX)).toEqual({ state: 'unpinned' });
    db.prepare(`UPDATE mail_checker_pin SET state = 'failed', failure = 'odd' WHERE address = ?`).run(MAILBOX);
    expect(pins.get(MAILBOX)).toEqual({ state: 'unpinned' });
    expect(pins.checkerOf(MAILBOX)).toBeUndefined();
  });
});
