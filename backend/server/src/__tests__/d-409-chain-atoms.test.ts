/** D-409 slice 3 — what a recipe's write is learned as, and matched by (`chainCallAtoms`): one atom per address it
 *  names (ruling 4, *"The pin is per address"*), each with its sender and the record it changes, never the email it
 *  answers or what it attaches. Each case that splits is paired with one that must not. */

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { CHAIN_RECIPIENT_PIN, chainRecipeKeyHash, chainRecipeStartOf, chainRequestKeyHash, type ExecutionSource } from '@recued/contracts';

import { chainCallPinLabels } from '../chain-call-name.js';
import { chainRecipeRuleEndedByUndoNotice, chainRecipeRuleSuggestedNotice } from '../chain-evidence.js';
import { chainCallAtoms, chainStepSignature } from '../chain-signature.js';

const step = (args: Record<string, unknown>, destructive = false) => chainStepSignature({
  recipe_id: 'reply', recipe_source_hash: 'h1', ingredient: 'mail-send', destructive, args,
});
const atomsOf = (args: Record<string, unknown>) => chainCallAtoms(step(args), args);

describe('D-409 slice 3 — a write learned per address', () => {
  it('a send to two people and a Cc is three atoms, each with its sender; the email it answers is in none', () => {
    const args = {
      sender_mail_instance: 'recueddev', to: ['Ann@Example.com', 'ben@example.com'], cc: ['carol@example.com'], bcc: [],
      subject: 'Re: Lease', body: 'Two years works.', in_reply_to: '<landlord-1@mail.example.com>',
      references: ['<landlord-0@mail.example.com>', '<landlord-1@mail.example.com>'], thread_id: 'thread-9',
      attachments: [{ temp_id: 'tmp-1' }, 'file_77'], reconciliation_id: 'rec_123',
    };
    const atoms = atomsOf(args);
    expect(atoms.map((atom) => atom.pins)).toEqual([
      { [CHAIN_RECIPIENT_PIN]: ['ann@example.com'], sender_mail_instance: ['recueddev'] },
      { [CHAIN_RECIPIENT_PIN]: ['ben@example.com'], sender_mail_instance: ['recueddev'] },
      { [CHAIN_RECIPIENT_PIN]: ['carol@example.com'], sender_mail_instance: ['recueddev'] },
    ]);
    expect(new Set(atoms.map((atom) => atom.op))).toEqual(new Set([step(args).op]));
    // The same people, another email answered and other files: the same atoms.
    expect(atomsOf({ ...args, in_reply_to: '<landlord-2@mail.example.com>', references: [], thread_id: 'thread-10',
      attachments: [], reconciliation_id: 'rec_124' })).toEqual(atoms);
  });

  it('one address in two fields is one atom; a list in one string splits; a sender\'s own address is no recipient', () => {
    expect(atomsOf({ from: 'Me@Example.com', to: 'ann@example.com, ben@example.com', bcc: ['ann@example.com'] })
      .map((atom) => atom.pins)).toEqual([
      { from: ['me@example.com'], [CHAIN_RECIPIENT_PIN]: ['ann@example.com'] },
      { from: ['me@example.com'], [CHAIN_RECIPIENT_PIN]: ['ben@example.com'] },
    ]);
  });

  it('a record it changes stays on every atom: an invite\'s update is per event and per guest', () => {
    expect(atomsOf({ event_id: 'evt_1', attendees: [{ email: 'ann@example.com' }, { email: 'ben@example.com' }] })
      .map((atom) => atom.pins)).toEqual([
      { event_id: ['evt_1'], [CHAIN_RECIPIENT_PIN]: ['ann@example.com'] },
      { event_id: ['evt_1'], [CHAIN_RECIPIENT_PIN]: ['ben@example.com'] },
    ]);
  });

  it('⛔ a message\'s id is never an address, wherever it sits', () => {
    expect(atomsOf({ to: ['ann@example.com'], original: '<abc@mail.example.com>' }).map((atom) => atom.pins))
      .toEqual([{ [CHAIN_RECIPIENT_PIN]: ['ann@example.com'] }]);
  });

  it('a write that names no address is one atom, its whole call; a delete is its call', () => {
    const update = { deal_id: 'deal_9', amount: 1200 };
    expect(atomsOf(update)).toEqual([step(update)]);
    const remove = { record_id: 'deal_9', to: ['ann@example.com'] };
    expect(chainCallAtoms(step(remove, true), remove)).toEqual([step(remove, true)]);
  });
});

