/** granted-scope coverage — pure helpers bridging a pack's declared per-op
 *  `required_scopes` to an enrolled connection's vendor-granted
 *  `granted_scopes`, so pack-readiness can answer "does this connection
 *  already cover the pack (reuse) or is a scope missing (re-authorize)?"
 *
 *  Two pure functions, no IO:
 *   - `requiredScopesByConnection(manifest)` walks the pack's compositions
 *     (`contents[]`), maps each op's ingredient to the connection slot it
 *     dispatches through (`http` / `connection` / `mcp` shared config), and
 *     unions every op's `required_scopes` per slot.
 *   - `scopeCoverage(needed, granted, vendor?)` compares a needed set against a
 *     connection's granted set. `granted === undefined` (a non-oauth or
 *     pre-field row) → `known: false`: the consumer renders "coverage
 *     unknown" (a soft hint), never a hard "missing" warning.
 *
 *  This is a READINESS pre-flight, NOT an authorization gate. OAuth scope is
 *  the VENDOR's authz (the vendor rejects an under-scoped token at call
 *  time); Recued's own gate is the per-op contract grant. The coverage check
 *  just spares the user a runtime 403 by getting the token scoped right up
 *  front — `required_scopes` itself is unenforced declarative metadata
 *  (`ingredient-catalog.ts`).
 *
 *  Two deliberate follow-ups (kept OUT to keep this slice tight):
 *   - general scope-name NORMALIZATION (Google returns canonical-URL
 *     scopes, vendors alias names) — apart from Xero this uses exact names, so a
 *     registered vendor whose granted names differ from its `required_scopes`
 *     could read as "missing." Surface coverage as a soft hint until that
 *     lands.
 *   - the slot → ENROLLED-connection resolution: this keys by the slot name
 *     the manifest's ingredients declare (e.g. `"hubspot"`). Mapping a slot
 *     to the connection record actually bound at install is the consumer's
 *     (readiness UI's) job. */

import type { BulkPackManifest, PackCompositionContentRef, PackContentRef } from './bulk-pack.js';
import type { ConnectionView } from './connection.js';
import type { IngredientRow, PackOperationRow } from './op-model.js';

/** The connection-slot name an ingredient's ops dispatch through — the
 *  `http` / `connection` / `mcp` shared-config `connection` field. cli / ai /
 *  storage ingredients bind none (no OAuth scope to attribute). */
const ingredientConnectionSlot = (row: Pick<IngredientRow, 'http' | 'connection' | 'mcp'>): string | undefined =>
  row.http?.connection ?? row.connection?.connection ?? row.mcp?.connection;

/** What a pack's manifest says of its sign-in: its name, the service, and the scopes each operation needs. A server has the whole
 *  manifest of few of the packs installed on it; of the others it has this much, from what their install saved. */
export interface PackSignInNeeds extends Pick<BulkPackManifest, 'slug' | 'name' | 'connection_requirements'> {
  contents?: readonly (Exclude<PackContentRef, PackCompositionContentRef> | {
    type: 'composition';
    composition: {
      ingredients: readonly Pick<IngredientRow, 'slug' | 'http' | 'connection' | 'mcp'>[];
      operations: readonly Pick<PackOperationRow, 'ingredient' | 'required_scopes'>[];
    };
  })[];
}

/** Union a pack's per-op `required_scopes` per connection slot. Returns a map
 *  from connection-slot name (as the manifest's ingredients declare it, e.g.
 *  `"hubspot"`) → sorted, de-duped scope list. An op whose ingredient binds no
 *  connection (cli / ai) contributes nothing; a connection slot with no
 *  scope-bearing op is absent. Empty for a v1 recipe-only pack (no
 *  compositions) or a pack whose ops declare no `required_scopes`. */
export const requiredScopesByConnection = (
  manifest: Pick<PackSignInNeeds, 'contents'>,
): Record<string, string[]> => {
  const acc = new Map<string, Set<string>>();
  for (const content of manifest.contents ?? []) {
    if (content.type !== 'composition') continue;
    const comp = content.composition;
    // ingredient slug → its connection slot (only the kinds that bind one).
    const slotByIngredient = new Map<string, string>();
    for (const ing of comp.ingredients) {
      const slot = ingredientConnectionSlot(ing);
      if (slot !== undefined && slot.trim() !== '') {
        slotByIngredient.set(ing.slug, slot.trim());
      }
    }
    for (const op of comp.operations) {
      const scopes = op.required_scopes;
      if (scopes === undefined || scopes.length === 0) continue;
      const slot = slotByIngredient.get(op.ingredient);
      if (slot === undefined) continue;
      const set = acc.get(slot) ?? new Set<string>();
      for (const raw of scopes) {
        const s = raw.trim();
        if (s !== '') set.add(s);
      }
      acc.set(slot, set);
    }
  }
  return Object.fromEntries([...acc].filter(([, set]) => set.size > 0).map(([slot, set]) => [slot, [...set].sort()]));
};

