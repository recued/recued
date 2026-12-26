/** D-335 slice Z, D-423 P3c — what Recued typed for the owner does not come back from the page (`bridges/typed-secrets.ts`): the
 *  real dispatcher over a scripted browser whose site marks no field as secret. */
import { BRIDGE_ACTIONS, type BridgeAction, type BridgeResult, type BridgeWireEnvelope } from '@recued/contracts';
import { describe, expect, it } from 'vitest';

import { createBridgeDispatcher, createBridgeResultListener, type DispatchRequest } from '../bridges/dispatcher.js';
import { createBridgeRegistry } from '../bridges/registry.js';

const HOUR = 60 * 60_000;
const browsers = () => {
  const registry = createBridgeRegistry(), listener = createBridgeResultListener(), sent: Array<Record<string, unknown>> = [];
  let clock = 1_000, answer: Partial<BridgeResult> = {};
  for (const id of ['work', 'home']) registry.attach({ client_token_id: id, client_label: id, session_id: id, online_since: 1, last_seen_at: 1,
    capabilities: { granted_origins: ['*://*/*'], supported_actions: [...BRIDGE_ACTIONS], software_version: '0.0.18' } as never });
  const dispatcher = createBridgeDispatcher({ registry, listener, now: () => clock, sleep: async () => {}, transport: {
    cancel: async () => ({ ok: true }),
    send: async (_id, envelope: BridgeWireEnvelope) => {
      if (envelope.kind !== 'command') throw new Error('Expected a command');
      sent.push(envelope.command.args);
      listener.resolveResult({ command_id: envelope.command.command_id, status: 'ok', outputs: {}, duration_ms: 1, bridge_version: '0.0.18',
        idempotency_key_seen: false, ...answer });
      return { ok: true };
    } } });
  const run = async (action: BridgeAction, args: Record<string, unknown>, gives: Partial<BridgeResult>, more: Partial<DispatchRequest> = {}) => {
    answer = gives;
    const out = await dispatcher.dispatch({ recipe_run_id: 'run', step_id: 'step', action, args, expects_output_keys: [], idempotency_key: `${sent.length}`,
      browser_routing: true, bridge_id: 'work', ingredient: { slug: 'core/dom-act', version: '1', domain_allowlist: ['*://*/*'] } as never, ...more });
    if (out.kind !== 'completed') throw new Error(out.kind);
    return out.result;
  };
  const types = (value: string, secret: string | undefined, page = '7:DOC') =>
    run('fill', { page, ref: 'e7', value, ...(secret !== undefined ? { secret } : {}) }, { outputs: { filled: true } });
  const reads = async (html: string, page = '7:DOC', more: Partial<DispatchRequest> = {}) =>
    (await run('inspect', { page }, { outputs: { page, url: 'https://bank.example/pay?code=732657', title: 'Pay', html } }, more)).outputs;
  return { run, types, reads, sent, later: (ms: number) => { clock += ms; } };
};
const FIELD = '<input ref="e7" value="732657">';

describe('D-335 slice Z — a secret Recued typed is covered in what the page answers', () => {
  it('⛔ covers the code in every later answer of its tab, whatever holds it', async () => {
    const b = browsers();
    await b.types('732657', 'sign-in code');
    expect(b.sent[0]).toMatchObject({ value: '732657', secret: 'sign-in code' });
    expect(await b.reads(FIELD)).toMatchObject({ html: '<input ref="e7" value="•••">', title: 'Pay', page: 'bridge:work:7:DOC' });
    // The same tab with a new page, and a table's cells, a list in a list, an error's words.
    expect((await b.reads('<p>732 657 was wrong</p>', '7:NEXT'))!.html).toBe('<p>••• was wrong</p>');
    expect((await b.run('read_table', { page: '7:DOC' }, { outputs: { rows: [['Code', '732657'], [{ text: '732657', count: 732657 }]] } })).outputs)
      .toMatchObject({ rows: [['Code', '•••'], [{ text: '•••', count: 732657 }]] });
    expect((await b.run('click', { page: '7:DOC', ref: 'e8' }, { status: 'error', outputs: undefined, error: { code: 'value_not_applied', message: 'It shows “732657”.' } })).error)
      .toEqual({ code: 'value_not_applied', message: 'It shows “•••”.' });
  });

  it('covers it in the answer to the typing itself', async () => {
    const b = browsers();
    expect((await b.run('fill', { page: '7:DOC', ref: 'e7', value: '732657', secret: 'sign-in code' }, { status: 'error', outputs: undefined,
      error: { code: 'value_not_applied', message: 'The page kept 732657 out.' } })).error?.message).toBe('The page kept ••• out.');
  });

  it('leaves an address and a file as they are: the next step finds the page by the one, the other is no text', async () => {
    const b = browsers();
    await b.types('732657', 'sign-in code');
    expect((await b.reads(FIELD))!.url).toBe('https://bank.example/pay?code=732657');
    expect((await b.run('screenshot_page', { page: '7:DOC' }, { outputs: { page: '7:DOC', data: 'AAA/732657/AAA', mime_type: 'image/png' } })).outputs!.data).toBe('AAA/732657/AAA');
  });

  it('covers nothing in another tab or another browser, and everything an answer without a tab holds', async () => {
    const b = browsers();
    await b.types('732657', 'sign-in code');
    expect((await b.reads(FIELD, '8:DOC'))!.html).toBe(FIELD);
    expect((await b.reads(FIELD, '7:DOC', { bridge_id: 'home' }))!.html).toBe(FIELD);
    expect((await b.run('read_dom', { selector: '#code' }, { outputs: { text: '732657' } })).outputs).toMatchObject({ text: '•••' });
  });

  it('⛔ text the app typed itself stays readable: only a secret is covered', async () => {
    const b = browsers();
    await b.types('732657', undefined);
    expect((await b.reads(FIELD))!.html).toBe(FIELD);
  });

  it('a password as it was typed, and more than one secret in a tab', async () => {
    const b = browsers();
    await b.types('Fjord&2026', 'password');
    await b.types('4821', 'PIN');
    expect((await b.reads('<input value="Fjord&amp;2026"><input value="4821"><p>fjord 2026, 4821 rooms</p>'))!.html)
      .toBe('<input value="•••"><input value="•••"><p>fjord 2026, 4821 rooms</p>');
  });

  it('forgets it after an hour', async () => {
    const b = browsers();
    await b.types('732657', 'sign-in code');
    b.later(HOUR - 1);
    expect((await b.reads(FIELD))!.html).toContain('•••');
    b.later(1);
    expect((await b.reads(FIELD))!.html).toBe(FIELD);
  });
});
