/** D-433 §4 — a change that must wait for another one of the same answer. The AI gives each change a short `name`, and one that
 *  should happen only once another has gone through names that one in `after`.
 *
 *  ⛔ Such a change never stands on the reply's card beside the one it waits for: a yes to it alone would make it first, or make it
 *  although the other was declined. It is not asked (`not_asked_yet`), and the conversation, which carries on by itself with the
 *  other's outcome, asks for it then. */

import type { ChatDispatchResult, ToolCall } from '@recued/contracts';

import { goesAfterMessage } from './chat-carries-on.js';

type Ended = 'done' | 'waits' | 'failed';

const flat = (name: unknown): string => String(name ?? '').trim().toLowerCase();
/** The names a call waits for, its own aside: that one says nothing. ⛔ Whatever else stands in the mark counts, `true` or a number
 *  too: read as none, it would not wait. */
const namedIn = ({ after, name }: ToolCall): string[] =>
  [after].flat().filter((other) => other !== false && flat(other) !== '' && flat(other) !== flat(name)).map(String);
const endedAs = (result: ChatDispatchResult): Ended => {
  if (result.ok) return result.run_held !== undefined ? 'waits' : result.run_failed !== undefined ? 'failed' : 'done';
  return result.reason === 'awaiting_approval' || result.reason === 'not_asked_yet' ? 'waits' : 'failed';
};

/** For one reply. `waits`: does anything on its card wait for the owner? Undefined, for a reply whose AI was not told of the
 *  marks, changes nothing. */
export const createChangeOrder = (waits: (() => Promise<boolean>) | undefined) => {
  const ended = new Map<string, Ended>();
  const follows = (call: ToolCall): boolean => waits !== undefined && namedIn(call).length > 0;

  const heldBack = async (call: ToolCall): Promise<ChatDispatchResult | undefined> => {
    const names = namedIn(call);
    const one = (state: Ended | undefined): string | undefined => names.find((name) => ended.get(flat(name)) === state);
    const unknown = one(undefined);
    // A name it got wrong, or gave in an earlier round, which it can't read back: it goes after what waits, whichever that is.
    const waiting = one('waits') ?? (unknown !== undefined && await waits?.() === true ? unknown : undefined);
    if (waiting !== undefined) return { ok: false, reason: 'not_asked_yet', detail: goesAfterMessage(waiting, 'waits') };
    const failed = one('failed');
    if (failed !== undefined) return { ok: false, reason: 'invalid_args', detail: goesAfterMessage(failed, 'failed') };
    return unknown === undefined ? undefined : { ok: false, reason: 'invalid_args', detail: goesAfterMessage(unknown, 'unknown') };
  };

  return {
    follows,
    /** One round's calls, those that follow another last. */
    last: (calls: readonly ToolCall[]): readonly ToolCall[] =>
      (calls.some(follows) ? [...calls.filter((call) => !follows(call)), ...calls.filter(follows)] : calls),
    /** They run one after another when one of them follows (`concurrency_safe`). */
    inTurn: <R extends { readonly result: ChatDispatchResult }>(run: (call: ToolCall) => Promise<R>, refuse: (result: ChatDispatchResult) => R) =>
      async (call: ToolCall): Promise<R> => {
        const note = (as: Ended): void => { if (flat(call.name) !== '') ended.set(flat(call.name), as); };
        const refused = follows(call) ? await heldBack(call) : undefined;
        const ran = refused === undefined ? await run(call) : refuse(refused);
        note(endedAs(ran.result));
        return ran;
      },
  };
};
