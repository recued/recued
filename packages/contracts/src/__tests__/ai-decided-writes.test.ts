/** D-409 — the writes an AI decides, in a run the owner starts by hand (`ai-decided-writes.ts`). Every case that
 *  asks is paired with one that must not, so the rule cannot pass by asking for everything. */
import { describe, expect, it } from 'vitest';
import {
  AI_DECIDED_WRITE_CEILING, KERNEL_OP_REGISTRY, aiCarryingSteps, aiDecidedWriteSteps, aiReachOfStep, isAiDecidedWrite,
  kernelOpReach, lowerTrustCeiling, ownerAutomation, ownerOnlyWriteSteps, raiseTrustCeiling, stepTrustCeiling,
  aiArgumentsOfStep, aiWrittenArgsOfStep, readAiWrittenArgs, type ExecutionSource, type StepWrite,
  eventPatternMayBeMailFact, mailFactStartedRun, readEmailPickedArgs, eventPickedArgsOfStep, eventWordsRefIn,
  AUTO_RUN_TICK_EVENT_KIND, EVENT_ENVELOPE_PATHS, EVENT_PICKED_NOTES, MAIL_FACT_PICKED_NOTE, WORKFLOW_REPLAY_EVENT_KIND,
  RECORDS_OUTBOX_EVENT_KIND, RECORDS_WATCHER_RECUED_EVENT_PATHS,
  emailStartsTrigger, eventOfRun, eventPickedByOf, eventPickedNoteIn, eventReadSteps, eventRecuedPathsOf, eventStartedRun,
  readEventPickedBy, readStartingEmail, startingEmailOf, unconfirmedSenderOf,
} from '../index.js';

type Step = Record<string, unknown>;
/** A mail fact's topic, as a trigger's context holds it. */
const FACT_TOPIC = ['data', 'mail_fact', 'bill', 'thing', 'created'];
const recipe = (...steps: Step[]) => ({ steps });
const AI = new Set(['ai']);
const ai: Step = { id: 'ai', op: 'core.ai.generate', args: { prompt: 'Reply to {{data.mail.m1.body}}' } };
/** The rule's view of a step's action, as a run reads it: a send reaches others, a shared record only the owner. */
const writeOf = (step: Step): StepWrite | undefined => step.op === 'core.mail.send' ? { risk: 'write', reach: 'others' }
  : step.op === 'core.storage.shared.write' ? { risk: 'write', reach: 'owner' }
    : step.op === 'core.data.calendar.list' ? { risk: 'read', reach: 'others' } : undefined;
const decided = (...steps: Step[]) => [...aiDecidedWriteSteps(recipe(...steps), AI, writeOf)];

