/** 2026-12-26 — one rule for the second click, over the asks Recued really composes (`buildPreflightAsk`): one click for a
 *  plain yes, a second one for an answer that lasts and for a yes to what cannot be undone or changes access
 *  (`askConfirmWords`, asked by the Bridge, Approvals, the bell, Chat and the page behind a message's link). */
import { describe, expect, it } from 'vitest';
import {
  askConfirmWords, chainRecipeKeyHash, type BrowserPassOffer, type Checkpoint, type PreflightCheckpointContext,
  type PreflightOverrideOffer,
} from '@recued/contracts';

import {
  buildGatheredPreflightAsk, buildPreflightAsk, type PreflightAsk, type PreflightAskContext,
} from '../preflight-reconciliation.js';

/** The answers of a composed ask that take a second click. */
const second = ({ message, options }: Pick<PreflightAsk, 'message' | 'options'>): string[] =>
  options.filter((option) => askConfirmWords({ ...message, options }, option) !== undefined).map(({ id }) => id);

const held = (preflight_context: PreflightCheckpointContext = {}, extra: Partial<Checkpoint> = {}): Checkpoint => ({
  checkpoint_id: 'cp-1', run_id: 'run-1', recipe_id: 'click-web-element', gated_step_id: 'click', created_at: 1,
  step_state: { click: { input: { page: 'p1', ref: 'e4' } } },
  preflight_context: { recipe_title: 'Click a button on a page', tool_slug: 'dom-click', risk_tier: 'write', ...preflight_context },
  ...extra,
} as Checkpoint);
const context = (risk_tier = 'write', extra: Partial<PreflightAskContext> = {}): PreflightAskContext =>
  ({ recipe_id: 'click-web-element', gated_step_id: 'click', tool_slug: 'dom-click', risk_tier, ...extra });

const SITE: BrowserPassOffer = {
  key: { principal: { kind: 'owner_chat' }, recipe: 'click-web-element', site: 'https://youtube.com' },
  host: 'youtube.com', channel_session_id: 'chat:s',
};
/** D-430 — an AI app's files for a site: its job's, one folder's, any it can read. */
const FILES: BrowserPassOffer = {
  key: { principal: { kind: 'ai_app', contract_id: 'ct-1' }, recipe: 'act-on-web-page', site: 'https://youtube.com',
    upload: { kind: 'folder', source: 'Videos', directory: 'Ready', revision: 'c'.repeat(64) } },
  host: 'youtube.com', channel_session_id: 'mcp:app-1', job: { channel_session_id: 'job:1', expires_at: 2 },
};
const OVERRIDE: PreflightOverrideOffer = { kind: 'never_ask', ingredient_id: 'recued-core/github',
  operation_id: 'recued-core/github.issue.close', op_hash: 'a'.repeat(64), approval: 'never' };
/** Every offer a held call can carry beside Approve and Deny. */
const OFFERS: Record<string, readonly [PreflightCheckpointContext, Partial<PreflightAskContext>, readonly string[]]> = {
  'nothing more': [{}, {}, []],
  'this session': [{}, { session_grant: { ttl_ms: 3_600_000, max_uses: 5, risk_tier: 'write' } }, ['allow_session']],
  'a web site': [{ browser_pass: SITE }, {}, ['allow_site_session', 'allow_site_always', 'allow_request']],
  'files for a web site': [{ browser_pass: FILES }, {}, ['allow_upload_job', 'allow_upload_folder', 'allow_upload_any']],
  'a chat': [{ kind_grant: { channel: 'chat', actor: 'user_self', channel_session_id: 'chat:s', ingredient_slug: 'dom-click',
    operation_id: 'dom-click', risk_tier: 'write', name: 'Click a button', ttl_ms: 3_600_000, max_uses: 100 } }, {}, ['allow_kind']],
  'a trigger': [{ trigger_preapproval: { trigger: { kind: 'prompt_schedule', schedule_id: 'sched-1' }, recipe_id: 'click-web-element',
    recipe_sha256: 'a'.repeat(64), op: 'dom-click' } }, {}, ['allow_trigger']],
  'a learned rule': [{ chain_rule_offer: { key_hash: chainRecipeKeyHash({ recipe_id: 'answer-customers', started: 'reactive' }),
    recipe: { recipe_id: 'answer-customers', started: 'reactive' }, signature_hashes: ['b'.repeat(64)], per_address: true } }, {}, ['allow_learned']],
  'the operation\'s setting': [{}, { owner_override_offer: OVERRIDE }, ['approve_never_ask_op']],
  'the operation\'s setting, relaxed': [{}, { owner_override_offer: { ...OVERRIDE, kind: 'relax_to_ask', approval: 'ask' } }, ['approve_relax_to_ask']],
};

describe.each(Object.entries(OFFERS))('a held call that offers %s', (_name, [offered, extra, lasting]) => {
  it('a write: Approve and Deny are one click, every answer beside them two', () => {
    const ask = buildPreflightAsk({ checkpoint: held(offered), context: context('write', extra) });
    expect(ask.options.map(({ id }) => id)).toEqual(['approve', ...lasting, 'deny']);
    expect(second(ask)).toEqual(lasting);
  });

  it.each(['destructive', 'admin'])('%s: Approve takes two as well', (tier) => {
    const ask = buildPreflightAsk({ checkpoint: held(offered), context: context(tier, extra) });
    expect(second(ask)).toEqual(ask.options.map(({ id }) => id).filter((id) => id !== 'deny'));
  });
});

describe('whatever names the call, a yes to what cannot be undone takes two', () => {
  const raw = { op_id: 'acme.refund.create', catalog_slug: 'acme', operation: 'refund.create', connection_name: 'acme', op_args: { amount: 5 },
    risk_tier: 'destructive', execution_source: { channel: 'mcp', actor: 'agent' } };
  const asked: Record<string, PreflightAsk> = {
    'an older hold with no title of its own': buildPreflightAsk({ checkpoint: held({ recipe_title: undefined }), context: context('destructive') }),
    'a hold that names nothing': buildPreflightAsk({ checkpoint: held({ recipe_title: undefined, tool_slug: undefined }),
      context: context('destructive', { tool_slug: undefined }) }),
    'an AI app\'s call': buildPreflightAsk({ checkpoint: held({}, { raw_op: raw } as never),
      context: context('destructive', { tool_slug: 'acme.refund.create', raw_op: { op_id: 'acme.refund.create' } as never }) }),
  };
  it.each(Object.entries(asked))('%s', (_name, ask) => {
    expect(second(ask), `${String(ask.message.title)}\n${ask.message.text}`).toEqual(['approve']);
  });

  it('a round of them, answered once', () => {
    const one = (n: number) => ({ checkpoint: held({}, { checkpoint_id: `cp-${String(n)}`, raw_op: { ...raw, op_args: { amount: n } } } as never),
      context: context('destructive', { tool_slug: 'acme.refund.create', raw_op: { op_id: 'acme.refund.create' } as never }),
      item: { summary: 'acme.refund.create', args_preview: { amount: n } } });
    const ask = buildGatheredPreflightAsk([one(1), one(2)]);
    expect(ask.message.title).toContain('2 actions');
    expect(second(ask)).toEqual(['approve']);
  });
});
