/** D-409 slice 4 — whom a recipe's write reaches, for "Always allow for this trigger" to say so (ruling 6, *"choose
 *  knowingly"*): traced from its To, Cc, Bcc, guests, number or channel back through the recipe's steps. Each source
 *  is paired with what must not read as it. */

import { describe, expect, it } from 'vitest';

import {
  CHAIN_RULE_ACCEPT_LABEL,
  CHAIN_RULE_OPTION_ID,
  chainRecipeKeyHash,
  chainRuleAskOption,
  describeChainRuleAskOffer,
  readChainRuleAskOffer,
  aiDecidedWriteSteps,
  aiWrittenArgsOfStep,
  describeTriggerPreapproval,
  describeTriggerPreapprovalOffer,
  describeTriggerPreapprovalReach,
  readTriggerPreapprovalOffer,
  stepRecipientSources,
  TRIGGER_PREAPPROVAL_AI_NOTE,
  writeRecipients,
  writeRecipientsInWords,
  type WriteRecipients,
} from '../index.js';

type Steps = { steps: Array<Record<string, unknown>>; prefetch_steps?: Array<Record<string, unknown>> };
const send = (to: unknown, extra: Record<string, unknown> = {}) =>
  ({ id: 'send', op: 'core.mail.send', args: { sender_mail_instance: 'work', to, subject: 'Re', body: 'Hi', ...extra } });
/** Whom `send` reaches in `steps`, given its AI, read and untraced steps. */
const reach = (recipe: Steps, opts: { ai?: string[]; reads?: string[]; untraced?: string[] } = {}): WriteRecipients | undefined =>
  writeRecipients(recipe, 'send', stepRecipientSources(recipe, new Set(opts.ai ?? []), new Set(opts.reads ?? []), new Set(opts.untraced ?? [])));
const only = (sources: WriteRecipients['sources'], fixed: string[] = []): WriteRecipients => ({ sources, fixed });

describe('D-409 slice 4 — where a send\'s recipients come from', () => {
  it('the recipe\'s own addresses, a list in one string split; its sender and the email it answers are no recipient', () => {
    expect(reach({ steps: [send(['ann@example.com'], { cc: 'ben@example.com, cy@example.com', bcc: [], in_reply_to: '<x@mail>' })] }))
      .toEqual(only(['fixed'], ['ann@example.com', 'ben@example.com', 'cy@example.com']));
  });

  it('its settings; the event that started it; an incoming email\'s sender, however it is reached', () => {
    expect(reach({ steps: [send('{{config.to}}')] })).toEqual(only(['settings']));
    expect(reach({ steps: [send(['{{context.event.payload.email}}'])] })).toEqual(only(['event']));
    expect(reach({ steps: [send(['{{context.event.payload.from}}'])] })).toEqual(only(['sender']));
    // Through a read of the email and a transform: still whoever wrote, not "the people it looks up".
    const viaRead = { steps: [
      { id: 'message', op: 'core.mail.read', args: { record_id: '{{context.event.payload.record_id}}' } },
      { id: 'from_email', transform: 'lowercase', input: '{{step.message.record.hot_fields.from}}' },
      send(['{{step.from_email}}']),
    ] };
    expect(reach(viaRead, { reads: ['message'] })).toEqual(only(['sender']));
  });

  it('⛔ a field a `defaults` step names is a step of its own: whoever its definition names', () => {
    const recipe = { steps: [
      { id: 'fields', transform: 'defaults', fields: {
        reply_to_address: { value: '{{context.event.payload.from}}', fallback: '' },
        subject: { value: '{{config.subject}}', fallback: '' },
      } },
      send(['{{step.reply_to_address}}']),
    ] };
    expect(reach(recipe)).toEqual(only(['sender']));
  });

  it('records it reads; an element of a list it reads, by `foreach` or by a transform over it', () => {
    const contacts = { id: 'contacts', op: 'core.contact.search', args: { query: 'clients' } };
    expect(reach({ steps: [contacts, { ...send(['{{item.email}}']), foreach: '{{step.contacts.records}}' }] }, { reads: ['contacts'] }))
      .toEqual(only(['found']));
    expect(reach({ steps: [contacts,
      { id: 'emails', transform: 'map', array: '{{step.contacts.records}}', expression: '{{item.email}}' },
      send('{{step.emails}}')] }, { reads: ['contacts'] })).toEqual(only(['found']));
    // A form's visitor, wherever the path goes through one.
    expect(reach({ steps: [{ id: 'response', op: 'core.data.read', args: {} }, send(['{{step.response.record.visitor.email}}'])] },
      { reads: ['response'] })).toEqual(only(['visitor']));
  });

  it('⛔ whoever its AI picks: an AI step\'s output, through a read it chose or a transform; and an untraced step is anyone', () => {
    const ai = { id: 'pick', op: 'core.ai.generate', args: { 'llm.data': 'who should hear about this?' } };
    expect(reach({ steps: [ai, { id: 'to', transform: 'trim', input: '{{step.pick.result}}' }, send(['{{step.to}}'])] }, { ai: ['pick'] }))
      .toEqual(only(['ai']));
    expect(reach({ steps: [ai, { id: 'who', op: 'core.contact.search', args: { query: '{{step.pick.result}}' } },
      send(['{{step.who.records.0.email}}'])] }, { ai: ['pick'], reads: ['who'] })).toEqual(only(['ai', 'found']));
    expect(reach({ steps: [{ id: 'mystery', op: 'acme.crm.person.get', args: {} }, send(['{{step.mystery.email}}'])] },
      { untraced: ['mystery'] })).toEqual(only(['unknown']));
    expect(reach({ steps: [send(['{{nowhere.email}}'])] })).toEqual(only(['unknown']));
  });

  it('a send that names no one names nothing; a whole argument object that is one value names whoever that value does', () => {
    expect(reach({ steps: [{ id: 'send', op: 'core.notification.send', args: { text: 'Done' } }] })).toBeUndefined();
    expect(reach({ steps: [{ id: 'compose', transform: 'defaults', fields: {} }, { id: 'send', op: 'core.mail.send', args: '{{config.mail}}' }] }))
      .toEqual(only(['settings']));
  });
});

