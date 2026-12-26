/** D-420 §10 — UI-only fixture for "Always" given before anyone has run a recipe, on a contract's page. The server proves
 *  what it lists and what a yes gives (`backend/server/src/__tests__/d-420-approval-ahead-composed.test.ts`).
 *  On with `?approvals_ahead=1`: Contracts lists Anna's, whose key takes its recipes from the page, and a shop's recipes,
 *  none of them turned on. `=changed`: one recipe changes while the owner reads it, so the first answer is refused.
 *  `=down`: the first read fails. `=older`: a server from before it answers `unknown_method`. */
import type { ApprovalsAhead, CallerPreapprovalView, RunQuestion } from '@recued/contracts';

const KEY = 'recued-test-approvals-ahead';
const NOW = Date.UTC(2026, 11, 23, 9);
const CALLER = { kind: 'ai_app', contract_id: 'k-anna' } as const;

interface State { on: string[]; allowed: string[]; changed: boolean; failed: boolean; calls: Array<{ method: string; args: unknown }> }

const asks = (recipe_name: string, covers: string[], more: Partial<RunQuestion> = {}): RunQuestion => ({
  recipe_name, runs: 1, covers: covers.map((label) => ({ label })), still: [], ai: false, secrets: [], saves_files: 0,
  asked_by: { kind: 'ai_app', name: 'Anna' }, ...more,
});
/** The shop's recipes. One that only reads never asks. */
const RECIPES: ReadonlyArray<{ id: string; name: string; asks?: RunQuestion }> = [
  { id: 'close-month', name: 'Close the month', asks: asks('Close the month', ['Add a closing note'], {
    runs_also: ['Send the reminders'], still: [{ label: 'Delete a draft', reason: 'It deletes, or cannot be undone.' }], ai: true }) },
  { id: 'move-car', name: 'Move a car', asks: asks('Move a car', ['Change a car’s visit', 'Write down who did it']) },
  { id: 'receive-car', name: 'Receive a car', asks: asks('Receive a car', ['Add a car’s visit', 'Write down who did it']) },
  { id: 'save-check', name: 'Save a check', asks: asks('Save a check', ['Record an inspected point of a car', 'Change an inspected point of a car', 'Write down who did it']) },
  { id: 'see-cars', name: 'See the cars' },
  { id: 'send-quotation', name: 'Send the quotation', asks: asks('Send the quotation', ['Change a car’s visit with its lines and quotation', 'Write down who did it']) },
  { id: 'set-up-shop-phone', name: 'Set up this phone', asks: asks('Set up this phone', ['Put a person on the shop’s list', 'Write down who did it']) },
];
const nameOf = (id: string): string => RECIPES.find((recipe) => recipe.id === id)?.name ?? id;

const ahead = (state: State): ApprovalsAhead => ({ name: 'Anna', recipes: RECIPES.flatMap(({ id, asks: question }) =>
  (question === undefined || !state.on.includes(id) || state.allowed.includes(id) ? []
    : [{ recipe_id: id, review_id: state.changed && id === 'move-car' ? 'second' : 'first',
      question: state.changed && id === 'move-car' ? { ...question, covers: [...question.covers, { label: 'Send an email' }] } : question }])) });

const rows = (state: State): CallerPreapprovalView[] => state.allowed.map((recipe_id) => ({
  id: `cpa_${recipe_id}`, caller: CALLER, caller_name: 'Anna', recipe_id, recipe_name: nameOf(recipe_id), recipe_sha256: 'a'.repeat(64),
  uses: 0, created_at: NOW, state: 'live',
}));

/** As the server fans it: every open page reads again. */
const announce = (change: 'granted' | 'ended', id: string): void => {
  setTimeout(() => window.__app.fireMessage({ type: 'server_event',
    event: { kind: 'contract.preapproval_changed', holder: 'caller', change, id, cursor: 9_200 + Math.floor(performance.now()) } }), 0);
};

