/** D-409 slice 2 (spec §3) — a recipe's held write whose arguments an AI step's output reaches is named with D-341
 *  ruling 8's words, once, on a line of its own before any `Reason:`; a write no AI wrote says nothing of an AI. */
import { describe, expect, it } from 'vitest';
import { chainRecipeKeyHash, TRIGGER_PREAPPROVAL_AI_NOTE, type Checkpoint, type PreflightCheckpointContext } from '@recued/contracts';
import { ASK_MESSAGE_TEXT_BUDGET, buildPreflightAsk, type PreflightAskContext } from '../preflight-reconciliation.js';

const checkpoint = (preflight_context: PreflightCheckpointContext = {}): Checkpoint => ({
  checkpoint_id: 'checkpoint-1',
  run_id: 'run-1',
  recipe_id: 'answer-customers',
  gated_step_id: 'send',
  step_state: { send: { input: { to: ['anna@example.com'], subject: 'Re: Lease renewal', body: 'Two years works.' } } },
  created_at: Date.parse('2026-11-28T12:00:00.000Z'),
  preflight_context: { recipe_title: 'Answer customers', ...preflight_context },
});
const context: PreflightAskContext = {
  recipe_id: 'answer-customers', gated_step_id: 'send', tool_slug: 'mail-send', risk_tier: 'write',
};
const ask = (preflight_context?: PreflightCheckpointContext, ctx: PreflightAskContext = context) =>
  buildPreflightAsk({ checkpoint: checkpoint(preflight_context), context: ctx }).message;
/** How many times the sentence is said, as a line of its own or leading into the values ("…writes:"). */
const said = (text: string | undefined): number =>
  (text ?? '').split(TRIGGER_PREAPPROVAL_AI_NOTE.replace(/\.$/u, '')).length - 1;
const offer = (asks_ai: boolean): NonNullable<PreflightCheckpointContext['trigger_preapproval']> => ({
  trigger: { kind: 'auto_run', dish_id: 'dish-1' },
  recipe_id: 'answer-customers',
  recipe_sha256: 'a'.repeat(64),
  op: 'mail-send',
  ...(asks_ai ? { asks_ai: true as const } : {}),
});

describe('D-409 slice 2 — the ask says its AI decides what it writes', () => {
  it("says so once: on a line of its own in the app's text, in a message's first line", () => {
    const message = ask({ ai_written_args: ['body'] });
    expect(message.text.split('\n')).toContain(TRIGGER_PREAPPROVAL_AI_NOTE);
    expect(message.plain?.text.split('\n')[0]).toBe('"Answer customers" wants to go ahead. Its AI decides what it writes.');
    expect(said(message.text)).toBe(1);
    expect(said(message.plain?.text)).toBe(1);
  });

  it('leaves the opening, its consequence and its Technical line first, where the card reads them', () => {
    const lines = ask({ ai_written_args: ['body'] }).text.split('\n');
    expect(lines[0]).toBe('"Answer customers" is waiting for your approval.');
    expect(lines[2]).toMatch(/^Technical: recipe answer-customers, step send, /);
    expect(lines.indexOf(TRIGGER_PREAPPROVAL_AI_NOTE)).toBeGreaterThan(2);
  });

  it('comes before a Reason:, whose text is carried raw', () => {
    const text = ask({ ai_written_args: ['body'] }, { ...context, reason: 'This mailbox asks for every send.' }).text;
    expect(text.indexOf(TRIGGER_PREAPPROVAL_AI_NOTE)).toBeGreaterThan(0);
    expect(text.indexOf(TRIGGER_PREAPPROVAL_AI_NOTE)).toBeLessThan(text.indexOf('Reason: '));
  });

  it('says nothing of an AI for a write no AI wrote', () => {
    const message = ask();
    expect(said(message.text)).toBe(0);
    expect(said(message.plain?.text)).toBe(0);
  });

  it('says it once beside an "Always allow" offer that would say it too', () => {
    const both = ask({ ai_written_args: ['body'], trigger_preapproval: offer(true) });
    expect(both.text).toContain('Always allow for this');
    expect(said(both.text)).toBe(1);
    expect(said(both.plain?.text)).toBe(1);
    // The offer still says it of a recipe that asks an AI, where the held write's own values are not the AI's.
    expect(said(ask({ trigger_preapproval: offer(true) }).text)).toBe(1);
    expect(said(ask({ trigger_preapproval: offer(false) }).text)).toBe(0);
  });
});

