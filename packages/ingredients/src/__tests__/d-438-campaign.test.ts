import { describe, expect, it, vi } from 'vitest';
import { OWNER_CONTRACT_ID, PUBLIC_CONTRACT_ID, STDIO_MCP_TOKEN_ID, type StepMeta } from '@recued/contracts';
import { createKernelAdapter } from '../kernel.js';

const contract_id = 'campaign-key';
const source = {
  channel: 'mcp', actor: 'contracted_user', agent_id: 'desk', mcp_token_id: 'token', tool_call_id: 'call', contract_id,
} as const;
const meta = (recipe_id: string): StepMeta => ({
  recipe_id, step_id: 'answer', actor: source.actor, contract_id, execution_source: source,
});
const campaign = '7f61258c-c4c5-493b-a994-b6169132abe0';
const review = {
  slug: 'campaign-review', risk_tier: 'read', stepMeta: meta('read-audience-review'),
  input: { campaign }, output: {},
};
const decide = {
  slug: 'campaign-decide', risk_tier: 'write', stepMeta: meta('decide-audience-find'),
  input: { campaign: 'default', revision: 2 ** 48, id: '81091f02-67a4-41dc-a04c-b3256915a201', decision: 'keep' }, output: {},
};

describe('D-438 Marketing Desk', () => {
  it('reads only through the campaign dispatcher, passes engine authority separately and returns only a decision receipt', async () => {
    const campaignReview = vi.fn(async () => ({ campaigns: [] }));
    const campaignDecide = vi.fn(async () => ({ accepted: true, revision: 1, privateNote: 'private' }));
    const run = createKernelAdapter({ campaignReview, campaignDecide });
    for (const value of ['list', 'default', campaign]) {
      await expect(run({ ...review, input: { campaign: value } })).resolves.toEqual({ campaigns: [] });
      expect(campaignReview).toHaveBeenLastCalledWith({ campaign: value }, { contract_id, recipe_id: 'read-audience-review' });
    }
    for (const decision of ['keep', 'answered', 'audience', 'commercial', 'nothing', 'expertise']) {
      const input = { ...decide.input, decision, campaign: decision === 'keep' ? 'default' : campaign };
      await expect(run({ ...decide, input, output: { note: 'privateNote' } })).resolves.toEqual({ accepted: true, revision: 1 });
      expect(campaignDecide).toHaveBeenLastCalledWith(input, { contract_id, recipe_id: 'decide-audience-find' });
    }
  });

  it('passes the company recipe identity and keeps its decisions separate from public finds',async()=>{
    const campaignReview=vi.fn(async()=>({companies:[]}));
    const campaignDecide=vi.fn(async()=>({accepted:true,revision:2}));
    const run=createKernelAdapter({campaignReview,campaignDecide});
    await run({...review,stepMeta:meta('read-audience-companies')});
    expect(campaignReview).toHaveBeenCalledWith({campaign},{contract_id,recipe_id:'read-audience-companies'});
    const input={...decide.input,decision:'dismiss'};
    const stepMeta=meta('decide-audience-company');
    await run({...decide,stepMeta,input});
    expect(campaignDecide).toHaveBeenCalledWith(input,{contract_id,recipe_id:'decide-audience-company'});
    await expect(run({...decide,input})).rejects.toMatchObject({code:'BAD_INPUT'});
    await expect(run({...decide,stepMeta,input:{...input,decision:'answered'}})).rejects.toMatchObject({code:'BAD_INPUT'});
    await expect(run({...review,stepMeta})).rejects.toMatchObject({code:'NOT_AUTHORIZED'});
    expect(campaignDecide).toHaveBeenCalledTimes(1);
  });

  it('requires the right recipe and the same authenticated MCP contract on the step and its source', async () => {
    const dispatch = vi.fn();
    const run = createKernelAdapter({ campaignReview: dispatch, campaignDecide: dispatch });
    for (const call of [review, decide]) {
      const step = call.stepMeta;
      const denied: (StepMeta | undefined)[] = [
        undefined, { ...step, recipe_id: undefined }, { ...step, recipe_id: 'another' },
        call === review ? decide.stepMeta : review.stepMeta,
        { ...step, execution_source: undefined }, { ...step, contract_id: undefined }, { ...step, contract_id: 'different' },
        { ...step, actor: 'user_self' },
        ...['', OWNER_CONTRACT_ID, PUBLIC_CONTRACT_ID, source.mcp_token_id].map(id => ({
          ...step, contract_id: id, execution_source: { ...source, contract_id: id },
        })),
        ...['', ' ', STDIO_MCP_TOKEN_ID].map(token => ({ ...step, execution_source: { ...source, mcp_token_id: token } })),
        { ...step, execution_source: { channel: 'user', actor: 'user_self', user_id: 'u', client_token_id: 'c', contract_id } },
        { ...step, execution_source: { channel: 'chat', actor: 'contracted_user', user_id: 'u', chat_session_id: 's', contract_id } },
        { ...step, execution_source: { channel: 'webhook', actor: 'anonymous', vendor: 'github', webhook_secret_id: 'w', contract_id } },
        { ...step, execution_source: { channel: 'schedule', actor: 'system', cron: '* * * * *', source_recipe: 'r' } },
      ];
      for (const stepMeta of denied) {
        await expect(run({ ...call, stepMeta })).rejects.toMatchObject({ code: 'NOT_AUTHORIZED' });
      }
      await expect(run({ ...call, input: { ...call.input, ...step }, stepMeta: undefined }))
        .rejects.toMatchObject({ code: 'NOT_AUTHORIZED' });
    }
    expect(dispatch).not.toHaveBeenCalled();
  });

  it('rejects bad identifiers, free-form decisions, unsafe revisions and recipe-supplied authority', async () => {
    const dispatch = vi.fn();
    const run = createKernelAdapter({ campaignReview: dispatch, campaignDecide: dispatch });
    for (const call of [review, decide]) {
      for (const bad of [{ campaign: 'new' }, { campaign: ' ' }, { campaign: 2 }, { campaign: campaign + 'x' },
        { contract_id }, { recipe_id: 'other' }, { execution_source: source }]) {
        await expect(run({ ...call, input: { ...call.input, ...bad } })).rejects.toMatchObject({ code: 'BAD_INPUT' });
      }
      await expect(createKernelAdapter({})(call)).rejects.toMatchObject({ code: 'SERVER_NOT_REACHABLE' });
    }
    for (const bad of [{ campaign: 'list' }, { id: 'default' }, { id: undefined }, { decision: 'reject' },
      { decision: 'constructor' }, { decision: true }, { revision: '1' }, { revision: 0 }, { revision: -1 }, { revision: 0.5 },
      { revision: Number.MAX_SAFE_INTEGER + 1 }]) {
      await expect(run({ ...decide, input: { ...decide.input, ...bad } })).rejects.toMatchObject({ code: 'BAD_INPUT' });
    }
    expect(dispatch).not.toHaveBeenCalled();
  });
});
