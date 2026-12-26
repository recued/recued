import { isMailSendRecipe, type ChatDispatchResult } from '@recued/contracts';
import { writeOutcome } from './chat-turn-carry.js';

const fields = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};

function recipients(tool: string, args: unknown) {
  const input = fields(args);
  const run = tool === 'recipe.run';
  if (run && input.recipe !== undefined) return;
  const id = run ? input.recipe_id : tool;
  // A forward is a send like a composed email (D-348): one turn sends each person one.
  if (!isMailSendRecipe(id)) return;
  const config = run ? fields(input.config) : input;
  const addresses = new Set<string>();
  for (const value of [config.to, config.cc, config.bcc]) {
    for (const entry of Array.isArray(value) ? value : [value]) {
      if (typeof entry !== 'string') continue;
      const address = (/<([^<>]+)>/u.exec(entry)?.[1] ?? entry).trim().toLowerCase();
      if (address) addresses.add(address);
    }
  }
  return addresses;
}

// A new subject, mailbox or delivery reference does not make repeating a
// send safe. Reserve before dispatch, including siblings of the same batch.
// This state lasts one Chat turn. It cannot grant or consume an approval.
export function composedMailAttempts() {
  const reserved = new Set<string>();
  let uncertain = false, repeated = false;
  const begin = (tool: string, args: unknown) => {
    const addresses = recipients(tool, args);
    if (!addresses) return;
    if (uncertain || [...addresses].some(address => reserved.has(address))) {
      repeated = true;
      return false;
    }
    for (const address of addresses) reserved.add(address);
    return async (send: () => Promise<ChatDispatchResult>) => {
      let result: ChatDispatchResult;
      try { result = await send(); }
      catch (error) { uncertain = true; throw error; }
      if (result.ok ? result.run_failed !== undefined
        : writeOutcome({status:'error',reason:result.reason}) === 'failed') {
        uncertain = true;
      } else if (!result.ok && result.reason !== 'awaiting_approval') {
        // A shape or permission refusal happened before the recipe ran.
        for (const address of addresses) reserved.delete(address);
      }
      return result;
    };
  };
  return {
    begin,
    message: () => uncertain
      ? 'I couldn’t confirm the email outcome. I stopped further sends. Check Sent and pending approvals before trying again.'
      : repeated ? 'I stopped a second message to the same recipient. Check Sent and pending approvals before requesting another message.'
      : undefined,
  };
}
