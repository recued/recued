/** D-410 slice 4b — "Get Reply Desk" (§17.3; ruling 13): a message about answering the owner's customers offers the
 *  pack that ships the AI automation answering them, as D-405's prompt hints do, one step per answer. The offer's
 *  facts are fakes here; the real wire's (the owner's switch, the catalogue, what is installed, "Not now", the
 *  owner's own turn) are pinned in `d-404-thing-steps-composition.test.ts`, the turn's in
 *  `d-405-setup-hint-turn.test.ts`. */
import Database from 'better-sqlite3';
import { describe, expect, it, vi } from 'vitest';
import { chatHintKeyOfOffer, type ChatSetupFeature, type InstallOffer } from '@recued/contracts';

import {
  answersCustomers, featureStepSentence, promptSetupStep, REPLY_DESK_PACK, replyDeskStepSentence, setupStepKeysOf,
  type PromptSetupDeps,
} from '../next-steps/prompt-steps.js';
import { assetTypes } from '../situations/asset-types.js';

const BUILT_IN_TYPES = assetTypes(new Database(':memory:')).list();

/** The pack as the public catalogue lists it (2026-12-04). */
const DESK: InstallOffer = {
  kind: 'pack', slug: 'customer-support-reply-desk', name: 'Customer Support / Reply Desk', publisher: 'recued-core', recipes: [],
};

describe('answersCustomers', () => {
  it('a word of answering that leads to a customer', () => {
    for (const message of [
      'Can you help me answer my customers faster?',
      'Help me reply to this customer',
      'I want to automatically reply to customers',
      'We need to respond to all of our new clients within a day',
      'Should I respond to the buyer’s complaint?',
      'Write a reply to my client about the invoice',
      'How long do I usually take answering customers?',
      'How do I set up auto-replies for my customers?',
    ]) expect(answersCustomers(message), message).toBe(true);
  });

  it('a customer\'s mail, mail from a customer, or the owner\'s own support, with a word of working it', () => {
    for (const message of [
      'Can you help me answer my customers\' emails faster?',
      'Our customer emails take hours to answer',
      'How can I respond faster to customer emails?',
      'Summarize my customer emails and draft replies',
      'Can we automate our customer support?',
      'Set up something to handle our customer service',
      'Can AI answer emails from my customers?',
      'Is there a way to handle client questions automatically?',
      'I get so many customer e-mails, can you help me handle them?',
      'Help me answer customer support tickets',
      'Our customer service is slow to respond',
      'Customer service automation for my shop',
    ]) expect(answersCustomers(message), message).toBe(true);
  });

  it('⛔ never a customer who answers, mail to customers, or a desk the owner is a customer of', () => {
    for (const message of [
      'Did my customer reply to my email about the invoice?',
      'Any replies from my clients today?',
      'Did any of my customers respond?',
      'Email my customers about the sale',
      'Draft an email to my client about the invoice',
      'Summarize my customer emails',
      'What is the customer service number for my bank?',
      'I need to contact Amazon customer support',
      // A desk the owner is the customer of, though a word of answering is there.
      'Answer my email from the customer service team at Delta',
      'reply to customer support about my broken phone',
      'I need to reply to Comcast customer service about my bill',
      'Answer this question: who is my best customer?',
      'Reply to Anna’s email',
      'Write me a poem about my weekend',
    ]) expect(answersCustomers(message), message).toBe(false);
  });
});

describe('the line the model reads', () => {
  it('says what the pack does, the link as the owner sees it, the request done first, and no claim', () => {
    expect(replyDeskStepSentence(DESK.name)).toBe('The pack "Customer Support / Reply Desk" is not installed: its AI '
      + 'automation answers emails from the owner\'s customers, and starts by asking the owner before every reply. In the '
      + 'app, the link "Get Customer Support / Reply Desk" under your answer gets it. Do what they asked first, just as '
      + 'you would without this note. Then add one sentence of your own, to them: that this pack can answer such emails '
      + 'for them, and that the link below gets it. Never say it is installed or switched on until it is.');
    // The link is quoted as the app labels an offer (`Get ${offer.name}`, `apps/webclient/src/chat/install-offers.ts`).
    expect(replyDeskStepSentence(DESK.name)).toContain(`"Get ${DESK.name}"`);
    // ⛔ What the model is told to say is in words right for the owner: live, it pasted "say this" whole, and gave
    // "the link under your answer" back to the owner word for word.
    expect(replyDeskStepSentence(DESK.name)).not.toMatch(/\bsay this\b/u);
    const toSay = replyDeskStepSentence(DESK.name).split('Then add one sentence of your own, to them: ')[1]!;
    expect(toSay).toContain('the link below gets it');
    expect(toSay).not.toMatch(/your answer|the owner/u);
  });
});