describe('D-409 slice 4 — the same gap, closed for slice 1: an AI\'s text through a `defaults` field', () => {
  const writeOf = (step: Record<string, unknown>) =>
    step.id === 'send' ? { risk: 'write' as const, reach: 'others' as const } : undefined;
  it('⛔ the send it reaches is the AI\'s, and its body is named; the same field from settings is not', () => {
    const recipe = (value: string) => ({ steps: [
      { id: 'draft', op: 'core.ai.generate', args: { 'llm.data': 'Reply to Anna' } },
      { id: 'fields', transform: 'defaults', fields: { reply_text: { value, fallback: '' } } },
      send(['anna@example.com'], { body: '{{step.reply_text}}' }),
    ] });
    expect([...aiDecidedWriteSteps(recipe('{{step.draft.result}}'), new Set(['draft']), writeOf)]).toEqual(['send']);
    expect(aiWrittenArgsOfStep(recipe('{{step.draft.result}}'), new Set(['draft']), 'send').keys).toEqual(['body']);
    expect([...aiDecidedWriteSteps(recipe('{{config.reply_text}}'), new Set(['draft']), writeOf)]).toEqual([]);
  });
});

describe('D-409 slice 4 — whom it reaches, in the owner\'s words', () => {
  it('by source, broadest first; the trigger names what its event carries; untraced is anyone', () => {
    expect(writeRecipientsInWords(only(['sender']), 'event_trigger')).toBe('whoever writes to you');
    expect(writeRecipientsInWords(only(['event']), 'webhook')).toBe('whoever its webhook call names');
    expect(writeRecipientsInWords(only(['event']), 'reception')).toBe('whoever fills in its form');
    expect(writeRecipientsInWords(only(['ai', 'found', 'settings']), 'schedule'))
      .toBe('whoever its AI picks, the people it looks up and the people in its settings');
    expect(writeRecipientsInWords(only(['settings']), 'prompt_schedule')).toBe('whoever its scheduled prompt names');
    expect(writeRecipientsInWords(only(['unknown', 'fixed'], ['ann@example.com']), 'schedule')).toBe('anyone');
    expect(writeRecipientsInWords(only(['fixed'], ['a@x.com', 'b@x.com', 'c@x.com', 'd@x.com']), 'schedule'))
      .toBe('a@x.com, b@x.com and 2 more');
    expect(writeRecipientsInWords(only(['settings', 'fixed']), 'schedule')).toBe('the people in its settings and the people the recipe names');
  });

  it('one line for the writes it covers; each by its name when they reach different people; none when none names', () => {
    const toSender = { label: 'Send an email', recipients: only(['sender']) };
    expect(describeTriggerPreapprovalReach([toSender, { ...toSender, label: 'Send a reminder' }], 'event_trigger'))
      .toBe('Who it reaches: whoever writes to you.');
    expect(describeTriggerPreapprovalReach([toSender, { label: 'Post to Slack', recipients: only(['fixed'], ['#general']) }], 'event_trigger'))
      .toBe('Who it reaches: whoever writes to you (send an email); #general (post to Slack).');
    expect(describeTriggerPreapprovalReach([], 'schedule')).toBeUndefined();
    expect(describeTriggerPreapprovalReach(undefined, 'schedule')).toBeUndefined();
  });

  it('the offer and the pre-approval say it, before what its AI decides', () => {
    const reachOf = [{ label: 'Send an email', recipients: only(['sender']) }];
    const stored = readTriggerPreapprovalOffer(JSON.parse(JSON.stringify({
      trigger: { kind: 'event_trigger', trigger_id: 'trg_1' }, recipe_id: 'reply', recipe_sha256: 'a'.repeat(64),
      op: 'mail-send', asks_ai: true, reach: reachOf,
    })));
    expect(stored?.reach).toEqual(reachOf);
    const said = describeTriggerPreapprovalOffer(stored!, '"Reply to mail"');
    expect(said).toContain(`Who it reaches: whoever writes to you. ${TRIGGER_PREAPPROVAL_AI_NOTE} A change to the recipe asks you again.`);
    expect(describeTriggerPreapproval({ trigger: { kind: 'event_trigger', trigger_id: 'trg_1' }, writes: ['*'], max_per_run: 0 },
      'Reply to mail', ['Send an email'], ['draft'], reachOf))
      .toContain(`may do this without asking: send an email. Who it reaches: whoever writes to you. ${TRIGGER_PREAPPROVAL_AI_NOTE}`);
  });

  it('⛔ a stored reach this version cannot read says nothing, never something wrong', () => {
    const base = { trigger: { kind: 'schedule', schedule_id: 's1' }, recipe_id: 'r', recipe_sha256: 'a'.repeat(64), op: 'mail-send' };
    for (const bad of [
      [{ label: 'Send', recipients: { sources: ['everyone'], fixed: [] } }],
      [{ label: 'Send', recipients: { sources: [], fixed: [] } }],
      [{ label: '', recipients: { sources: ['fixed'], fixed: ['a@x.com'] } }],
      [{ label: 'Send', recipients: { sources: ['fixed'], fixed: [7] } }],
      'whoever',
    ]) {
      const offer = readTriggerPreapprovalOffer({ ...base, reach: bad });
      expect(offer).toBeDefined();
      expect(offer!.reach).toBeUndefined();
      expect(describeTriggerPreapprovalOffer(offer!, 'it')).not.toContain('Who it reaches');
    }
  });
});

