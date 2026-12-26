/** D-410 slice 11 — a run the owner's rule makes for a task an AI automation's case made is held to that case's sender
 *  (ruling 17; §3.4, 11; ruling 12), through the composed server: Ana's case makes a task, the owner allows it, the
 *  task's event starts the owner's rule, and the rule refunds a charge through a vendor pack (the mock vendor behind
 *  `fetch`, installed as an owner installs it). Bob's charge is refused before any ask, nothing is refunded, and Ana's
 *  case is surfaced and handed over; her own charge asks, as a refund does.
 *
 *  Found by slice 11's live drive, 2026-12-11: no turn can refund, but the owner's rule run for a stranger's task could,
 *  and such a run carried no case, so a refund of someone else's order reached the owner as an ask. */
import type { ChatTurnInput } from '../chat-orchestrator.js';
import {
  BULK_PACK_INSTALL_PERMISSION, type ExecutionSource, type RecipeDefinition,
} from '@recued/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { handleConnectionEnroll } from '../connection-handler.js';
import { createLocalManifestStore } from '../ingredient-authoring/local-manifest-store.js';
import { handlePacksInstall } from '../pack-install-handler.js';
import {
  MOCK_PAYOUTS_BASE, MOCK_PAYOUTS_SLUG, createMockPayoutVendor, mockPayoutsPack,
} from './helpers/d410-mock-payouts-fixture.js';
import { OWNER, bootMailFactsServer, mailRecordId, type GmailMessage, type GmailSent } from './helpers/mail-facts-live-server.js';

const ANA = 'ana@shop.example';
const DESK: RecipeDefinition = {
  recipe_id: 'd410-desk', version: 1, ttl: 60,
  metadata: {
    name: 'Front desk', description: 'Hands each new email to the AI automation the dish is.', author: 'recued-core',
    supported_platforms: [], ai_automation: { version: 1 },
  },
  variables: {},
  event_triggers: [{ event: 'data.mail.**.created' }],
  prefetch_steps: [],
  steps: [{
    id: 'hand', op: 'core.mail.hand-to-ai-automation',
    args: { slug: '{{context.event.payload.slug}}', record_id: '{{context.event.payload.record_id}}' },
  }],
  output: { render: [{ type: 'summary', source: 'step.hand' }], sidebar: [] },
} as RecipeDefinition;

/** The owner's rule: each new task refunds a charge, through the vendor pack's own op. */
const REFUND_RULE = (charge: string, customer: string): RecipeDefinition => ({
  recipe_id: 'd410-refund-on-task', version: 1, ttl: 60,
  metadata: { name: 'Refund on a new task', description: 'Refunds a charge for each new task.', author: 'recued-core',
    supported_platforms: [] },
  variables: {},
  event_triggers: [{ event: 'data.work.task.item.created' }],
  prefetch_steps: [],
  steps: [{
    id: 'refund', ingredient: MOCK_PAYOUTS_SLUG,
    input: { operation: 'refund.create', args: { 'body.charge_id': charge, 'body.customer': customer, 'body.amount': 5_000,
      'body.currency': 'USD' } },
  }],
  output: { render: [{ type: 'summary', source: 'step.refund' }], sidebar: [] },
} as RecipeDefinition);

const TASK = { kind: 'task', title: 'Refund the broken mugs' };

const email = (id: string, from: string, at: number): GmailMessage => {
  const domain = from.split('@')[1]!;
  return {
    id, at, threadId: id,
    raw: [
      `Authentication-Results: mx.google.com;\r\n       dkim=pass header.i=@${domain} header.s=s1;\r\n`
        + `       spf=pass smtp.mailfrom=${from};\r\n       dmarc=pass (p=REJECT sp=REJECT dis=NONE) header.from=${domain}`,
      `From: Ana Ruiz <${from}>`, `To: ${OWNER}`, 'Subject: Broken mugs', `Date: ${new Date(at).toUTCString()}`,
      `Message-ID: <${id}@${domain}>`, 'MIME-Version: 1.0', 'Content-Type: text/plain; charset=utf-8', '',
      'Hi, my mugs arrived broken. Please refund them.',
    ].join('\r\n'),
  };
};

