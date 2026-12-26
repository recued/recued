import { createHmac, randomBytes } from 'node:crypto';
import { BROWSER_TOOLKIT_RECIPE_SLUGS, browserAddressesMatch, browserReadAddresses, isBrowserInteractionTargets,
  isBrowserReadState, parseBrowserActSteps, type BrowserActStep, type ToolEntry } from '@recued/contracts';
import type { ChatMainTurnTool } from './chat-orchestrator.js';
import { describeBrowserData } from './bridges/browser-data-pipeline.js';
import { browserPageOwner } from './bridges/browser-routing.js';

type ObjectValue = Record<string, any>;
const object = (v: unknown): v is ObjectValue => v !== null && typeof v === 'object' && !Array.isArray(v);
const pageToken = /^p-[A-Za-z0-9_-]{12}$/;
const browserTool = (name: string) => name === 'recued-core/read-video-frame-text' || name === 'recued-core/read-current-video-frame-text'
  || name === 'recued-core/read-web-image-line'
  || /^(recued-core|kitchen)\//.test(name) && BROWSER_TOOLKIT_RECIPE_SLUGS.has(name.split('/')[1]!);
export const nativeBrowserPageKey = (tools?: readonly ChatMainTurnTool[]) => tools && !tools.some(tool => browserTool(tool.recipe_slug))
  ? undefined : randomBytes(16).toString('hex');

/** Native presentation only. Element refs, required starting pages and the
 * canonical registry/MCP grammar remain unchanged. */
export const nativeBrowserPageContext = (context: ObjectValue | undefined, key: string, actAvailable: boolean): ObjectValue | undefined => {
  if (!context || !/^[a-f0-9]{32}$/.test(key)) return context;
  const copy = JSON.parse(JSON.stringify(context));
  const pages = new Map<string, string>();
  for (const page of copy.pages ?? []) {
    const full = page.page;
    if (typeof full !== 'string' || !full.length || full.length > 512 || /^https?:/i.test(full)) continue;
    const token = 'p-' + createHmac('sha256', key).update(full).digest('base64url').slice(0, 12);
    pages.set(full, token); page.document_handle = full; page.page = token;
  }
  if (!pages.size) return context;
  for (const page of copy.pages) {
    const searchArgs = page.search_progress?.next_call?.args;
    if (object(searchArgs) && pages.has(searchArgs.page)) searchArgs.page = pages.get(searchArgs.page);
    const screenshotArgs = page.media_playback?.screenshot?.args;
    if (object(screenshotArgs) && pages.has(screenshotArgs.page)) screenshotArgs.page = pages.get(screenshotArgs.page);
    for (const item of page.interaction_targets?.items ?? []) {
      if (object(item.target) && pages.has(item.target.page)) item.target.page = pages.get(item.target.page);
      const args = item.call_example?.args;
      if (object(args) && pages.has(args.page)) args.page = pages.get(args.page);
    }
  }
  copy.reference_format = 'native_document_refs_v1';
  if (copy.call_examples_note) copy.call_examples_note = 'Examples are alternatives, not a sequence. Include the owning page and ordinary element refs. Combine requested steps; obtain fresh evidence after a new document. Existing checks apply.';
  copy.note = 'Use each eN only on its captured page. A p- token stands for document_handle. Refresh refs after navigation. These are retained observations. A settled view already held still. Wait only for an observed condition. Document, approval and verification checks apply.';
  if (actAvailable) {
    copy.note = 'For Act, copy the owning page once per batch. Data-only calls, an initial read with urls/urls_from or a click with page_from and an exact label or selector need no page. ' + copy.note;
    // A template never picks an action or displaces captured evidence.
    const illustrated = { ...copy, pages: copy.pages.map((page: ObjectValue) => pageToken.test(page.page)
      && page.interaction_targets?.items?.some((item: ObjectValue) => item.target?.page === page.page)
      ? { ...page, act_template: `{"page":"${page.page}","steps":[…]}` } : page) };
    if (JSON.stringify(illustrated).length <= 6_000) return illustrated;
    // A comparison is optional. Never trade away a template or document handle.
    if (illustrated.pages.some((page: ObjectValue) => page.observed_row_change)) {
      for (const page of illustrated.pages) delete page.observed_row_change;
      if (JSON.stringify(illustrated).length <= 6_000) return illustrated;
    }
  }
  return JSON.stringify(copy).length <= 6_000 ? copy : context;
};

