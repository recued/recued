// The `role: 'tool'` row body: how it is WRITTEN, how it is READ BACK, and what
// its tool name means for recall.
//
// ⛔ THE RENDERER AND THE PARSER LIVE TOGETHER ON PURPOSE. They are one
// composition — `toolNameFromRow(renderToolRow(name, …)) === name` — and a
// format change that touches only one of them is silent: the row still writes,
// the parse still returns a string, and the string is simply wrong. Split
// across modules that invariant has no single owner.
//
// They are HERE rather than in `chat-orchestrator` because the recall backend
// needs the parser and must not depend on the orchestrator to get it.

import {
  answerWithoutSecrets, callWithoutSecrets, NEW_SECRET_SHOWN_MS, TIER1_CLASSIFICATIONS, type ChatToolCall, type Tier1ToolName,
} from '@recued/contracts';

/** The searchable body of a `role: 'tool'` row.
 *
 *  ⛔ THE ARGS ARE IN IT, and they were not in the first cut. The ask is
 *  recorded in `tool_calls_blob` and in the `chat_tool_call` audit trail —
 *  but neither is SEARCHABLE, and "already recorded" is not "already findable".
 *  That is the same distinction that made the whole tool-row class necessary:
 *  the results were in `chat_egress` all along and nothing could reach them.
 *  ⚠ Cheap: args measure p50 39 bytes, p99 787, max 947 across 29,256 real
 *  dispatches — a rounding error beside the result they accompany.
 *
 *  ⛔ THE TOOL NAME LEADS, because recall is LEXICAL. A body that is only the
 *  payload is findable by the data it happened to contain and by nothing else;
 *  naming the tool makes the row findable by the ACT too.
 *  ⚠ Findable by a HUMAN reading it, and by a term inside the name — NOT by the
 *  dotted name as one query: the recall index splits on punctuation, so
 *  `mail.search` matches nothing while `mail` and `search` each match. Measured
 *  2026-09-04. Do not rely on the full name as a lookup key. */
export const renderToolRow = (
  tool_name: string,
  args: unknown,
  result: unknown | undefined,
): string => {
  const a = serializeForRow(args);
  const call = a.length > 0 && a !== '{}' ? `${tool_name}(${a})` : tool_name;
  if (result === undefined) return call;
  const body = serializeForRow(result);
  return body.length > 0 ? `${call}: ${body}` : call;
};

/** The inverse of `renderToolRow`'s NAME half. `renderToolRow` emits
 *  `<name>(<args>)`, `<name>(<args>): <result>`, or a bare `<name>` — so the
 *  name is everything up to the first `(` or `: `.
 *
 *  ⚠ Returns undefined rather than a fallback when the row does not parse. A
 *  caller that guesses a name would classify the wrong tool, and the one
 *  consumer here decides whether a row is REACHABLE — a wrong guess there
 *  silently drops a row or admits one it should not. */