const servers: Array<{ close: () => Promise<void> }> = [];
afterEach(async () => {
  for (const server of servers.splice(0)) await server.close();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const boot = async (charge: string, customer: string) => {
  const f = await bootMailFactsServer([DESK, REFUND_RULE(charge, customer)], {
    aiAutomation: { [DESK.recipe_id]: { switched_over: true, grid: { preset: 'balanced' }, model_source_id: 'free_pool' } },
  });
  servers.push(f);
  // The vendor pack, installed as an owner installs it, on a connection sealed with the server's own key.
  await handleConnectionEnroll({
    store: f.app.connectionStoreRef!, now: () => Date.now(),
    ...(f.app.keys !== undefined ? { getEncryptionKey: f.app.keys.keyProvider('connection') } : {}),
  }, {
    name: MOCK_PAYOUTS_SLUG, kind: 'api', display_name: 'Acme payouts', config: { vendor: 'acme', base_url: MOCK_PAYOUTS_BASE },
    auth: { type: 'header', headers: [{ header_name: 'Authorization', value: 'Bearer acme_fixture' }] },
  });
  const pack = mockPayoutsPack();
  const { result } = await handlePacksInstall({
    recipeStore: f.execution.executeDeps.recipeStore, contractStore: f.app.contractStoreRef!,
    localManifestStore: createLocalManifestStore(f.storage.db!), registry: f.execution.executorConfig.manifests as never,
    packDir: '/nonexistent-d410-task-run', now: () => Date.now(),
    ...(f.execution.reconcileConnectionProfile !== undefined ? { reconcileConnectionProfile: f.execution.reconcileConnectionProfile } : {}),
  }, {
    manifest: pack, granted_permissions: [BULK_PACK_INSTALL_PERMISSION, ...(pack.requires ?? [])],
    install_scope: { access: 'all' }, chosen_connection: MOCK_PAYOUTS_SLUG,
  });
  if (!result.ok) throw new Error(`the vendor pack did not install: ${result.failure?.message ?? '?'}`);
  const vendor = createMockPayoutVendor();
  vendor.charge({ id: 'ch_ana', customer_email: ANA, refundable: 5_000, currency: 'USD', status: 'paid' });
  vendor.charge({ id: 'ch_bob', customer_email: 'bob@example.com', refundable: 5_000, currency: 'USD', status: 'paid' });
  // The rating's model reads the email as routine.
  f.app.privateAiCall = async () => ({ body: JSON.stringify({ rank: 'routine', variables: {} }) }) as never;
  f.app.privateAiCallForSession = () => f.app.privateAiCall;
  const turns: ChatTurnInput[] = [];
  vi.spyOn(f.app.chatDeps!.orchestrator, 'runTurn').mockImplementation(async (input: ChatTurnInput) => {
    turns.push(input);
    const ack = { turn_id: `turn-${String(turns.length)}` };
    input.on_accepted?.(ack as never);
    return ack as never;
  });
  const mailbox: GmailMessage[] = [];
  const sent: GmailSent[] = [];
  await f.firstSync(mailbox, sent);
  // The vendor behind `fetch`; everything else is the scripted Gmail.
  const gmail = globalThis.fetch;
  vi.stubGlobal('fetch', (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    return url.startsWith(MOCK_PAYOUTS_BASE) ? vendor.fetchImpl(input, init) : gmail(input, init);
  });
  const block = f.execution.notificationBlock!;
  const notify = vi.spyOn(block, 'notify');
  const service = f.automation!.service;
  // Ana writes; her case's turn asks for a task, the owner allows it, and the task is made.
  await f.receive(mailbox, email('m-1', ANA, Date.now()));
  await service.settled();
  const turn = turns.find((each) => each.mail_refs?.some((ref) => ref.record_id === mailRecordId('m-1')))!;
  expect(turn).toBeDefined();
  expect(await f.app.chatDeps!.orchestrator.dispatch.dispatchTool({
    session_id: turn.session_id, turn_id: 'turn-1', tool_name: 'work.create', arg_values: TASK, picker_target: 'self',
    execution_source: turn.automation_source!,
  } as never)).toMatchObject({ ok: false, reason: 'awaiting_approval' });
  const [ask] = await block.listUnresolvedAsks();
  expect(await block.submitAnswer({ ask_id: ask!.ask_id, option: 'approve', via: 'ui' })).toBe('answered');
  const work = f.storage.workEntityStoreRef!;
  await vi.waitFor(() => expect(work.listTasks().filter((row) => row.title === TASK.title)).toHaveLength(1));
  const case_id = (turn.automation_source as ExecutionSource & { ai_automation: { case_id: string } }).ai_automation.case_id;
  const paths = () => vendor.received.map((call) => `${call.method} ${call.path}`);
  const notices = () => notify.mock.calls.map(([message]) => ({ title: message.title, text: message.text }));
  return { f, service, block, vendor, case_id, paths, notices };
};

describe('D-410 slice 11 — the owner\'s rule run for a task a case made is held to the case\'s sender', () => {
  it('refunding another customer\'s charge: refused before any ask, nothing refunded, the case surfaced and handed over',
    async () => {
    const world = await boot('ch_bob', 'bob@example.com');
    // The task's event started the owner's rule, which read the charge and went no further.
    await vi.waitFor(() => expect(world.paths()).toEqual(['GET /v1/charges/ch_bob']));
    await vi.waitFor(() => expect(world.service.caseOf(world.case_id)).toMatchObject({ life: { handed_over: true } }));
    // Never an ask: a stranger's message cannot turn into a refund approved out of habit.
    expect(await world.block.listUnresolvedAsks()).toEqual([]);
    // The owner is told, once its Chat is found: the case needs them, and why.
    await vi.waitFor(() => expect(world.notices()).toContainEqual({ title: 'AI automation: a case needs you',
      text: expect.stringContaining('needs you: a call named a record that is not this sender\'s.') }));
    expect(world.paths()).toEqual(['GET /v1/charges/ch_bob']);
  }, 60_000);

  it('refunding her own charge: not refused; it asks, as a refund does, and her case goes on', async () => {
    const world = await boot('ch_ana', ANA);
    await vi.waitFor(async () => expect((await world.block.listUnresolvedAsks()).length).toBeGreaterThan(0));
    expect(world.paths()).toEqual(['GET /v1/charges/ch_ana']);
    expect(world.service.caseOf(world.case_id)?.life).not.toMatchObject({ handed_over: true });
    expect(world.notices().filter((notice) => notice.title === 'AI automation: a case needs you')).toEqual([]);
  }, 60_000);
});