/** Expose the actual registered parameter sets for the commonly confused
 * row-map, one-object project and count operations. No query is rewritten. */
const dataOperationVariants = (base: ObjectValue): ObjectValue => {
  const described = describeBrowserData(['map', 'project', 'count']).schemas;
  if (!object(described) || !['map', 'project', 'count'].every(name => object(described[name]) && object(described[name].parameters))) return base;
  const variant = (name: string, expression?: boolean) => {
    const registered = described[name], params = registered.parameters;
    const properties: ObjectValue = { transform: { const: name }, id: base.properties.id };
    for (const [key, definition] of Object.entries(params) as [string, ObjectValue][]) {
      properties[key] = base.properties[key] ?? { ...(definition.type && definition.type !== 'any' ? { type: definition.type } : {}),
        ...(definition.enum ? { enum: definition.enum } : {}) };
    }
    const required = ['transform', ...Object.entries(params).filter(([key, def]) => object(def) && def.required && key !== registered.automatic_input).map(([key]) => key)];
    if (expression) required.push('expression');
    return { type: 'object', properties, required, additionalProperties: false,
      ...(expression ? { not: { required: ['apply'] } } : {}),
      description: name === 'project' ? 'One object only. For array rows use map; after count retain a named earlier value or return rows/count directly.'
        : name === 'map' ? 'Reshape array rows; expression is the per-row JSON result. array optionally selects an earlier $id.'
          : 'Count rows or items. input optionally selects an earlier $id. Keep selected rows under an id and return both ids when sufficient.' };
  };
  return { type: 'object', oneOf: [variant('map', true), variant('project'), variant('count'),
    { ...base, properties: { ...base.properties, transform: { const: 'map' } }, required: ['transform', 'apply', 'output_field'], not: { required: ['expression'] } },
    { ...base, properties: { ...base.properties, transform: { ...base.properties.transform, enum: base.properties.transform.enum.filter((name: string) => !['map', 'project', 'count'].includes(name)) } } },
  ] };
};

export const nativeBrowserPageSchemas = (tools: readonly ChatMainTurnTool[]): readonly ChatMainTurnTool[] => tools.map(tool => {
  if (!browserTool(tool.recipe_slug) || !object(tool.args_schema)) return tool;
  const copy = JSON.parse(JSON.stringify(tool.args_schema));
  if (object(copy.properties?.page)) copy.properties.page.description = 'Copy the owning page from browser_context, using its p- token or full document_handle.';
  const steps = copy.properties?.steps;
  if (steps?.['x-recued-browser-act-direct'] === true && object(steps.items?.properties)) {
    if (object(copy.properties?.page)) {
      // The recipe's empty configuration default cannot bind an element.
      delete copy.properties.page.default;
      copy.properties.page.description = 'For controls, set page to target.page and use target.ref in steps. Omit only for data-only calls or a first browser step with page, url, read urls/urls_from or click page_from.';
    }
    if (object(steps.items.properties.page)) steps.items.properties.page.description = 'Overrides the call page. Copy the owning browser_context.pages[].page or document_handle.';
    const pipeline = steps.items.properties.pipeline;
    if (object(pipeline?.items?.properties?.transform) && Array.isArray(pipeline.items.properties.transform.enum)) pipeline.items = dataOperationVariants(pipeline.items);
  }
  return { ...tool, args_schema: copy };
});

