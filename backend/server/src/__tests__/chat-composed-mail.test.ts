import { describe, expect, it, vi } from 'vitest';
import type { ChatDispatchResult, InternalToolRegistry } from '@recued/contracts';
import { runChatTurn } from '../chat-turn-executor.js';

const registry: InternalToolRegistry = {
  list: () => [], listByTier: () => [], getByName: () => null,
  dispatch: async () => { throw Error('Unexpected dispatch'); }, subscribeRefresh: () => () => {},
};
const tool = 'recued-core/send-composed-mail';
const owner = 'Send the selected reminders from work to alex@example.test and jo@example.test.';
const first = {tool, args:{to:['alex@example.test'], subject:'Reminder', body:'Hello', sender_mail_instance:'work'}};
const other = {tool, args:{...first.args, to:['jo@example.test']}};
const waiting = {ok:false, reason:'awaiting_approval'} as const;

async function run(calls: {tool:string;args:Record<string,unknown>}[], send:()=>Promise<ChatDispatchResult>, message = owner) {
  const dispatchTool = vi.fn(send);
  const executeAiCall = vi.fn(async () => ({
    body: {response:'All sent.', events:[], tool_calls:calls},
  }));
  const result = await runChatTurn({
    session_id:'s', turn_id:'t', picker_target:'self',dispatch_peer_name:null, model_layer:'byok',
    execution_source:{channel:'chat',actor:'user_self',chat_session_id:'s',user_id:'owner'},
    available_tools:[{recipe_slug:tool,description:'Email',args_schema:{type:'object'}},
      {recipe_slug:'recued-core/forward-mail',description:'Forward an email',args_schema:{type:'object'}}],
    content:{chat_tail:[],user_message:message},correction_context:[],
  }, {registry,dispatchTool,executeAiCall,emit:()=>{},now:()=>10});
  expect(executeAiCall).toHaveBeenCalledTimes(1);
  expect(result.assistant_content).not.toContain('All sent');
  return {result,dispatchTool};
}

describe('Composed mail in a single Chat turn', () => {
  it('stops even changed attempts in that batch and later model rounds on an uncertain send',async()=>{
    for (const send of [
      async () => ({ok:false,reason:'execution_error'} as const),
      async () => {throw Error('Response lost');},
    ]) {
      const {result,dispatchTool} = await run([first,other],send);
      expect(dispatchTool).toHaveBeenCalledTimes(1);
      expect(result.assistant_content).toContain('Check Sent');
      expect(result.tool_calls?.map(c=>c.reason)).toEqual(['execution_error','unconfirmed_attempt']);
      expect(result.final_ai_output?.tool_calls).toEqual([]);
    }
  });

  it('cannot repeat a pending recipient through a different tool, subject or copy field',async()=>{
    const duplicate = {tool:'recipe.run',args:{recipe_id:'send-composed-mail',
      config:{...other.args,subject:'Revised',bcc:['Alex <ALEX@example.test>']}}};
    const {result,dispatchTool} = await run([first,duplicate],async()=>waiting);
    expect(dispatchTool).toHaveBeenCalledTimes(1);
    expect(result.tool_calls?.map(c=>c.reason)).toEqual(['awaiting_approval','unconfirmed_attempt']);
    expect(result.assistant_content).toContain('same recipient');
  });

  it('counts a forward as a send: one turn sends a person no second message by either', async () => {
    const forward = {tool:'recued-core/forward-mail', args:{slug:'work', record_id:'mail:1', to:['Alex <alex@example.test>']}};
    const asked = 'Forward the work email mail:1 to alex@example.test, then send alex@example.test a reminder.';
    for (const calls of [[forward, first], [first, {tool:'recipe.run', args:{recipe_id:'forward-mail', config:forward.args}}]]) {
      const {result,dispatchTool} = await run(calls,async()=>waiting,asked);
      expect(dispatchTool).toHaveBeenCalledTimes(1);
      expect(result.tool_calls?.map(c=>c.reason)).toEqual(['awaiting_approval','unconfirmed_attempt']);
      expect(result.assistant_content).toContain('same recipient');
    }
  });

  it('counts a file sent by email as a send, too (D-417 slice 2)', async () => {
    const file = {tool:'recipe.run', args:{recipe_id:'send-file-by-mail', config:{file_id:'file:1', to:['alex@example.test'], sender_mail_instance:'work'}}};
    for (const calls of [[file, first], [first, file]]) {
      const {result,dispatchTool} = await run(calls,async()=>waiting,'Send file:1 from work to alex@example.test, then send alex@example.test a reminder.');
      expect(dispatchTool).toHaveBeenCalledTimes(1);
      expect(result.tool_calls?.map(c=>c.reason)).toEqual(['awaiting_approval','unconfirmed_attempt']);
    }
  });

  it('permits separate approvals for distinct people, including on a new turn',async()=>{
    for(const calls of [[first,other],[first]]){
      const {result,dispatchTool} = await run(calls,async()=>waiting);
      expect(dispatchTool).toHaveBeenCalledTimes(calls.length);
      expect(result.tool_calls?.every(c=>c.reason==='awaiting_approval')).toBe(true);
    }
  });
});