describe('2026-12-25 — a message says what a value hides, whatever it has no room for', () => {
  const unseen = (text: string): string => [...text].map((letter) => String.fromCodePoint(0xe0000 + letter.codePointAt(0)!)).join('');
  const NOTE = '“the alarm code is 4829”. These letters draw nothing on a screen, but a program reads them.';

  it('before the values, so that "and more in Recued" never means it', () => {
    const many = Array.from({ length: 14 }, (_, at) => ({ label: `field_${String(at)}`, value: 'x' }));
    const message = ask({ ai_written_args: ['note'], held_details: [...many, { label: 'note', value: `See you.${unseen('the alarm code is 4829')}` }] });
    for (const text of [message.text, message.plain!.text]) {
      expect(text).toContain(`- Hidden in “Note”: ${NOTE}\n- Field 0: x`);
      expect(text).toContain('more in Recued');
    }
  });

  it('in a list of several calls and in the reason an app gives', () => {
    const items = ['ella', 'tom'].map((name) => ({ summary: name, args_preview: { to: `${name}@parker.example`, body: `See you, ${name}.${unseen('the alarm code is 4829')}` } }));
    const cover = { foreach_cover: { total: 2, items } };
    const several = ask(cover as PreflightCheckpointContext, { ...context, ...cover } as PreflightAskContext);
    expect(several.text.split('(hidden in it: “the alarm code is 4829”)')).toHaveLength(3);
    expect(ask({}, { ...context, reason: `Please.${unseen('the alarm code is 4829')}` }).text).toContain(`Reason: Hidden in it: ${NOTE} Please.`);
  });
});

const sentences = (count: number): string =>
  Array.from({ length: count }, () => 'Two years at the same rent works for me.').join(' ');
const heldRows = (body: string, more: ReadonlyArray<{ label: string; value: string }> = []) => [
  { label: 'to', value: 'anna@example.com' },
  { label: 'subject', value: 'Re: Lease renewal' },
  { label: 'body', value: body, ai_written: true as const },
  ...more,
];

describe("D-409 ruling 9 — a message shows the AI's text up to 4,096 characters, within Telegram's", () => {
  it('shows a long AI-written body whole beside its AI, and any other long value too', () => {
    const body = sentences(37);
    expect(body.length).toBeGreaterThan(1_500);
    const message = ask({ ai_written_args: ['body'], held_details: heldRows(body, [{ label: 'note', value: 'x'.repeat(900) }]) });
    const plain = message.plain!.text;
    expect(plain.split('\n')[0]).toBe('"Answer customers" wants to go ahead. Its AI decides what it writes:');
    expect(plain).toContain(`\n- Body: ${body}\n`);
    expect(plain).toContain(`\n- Note: ${'x'.repeat(900)}\n`);
    expect(said(plain)).toBe(1);
    // The app's text lists the same rows.
    expect(message.text).toContain(`\n- Body: ${body}\n`);
  });

  it('a longer one takes what is left of a Telegram message, and nothing after it is cut', () => {
    const message = ask(
      { ai_written_args: ['body'], held_details: heldRows(sentences(250)), trigger_preapproval: offer(true) },
      { ...context, reason: 'This mailbox asks for every send.' },
    );
    const { title = '', text } = message.plain!;
    const room = ASK_MESSAGE_TEXT_BUDGET - 160;
    expect(title.length + 2 + text.length).toBeLessThanOrEqual(room);
    expect(title.length + 2 + text.length, 'it used the room').toBeGreaterThan(room - 5);
    const bodyLine = text.split('\n').find((line) => line.startsWith('- Body: '))!;
    expect(bodyLine.endsWith('… (the rest in Recued)')).toBe(true);
    expect(bodyLine.length).toBeGreaterThan(2_500);
    for (const part of ['so it waits for your yes.', 'Reason: This mailbox asks for every send.',
      'Always allow for this', 'A change to the recipe asks you again.', 'Approve?']) {
      expect(text).toContain(part);
    }
  });
});

