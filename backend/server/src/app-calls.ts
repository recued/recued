/** What an app called under its contract, for that contract's page (2026-12-24).
 *
 *  The guide promises that every call an app makes is marked with its name and written in the audit diary. A run, a
 *  question and a change have a page of their own; a lookup had only its note, which named no app and stood on no page.
 *  The note is written at the door (`handleToolCall`, `mcp-server.ts`); one from before that names no contract and is
 *  not listed. */

import type Database from 'better-sqlite3';
import type { AppCallView, ContractCallsView } from '@recued/contracts';

const PAGE = 20;

export interface AppCalls {
  list(contract_id: string, before?: { readonly at: number; readonly id: string }): ContractCallsView;
}

const outcomeOf = (detail: unknown): AppCallView['outcome'] => {
  const status = /(?:^|,)status=(\w+)/u.exec(typeof detail === 'string' ? detail : '')?.[1];
  return status === 'held' || status === 'failed' ? status : 'ok';
};

export const createAppCalls = (db: Database.Database): AppCalls => ({
  list: (contract_id, before) => {
    // ⚠ The action stays a literal: the partial index is used only by a read that repeats it.
    const rows = db.prepare(`
      SELECT key, data FROM audit_activities
       WHERE json_extract(data, '$.action') = 'mcp_dispatch'
         AND json_extract(data, '$.contract_id') = ?
         ${before === undefined ? '' : `AND (json_extract(data, '$.timestamp'), key) < (?, ?)`}
       ORDER BY json_extract(data, '$.timestamp') DESC, key DESC
       LIMIT ${String(PAGE + 1)}
    `).all(contract_id, ...(before === undefined ? [] : [before.at, before.id])) as Array<{ key: string; data: string }>;
    const calls = rows.slice(0, PAGE).map(({ key, data }): AppCallView => {
      const note = JSON.parse(data) as { timestamp: number; target: string; detail?: string };
      return { id: key, at: note.timestamp, target: note.target, outcome: outcomeOf(note.detail) };
    });
    return { calls, more: rows.length > PAGE };
  },
});