/** Fakes for the probe: mail connected unless said (null: the owner's switches do not let chat say), and the offer
 *  (null: the switch is off, the pack installed or not listed, or "Not now"). */
const deps = (opts: { offer?: InstallOffer | null; mail?: boolean | null; desk?: false } = {}) => {
  const replyDeskOffer = vi.fn(async () => (opts.offer === undefined ? DESK : opts.offer));
  const featureConnected = vi.fn((feature: ChatSetupFeature) => (feature === 'mail' ? opts.mail ?? true : true));
  const search = vi.fn(async () => ({ ok: true as const, result: { entities: [], total: 0 } }));
  const built: PromptSetupDeps = {
    types: () => BUILT_IN_TYPES, search, featureConnected, ...(opts.desk === false ? {} : { replyDeskOffer }),
  };
  return { built, replyDeskOffer, search };
};

describe('promptSetupStep — "Get Reply Desk"', () => {
  it('the offer, its line and its key: the offer\'s own, so "Not now" and never twice hold as for any offer', async () => {
    const { built } = deps();
    expect(await promptSetupStep('Can you help me answer my customers\' emails faster?', built)).toEqual({
      fixes: [], offers: [DESK], line: replyDeskStepSentence(DESK.name), key: 'offer:pack:customer-support-reply-desk',
    });
    expect(chatHintKeyOfOffer(DESK)).toBe('offer:pack:customer-support-reply-desk');
    expect(REPLY_DESK_PACK).toBe(`${DESK.publisher}.${DESK.slug}`);
  });

  it('⛔ none for a message not about the owner\'s own, or not about answering customers: the offer is not asked', async () => {
    const { built, replyDeskOffer } = deps();
    expect(await promptSetupStep('How do companies answer customer emails?', built)).toBeNull();
    expect(await promptSetupStep('Did my customer reply to my email about the invoice?', built)).toBeNull();
    expect(replyDeskOffer).not.toHaveBeenCalled();
  });

  it('mail with no mailbox comes first ("Connect your mail"); once it is connected, the desk', async () => {
    const none = deps({ mail: false });
    expect(await promptSetupStep('Can you help me answer my customers\' emails faster?', none.built)).toEqual({
      fixes: [{ kind: 'feature', feature: 'mail' }], offers: [], line: featureStepSentence('mail'), key: 'feature:mail',
    });
    expect(none.replyDeskOffer).not.toHaveBeenCalled();
    // A message that names no feature gets the desk whatever is connected.
    expect((await promptSetupStep('Help me reply to this customer', none.built))?.key).toBe('offer:pack:customer-support-reply-desk');
  });

  it('none when there is no offer to make; a thing the message names is next, as before', async () => {
    const { built, search } = deps({ offer: null });
    expect(await promptSetupStep('Can you help me answer my customers\' emails faster?', built)).toBeNull();
    // These fakes' search finds no step, so none; that the search for the thing still ran is the point.
    expect(await promptSetupStep('Help me answer my customers\' questions about their passport', built)).toBeNull();
    expect(search).toHaveBeenCalledWith('Passport');
  });

  it('the desk comes before a thing the message names', async () => {
    const { built, search } = deps();
    expect((await promptSetupStep('Help me answer my customers\' questions about their passport', built))?.key)
      .toBe('offer:pack:customer-support-reply-desk');
    expect(search).not.toHaveBeenCalled();
  });

  it('no desk hint without the probe', async () => {
    const { built } = deps({ desk: false });
    expect(await promptSetupStep('Can you help me answer my customers\' emails faster?', built)).toBeNull();
  });

  it('an earlier answer that carried it keys it the same way, so it is never given twice', () => {
    expect(setupStepKeysOf({ role: 'assistant', install_offers: [DESK] })).toEqual(['offer:pack:customer-support-reply-desk']);
  });
});