describe('the writes an AI decides', () => {
  it('a send whose text the AI wrote asks; the same send with the recipe\'s own text does not', () => {
    expect(decided(ai, { id: 'send', op: 'core.mail.send', args: { to: ['anna@example.com'], subject: 'Hi', body: '{{step.ai.output}}' } }))
      .toEqual(['send']);
    expect(decided(ai, { id: 'send', op: 'core.mail.send', args: { to: ['anna@example.com'], subject: 'Hi', body: 'Thanks!' } }))
      .toEqual([]);
  });

  it('through transforms and loops: a send to each address the AI listed asks', () => {
    expect(decided(ai, { id: 'pick', transform: 'pick', input: '{{step.ai.output}}' },
      { id: 'send', op: 'core.mail.send', foreach: '{{step.pick}}', args: { to: ['{{item.email}}'], subject: 'Hi', body: 'Thanks!' } }))
      .toEqual(['send']);
    expect(decided(ai, { id: 'pick', transform: 'pick', input: '{{data.contact.list}}' },
      { id: 'send', op: 'core.mail.send', foreach: '{{step.pick}}', args: { to: ['{{item.email}}'], subject: 'Hi', body: 'Thanks!' } }))
      .toEqual([]);
  });

  it('only the owner sees it: the AI\'s words are free, the AI picking which record asks', () => {
    expect(decided(ai, { id: 'keep', op: 'core.storage.shared.write', args: { key: 'notes.summary', value: '{{step.ai.output}}' } }))
      .toEqual([]);
    expect(decided(ai, { id: 'keep', op: 'core.storage.shared.write', args: { key: '{{step.ai.key}}', value: 'done' } }))
      .toEqual(['keep']);
  });

  it('a condition decides whether a step runs, not what it does: it carries nothing', () => {
    expect(decided(ai, { id: 'send', op: 'core.mail.send', skip_when: '{{step.ai.urgent}} equal false',
      args: { to: ['me@example.com'], subject: 'Urgent mail', body: 'Look at your inbox.' } })).toEqual([]);
  });

  it('fails closed: arguments that are the AI\'s whole output, or a connection it chose, pick where it goes', () => {
    expect(decided(ai, { id: 'keep', op: 'core.storage.shared.write', args: '{{step.ai.output}}' })).toEqual(['keep']);
    expect(decided(ai, { id: 'keep', op: 'core.storage.shared.write', connection: '{{step.ai.where}}', args: { key: 'k', value: 'v' } }))
      .toEqual(['keep']);
  });

  it.each(['{{step}}', 'All: {{ step }}', '{{step.}}', '{{step.{{config.which}}.output}}'])('%s may be any step, so it carries the AI\'s words', (all) => {
    const send = (body: string, more: Step = {}): Step => ({ id: 'send', op: 'core.mail.send', args: { to: ['anna@example.com'], body }, ...more });
    expect(decided(ai, send(all))).toEqual(['send']);
    expect(decided(ai, { id: 'all', transform: 'pick', source: all }, send('{{step.all}}'))).toEqual(['send']);
    expect(decided(ai, send('{{item}}', { foreach: all }))).toEqual(['send']);
    expect(decided(ai, send('Hi', { skip_when: `${all} is_null` }))).toEqual([]);
    expect(aiArgumentsOfStep(send(all), AI)).toEqual({ keys: ['body'], all: false });
    // With no AI in the recipe there are no words of one.
    expect([...aiDecidedWriteSteps(recipe({ id: 'ai', transform: 'pick', source: {} }, send(all)), new Set(), writeOf)]).toEqual([]);
  });

  it('a loop over an AI\'s list hands on its entry, a field of it, and either with a format', () => {
    for (const entry of ['{{item}}', 'Hi {{ item }}', '{{item.name}}', '{{item.First name}}', '{{item:number}}', '{{item.total:currency}}']) {
      const send = (foreach: string): Step => ({ id: 'send', op: 'core.mail.send', foreach, args: { to: ['anna@example.com'], body: entry } });
      expect(decided(ai, send('{{step.ai.list}}')), entry).toEqual(['send']);
      expect(decided(ai, send('{{config.list}}')), entry).toEqual([]);
    }
  });

  it('a read never asks, an AI step\'s own write is the AI\'s, and a step with no action is skipped', () => {
    expect(decided(ai, { id: 'look', op: 'core.data.calendar.list', args: { query: '{{step.ai.output}}' } })).toEqual([]);
    expect([...aiDecidedWriteSteps(recipe({ id: 'send', op: 'core.mail.send', args: { to: ['a@b.c'], body: 'x' } }),
      new Set(['send']), writeOf)]).toEqual(['send']);
    expect(decided(ai, { id: 'shape', transform: 'template', input: '{{step.ai.output}}' })).toEqual([]);
  });

  it('carries through every step that refers to an AI\'s output, and no other', () => {
    const carrying = aiCarryingSteps(recipe(ai, { id: 'a', transform: 'pick', input: '{{step.ai}}' },
      { id: 'b', transform: 'pick', input: '{{step.a}}' }, { id: 'c', transform: 'pick', input: '{{data.x}}' },
      { id: 'd', transform: 'pick', input: '{{data.x}}', skip_when: '{{step.ai}} is_null' }), AI);
    expect([...carrying].sort()).toEqual(['a', 'ai', 'b']);
  });

  it('reads an argument by its own name: whom or which record, or only what it says', () => {
    const carrying = new Set(['ai']);
    expect(aiReachOfStep({ id: 's', args: { to: '{{step.ai.to}}' } }, carrying)).toEqual({ any: true, identifying: true });
    expect(aiReachOfStep({ id: 's', args: { body: '{{step.ai.text}}' } }, carrying)).toEqual({ any: true, identifying: false });
    for (const name of ['record_id', 'order_key', 'order_handle']) {
      expect(aiReachOfStep({ id: 's', input: { [name]: '{{step.ai.pick}}' } }, carrying), name).toEqual({ any: true, identifying: true });
    }
    expect(aiReachOfStep({ id: 's', args: { body: 'fixed' } }, carrying)).toEqual({ any: false, identifying: false });
  });

  it('the decision: others ask on any of it, the owner\'s own only on which, and a read never', () => {
    const any = { any: true, identifying: false };
    const which = { any: true, identifying: true };
    expect(isAiDecidedWrite({ risk: 'write', reach: 'others' }, any)).toBe(true);
    expect(isAiDecidedWrite({ risk: 'write', reach: 'owner' }, any)).toBe(false);
    expect(isAiDecidedWrite({ risk: 'write', reach: 'owner' }, which)).toBe(true);
    expect(isAiDecidedWrite({ risk: 'read', reach: 'others' }, which)).toBe(false);
  });
});

