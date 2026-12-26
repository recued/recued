/** 2026-12-20 — the word a browser action's state uses, as the model reads it, for an action the page did not take.
 *
 *  The Bridge's word is `refused` (`BrowserPostActionState.action_status`, contracts): the page did not take the
 *  action, a selector that matched nothing among the reasons. A model read it as a permission refusal. With
 *  "Don't ask about browser actions" on, a batch that typed the owner's password stopped at a selector that
 *  matched nothing, and the model answered "the browser action was refused. I cannot proceed … without your
 *  approval for browser actions" (bench 2a05846b, P64-H-r10 and P64-L-r10). Nothing had refused it.
 *
 *  The server's own readers keep the contract's word: they read the calls before a packet is written. Only the
 *  packet says `not_performed`, applied where a composer hands results to the model.
 *
 *  ⚠ Model-facing — see `chat-prompt-optimization-log.md`. */
export const BROWSER_ACTION_NOT_PERFORMED = 'not_performed';

/** A copy of `value` in which every browser action state that says `action_status: 'refused'` says
 *  `not_performed`. An action state is an object with a numeric `after_step` and a `check_status`, as the
 *  contract's post-action state and a result's `browser_state` are. Unchanged parts stay the same objects, and a
 *  value with no such state is returned as it is. */
export const browserActionStatusForModel = <T>(value: T): T => {
  const visit = (node: unknown): unknown => {
    if (Array.isArray(node)) {
      let changed = false;
      const next = node.map((item) => {
        const seen = visit(item);
        if (seen !== item) changed = true;
        return seen;
      });
      return changed ? next : node;
    }
    if (node === null || typeof node !== 'object') return node;
    const record = node as Record<string, unknown>;
    let next: Record<string, unknown> | undefined;
    for (const [key, item] of Object.entries(record)) {
      // Page data can carry any key; a copy is never written through one that would reach a prototype.
      if (key === '__proto__') continue;
      const seen = visit(item);
      if (seen !== item) (next ??= { ...record })[key] = seen;
    }
    if (record.action_status === 'refused' && typeof record.after_step === 'number'
      && typeof record.check_status === 'string') {
      (next ??= { ...record }).action_status = BROWSER_ACTION_NOT_PERFORMED;
    }
    return next ?? node;
  };
  return visit(value) as T;
};
