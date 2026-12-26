import {
  validTemplateDraft, type PlaybookCopy, type PlaybookSaveRequest, type PlaybookShelf, type TemplateDraft,
} from '@recued/contracts';
import { classifyRpcError } from '../shell/rpc-error-copy.js';
import type { FlowCall } from './flow-model.js';
import { portable } from './playbook-template-model.js';

export type SavedPlan = Omit<PlaybookCopy,'revision'|'at'> & {
  at?: number;
  /** Only paired copies have server revisions. v1 browser rows predate both version and time. */
  revision?: string;
  localVersion?: string;
};
export const locationLabel = (row: SavedPlan) => row.revision ? 'Paired server' : 'This browser';
export const copyKey = (row: SavedPlan) => (row.revision ? 'server-' : 'browser-') + row.id;
export const pairedRef = (row?: SavedPlan) => row?.revision ? { id: row.id, revision: row.revision } : undefined;
export class CopyChanged extends Error {
  constructor() { super('This copy changed or was removed. Your edits are still here.'); }
}

const browserShelf = (view: Window, scope: string) => {
  const key = 'recued.playbooks.v1.' + scope;
  const read = (): SavedPlan[] => {
    const rows: unknown = JSON.parse(view.localStorage.getItem(key) ?? '[]');
    if (!Array.isArray(rows) || !rows.every(row => row && typeof row.id === 'string' && row.id
        && typeof row.reusable === 'boolean' && validTemplateDraft(row.draft)
        && validTemplateDraft(row.base) && row.draft.kind === row.base.kind)
        || new Set(rows.map(row => row.id)).size !== rows.length) {
      throw new Error('Cannot read the saved templates on this device.');
    }
    // Do not trust server IDs or revisions in browser storage.
    return rows.map(({ id, draft, base, reusable, at, localVersion }) => ({
      id, draft, base, reusable, at: Number.isFinite(at) ? at : undefined,
      localVersion: typeof localVersion === 'string' ? localVersion : undefined,
    }));
  };
  const check = (expected: SavedPlan, rows = read()) => {
    const current = rows.find(row => row.id === expected.id);
    // Compare contents too, for older tabs that write without a version.
    if (!current || JSON.stringify(current) !== JSON.stringify(expected)) throw new CopyChanged();
  };
  // Serialize the read, version check and replacement across tabs for this pairing.
  const change = async (expected?: SavedPlan, next?: SavedPlan) => {
    const write = () => {
      const rows = read();
      if (expected) check(expected, rows);
      const keep = rows.filter(row => row.id !== expected?.id);
      view.localStorage.setItem(key, JSON.stringify(next ? [next, ...keep] : keep));
    };
    if (view.navigator.locks) await view.navigator.locks.request(key, write);
    else write();
  };
  return {
    read, check, remove: (row: SavedPlan) => change(row),
    async save(draft: TemplateDraft, base: TemplateDraft, reusable: boolean, expected?: SavedPlan) {
      const next = { id: expected?.id ?? crypto.randomUUID(), draft, base, reusable,
        at: Date.now(), localVersion: crypto.randomUUID() };
      await change(expected, next);
      return next;
    },
  };
};

type Request = Exclude<PlaybookSaveRequest, { remove: true }>;

export const templateShelf = (view: Window, scope: string, call: FlowCall) => {
  const local = browserShelf(view, scope);
  let remote: PlaybookShelf | undefined;
  let rows: SavedPlan[] = [];
  let browserError = '';
  let pending: Request | undefined;
  const list = () => {
    rows = remote?.copies ?? [];
    browserError = '';
    try { rows = [...rows, ...local.read()]; }
    catch { browserError = 'This browser’s saved copies could not be read. You can still explore examples.'; }
    rows = rows.slice().sort((a,b) => (b.at ?? 0) - (a.at ?? 0));
  };
  const refresh = async () => {
    try {
      const response = await call('ai_automation.playbooks.list', {}, { timeout: 3500 });
      remote = Array.isArray(response?.copies) ? response : undefined;
    } catch { remote = undefined; }
    list();
  };
  const send = async (request: Request) => {
    let response: PlaybookShelf;
    try {
      response = await call('ai_automation.playbooks.save', request, { replay: false });
    } catch (error) {
      const { code } = classifyRpcError(error);
      if (code === 'conflict' && (request.id || pending)) {
        pending = undefined;
        throw new CopyChanged();
      }
      // A lost first response is ambiguous. Never let a plain Save issue another create.
      if (!request.id && !['bad_request','forbidden','conflict','unauthorized'].includes(code ?? '')) pending = request;
      throw error;
    }
    const id = response?.saved_id ?? request.id;
    const stored = response?.copies?.find(row => row.id === id);
    if (!stored?.revision || stored.reusable !== request.reusable || (request.id && request.id !== id)) {
      if (!request.id) pending = request;
      throw new Error('The server did not identify the saved copy.');
    }
    pending = undefined;
    remote = response;
    list();
    return stored;
  };
  return {
    get paired() { return !!remote; },
    get rows() { return rows; },
    get browserError() { return browserError; },
    get pending() { return pending; },
    refresh, local,
    clearPending() { pending = undefined; },
    retry() {
      if (!pending?.request_id) throw new Error('Check the saved copies before trying again.');
      return send(pending);
    },
    async save(d: TemplateDraft, base: TemplateDraft, reusable: boolean, server: boolean, expected?: SavedPlan) {
      if (pending) throw new Error('Check the previous save before continuing.');
      const draft = reusable ? portable(d) : d;
      const baseline = reusable ? draft : base;
      if (!validTemplateDraft(draft) || !validTemplateDraft(baseline)) throw new Error('Check the name and the selected steps.');
      if (server) {
        const ref = pairedRef(expected);
        return send({ draft, base: baseline, reusable, ...ref,
          ...(!ref && remote?.create_request_ids && { request_id: crypto.randomUUID() }) });
      }
      const row = await local.save(draft, baseline, reusable, expected);
      list();
      return row;
    },
    async remove(row: SavedPlan) {
      const ref = pairedRef(row);
      if (ref) remote = await call('ai_automation.playbooks.save', { ...ref, remove: true }, { replay: false });
      else await local.remove(row);
      list();
    },
  };
};
