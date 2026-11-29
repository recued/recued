/** D-409 — the writes an AI decides, in a run the owner starts by hand (`ai-decided-writes.ts`). Every case that
 *  asks is paired with one that must not, so the rule cannot pass by asking for everything. */
import { describe, expect, it } from 'vitest';
import {
  AI_DECIDED_WRITE_CEILING, KERNEL_OP_REGISTRY, aiCarryingSteps, aiDecidedWriteSteps, aiReachOfStep, isAiDecidedWrite,
  kernelOpReach, lowerTrustCeiling, ownerAutomation, ownerOnlyWriteSteps, raiseTrustCeiling, stepTrustCeiling,
  aiArgumentsOfStep, aiWrittenArgsOfStep, readAiWrittenArgs, type ExecutionSource, type StepWrite,
} from '../index.js';

type Step = Record<string, unknown>;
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
    expect(aiReachOfStep({ id: 's', input: { record_id: '{{step.ai.pick}}' } }, carrying)).toEqual({ any: true, identifying: true });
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
    for (const op of ['core.mail.send', 'core.mail.notify-booking-visitor', 'core.data.calendar.create', 'core.data.calendar.rsvp',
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