export const approvalAheadDemoReply = (method: string, args: unknown): { result?: unknown; error?: { code: string; message: string } } | null => {
  const scenario = new URLSearchParams(location.search).get('approvals_ahead');
  if (scenario === null) return null;
  const state = JSON.parse(sessionStorage.getItem(KEY) ?? 'null') as State | null ?? { on: [], allowed: [], changed: false, failed: false, calls: [] };
  const input = (args ?? {}) as { entry_key?: string; granted?: boolean | null; recipe_id?: string; recipes?: Array<{ recipe_id: string; review_id: string }> };
  const reply = ((): { result?: unknown; error?: { code: string; message: string } } | null => {
    switch (method) {
      case 'collection.contract.listContracts':
        return { result: { contracts: [{ contract_id: 'k-anna', minted_at: NOW, minted_by: 'user', display_name: 'Anna', scope: {},
          lifecycle_state: 'active', key_authority: 'contract' }], next_cursor: null, total: 1 } };
      case 'recipe.list':
        return { result: { recipes: RECIPES.map(({ id, name }) => ({ recipe_id: id, publisher_id: 'recued-core', source: 'bundled',
          recipe: { recipe_id: id, version: 1, ttl: 60, metadata: { name, description: name, author: 'recued-core', supported_platforms: ['*'] },
            variables: {}, prefetch_steps: [], steps: [], output: { sidebar: [] } } })) } };
      case 'contract.recipeOpUsage':
        return { result: { operations: [], window_days: 30, oldest_scanned_at: null, underivable: [] } };
      case 'collection.contract.listCatalogOperations':
        return { result: { ingredients: [] } };
      // The list waits for every part of what a contract can be given, this one included.
      case 'housekeeping.registry.describe':
        return { result: { topics: [], total_rows_visible: 0 } };
      case 'cli.reachability.list':
        return { result: { rows: [] } };
      case 'chat.inbound_token.list':
        return { result: { tokens: [] } };
      case 'contract.grant.read':
        return { result: { grants: state.on.map((id) => ({ entry_key: `recipe.recued-core/${id}`, granted: true, set_at: NOW })) } };
      case 'contract.grant.write': {
        const id = (input.entry_key ?? '').replace('recipe.recued-core/', '');
        state.on = [...state.on.filter((one) => one !== id), ...(input.granted === true ? [id] : [])];
        // Turned off, it keeps no "Always".
        if (input.granted !== true && state.allowed.includes(id)) { state.allowed = state.allowed.filter((one) => one !== id); announce('ended', id); }
        return { result: { ok: true, granted: input.granted ?? null } };
      }
      case 'collection.contract.approvalsAhead':
        if (scenario === 'older') return { error: { code: 'unknown_method', message: `Unknown rpc method: ${method}` } };
        if (scenario === 'down' && !state.failed) {
          state.failed = true;
          return { error: { code: 'timeout', message: `webclient rpc: method '${method}' did not respond within 30000ms` } };
        }
        return { result: ahead(state) };
      case 'collection.contract.allowAhead': {
        if (scenario === 'changed' && !state.changed) {
          state.changed = true;
          return { error: { code: 'review_stale', message: '“Move a car” has changed since you read it. Look at the list again.' } };
        }
        const given = (input.recipes ?? []).map((one) => one.recipe_id);
        state.allowed = [...state.allowed, ...given];
        for (const id of given) announce('granted', id);
        return { result: { allowed: given } };
      }
      case 'collection.contract.listCallerPreapprovals':
        return { result: { preapprovals: rows(state) } };
      case 'collection.contract.stopAllowing': {
        const held = state.allowed.includes(input.recipe_id ?? '');
        state.allowed = state.allowed.filter((one) => one !== input.recipe_id);
        if (held) announce('ended', input.recipe_id!);
        return { result: { ended: { preapprovals: held ? 1 : 0, site_passes: 0, session_grants: 0, delegations: 0, write_rules: 0 } } };
      }
      default: return null;
    }
  })();
  if (reply !== null) {
    state.calls.push({ method, args });
    sessionStorage.setItem(KEY, JSON.stringify(state));
  }
  return reply;
};