// Explain a refusal using only the control shown to the model. Never bind
// a missing page on its behalf, even when only one tab is visible.
export function missingBrowserPageHint(packet: string | undefined, step: BrowserActStep, bridge: unknown): string {
  if (!packet || (step.do !== 'click' && step.do !== 'type') || !step.ref) return '';
  let context: ObjectValue | undefined;
  try { context = JSON.parse(packet).browser_context; } catch { return ''; }
  if (context?.reference_format !== 'native_document_refs_v1' || context.omitted_tabs !== 0
    || !Array.isArray(context.pages) || context.pages.length !== 1) return '';
  const [page] = context.pages;
  if (!object(page) || typeof page.page !== 'string' || !pageToken.test(page.page) || page.controls_observation
    || !isBrowserReadState(page.read_state) || page.read_state.source !== 'bridge_read'
    || page.read_state.scope.kind !== 'page' || page.read_state.loading !== false || page.read_state.settled === false
    || (page.read_state.document_response_status ?? 200) >= 400 || !object(page.interaction_targets)
    || page.interaction_targets.source !== 'captured_dom' || !Array.isArray(page.interaction_targets.items)) return '';
  try {
    const owner = browserPageOwner(page.document_handle);
    if (!owner || (bridge !== undefined && bridge !== '' && bridge !== owner.bridge_id)) return '';
  } catch { return ''; }
  const [item, other] = page.interaction_targets.items.filter((v: unknown) => object(v) && v.ref === step.ref);
  if (!item || other || item.disabled || item.readonly || item.target?.page !== page.page || item.target?.ref !== step.ref
    || !Array.isArray(item.actions) || !item.actions.includes(step.do)) return '';
  return ` For ${step.ref} on this document, put "page":"${page.page}" beside "steps" if this is the intended control.`;
}

/** A grouped read can open other tabs. Keep a subsequent observed pagination
 * ref on the listing document that supplied it. */
function retainedListingClick(steps: unknown[], page: unknown, context: ObjectValue | undefined): number | undefined {
  if (typeof page !== 'string' || !page.startsWith('bridge:') || !Array.isArray(context?.pages)) return;
  const grouped = steps.findIndex(step => object(step) && step.do === 'read' && (step.urls !== undefined || step.urls_from !== undefined));
  if (grouped < 0 || !steps.slice(0, grouped).every(step => object(step)
    && (step.do === 'data' || step.do === 'table' && step.choices === undefined && step.url === undefined
      && (step.page === undefined || step.page === page)))) return;
  const click = steps[grouped + 1];
  if (!object(click) || click.do !== 'click' || typeof click.ref !== 'string'
    || Object.keys(click).some(key => !['do', 'ref', 'success_when'].includes(key))) return;
  const [listing, other] = context.pages.filter(item => object(item) && (item.document_handle ?? item.page) === page);
  if (!listing || other || typeof listing.url !== 'string' || !isBrowserReadState(listing.read_state)
    || listing.read_state.source !== 'bridge_read' || listing.read_state.scope.kind !== 'page'
    || !listing.read_state.complete || listing.read_state.loading || listing.read_state.settled !== true
    || listing.read_state.truncated || (listing.read_state.document_response_status ?? 200) >= 400) return;
  const controls = listing.interaction_targets;
  if (!object(controls) || !Array.isArray(controls.items)) return;
  const items = controls.items.map((item: unknown) => {
    if (!object(item)) return item;
    const { target: _target, call_example: _example, ...observed } = item;
    return observed;
  });
  const observed = { ...controls, items };
  if (!isBrowserInteractionTargets(observed) || observed.scope !== 'page' || !observed.items_complete || !observed.source_complete) return;
  const [next, ambiguous] = observed.items.filter(item => item.next_page === true);
  if (!next?.href || ambiguous || next.ref !== click.ref || next.disabled || browserAddressesMatch(listing.url, next.href)) return;
  try {
    if (new URL(listing.url).origin === new URL(next.href).origin) return grouped + 1;
  } catch { /* The listing must have a valid observed address. */ }
}

/** Preflight page arguments and resolve only host-issued bindings in this fitted
 * packet. Expand valid tokens even in a rejected plan so refusal identity uses
 * canonical pages. The browser still validates the owning document on dispatch. */