describe('the ceiling and each kernel op\'s reach', () => {
  it('an AI-decided write takes the AI\'s ceiling, and lowering never raises', () => {
    expect(AI_DECIDED_WRITE_CEILING).toBe('read');
    expect(lowerTrustCeiling('admin', 'read')).toBe('read');
    expect(lowerTrustCeiling('none', 'read')).toBe('none');
    expect(lowerTrustCeiling('write', 'admin')).toBe('write');
  });

  it('only the owner sees what the registry says so; a send, an invite, a browser action and anything unknown reach others', () => {
    expect(kernelOpReach('core.mail.draft.create')).toBe('owner');
    expect(kernelOpReach('core.storage.shared.write')).toBe('owner');
    expect(kernelOpReach('core.seller.order.transition')).toBe('owner');
    for (const op of ['core.mail.send', 'core.seller.customer-access.issue', 'core.seller.customer-access.close', 'core.mail.notify-booking-visitor', 'core.data.calendar.create', 'core.data.calendar.rsvp',
      'core.dom.click', 'core.peer.ask', 'core.storage.file.save-to-folder', 'core.no.such-op']) {
      expect(kernelOpReach(op), op).toBe('others');
    }
  });

  it('⛔ only a write is declared as the owner\'s: a read has no effect to reach anyone, a delete always asks', () => {
    const declared = KERNEL_OP_REGISTRY.filter((entry) => entry.reach === 'owner');
    expect(declared.length).toBeGreaterThan(20);
    for (const entry of declared) expect(entry.risk, entry.op).toBe('write');
  });
});

describe('D-409 ruling 8 — the same split for the owner\'s automation', () => {
  const schedule = { channel: 'schedule', actor: 'system', cron: '0 9 * * *', source_recipe: 'nightly' } as ExecutionSource;
  const watcher = { channel: 'reactive', actor: 'system', event_kind: 'mail.created', source_recipe: 'watch' } as ExecutionSource;
  const housekeeping = { channel: 'housekeeping', actor: 'system' } as ExecutionSource;
  const prompt = { channel: 'schedule', actor: 'system', cron: '0 9 * * *', chat_session_id: 'c1', turn_id: 't1',
    prompt_schedule: { schedule_id: 'p1', prompt_sha256: 'x' } } as unknown as ExecutionSource;
  const owner = { channel: 'user', actor: 'user_self', user_id: 'u1', client_token_id: 't1' } as ExecutionSource;
  const chat = { channel: 'chat', actor: 'user_self', chat_session_id: 'c1', user_id: 'u1' } as ExecutionSource;

  it('is a schedule or a trigger the server runs for the owner; not housekeeping, a scheduled prompt, the owner or the chat', () => {
    expect(ownerAutomation(schedule)).toBe(true);
    expect(ownerAutomation(watcher)).toBe(true);
    for (const source of [housekeeping, prompt, owner, chat]) expect(ownerAutomation(source), source.channel).toBe(false);
  });

  it('a write only the owner sees takes `write` there, and only there; an AI-decided write takes the AI\'s', () => {
    expect(stepTrustCeiling(watcher, 'read', { owner_only: true })).toBe('write');
    expect(stepTrustCeiling(owner, 'admin', { owner_only: true })).toBe('admin');
    expect(stepTrustCeiling(chat, 'read', { owner_only: true })).toBe('read');
    expect(stepTrustCeiling(prompt, 'read', { owner_only: true })).toBe('read');
    expect(stepTrustCeiling(owner, 'admin', { ai_decided: true })).toBe('read');
    expect(stepTrustCeiling(watcher, 'read', {})).toBe('read');
    expect(raiseTrustCeiling('read', 'write')).toBe('write');
    expect(raiseTrustCeiling('admin', 'write')).toBe('admin');
  });

  it('frees the AI\'s words on a record only the owner sees, and a fixed one; not the AI picking it, nor a send', () => {
    const free = (...steps: Step[]) => [...ownerOnlyWriteSteps(recipe(...steps), AI, writeOf)];
    expect(free(ai, { id: 'keep', op: 'core.storage.shared.write', args: { key: 'notes.summary', value: '{{step.ai.output}}' } }))
      .toEqual(['keep']);
    expect(free({ id: 'keep', op: 'core.storage.shared.write', args: { key: 'mark', value: 'seen' } })).toEqual(['keep']);
    expect(free(ai, { id: 'keep', op: 'core.storage.shared.write', args: { key: '{{step.ai.key}}', value: 'x' } })).toEqual([]);
    expect(free(ai, { id: 'send', op: 'core.mail.send', args: { to: ['a@b.c'], body: 'fixed' } })).toEqual([]);
  });
});