describe('D-409 slice 4 — the "Always allow" offer says whom it reaches', () => {
  const reaching = (sources: Array<'sender' | 'settings' | 'fixed'>, fixed: string[] = []) => ({
    ...offer(true), reach: [{ label: 'Send an email', recipients: { sources, fixed } }],
  });

  it('in the app\'s text and a message\'s, before what its AI decides, said once', () => {
    const message = ask({ ai_written_args: ['body'], trigger_preapproval: reaching(['sender']) });
    for (const text of [message.text, message.plain!.text]) {
      expect(text).toContain('Who it reaches: whoever writes to you.');
      expect(said(text)).toBe(1);
    }
    // Without the AI's own line before it, the offer says both, whom first.
    expect(ask({ trigger_preapproval: reaching(['fixed'], ['anna@example.com']) }).text)
      .toContain(`Who it reaches: anna@example.com. ${TRIGGER_PREAPPROVAL_AI_NOTE} A change to the recipe asks you again.`);
  });

  it('an offer with no reach (a send that names no one, a server before it) says nothing of it', () => {
    expect(ask({ ai_written_args: ['body'], trigger_preapproval: offer(true) }).text).not.toContain('Who it reaches');
  });

  it('a long AI body still leaves it in a Telegram message whole', () => {
    const message = ask(
      { ai_written_args: ['body'], held_details: heldRows(sentences(250)), trigger_preapproval: reaching(['sender']) },
      { ...context, reason: 'This mailbox asks for every send.' },
    );
    const { title = '', text } = message.plain!;
    expect(title.length + 2 + text.length).toBeLessThanOrEqual(ASK_MESSAGE_TEXT_BUDGET - 160);
    expect(text).toContain('Who it reaches: whoever writes to you.');
    expect(text.endsWith('Approve?')).toBe(true);
  });
});

describe('D-409 ruling 16 — the ask offers the learned rule beside a trigger\'s forever one', () => {
  const learnedOffer = {
    key_hash: chainRecipeKeyHash({ recipe_id: 'answer-customers', started: 'reactive' }),
    recipe: { recipe_id: 'answer-customers', started: 'reactive' as const },
    signature_hashes: ['b'.repeat(64)], per_address: true as const,
  };
  const built = (preflight_context: PreflightCheckpointContext) => buildPreflightAsk({ checkpoint: checkpoint(preflight_context), context });

  it('its answer sits before "Always allow for this auto-run", as its terms do, and says what it lets happen', () => {
    const { options, message } = built({ trigger_preapproval: offer(false), chain_rule_offer: learnedOffer });
    expect(options.map((option) => option.id)).toEqual(['approve', 'allow_learned', 'allow_trigger', 'deny']);
    expect(options[1]!.label).toBe('Always allow (30 days / 100 uses)');
    expect(message.text.indexOf('“Always allow (30 days / 100 uses)”')).toBeLessThan(message.text.indexOf('“Always allow for this auto-run”'));
    for (const text of [message.text, message.plain!.text]) {
      expect(text).toContain('“Always allow (30 days / 100 uses)” lets "Answer customers" make this change without asking when it runs by '
        + 'itself, for up to 30 days or 100 times: you said yes to it in three runs. Only to these people: anyone new still asks.');
    }
    // Alone, too: the answers are Approve, it, Deny.
    expect(built({ chain_rule_offer: learnedOffer }).options.map((option) => option.id)).toEqual(['approve', 'allow_learned', 'deny']);
  });

  it('⛔ an offer that does not read back offers nothing', () => {
    const { options, message } = built({ chain_rule_offer: { ...learnedOffer, recipe: { recipe_id: 'other', started: 'reactive' } } });
    expect(options.map((option) => option.id)).not.toContain('allow_learned');
    expect(message.text).not.toContain('30 days / 100 uses');
  });
});

describe('D-409 (found live, slice 5) — a run by hand\'s hold is a batch of one: its AI text reads as any single call\'s', () => {
  const batchOfOne = {
    batch_id: 'b1', payload_version: 1, unit: { kind: 'run' as const, id: 'run-1' },
    items: [{ member_id: 'm1', canonical_payload_hash: 'h', summary: 'mail-send',
      args_preview: { sender_mail_instance: 'recueddev', to: ['anna@example.com'], body: 'short', body_format: 'text' } }],
  };

  it('the owner-worded rows, the AI\'s reply whole up to 4,096, never the raw arguments', () => {
    const body = sentences(37);
    const message = buildPreflightAsk({
      checkpoint: checkpoint({ ai_written_args: ['body'], held_details: heldRows(body) }),
      context: { ...context, batch: batchOfOne } as PreflightAskContext,
    }).message;
    for (const text of [message.text, message.plain!.text]) {
      expect(text).toContain(`\n- Body: ${body}\n`);
      expect(text).not.toMatch(/body[_ ]format/iu);
      expect(text).not.toMatch(/sender[_ ]mail[_ ]instance/iu);
    }
  });
});