/** EVERY connection slot a pack's compositions bind — a superset of
 *  {@link requiredScopesByConnection} that ALSO emits slots with no OAuth
 *  `required_scopes` (an API-key connection like Stripe: a real dependency the
 *  pack won't run without, just not scope-bearing). Same per-slot scope union;
 *  a slot with no scopes emits `[]`. An op whose ingredient binds no connection
 *  (cli / ai / storage) still contributes nothing — so a pure-cli pack yields
 *  `{}`. The readiness UI enumerates THIS so a no-scope connection still shows a
 *  "set up" row (scope-bearing ones additionally show coverage). */
export const declaredConnectionSlots = (
  manifest: Pick<PackSignInNeeds, 'contents'>,
): Record<string, string[]> => {
  const acc = new Map<string, Set<string>>();
  for (const content of manifest.contents ?? []) {
    if (content.type !== 'composition') continue;
    const comp = content.composition;
    const slotByIngredient = new Map<string, string>();
    for (const ing of comp.ingredients) {
      const slot = ingredientConnectionSlot(ing);
      if (slot !== undefined && slot.trim() !== '') {
        const s = slot.trim();
        slotByIngredient.set(ing.slug, s);
        // Seed EVERY declared slot up front — this is the one behavioural
        // difference from requiredScopesByConnection: a no-scope slot survives.
        if (!acc.has(s)) acc.set(s, new Set<string>());
      }
    }
    for (const op of comp.operations) {
      const scopes = op.required_scopes;
      if (scopes === undefined || scopes.length === 0) continue;
      const slot = slotByIngredient.get(op.ingredient);
      if (slot === undefined) continue;
      const set = acc.get(slot) ?? new Set<string>();
      for (const raw of scopes) {
        const s = raw.trim();
        if (s !== '') set.add(s);
      }
      acc.set(slot, set);
    }
  }
  return Object.fromEntries([...acc].map(([slot, set]) => [slot, [...set].sort()]));
};

/** Fork 1 — the union of `required_scopes` a set of packs need on ONE connection
 *  slot. Pass the INSTALLED packs' manifests (least-privilege: an uninstalled
 *  pack's needs are not requested) + the slot/vendor; get the sorted, de-duped
 *  union the connection should be authorized for. Empty when no installed pack
 *  declares a scope-bearing op on that slot. The enroll flow SEEDs the requested
 *  set with the vendor const / user-typed scopes, then unions THIS on top — the
 *  const is a floor, never a ceiling, so a pack's write op is requested once its
 *  pack is installed. */
export const unionRequiredScopesForConnection = (
  manifests: readonly PackSignInNeeds[],
  slot: string,
): string[] => {
  const acc = new Set<string>();
  for (const manifest of manifests) {
    for (const s of requiredScopesByConnection(manifest)[slot] ?? []) acc.add(s);
  }
  return [...acc].sort();
};

/** The result of comparing a pack's needed scopes against a connection's
 *  vendor-granted set. */
export interface ScopeCoverage {
  /** Whether the connection's granted set is KNOWN (vendor-reported). False
   *  for a non-oauth or pre-field connection → consumers render "coverage
   *  unknown" (a soft hint), never a hard "missing scopes" warning. */
  known: boolean;
  /** True iff `known` AND every needed scope is in the granted set (an empty
   *  `needed` is trivially covered when known). */
  covered: boolean;
  /** The needed scopes NOT in the granted set (sorted, de-duped). Empty when
   *  covered, or when `known` is false (unknown ≠ missing). */
  missing: string[];
}