describe('D-348 A10 — the email does not pick the record', () => {
  const RECORD = 'context.event.payload.record';
  const factRun = { channel: 'reactive', actor: 'system', event_kind: 'data.mail_fact.bill.thing.created', source_recipe: 'r',
    trigger_id: 'trg_1' } as ExecutionSource;
  const watcher = { channel: 'reactive', actor: 'system', event_kind: 'mail.created', source_recipe: 'watch' } as ExecutionSource;
  /** D-416 — A10's run, as the walk now takes it: the topic of the mail fact's event. */
  const FACT = 'data.mail_fact.bill.thing.created';
  const free = (options: { event?: string } | undefined, ...steps: Step[]) =>
    [...ownerOnlyWriteSteps(recipe(...steps), new Set(), writeOf, options)];
  const keep = (args: Record<string, unknown>, more: Step = {}): Step =>
    ({ id: 'keep', op: 'core.storage.shared.write', args, ...more });

  it('is a run a mail fact\'s event started, by the topic the host stamps; a pattern as wide may be one', () => {
    expect(mailFactStartedRun(factRun)).toBe(true);
    for (const source of [watcher, undefined, { channel: 'schedule', actor: 'system', cron: '0 9 * * *', source_recipe: 'n' }
      , { channel: 'chat', actor: 'user_self', chat_session_id: 'c1', user_id: 'u1' }] as (ExecutionSource | undefined)[]) {
      expect(mailFactStartedRun(source), JSON.stringify(source)).toBe(false);
    }
    for (const pattern of ['data.mail_fact.bill.thing.*', 'data.mail_fact.*.thing.*', 'data.**', '**', '*.mail_fact.bill']) {
      expect(eventPatternMayBeMailFact(pattern), pattern).toBe(true);
    }
    for (const pattern of ['data.mail.created', 'mail.created', 'auto_run_tick', 'data.contact.*', 'data']) {
      expect(eventPatternMayBeMailFact(pattern), pattern).toBe(false);
    }
  });

  it('reads the email\'s words in the event, and only what Recued set as its own', () => {
    for (const path of ['issuer', 'fact.data.invoice_number', 'identity_keys[0]', 'fact', 'fact.email_at', 'fact.emailx']) {
      expect(eventWordsRefIn(`{{${RECORD}.${path}}}`, FACT), path).toBe(true);
    }
    expect(eventWordsRefIn('{{context.event.payload.prev.issuer}}', FACT)).toBe(true);
    expect(eventWordsRefIn('{{context.event}}', FACT)).toBe(true);
    for (const path of ['fact.email.record_id', 'fact.email', 'thing_id', 'type', '_id', 'fact.fact_id', 'template', 'passes.ai']) {
      expect(eventWordsRefIn(`{{${RECORD}.${path}}}`, FACT), path).toBe(false);
    }
    expect(eventWordsRefIn('bills.{{config.folder}}', FACT)).toBe(false);
    // All of the context has the event in it.
    for (const all of ['{{context}}', 'Got: {{ context }}', '{{context.}}']) expect(eventWordsRefIn(all, FACT), all).toBe(true);
    expect(eventWordsRefIn('{{context.server.time_zone}}', FACT)).toBe(false);
  });

  it('a write only the owner sees asks when all of the context, or a read by it, picks its record', () => {
    const byAll = keep({ key: '{{step.all.event.payload.record.issuer}}', value: 'x' });
    expect(free({ event: FACT }, { id: 'all', transform: 'pick', source: '{{context}}' }, byAll)).toEqual([]);
    expect(free({ event: FACT }, { id: 'all', transform: 'pick', source: '{{context.server}}' }, byAll)).toEqual(['keep']);
    const read = (args: unknown): Step => ({ id: 'all', op: 'core.data.calendar.list', args });
    expect([...eventReadSteps(recipe(read({ of: '{{context}}' })), writeOf)]).toEqual(['all']);
    expect([...eventReadSteps(recipe(read({ of: '{{context.server}}' })), writeOf)]).toEqual([]);
    expect([...eventReadSteps(recipe({ id: 'arrived', transform: 'pick', source: '{{context.event}}' }, read({ of: '{{step}}' })), writeOf)]).toEqual(['all']);
  });

  it('a write only the owner sees asks when the email\'s words pick its record, and goes when they only fill it', () => {
    const byInvoice = keep({ key: `bills.{{${RECORD}.invoice_number}}`, value: 'paid' });
    expect(free({ event: FACT }, byInvoice)).toEqual([]);
    // Ruling 8 as it was: outside a run a mail fact started, the same write runs.
    expect(free(undefined, byInvoice)).toEqual(['keep']);
    // Recued's own pointer to the email picks it; the email's words fill it.
    expect(free({ event: FACT }, keep({ key: `seen.{{${RECORD}.fact.email.record_id}}`, value: `{{${RECORD}.amount_due}}` })))
      .toEqual(['keep']);
  });

  it('carries through transforms and loops, and a condition carries nothing', () => {
    const named = { id: 'named', transform: 'template', template: `bills.{{${RECORD}.issuer}}` };
    expect(free({ event: FACT }, named, keep({ key: '{{step.named}}', value: 'x' }))).toEqual([]);
    expect(free({ event: FACT }, keep({ key: '{{item.sku}}', value: 'x' }, { foreach: `{{${RECORD}.items}}` })))
      .toEqual([]);
    expect(free({ event: FACT }, keep({ key: 'mark', value: 'seen' }, { skip_when: `{{${RECORD}.issuer}} equal Acme` })))
      .toEqual(['keep']);
  });

  it('names the arguments the email\'s words picked, for the card: by name, nested, or the whole object', () => {
    const steps = recipe(
      keep({ key: `bills.{{${RECORD}.invoice_number}}`, value: `{{${RECORD}.amount_due}}` }),
      { id: 'nested', op: 'core.storage.shared.write', args: { record: { id: `{{${RECORD}.order_id}}` }, note: 'x' } },
      { id: 'whole', op: 'core.storage.shared.write', args: `{{${RECORD}.fact.data}}` },
      { id: 'fixed', op: 'core.storage.shared.write', args: { key: `seen.{{${RECORD}.fact.email.record_id}}`, value: 'y' } },
    );
    expect(eventPickedArgsOfStep(steps, 'keep', FACT, writeOf)).toEqual({ keys: ['key'], all: false });
    expect(eventPickedArgsOfStep(steps, 'nested', FACT, writeOf)).toEqual({ keys: ['record'], all: false });
    expect(eventPickedArgsOfStep(steps, 'whole', FACT, writeOf)).toEqual({ keys: [], all: true });
    expect(eventPickedArgsOfStep(steps, 'fixed', FACT, writeOf)).toEqual({ keys: [], all: false });
    expect(eventPickedArgsOfStep(steps, 'absent', FACT, writeOf)).toEqual({ keys: [], all: false });
    expect(readEmailPickedArgs({ email_picked_args: ['key', 7, ''] })).toEqual(['key']);
    for (const context of [undefined, null, 'x', { email_picked_args: 'key' }]) expect(readEmailPickedArgs(context)).toEqual([]);
  });
});

