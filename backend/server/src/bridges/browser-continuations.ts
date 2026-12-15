import { IngredientError } from '@recued/ingredients';
import { browserAddressesMatch, browserDestinationKey, type BrowserJsonRowGroup } from '@recued/contracts';
import { browserPageOwner, browserTabKey } from './browser-routing.js';

interface TableRead {
  url: string;
  columns?: readonly string[];
  named: ReadonlyMap<string, readonly string[]>;
  at: number;
}
interface JsonRowRejection { ref: string; schema: string; groups: readonly string[] }
interface Binding {
  page: string;
  first_page: string;
  url: string;
  aliases: Set<string>;
  at: number;
  uncertain: boolean;
  tableReads?: Map<string, TableRead>;
  jsonRowRejection?: JsonRowRejection;
}

/** Caller/turn-scoped navigation lineage. URLs bootstrap a flow; its unique
 * observed tab can continue after navigation. Never guesses between tabs or
 * browsers, and never turns an uncertain action into permission to replay it. */
export const createBrowserContinuations = (now: () => number = Date.now) => {
  const scopes = new Map<string, Map<string, Binding>>();
  const sweep = () => {
    let count = 0;
    for (const [scope, tabs] of scopes) {
      for (const [key, binding] of tabs) {
        if (now() - binding.at >= 10 * 60_000 || ++count > 512) tabs.delete(key);
      }
      if (!tabs.size) scopes.delete(scope);
    }
  };
  const tableEvidence = (scope: string, page: string) => {
    sweep();
    const binding = scopes.get(scope)?.get(browserTabKey(page));
    if (!binding || binding.uncertain) return;
    const read = binding.tableReads?.get(page);
    if (!read || now() - read.at >= 10 * 60_000) return;
    // A replaced document at the same address needs its own observation.
    if (binding.page === page ? binding.url !== read.url : binding.url === read.url) return;
    return { binding, read };
  };
  return {
    observe(scope: string, output: unknown, alias?: unknown, confirmedRead = false) {
      sweep();
      if (!output || typeof output !== 'object' || Array.isArray(output)) return;
      const out = output as Record<string, unknown>;
      if (typeof out.page !== 'string' || typeof out.url !== 'string') return;
      const destination = browserDestinationKey(out.url);
      if (destination === undefined) return;
      if (!browserPageOwner(out.page) && !/^\d{1,10}:[\w-]{1,128}$/.test(out.page)) return;
      const tabs = scopes.get(scope) ?? new Map<string, Binding>(); scopes.set(scope, tabs);
      const key = browserTabKey(out.page), existing = tabs.get(key);
      const aliases = existing?.aliases ?? new Set<string>();
      aliases.add(destination);
      const origin = typeof alias === 'string' ? browserDestinationKey(alias) : undefined;
      if (origin !== undefined) aliases.add(origin);
      while (aliases.size > 32) aliases.delete(aliases.values().next().value!);
      const tableReads = existing?.tableReads;
      if (existing?.page === out.page && existing.url !== out.url) tableReads?.delete(out.page);
      tabs.set(key, { page: out.page, first_page: existing?.first_page ?? out.page, url: out.url, aliases, at: now(),
        uncertain: existing?.uncertain === true && !confirmedRead, tableReads,
        ...(existing?.page === out.page && existing.url === out.url && existing.jsonRowRejection
          ? { jsonRowRejection: existing.jsonRowRejection } : {}) });
    },
    recordTableRead(scope: string, page: string, url: string, columns: readonly string[] | undefined,
      named: ReadonlyMap<string, readonly string[]> = new Map()) {
      const binding = scopes.get(scope)?.get(browserTabKey(page));
      if (!binding || binding.uncertain || binding.page !== page || binding.url !== url) return;
      binding.tableReads?.delete(page);
      if (!columns && !named.size) return;
      const reads = binding.tableReads ??= new Map();
      reads.set(page, { url, ...(columns ? { columns: [...columns] } : {}),
        named: new Map([...named].map(([selector, headings]) => [selector, [...headings]])), at: now() });
      while (reads.size > 8) reads.delete(reads.keys().next().value!);
    },
    observedTable(scope: string, page: string, url: string) {
      const observed = tableEvidence(scope, page);
      if (observed?.read.url === url) return observed.read.columns;
    },
    retiredTable(scope: string, page: string, selector?: string) {
      const observed = tableEvidence(scope, page);
      if (!observed || observed.binding.page === page) return;
      const { binding, read } = observed;
      const columns = selector === undefined ? read.columns : read.named.get(selector);
      if (columns) return { url: read.url, columns, currentPage: binding.page, currentUrl: binding.url };
    },
    recordJsonRowRejection(scope: string, page: string, url: string, ref: string,
      arrays: readonly BrowserJsonRowGroup[], groups: readonly string[]) {
      const binding = scopes.get(scope)?.get(browserTabKey(page));
      if (!binding || binding.uncertain || binding.page !== page || binding.url !== url || !groups.length) return;
      binding.jsonRowRejection = { ref, schema: JSON.stringify(arrays), groups: [...groups] };
    },
    rejectedJsonRowGroups(scope: string, page: string, url: string, ref: string, arrays: readonly BrowserJsonRowGroup[]) {
      sweep();
      const binding = scopes.get(scope)?.get(browserTabKey(page));
      const rejection = binding?.jsonRowRejection;
      if (binding?.page === page && binding.url === url && !binding.uncertain && rejection?.ref === ref
        && rejection.schema === JSON.stringify(arrays)) return rejection.groups;
    },
    uncertain(scope: string, page: string) {
      const binding = scopes.get(scope)?.get(browserTabKey(page));
      if (binding) {
        binding.uncertain = true;
        delete binding.jsonRowRejection;
      }
    },
    resolve(scope: string, address: string, bridge?: string): { page: string; url: string; moved: boolean } | undefined {
      sweep();
      const key = browserDestinationKey(address); if (!key) return;
      const matches = [...(scopes.get(scope)?.values() ?? [])].filter(binding => binding.aliases.has(key)
        // A fragment change can redraw the same document. Resolve the requested route afresh.
        && (!browserAddressesMatch(binding.url, address) || browserDestinationKey(binding.url) === key)
        && (!bridge || browserPageOwner(binding.page)?.bridge_id === bridge));
      if (!matches.length) return;
      if (matches.length > 1) throw new IngredientError('DOM_PAGE_NOT_MATCHING',
        `This URL belongs to more than one observed browser tab. Choose an exact page handle before continuing: ${matches.slice(0, 4).map(binding => binding.page).join(', ')}`,
        { executed: false, pages: matches.slice(0, 4).map(binding => ({ page: binding.page, url: binding.url })) });
      const binding = matches[0]!;
      if (binding.uncertain) throw new IngredientError('DOM_PAGE_NOT_MATCHING',
        `The last action on this tab is uncertain. Inspect ${binding.page} before continuing; no action was replayed.`, { executed: false, page: binding.page });
      return { page: binding.page, url: binding.url, moved: binding.page !== binding.first_page || browserDestinationKey(binding.url) !== key };
    },
  };
};

/** Recipe executors/adapters are recreated per run. The stable late-bound
 * dispatcher accessor identifies their server runtime, including before pairing.
 * Weak ownership lets an entire stopped runtime and its lineage be collected;
 * bindings inside it remain caller/turn scoped, bounded and expiring. */
const runtimes = new WeakMap<object, ReturnType<typeof createBrowserContinuations>>();
export const browserContinuationsFor = (runtime: object): ReturnType<typeof createBrowserContinuations> => {
  let continuations = runtimes.get(runtime);
  if (!continuations) { continuations = createBrowserContinuations(); runtimes.set(runtime, continuations); }
  return continuations;
};