/** ⛔⛔⛔ SCOPES A PROVIDER GRANTS WITHOUT ECHOING. Microsoft Entra issues a refresh
 *  token for `offline_access` and then OMITS it from the token response's `scope`
 *  field — as it omits the OIDC trio. A raw set difference therefore reports them
 *  "missing" on a connection that has them, permanently and unfixably: re-authorizing
 *  produces the same answer, so the warning tells the owner to repeat an action that
 *  cannot change it. Observed directly — a Graph connection came back
 *  `Granted scopes (7): Files.Read, Files.ReadWrite, Mail.Read, User.Read, Mail.Send,
 *  Calendars.ReadWrite, Contacts.Read` with `offline_access` requested and absent.
 *
 *  🔑 THE ABSENCE OF A REFRESH TOKEN IS ALREADY CAUGHT WHERE IT IS OBSERVABLE — at
 *  enrollment, as a hard error ("token endpoint did not return a refresh_token"). This
 *  function cannot see the token, so excluding these costs no real detection; keeping
 *  them buys a false alarm that trains owners to ignore a true one.
 *
 *  ⚠ Deliberately a CLOSED list of authorization-behaviour scopes, not a pattern. Every
 *  entry names a scope that changes how the grant BEHAVES rather than what it reaches,
 *  so none of them is a resource permission whose absence could hide a real gap. */
export const UNECHOED_AUTHORIZATION_SCOPES: ReadonlySet<string> = new Set([
  'offline_access',
  'openid',
  'profile',
  'email',
]);

// Xero's table, checked 2026-12-30: https://developer.xero.com/documentation/guides/oauth2/scopes/
// Broad grants remain valid on existing tokens. Journals and 1099 reports
// have separate permissions, so never infer coverage from a name prefix.
const transactions = new Set(['accounting.invoices', 'accounting.payments', 'accounting.banktransactions', 'accounting.manualjournals']);
const reports = new Set(['aged', 'balancesheet', 'banksummary', 'budgetsummary', 'executivesummary',
  'profitandloss', 'trialbalance', 'taxreports'].map(report => 'accounting.reports.' + report + '.read'));
const readWrite = new Set([...transactions, 'accounting.transactions', 'accounting.settings', 'accounting.contacts',
  'accounting.attachments', 'assets', 'files', 'projects', 'payroll.employees', 'payroll.payruns', 'payroll.payslip',
  'payroll.timesheets', 'payroll.settings']);

/** Defaults for new consent, never the recorded grant or the owner's edited field.
 * Older Xero apps keep their earlier consent. A replacement app cannot ask for broad scopes.
 * https://developer.xero.com/documentation/guides/oauth2/scopes/ (Scopes are additive). */
export const oauthScopeDefaults = (
  target: ConnectionView | { vendor?: string; base_url?: string },
  scopes: readonly string[],
  purpose: 'request' | 'requirements' = 'request',
): string[] => {
  let xero = target.vendor === 'xero';
  if (typeof target.base_url === 'string' && target.base_url) {
    try { xero = new URL(target.base_url).origin === 'https://api.xero.com'; }
    catch { xero = false; }
  }
  if (!xero) return [...scopes];
  const current = scopes.flatMap(scope => {
    if (scope === 'accounting.transactions') return [...transactions];
    if (scope === 'accounting.transactions.read') return [...transactions].map(name => name + '.read');
    if (scope === 'accounting.reports.read') return [...reports];
    return [scope];
  });
  // A provider may not echo the sign-in scopes. Reconnect still needs a refresh token.
  if (purpose === 'request') current.push('email', 'offline_access', 'openid', 'profile');
  return [...new Set(current)].sort();
};

/** Additional permissions implied by a Xero grant. Never change the recorded grant. */
export const xeroScopeImplies = (granted: string, needed: string): boolean => {
  if (granted === 'accounting.reports.read') return reports.has(needed);
  const read = needed.endsWith('.read');
  const resource = read ? needed.slice(0, -5) : needed;
  if (read && granted === resource && readWrite.has(resource)) return true;
  return transactions.has(resource) && (granted === 'accounting.transactions'
    || (read && granted === 'accounting.transactions.read'));
};

/** Case-sensitive. An unspecified vendor always gets exact matching. */
export const scopeCoverage = (
  needed: readonly string[],
  granted: readonly string[] | undefined,
  vendor?: string,
): ScopeCoverage => {
  if (granted === undefined) return { known: false, covered: false, missing: [] };
  const have = new Set(
    granted.map((s) => s.trim()).filter((s) => s !== ''),
  );
  const xero = vendor === 'xero' ? [...have] : undefined;
  const missing = [
    ...new Set(needed.map((s) => s.trim()).filter(
      (s) => s !== '' && !have.has(s) && !UNECHOED_AUTHORIZATION_SCOPES.has(s)
        && !xero?.some(grant => xeroScopeImplies(grant, s)),
    )),
  ].sort();
  return { known: true, covered: missing.length === 0, missing };
};