export const toolNameFromRow = (content: string): string | undefined => {
  const cut = content.search(/\(|: /u);
  const name = (cut === -1 ? content : content.slice(0, cut)).trim();
  return name.length > 0 && !name.includes(' ') ? name : undefined;
};

/** The inverse of `renderToolRow`'s CALL half for one tool: the arguments object of a
 *  `<tool_name>(<args>)` row, which holds them as JSON. Undefined for any other row — a
 *  result row, another tool's call, a call with no arguments (a bare name) — and for
 *  arguments that are not an object, so a row it cannot read is never read as one.
 *
 *  ⚠ The CALL row only. A durable call is written as two rows, the call and then its
 *  result (`<tool_name>: <result>`), so a row holding both is not one this reads. */
export const toolCallArgsFromRow = (
  content: string,
  tool_name: string,
): Record<string, unknown> | undefined => {
  const head = `${tool_name}(`;
  if (!content.startsWith(head) || !content.endsWith(')')) return undefined;
  try {
    const args: unknown = JSON.parse(content.slice(head.length, -1));
    return args !== null && typeof args === 'object' && !Array.isArray(args)
      ? args as Record<string, unknown>
      : undefined;
  } catch {
    return undefined;
  }
};

/** The inverse of `renderToolRow`'s RESULT half: the object of a `<tool_name>: <result>` row, which holds it as JSON. Undefined
 *  for any other row (a call's own, a bare name) and for a result that is no object. */
export const toolResultFromRow = (content: string): Record<string, unknown> | undefined => {
  const tool_name = toolNameFromRow(content);
  if (tool_name === undefined || !content.startsWith(`${tool_name}: `)) return undefined;
  try {
    const result: unknown = JSON.parse(content.slice(tool_name.length + 2));
    return result !== null && typeof result === 'object' && !Array.isArray(result) ? result as Record<string, unknown> : undefined;
  } catch {
    return undefined;
  }
};

/** D-443 (2026-12-31) — a row as everybody reads it, the owner's page, the model and its search: for a day as it is, after that
 *  without the passwords and keys in what the call took and got back. The conversation keeps the row itself, sealed, until it is
 *  deleted. Every other character stays, so the row reads back as before (`toolCallArgsFromRow`, `toolResultFromRow`). */
export const toolRowAsRead = (content: string, ts: number, now: number = Date.now()): string => {
  const name = now - ts < NEW_SECRET_SHOWN_MS ? undefined : toolNameFromRow(content);
  if (name === undefined) return content;
  const hide = (text: string): string => String(answerWithoutSecrets(text, name));
  const rest = content.slice(name.length);
  if (rest.startsWith(': ')) return `${name}: ${hide(rest.slice(2))}`;
  if (!rest.startsWith('(')) return content;
  if (rest.endsWith(')') && isJson(rest.slice(1, -1))) return `${name}(${hide(rest.slice(1, -1))})`;
  // A row of before calls had two holds both. ⛔ Its arguments end where they are JSON: a text in them can hold the same signs.
  for (let end = rest.indexOf('): '), tries = 0; end !== -1 && tries < 50; end = rest.indexOf('): ', end + 1), tries += 1) {
    if (isJson(rest.slice(1, end))) return `${name}(${hide(rest.slice(1, end))}): ${hide(rest.slice(end + 3))}`;
  }
  return `${name}${hide(rest)}`;
};
/** …and the calls that an answer lists, each with what it took. */
export const toolCallsAsRead = (calls: ChatToolCall[], ts: number, now: number = Date.now()): ChatToolCall[] =>
  now - ts < NEW_SECRET_SHOWN_MS ? calls : calls.map((call) => {
    // A row is read as it was written: an old one may lack what a call has today.
    if (typeof call?.args !== 'object' || call.args === null || Array.isArray(call.args)) return call;
    const args = callWithoutSecrets(call.args as Record<string, unknown>, call.tool_name);
    return args === call.args ? call : { ...call, args };
  });
const isJson = (text: string): boolean => {
  try { JSON.parse(text); return true; } catch { return false; }
};

/** Is this row's tool a READ, and therefore its stored result a snapshot?
 *
 *  ⛔⛔ READS THE SHIPPED TABLE, NEVER A COPY. The bench arm that proved this
 *  gate held its own literal set, and a closed list duplicated from a table is
 *  the drift this codebase has been bitten by repeatedly: the table gains a
 *  tool, the copy does not, and the new tool's snapshots become reachable with
 *  nothing failing. `TIER1_CLASSIFICATIONS` is the source of truth.
 *
 *  ⚠ UNKNOWN IS NOT READ, and that is deliberate but load-bearing. `recipe.run`
 *  classifies `'unknown'`, so every Tier-2 recipe — every SEND — survives this
 *  predicate by NOT being classified rather than by being classified correctly.
 *  That is right today and fragile: classifying `recipe.run` as `'read'` would
 *  silently make composed send arguments unreachable. The effect side of the
 *  vocabulary is the real gap. */
export const isReadClassifiedTool = (tool_name: string): boolean =>
  TIER1_CLASSIFICATIONS[tool_name as Tier1ToolName] === 'read';

/** True when a tool ROW holds a re-derivable snapshot and should not be served
 *  from recall. Unparseable rows are KEPT: dropping something we could not
 *  identify would silently shrink the corpus on a format change. */
export const isSnapshotToolRow = (content: string): boolean => {
  const name = toolNameFromRow(content);
  return name !== undefined && isReadClassifiedTool(name);
};

// ⛔ VERBATIM FROM ITS ORIGINAL SITE. A rewrite here changes the ROW FORMAT for
// every string argument -- the original passes strings through untouched and
// only JSON-encodes non-strings -- which would silently invalidate every stored
// row's shape and the parser that reads it back.
const serializeForRow = (value: unknown): string => {
  try {
    return typeof value === 'string' ? value : JSON.stringify(value) ?? '';
  } catch {
    // A value that will not serialize is still worth a findable row naming the
    // tool it belongs to.
    return '';
  }
};