describe('D-409 rulings 16, 17 — "Always allow (30 days / 100 uses)" on the ask', () => {
  const recipe = { recipe_id: 'reply', started: 'schedule' as const };
  const offer = { key_hash: chainRecipeKeyHash(recipe), recipe, signature_hashes: ['a'.repeat(64)] };

  it('one label, its bounds on it; an answer id Telegram can carry', () => {
    expect(CHAIN_RULE_ACCEPT_LABEL).toBe('Always allow (30 days / 100 uses)');
    expect(chainRuleAskOption()).toEqual({ id: CHAIN_RULE_OPTION_ID, label: CHAIN_RULE_ACCEPT_LABEL });
    expect(new TextEncoder().encode(CHAIN_RULE_OPTION_ID).length).toBeLessThanOrEqual(23);
  });

  it('read back as kept; ⛔ one whose key is not its recipe\'s, or whose calls are not hashes, offers nothing', () => {
    expect(readChainRuleAskOffer(JSON.parse(JSON.stringify({ ...offer, per_address: true })))).toEqual({ ...offer, per_address: true });
    expect(readChainRuleAskOffer({ ...offer, recipe: { recipe_id: 'other', started: 'schedule' } })).toBeUndefined();
    expect(readChainRuleAskOffer({ ...offer, recipe: { ...recipe, started: 'by_hand' } })).toBeUndefined();
    expect(readChainRuleAskOffer({ ...offer, signature_hashes: [] })).toBeUndefined();
    expect(readChainRuleAskOffer({ ...offer, signature_hashes: ['Ann'] })).toBeUndefined();
  });

  it('says what it lets happen, when, and, for people, that anyone new asks', () => {
    expect(describeChainRuleAskOffer(offer, '"File the bill"')).toBe('“Always allow (30 days / 100 uses)” lets "File the bill" make this '
      + 'change without asking when its schedule runs it, for up to 30 days or 100 times: you said yes to it in three runs. '
      + 'End it under Contracts.');
    expect(describeChainRuleAskOffer({ ...offer, per_address: true }, 'it')).toContain('Only to these people: anyone new still asks.');
  });
});