describe('D-416 — a value someone else wrote does not pick the record, whatever event starts the run', () => {
  const RECORD = 'context.event.payload.record';
  const MAIL = 'data.mail.work.message.created';
  const CALENDAR = 'data.calendar.work.event.updated';
  const CRM = 'data.connection.api.hubspot.deal.d1.updated';
  const RUN = 'run.sweep.dsh_1.failed';
  const CASE = 'case.dsh_1.replied.state_changed';
  const reactive = (event_kind: string): ExecutionSource =>
    ({ channel: 'reactive', actor: 'system', event_kind, source_recipe: 'r' }) as ExecutionSource;
  /** The rule's view, with the actions §4 follows: an email read, a list of the recipe's own rows, a conversion. */
  const reads = (step: Step): StepWrite | undefined =>
    step.op === 'core.mail.get' || step.op === 'core.storage.shared.list' ? { risk: 'read', reach: 'owner' }
      : step.op === 'core.file.convert' ? { risk: 'write', reach: 'others' } : writeOf(step);
  const free = (event: string | undefined, ...steps: Step[]) =>
    [...ownerOnlyWriteSteps(recipe(...steps), new Set(), reads, event !== undefined ? { event } : undefined)];
  const keep = (args: Record<string, unknown>, more: Step = {}): Step =>
    ({ id: 'keep', op: 'core.storage.shared.write', args, ...more });
  const message: Step = { id: 'message', op: 'core.mail.get',
    args: { slug: '{{context.event.payload.slug}}', record_id: '{{context.event.payload.record_id}}' } };
  /** The event the Records outbox hands a records watcher (`wire-records-outbox.ts`): a row's change, all Recued's. */
  const WATCHED = { type: 'record.created', event_id: 'rev_1', pack_ref: 'recued-core/decision-log', pack_version: 1,
    kind: 'decision', id: 'dec_1', revision: 0, changed_fields: ['title'], cause: 'owner_field_edit' } as const;

  it('is every run an event started but an auto-run\'s tick; a replay by the event its branch was handed', () => {
    for (const kind of [MAIL, CALENDAR, 'data.mail_fact.bill.thing.created', RUN, CASE, RECORDS_OUTBOX_EVENT_KIND,
      WORKFLOW_REPLAY_EVENT_KIND, 'a.kind.added.later']) {
      expect(eventStartedRun(reactive(kind)), kind).toBe(true);
    }
    expect(eventStartedRun(reactive(AUTO_RUN_TICK_EVENT_KIND))).toBe(false);
    for (const source of [undefined,
      { channel: 'schedule', actor: 'system', cron: '0 9 * * *', source_recipe: 'n' },
      { channel: 'user', actor: 'user_self', user_id: 'u1', client_token_id: 't1' },
      { channel: 'chat', actor: 'user_self', chat_session_id: 'c1', user_id: 'u1' }] as (ExecutionSource | undefined)[]) {
      expect(eventStartedRun(source), JSON.stringify(source)).toBe(false);
      expect(eventOfRun(source)).toBeUndefined();
    }
    // A trigger's run is read by the topic its host stamped, never by what its context says.
    expect(eventOfRun(reactive(CALENDAR), { event: { topic: ['data', 'mail_fact', 'bill'] } })).toBe(CALENDAR);
    // A replay, by the event its branch was handed; without one, by its own kind.
    expect(eventOfRun(reactive(WORKFLOW_REPLAY_EVENT_KIND), { event: { topic: FACT_TOPIC } })).toBe(FACT_TOPIC.join('.'));
    for (const context of [undefined, { event: { topic: 'data.mail_fact' } }, { event: { topic: ['data', 7] } }, { event: {} }]) {
      expect(eventOfRun(reactive(WORKFLOW_REPLAY_EVENT_KIND), context)).toBe(WORKFLOW_REPLAY_EVENT_KIND);
    }
    // A records watcher's event keeps no topic: its replay is read as the watcher's run, and nothing else is.
    expect(eventOfRun(reactive(WORKFLOW_REPLAY_EVENT_KIND), { event: WATCHED })).toBe(RECORDS_OUTBOX_EVENT_KIND);
    expect(eventOfRun(reactive(WORKFLOW_REPLAY_EVENT_KIND), { event: { ...WATCHED, topic: FACT_TOPIC } }))
      .toBe(FACT_TOPIC.join('.'));
    for (const event of [{ ...WATCHED, type: 'data.mail.work.message.created' }, { ...WATCHED, event_id: 7 },
      { type: WATCHED.type, event_id: WATCHED.event_id }, null, 'record.created']) {
      expect(eventOfRun(reactive(WORKFLOW_REPLAY_EVENT_KIND), { event }), JSON.stringify(event)).toBe(WORKFLOW_REPLAY_EVENT_KIND);
    }
    // A watcher's run is read by its own kind, never by what its event says.
    expect(eventOfRun(reactive(RECORDS_OUTBOX_EVENT_KIND), { event: { topic: FACT_TOPIC } })).toBe(RECORDS_OUTBOX_EVENT_KIND);
    expect(eventOfRun(reactive(AUTO_RUN_TICK_EVENT_KIND))).toBeUndefined();
  });

  it('every value an event carries is someone else\'s, but its envelope and what Recued writes into its family\'s record', () => {
    for (const event of [MAIL, CALENDAR, CRM, RUN, CASE, 'data.file.received.inbox.created', 'data.**', 'record.created']) {
      for (const path of EVENT_ENVELOPE_PATHS) {
        expect(eventWordsRefIn(`{{context.event.${path}}}`, event), `${event} ${path}`).toBe(false);
      }
      for (const ref of [`{{${RECORD}.organizer}}`, '{{context.event.payload.prev.title}}', `{{${RECORD}}}`,
        '{{context.event.payload}}', '{{context.event}}', '{{context.event.payload.slugs}}']) {
        expect(eventWordsRefIn(ref, event), `${event} ${ref}`).toBe(true);
      }
    }
    // A run's outcome: its ids are Recued's, its error text is not.
    expect(eventWordsRefIn(`{{${RECORD}.run_id}}`, RUN)).toBe(false);
    expect(eventWordsRefIn(`{{${RECORD}.error}}`, RUN)).toBe(true);
    expect(eventWordsRefIn(`{{${RECORD}.case_id}}`, CASE)).toBe(false);
    // A family's own paths are its own only: the same names in a CRM record or an invite are someone else's.
    expect(eventWordsRefIn(`{{${RECORD}.run_id}}`, CRM)).toBe(true);
    expect(eventWordsRefIn(`{{${RECORD}.thing_id}}`, CALENDAR)).toBe(true);
    // ⛔ Routing's ids sit under the record's own fields, which win.
    expect(eventWordsRefIn(`{{${RECORD}.target_id}}`, CRM)).toBe(true);
    // A pattern that leaves the family open is read by the envelope alone; a mail fact's keeps A10's list.
    expect(eventWordsRefIn(`{{${RECORD}.thing_id}}`, 'data.**')).toBe(true);
    expect(eventWordsRefIn(`{{${RECORD}.thing_id}}`, 'data.mail_fact.*.thing.*')).toBe(false);
  });

  it('a records watcher\'s event is Recued\'s, all of it: the row it is about, the change and its cause (§3)', () => {
    for (const event of [RECORDS_OUTBOX_EVENT_KIND, 'record.*', 'record.created', 'record.updated', 'record.deleted']) {
      for (const path of RECORDS_WATCHER_RECUED_EVENT_PATHS) {
        expect(eventWordsRefIn(`{{context.event.${path}}}`, event), `${event} ${path}`).toBe(false);
      }
      // A field a later change adds to the event carries until it is named Recued's, as the whole event does.
      for (const ref of ['{{context.event.title}}', '{{context.event}}', '{{context.event.ids}}']) {
        expect(eventWordsRefIn(ref, event), `${event} ${ref}`).toBe(true);
      }
    }
    // The names are a watcher's only: in any other event they are someone else's.
    for (const event of [MAIL, CRM, 'deal.changed', 'record.anything', 'composition.reception_quote_signoff', 'data.**']) {
      expect(eventWordsRefIn('{{context.event.id}}', event), event).toBe(true);
    }
    // A mark of the row it is about goes without asking; one keyed by what a step read of the row asks (§4).
    const mark = keep({ key: 'stamped.{{context.event.id}}', value: '{{context.event.changed_fields}}' });
    expect(free(RECORDS_OUTBOX_EVENT_KIND, mark)).toEqual(['keep']);
    expect(free('record.updated', mark)).toEqual(['keep']);
    expect(free(MAIL, mark)).toEqual([]);
    const row: Step = { id: 'row', op: 'core.storage.shared.list', args: { prefix: 'decisions.{{context.event.id}}' } };
    expect(free(RECORDS_OUTBOX_EVENT_KIND, row, keep({ key: '{{step.row.entries.0.key}}', value: 'x' }))).toEqual([]);
  });

  it('a write only the owner sees asks when an event\'s record picks it, and goes when the envelope does', () => {
    const byOrganizer = keep({ key: `contacts.{{${RECORD}.organizer}}`, value: 'met' });
    expect(free(CALENDAR, byOrganizer)).toEqual([]);
    // Ruling 8 as it was, outside a run an event started.
    expect(free(undefined, byOrganizer)).toEqual(['keep']);
    // The record the event is about picks it; its words only fill it.
    expect(free(CALENDAR, keep({ key: 'events.{{context.event.payload.record_id}}', value: `{{${RECORD}.title}}` })))
      .toEqual(['keep']);
  });

  it('what a step reads from what arrived carries, though it read it by the envelope (§4)', () => {
    expect(free(MAIL, message, keep({ key: 'followups.{{step.message.thread_id}}', value: 'answered' }))).toEqual([]);
    // The same read's words only filling it.
    expect(free(MAIL, message, keep({ key: 'seen.{{context.event.payload.record_id}}', value: '{{step.message.subject}}' })))
      .toEqual(['keep']);
    // A read through a transform of the envelope.
    const slug: Step = { id: 'slug', transform: 'trim', input: '{{context.event.payload.slug}}' };
    const bySlug: Step = { ...message, args: { slug: '{{step.slug}}', record_id: '{{context.event.payload.record_id}}' } };
    expect(free(MAIL, slug, bySlug, keep({ key: 'followups.{{step.message.thread_id}}', value: 'x' }))).toEqual([]);
    // A read that does not touch the event reads the recipe's own rows.
    const own: Step = { id: 'watches', op: 'core.storage.shared.list', args: { prefix: 'watch.' } };
    expect(free(MAIL, own, keep({ key: '{{step.watches.entries.0.key}}', value: 'x' }))).toEqual(['keep']);
    // A condition carries nothing, a check of the sender included: the sender writes `From`.
    expect(free(MAIL, message, keep({ key: 'mark', value: 'x' }, { skip_when: '{{step.message.from}} equal me@example.com' })))
      .toEqual(['keep']);
    // Fail closed: any action that takes in what arrived returns what may be its words, a write too (a conversion
    // returns the file's text); a transform of the envelope returns Recued's own values.
    const parsed: Step = { id: 'parsed', op: 'core.file.convert', args: { path: '{{context.event.payload.record_id}}' } };
    expect(free(MAIL, parsed, keep({ key: 'receipts.{{step.parsed.invoice}}', value: 'x' }))).toEqual([]);
    const trimmed: Step = { id: 'slug', transform: 'trim', input: '{{context.event.payload.slug}}' };
    expect(free(MAIL, trimmed, keep({ key: 'seen.{{step.slug}}', value: 'x' }))).toEqual(['keep']);
    expect([...eventReadSteps(recipe(trimmed, parsed), reads)]).toEqual(['parsed']);
    // Outside a run an event started, a read carries nothing (ruling 8 as it was).
    expect(free(undefined, message, keep({ key: 'followups.{{step.message.thread_id}}', value: 'x' }))).toEqual(['keep']);
    expect([...eventReadSteps(recipe(message, own, keep({ key: 'k', value: 'v' })), reads)]).toEqual(['message']);
    // A read that names the event only in its condition reads the recipe's own rows: the event decides whether it runs.
    const gated: Step = { ...own, skip_when: `{{${RECORD}.issuer}} is_null` };
    expect([...eventReadSteps(recipe(gated), reads)]).toEqual([]);
    expect(free(MAIL, gated, keep({ key: '{{step.watches.entries.0.key}}', value: 'x' }))).toEqual(['keep']);
  });

  it('names the arguments what arrived picked, for the card, a read of it included', () => {
    const steps = recipe(message, keep({ key: 'followups.{{step.message.thread_id}}', value: '{{step.message.subject}}' }),
      { id: 'own', op: 'core.storage.shared.write', args: { key: 'seen.{{context.event.payload.record_id}}', value: 'y' } });
    expect(eventPickedArgsOfStep(steps, 'keep', MAIL, reads)).toEqual({ keys: ['key'], all: false });
    expect(eventPickedArgsOfStep(steps, 'own', MAIL, reads)).toEqual({ keys: [], all: false });
  });

  it('names what started the run, as the ask says it', () => {
    expect(eventPickedByOf(FACT_TOPIC.join('.'))).toBe('email');
    expect(eventPickedByOf(MAIL)).toBe('email');
    expect(eventPickedByOf(CALENDAR)).toBe('calendar_event');
    expect(eventPickedByOf('data.file.received.inbox.created')).toBe('file');
    expect(eventPickedByOf(CRM)).toBe('record');
    expect(eventPickedByOf('record.created')).toBe('record');
    // A records watcher's run, by its kind and by the pattern it watches.
    expect(eventPickedByOf(RECORDS_OUTBOX_EVENT_KIND)).toBe('record');
    expect(eventPickedByOf('record.*')).toBe('record');
    expect(eventPickedByOf(RUN)).toBe('run');
    for (const event of [CASE, 'data.**', '**', WORKFLOW_REPLAY_EVENT_KIND]) expect(eventPickedByOf(event), event).toBe('event');
    expect(MAIL_FACT_PICKED_NOTE).toBe(EVENT_PICKED_NOTES.email);
    expect(new Set(Object.values(EVENT_PICKED_NOTES)).size).toBe(Object.keys(EVENT_PICKED_NOTES).length);
    expect(readEventPickedBy({ event_picked_by: 'calendar_event' })).toBe('calendar_event');
    // A hold from before D-416 was an email's; nothing else is read as a note.
    for (const context of [undefined, null, {}, { event_picked_by: 'toString' }, { event_picked_by: 'bogus' }, { event_picked_by: 7 }]) {
      expect(readEventPickedBy(context), JSON.stringify(context)).toBe('email');
    }
    expect(eventPickedNoteIn(EVENT_PICKED_NOTES.file)).toBe(EVENT_PICKED_NOTES.file);
    expect(eventPickedNoteIn('Its AI decides what it writes.')).toBeUndefined();
  });

  it('D-428 §5.3 — reads what a record says of the email it goes back to, and nothing else as an answer', () => {
    expect(['confirmed', 'failed', 'unknown', 'not_pinned'].map((value) => unconfirmedSenderOf(readStartingEmail(value))))
      .toEqual([undefined, 'failed', 'unknown', 'not_pinned']);
    for (const value of [undefined, null, 'toString', 'pass', 7, {}]) {
      expect([readStartingEmail(value), startingEmailOf({ starting_email: value })], String(value)).toEqual([undefined, {}]);
    }
    expect(startingEmailOf({ starting_email: 'confirmed' })).toEqual({ starting_email: 'confirmed' });
    // What Recued wrote of it is Recued's, not words that someone sent.
    expect(eventRecuedPathsOf(RUN)).toContain('payload.record.starting_email');
    // A trigger that an email starts, by its pattern.
    expect(['data.mail.**', MAIL, 'data.mail_fact.bill.thing.*'].map(emailStartsTrigger)).toEqual([true, true, true]);
    expect([CALENDAR, CRM, RUN, CASE, 'data.**', '**', 'record.*'].some(emailStartsTrigger)).toBe(false);
  });
});