describe('D-409 slice 3 — the key a recipe\'s runs learn under', () => {
  const byHand: ExecutionSource = { channel: 'user', actor: 'user_self', user_id: 'owner-1', client_token_id: 'client-1' };
  it('by hand, on a schedule, or by itself on an event; never a door, an AI app or a scheduled prompt', () => {
    expect(chainRecipeStartOf(byHand)).toBe('by_hand');
    expect(chainRecipeStartOf({ channel: 'schedule', actor: 'system', cron: '0 9 * * *', source_recipe: 'reply' })).toBe('schedule');
    expect(chainRecipeStartOf({ channel: 'reactive', actor: 'system', event_kind: 'mail.created', source_recipe: 'reply' })).toBe('reactive');
    expect(chainRecipeStartOf({ channel: 'webhook', actor: 'anonymous', ingress_id: 'whi_1' } as unknown as ExecutionSource)).toBeUndefined();
    expect(chainRecipeStartOf({ channel: 'mcp', actor: 'contracted_user', agent_id: 'a', tool_call_id: 't', mcp_token_id: 'm', contract_id: 'c' }))
      .toBeUndefined();
    expect(chainRecipeStartOf({ channel: 'chat', actor: 'user_self', chat_session_id: 'c1', user_id: 'owner-1' })).toBeUndefined();
    expect(chainRecipeStartOf({ ...byHand, contract_id: 'household-1' })).toBeUndefined();
  });

  it('each way of starting a recipe is its own key, and none is a chat request\'s', () => {
    const keys = (['by_hand', 'schedule', 'reactive'] as const).map((started) => chainRecipeKeyHash({ recipe_id: 'reply', started }));
    expect(new Set([...keys, chainRecipeKeyHash({ recipe_id: 'other', started: 'by_hand' }), chainRequestKeyHash('reply')]).size).toBe(5);
  });
});

describe('D-409 slice 3 — how a recipe\'s learned send is named, and what the owner is told', () => {
  const mailboxes = () => [{ name: 'recueddev', address: 'recued.dev@gmail.com', provider: 'Gmail' }] as never;

  it('its mailbox by the address its ask card shows; none without the server\'s mailboxes', async () => {
    const signature = { op: 'step:reply@h1|mail-send||', pins: { [CHAIN_RECIPIENT_PIN]: ['ann@example.com'], sender_mail_instance: ['recueddev'] } };
    expect(await chainCallPinLabels(signature, undefined, undefined, mailboxes))
      .toEqual({ sender_mail_instance: { recueddev: 'recued.dev@gmail.com (Gmail)' } });
    expect(await chainCallPinLabels(signature, undefined, undefined)).toBeUndefined();
    // The server composes Contracts with them.
    const source = readFileSync(new URL('../serve/compose-listeners.ts', import.meta.url), 'utf8');
    const at = source.indexOf('labelChainCall: (signature) => chainCallPinLabels(');
    expect(at).toBeGreaterThan(-1);
    expect(source.slice(at, at + 400)).toContain('execution.executeDeps.listSendCapableMailboxes),');
  });

  it('the notices name the recipe and how it is started, and never the owner\'s words', () => {
    const hand = chainRecipeRuleSuggestedNotice({ recipe_id: 'reply', started: 'by_hand' }, 'Reply to the landlord');
    expect(hand.text).toMatch(/^When you run "Reply to the landlord" yourself, you have said yes to the same changes in three runs this month\./u);
    expect(hand.text).toContain('A send goes without asking only to the people you said yes to.');
    expect(chainRecipeRuleSuggestedNotice({ recipe_id: 'file-bill', started: 'schedule' }, undefined).text)
      .toMatch(/^When "file-bill" runs on its schedule,/u);
    expect(chainRecipeRuleSuggestedNotice({ recipe_id: 'watch', started: 'reactive' }, 'Watch mail').text)
      .toMatch(/^When "Watch mail" runs by itself,/u);
    expect(chainRecipeRuleEndedByUndoNotice({ recipe_id: 'reply', started: 'by_hand' }, 'Reply to the landlord').text)
      .toBe('You undid a change "Reply to the landlord" made. The rule that let it make that change without asking has '
        + 'ended, so Recued asks again. It may suggest the rule again after you approve it in three more runs.');
  });
});