export const resolveNativeBrowserPages = (tool: ToolEntry | null | undefined, input: unknown, packet: string): { args: unknown; resolved: number; error?: string } => {
  if (tool?.tier !== 2 || !browserTool(tool.name) || !object(input)) return { args: input, resolved: 0 };
  let context: ObjectValue | undefined;
  try { context = JSON.parse(packet).browser_context; } catch { /* No issued bindings. */ }
  const bindings = new Map<string, string>();
  if (context?.reference_format === 'native_document_refs_v1' && Array.isArray(context.pages)) for (const page of context.pages.slice(0, 3)) {
    if (pageToken.test(page.page) && typeof page.document_handle === 'string' && page.document_handle.length > 0 && page.document_handle.length <= 512 && !/^https?:/i.test(page.document_handle)) bindings.set(page.page, page.document_handle);
  }
  let resolved = 0, error: string | undefined;
  const expand = (value: unknown, path: string) => {
    if (typeof value !== 'string') return value;
    if (value.startsWith('bridge:')) {
      try { browserPageOwner(value); } catch {
        error ??= 'Malformed browser handle at ' + path + '. Copy an exact browser_context page token or a complete handle from a fresh browser result. If navigation changed the document, open the intended observed address, read it, and copy its page and ref together.';
      }
      return value;
    }
    if (!value.startsWith('p-')) return value;
    const full = bindings.get(value);
    if (full) { resolved++; return full; }
    error ??= 'The page token is not in this request. Copy its current browser_context page or obtain the full owning document handle. No batch steps ran.';
    return value;
  };
  const args = { ...input };
  if (Object.hasOwn(args, 'page')) args.page = expand(args.page, 'page');
  if (tool.name.endsWith('/act-on-web-page')) {
    let steps = args.steps;
    if (typeof steps === 'string' && steps.length <= 20_000) { try { steps = JSON.parse(steps); } catch { /* Ordinary parser diagnoses it. */ } }
    if (Array.isArray(steps) && steps.length <= 20) {
      const bound = steps.map((step, index) => object(step) && Object.hasOwn(step, 'page')
        ? { ...step, page: expand(step.page, `steps[${index}].page`) } : step);
      const schema = tool.arg_schema as { properties?: { steps?: { 'x-recued-browser-act-direct'?: unknown } } } | undefined;
      if (!error && Object.hasOwn(args, 'url') && schema?.properties?.steps?.['x-recued-browser-act-direct'] === true) {
        const address = typeof args.url === 'string' ? browserReadAddresses([args.url.trim()])?.[0] : undefined;
        if (!address) error = 'Use an absolute HTTP/S address for an Act call URL, or use page for an observed document handle.';
        else {
          const parsed = parseBrowserActSteps(bound, { page: args.page });
          if (parsed.ok) {
            const index = parsed.steps.findIndex(step => step.do !== 'data');
            const first = parsed.steps[index];
            const hasPage = args.page !== undefined && !(typeof args.page === 'string' && !args.page.trim());
            const pageUrl = typeof args.page === 'string' ? browserReadAddresses([args.page.trim()])?.[0] : undefined;
            const stepUrl = first?.url === undefined ? undefined : browserReadAddresses([first.url])?.[0];
            if (first && (hasPage && pageUrl !== address || first.page !== undefined
              || first.url !== undefined && stepUrl !== address
              || first.do === 'click' && first.page_from !== undefined
              || first.do === 'read' && (first.urls !== undefined || first.urls_from !== undefined))) {
              error = 'Choose one starting destination for this Act batch. Use the call page or an address on the first browser step.';
            } else {
              // An explicit address selects the requested document even when a
              // tab opened there earlier has since navigated to another page.
              if (first && stepUrl === undefined) bound[index] = { ...bound[index], url: args.url.trim() };
              delete args.url;
              resolved++;
            }
          }
        }
      }
      const listingClick = error ? undefined : retainedListingClick(bound, args.page, context);
      if (listingClick !== undefined) {
        bound[listingClick] = { ...bound[listingClick], page: args.page };
        resolved++;
      }
      args.steps = bound;
    }
  }
  return { args: resolved ? args : input, resolved, ...(error ? { error } : {}) };
};