describe('D-409 slice 2 — the arguments an AI writes, for the ask and its card', () => {
  const draft = { id: 'draft', op: 'core.ai.summarize', args: { text: 'Anna asks about the lease.' } };
  const aiSteps = new Set(['draft']);

  it("names a send's body when the AI wrote it, through a transform too, and not its fixed recipient", () => {
    const recipe = { steps: [draft,
      { id: 'clean', transform: 'trim', input: '{{step.draft.result}}' },
      { id: 'send', op: 'core.mail.send', args: { to: ['anna@example.com'], subject: 'Re: Lease', body: '{{step.clean}}' } }] };
    expect(aiWrittenArgsOfStep(recipe, aiSteps, 'send')).toEqual({ keys: ['body'], all: false });
  });

  it('names every argument the AI reaches: a nested value, and the item of a loop over its output', () => {
    const step = { id: 'send', foreach: '{{step.draft.people}}', op: 'core.mail.send',
      args: { to: ['{{item.email}}'], subject: 'Hello', body: { text: 'Dear {{step.draft.result}}' } } };
    expect(aiArgumentsOfStep(step, aiSteps)).toEqual({ keys: ['to', 'body'], all: false });
  });

  it("an argument object that is itself an AI's output is all of it", () => {
    expect(aiArgumentsOfStep({ id: 'send', op: 'core.mail.send', args: '{{step.draft.result}}' }, aiSteps))
      .toEqual({ keys: [], all: true });
  });

  it('names nothing for a fixed write, a condition, a recipe that asks no AI, or a step it does not have', () => {
    const fixed = { steps: [draft, { id: 'send', op: 'core.mail.send', args: { to: ['anna@example.com'], body: 'Two years.' } }] };
    expect(aiWrittenArgsOfStep(fixed, aiSteps, 'send')).toEqual({ keys: [], all: false });
    // A condition decides whether it runs, not what it writes.
    const gated = { steps: [draft, { id: 'send', op: 'core.mail.send', skip_when: '{{step.draft.result}} is_null',
      args: { to: ['anna@example.com'], body: 'Two years.' } }] };
    expect(aiWrittenArgsOfStep(gated, aiSteps, 'send')).toEqual({ keys: [], all: false });
    const written = { steps: [draft, { id: 'send', op: 'core.mail.send', args: { body: '{{step.draft.result}}' } }] };
    expect(aiWrittenArgsOfStep(written, new Set(), 'send')).toEqual({ keys: [], all: false });
    expect(aiWrittenArgsOfStep(written, aiSteps, 'missing')).toEqual({ keys: [], all: false });
    expect(aiWrittenArgsOfStep(written, aiSteps, 'send')).toEqual({ keys: ['body'], all: false });
  });

  it('reads a checkpoint context defensively', () => {
    expect(readAiWrittenArgs({ ai_written_args: ['body', '', 3, 'to'] })).toEqual(['body', 'to']);
    expect(readAiWrittenArgs({ ai_written_args: 'body' })).toEqual([]);
    expect(readAiWrittenArgs(undefined)).toEqual([]);
    expect(readAiWrittenArgs(null)).toEqual([]);
  });
});
