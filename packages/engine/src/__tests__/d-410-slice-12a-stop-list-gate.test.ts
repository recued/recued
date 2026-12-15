/** D-410 slice 12a, step 1 — the catalog gateway holds outreach back from anyone on the owner's stop list (Purpose,
 *  §3.2): refused before any cell, ask or standing permission, whoever makes the call, audited as a refusal with its
 *  contact, and never sent. Each refusal is paired with the call it lets go. */
import { describe, expect, it, vi } from 'vitest';
import {
  PreflightRequiredSignal, STOP_LIST_READ, STOP_LIST_WORDS, isPreflightRequiredSignal,
  type ContactStopListEntry, type ExecutionSource, type GatewayCallAudit, type IngredientManifest, type OpTermDeclaration,
} from '@recued/contracts';
import { runCatalogOperation } from '../catalog-gateway.js';
import type { CatalogSessionGrantHooks, ExecutionContext, IngredientExecutor } from '../types.js';

const SLUG = 'pub/outbox';

const message = (purpose: 'outreach' | 'notice'): OpTermDeclaration => ({
  term: 'send',
  counterparty: { kind: 'person', from: [{ arg: 'to' }, { arg: 'cc' }] },
  discloses: { from: [{ arg: 'body' }] },
  measure: { kind: 'count' },
  promises: { from: [{ arg: 'body' }] },
  purpose: { is: purpose },
});

const manifest = (purpose: 'outreach' | 'notice'): IngredientManifest => ({
  slug: SLUG, name: 'Outbox', description: '', author: 'pub', kind: 'connection', category: 'action', risk_tier: 'read',
  input: {}, output: {},
  operations: {
    send: { operation_id: `${SLUG}.send`, risk_tier: 'write', approval: 'ask', groups: ['send'], terms: [message(purpose)] },
  },
  surfaces: { api: { transport: 'rest', default_base_url: 'https://api.example.test', auth: { kind: 'none' }, executes: {
    send: { kind: 'rest', method: 'POST', path_template: '/messages' },
  } } },
} as unknown as IngredientManifest);

const owner: ExecutionSource = { channel: 'user', actor: 'user_self', user_id: 'u1', client_token_id: 'tok_1' };
const ownerChat: ExecutionSource = { channel: 'chat', actor: 'user_self', chat_session_id: 's1', user_id: 'u1' } as ExecutionSource;

const ASKED: ContactStopListEntry = { added_at: 1, added_by: 'automation', dish_id: 'dsh_1', case_id: 'case-1' };

const harness = (source: ExecutionSource, purpose: 'outreach' | 'notice', extra: Partial<ExecutionContext>) => {
  const audits: GatewayCallAudit[] = [];
  const executor = vi.fn<IngredientExecutor>(async () => ({ ok: true }));
  const refused = vi.fn();
  const ctx: ExecutionContext = {
    recipe: { recipe_id: 'r1' } as never, stores: {} as never, ingredientExecutor: executor,
    execution_source: source, actor: source.actor,
    connectionProfileResolver: () => ({ allowed_operations: ['send'] }),
    catalogSessionGrants: { match: vi.fn<CatalogSessionGrantHooks['match']>(() => 'grant-1'), consume: vi.fn(() => true), mint: vi.fn(() => undefined) },
    chainRules: { admit: vi.fn(() => null), refused },
    onGatewayCall: (event) => { audits.push(event); },
    ...extra,
  };
  const send = (args: Record<string, unknown>) => runCatalogOperation(ctx, manifest(purpose), SLUG,
    { operation: 'send', args, connection: 'outbox' }, 'outbox', undefined, undefined, { step_id: 'send' } as never);
  return { send, audits, executor, refused };
};

const outcome = async (promise: Promise<unknown>): Promise<{ kind: 'ran' | 'asked' | 'refused'; error?: unknown }> => {
  try { await promise; return { kind: 'ran' }; } catch (error) {
    if (error instanceof PreflightRequiredSignal || isPreflightRequiredSignal(error)) return { kind: 'asked', error };
    return { kind: 'refused', error };
  }
};

const listed = (...emails: string[]) => ({
  outreachStopListed: (email: string): ContactStopListEntry | undefined => (emails.includes(email) ? ASKED : undefined),
});

describe('D-410 slice 12a — outreach never goes to anyone on the stop list', () => {
  it.each([['the owner\'s own run', owner], ['the owner\'s chat', ownerChat]] as const)(
    'refused before it is sent, from %s, with the contact and the owner\'s fix; to anyone else it goes', async (_who, source) => {
      const held = harness(source, 'outreach', listed('ana@example.test'));
      const result = await outcome(held.send({ to: 'bo@example.test', cc: 'Ana <ANA@example.test>', body: 'Following up' }));
      expect(result.kind).toBe('refused');
      expect(result.error).toMatchObject({
        code: 'REFUSED_BY_RECORD',
        op_term_refusal: {
          cause: 'stop_list', term: 'send', record: { kind: 'contact', id: 'ana@example.test', read_op: STOP_LIST_READ },
          fix: STOP_LIST_WORDS.fix,
        },
      });
      expect(held.executor).not.toHaveBeenCalled();
      expect(held.audits.at(-1)).toMatchObject({ outcome: 'failed', failure_mode: 'term_refused',
        refusal: { cause: 'stop_list', record: { id: 'ana@example.test' } } });
      // A refusal teaches nothing: the learning it was part of resets.
      expect(held.refused).toHaveBeenCalledTimes(1);

      const free = harness(source, 'outreach', listed('ana@example.test'));
      expect((await outcome(free.send({ to: 'bo@example.test', body: 'Following up' }))).kind).toBe('ran');
      expect(free.executor).toHaveBeenCalledTimes(1);
    });

  it('a notice to someone on the list goes: the list holds back only what nobody asked for', async () => {
    const notice = harness(owner, 'notice', listed('ana@example.test'));
    expect((await outcome(notice.send({ to: 'ana@example.test', body: 'Your order shipped' }))).kind).toBe('ran');
    expect(notice.executor).toHaveBeenCalledTimes(1);
  });

  it('fails closed: with no stop list to read, outreach is refused and never sent; a notice still goes', async () => {
    const blind = harness(owner, 'outreach', {});
    const result = await outcome(blind.send({ to: 'bo@example.test', body: 'Following up' }));
    expect(result.error).toMatchObject({ code: 'REFUSED_BY_RECORD',
      op_term_refusal: { cause: 'stop_list', words: STOP_LIST_WORDS.unreadable_list.says } });
    expect(blind.executor).not.toHaveBeenCalled();
    const notice = harness(owner, 'notice', {});
    expect((await outcome(notice.send({ to: 'bo@example.test', body: 'Your order shipped' }))).kind).toBe('ran');
  });

  it('a recipient it cannot read as an address is refused, since the list could not be checked for them', async () => {
    const unread = harness(owner, 'outreach', listed());
    const result = await outcome(unread.send({ to: 'Ana Ruiz', body: 'Following up' }));
    expect(result.error).toMatchObject({ op_term_refusal: { cause: 'stop_list', words: STOP_LIST_WORDS.unreadable_recipient.says } });
    expect(unread.executor).not.toHaveBeenCalled();
  });
});
