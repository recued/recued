import { isDeepStrictEqual } from 'node:util';
import { BROWSER_ACT_CHECK_SECONDS, BROWSER_COLLECT_MAX_ITEMS, BROWSER_COLLECT_MAX_PAGES, isBrowserFieldEvidence,
  isBrowserPostActionState, type BrowserActStep, type BrowserInteractionTarget, type ChatPriorToolCall, type ToolCall } from '@recued/contracts';
import { browserOutlineLines, browserReceipt, wholeBrowserOutline } from './browser-action-answer.js';
import { browserPageOwner, browserTabKey } from './bridges/browser-routing.js';

type View = NonNullable<ReturnType<typeof wholeBrowserOutline>>;
type ListResult = { outcome: 'aborted' | 'completed' | 'max_rounds_exhausted'; response: string } | {
  call: ToolCall;
  after: (observed: ChatPriorToolCall | undefined) => ListResult;
};

const stop = (why: string, outcome: 'aborted' | 'max_rounds_exhausted' = 'aborted'): ListResult =>
  ({ outcome, response: why + ' I stopped without returning partial IDs.' });
const incomplete = stop('I couldn’t verify the whole list.');
const object = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

function owner(page: string) {
  try { return browserPageOwner(page)?.bridge_id; } catch { return; }
}

function address(raw: string) {
  if (!/^https?:\/\/\S+$/i.test(raw) || !URL.canParse(raw) || raw.includes('#')) return;
  const url = new URL(raw);
  if (!url.username && !url.password) return url;
}

const plural = (entity: string) => entity.replace(/([^aeiou])y$/, '$1ie') + 's';

// No instructions, selectors, destinations or row identities inferred from prose on a page.
// Only a single named offer or one list with explicit status and ordering.
function requestedList(message: string, url: string) {
  if (!message.includes(url)) return;
  const ask = message.trim().replace(url, '<address>').replace(/\s+/g, ' ').toLowerCase();
  const lead = /^(?:on the (?:offers|deals|promotions) page \(<address>\)(?: in my browser)?, |(?:in my browser,? )?(?:open|visit) <address>\. |on <address>, )/.exec(ask);
  if (lead) {
    const offer = /^open (?:the )?([\p{L}\p{N}][\p{L}\p{N} &’'-]{1,79}) (?:offer|deal|promotion)( from the (?:rotating )?banner)? and (?:tell me|give me|return|show me) (?:only )?(?:its|the) (?:offer |promo |discount )?code(?: it gives)?\.?$/u.exec(ask.slice(lead[0].length));
    if (offer) return { kind: 'offer' as const, name: offer[1]!, banner: !!offer[2] };
  }
  const change = /^(?:in my browser,? )?(?:open|visit) <address>\. (?:switch|change|set) (?:the )?([a-z -]{2,65}) view to ([a-z-]{2,32}(?: [a-z-]{2,32})?)\. /.exec(ask);
  if (change) {
    const result = ask.slice(change[0].length).replace(/^(?:when|once|after) (?:the )?results (?:have updated|update|are ready),? /, '');
    const answer = /^(?:return|list|give me) (?:only |just )?(?:the )?([a-z -]{2,131}) ids in (?:displayed|display) order,? (?:separated by commas|comma[- ]separated)\.?$/.exec(result);
    const status = change[2]!, prefix = status + ' ';
    if (!answer?.[1]?.startsWith(prefix) || plural(answer[1].slice(prefix.length)) !== change[1]) return;
    return { kind: 'view' as const, status, titles: [change[1]] };
  }
  const scope = /^(?:in my browser,? )?(?:open|visit) <address>\. (?:read|check|scan) (?:every page|all pages) of (?:the )?([a-z]{2,32}(?: [a-z]{2,32})?) list(?:\.| and) /.exec(ask);
  if (!scope) return;
  const answer = /^(?:return|list|give me) (?:only )?(?:the )?(?:distinct|unique) ([a-z][a-z-]{0,31}) ([a-z ]{2,65}) ids in first[- ]seen order,? (?:separated by commas|comma[- ]separated)\.?$/.exec(ask.slice(scope[0].length));
  const entity = scope[1]!;
  if (!answer || answer[2] !== entity) return;
  return { kind: 'pages' as const, status: answer[1]!, titles: [entity + ' list', plural(entity)] };
}

// A URL read may use another tab. Its final address, owning browser and only
// read must still agree with the one continuation we asked the gateway for.
function readResult(observed: ChatPriorToolCall, tool: string, from: string, href: string, steps: BrowserActStep[]) {
  const receipt = browserReceipt(observed, 'act-on-web-page');
  if (!receipt || observed.tool_name !== tool) return;
  const { args, data } = receipt;
  const tab = Array.isArray(data.tabs) && data.tabs.length === 1 && data.tabs[0];
  const read = object(tab) && Array.isArray(tab.reads) && tab.reads.length === 1 && tab.reads[0];
  if (args.page !== from || !isDeepStrictEqual(args.steps, steps)
    || data.of !== steps.length || data.done !== data.of || data.url !== href || !object(tab) || tab.url !== href || tab.page !== data.page
    || !object(read) || read.step !== steps.length || data.files || data.new_tabs || data.destination_tabs) return;
  const view = wholeBrowserOutline({ page: data.page, url: href, ...read });
  if (!view || view.page !== data.page || view.url !== href || owner(view.page) !== owner(from)) return;
  const post = data.post_action;
  if (steps[0]?.do === 'go') {
    // An explicit view change stays in the named tab. The fresh observation
    // after navigating and waiting must agree with the final whole-page read.
    if (browserTabKey(view.page) !== browserTabKey(from) || view.page === from || !isBrowserPostActionState(post)
      || post.before_page !== from || post.current_page !== view.page || post.transition !== 'new_document'
      || post.after_step !== 1 || post.action_status !== 'acknowledged' || post.check_status !== 'passed'
      || !post.view || post.view.url !== href || post.view.page !== view.page
      || wholeBrowserOutline({ ...post.view })?.outline !== view.outline) return;
  } else if (post) return;
  return view;
}

// Open the observed address in the inspected tab. Never aim at the position
// of a link that may have rotated away while the request was being handled.
function followLink(initial: View, tool: string, link: BrowserInteractionTarget, selector: string,
  failed: ListResult, finish: (view: View) => ListResult): ListResult {
  const { page } = initial;
  if (!link.href || link.tag !== 'a' || link.disabled || link.label_truncated || !link.actions.includes('click')) return failed;
  const href = link.href, next = address(href);
  if (!next || next.href !== href || next.origin !== new URL(initial.url).origin || href === initial.url) return failed;
  const steps: BrowserActStep[] = [
    { do: 'go', address: href },
    { do: 'wait', selector, text: link.label, seconds: BROWSER_ACT_CHECK_SECONDS },
    { do: 'read', form: 'outline' },
  ];
  return {
    call: { tool, args: { page, bridge_id: '', steps } },
    after(observed) {
      const view = observed && readResult(observed, tool, page, href, steps);
      const targets = view?.controls;
      if (!view || !targets || targets.items.length || targets.captured_clickable_controls
        || targets.captured_editable_fields || targets.frame_documents?.length) return failed;
      return finish(view);
    },
  };
}

function switchView(initial: View, tool: string, title: string, status: string): ListResult {
  const { controls } = initial;
  const failed = stop('I couldn’t verify the updated rows for the requested view.');
  if (!controls || controls.headings?.length !== 1 || controls.headings[0] !== title || controls.frame_documents?.length
    || controls.captured_editable_fields || controls.captured_clickable_controls !== controls.items.length) return failed;
  const [link, other] = controls.items.filter(item => item.label.toLowerCase() === status);
  if (!link || other || !browserOutlineLines(initial.outline).includes('[link: ' + link.label + '](' + link.ref + ')')) return failed;
  // A filter link or chip can echo the requested name over the old rows.
  return followLink(initial, tool, link, 'h2,h3,h4,h5,h6', failed, view => {
    const headings = view.controls?.headings;
    if (headings?.length !== 2 || headings[0] !== title || headings[1]?.toLowerCase() !== status) return failed;
    const [heading, selected, ...rows] = browserOutlineLines(view.outline);
    if (heading !== '# ' + title || /^#{2,6} (.+)$/.exec(selected ?? '')?.[1] !== headings[1]
      || !rows.length || rows.length > BROWSER_COLLECT_MAX_ITEMS) return failed;
    // A new heading on top of the old IDs is insufficient evidence.
    const before = new Set(browserOutlineLines(initial.outline).join('\n').replace(/\]\(e\d+\)/g, ']')
      .toLowerCase().split(/[^a-z0-9_-]+/));
    const ids = rows.map(line => line.replace(/^- /, ''));
    if (ids.some(id => !/^[a-z0-9][a-z0-9_-]{0,63}$/i.test(id) || !/\d/.test(id) || before.has(id.toLowerCase()))) return failed;
    return { outcome: 'completed', response: ids.join(',') };
  });
}

const unverifiedOffer: ListResult = { outcome: 'aborted', response: 'I couldn’t verify a single code for the requested offer.' };

function offerCode(initial: View, tool: string, fields: unknown, name: string, banner: boolean): ListResult {
  const { controls } = initial;
  const title = controls?.headings?.[0];
  const lines = browserOutlineLines(initial.outline);
  if (!title || !/\b(?:offers|promotions|deals)\b/i.test(title) || lines.shift() !== '# ' + title
    || controls?.headings?.length !== 1 || controls.frame_documents?.length || controls.captured_editable_fields
    || controls.captured_clickable_controls !== controls.items.length || !isBrowserFieldEvidence(fields)
    || !fields.complete || fields.scope !== 'page') return unverifiedOffer;
  // The outline can shorten labels in a crowded group. Bind each full
  // anchor text to the same ref as its captured destination before matching.
  const anchors = fields.items.filter(item => item.tag === 'a');
  if (anchors.length !== controls.items.length || controls.items.some(item => {
    const text = anchors.find(anchor => anchor.ref === item.ref)?.fields.text;
    return item.tag !== 'a' || item.label_truncated || text?.source !== 'textContent' || text.truncated || text.value !== item.label;
  })) return unverifiedOffer;
  const [link, other] = controls.items.filter(item => {
    const label = item.label.toLowerCase();
    return label === name || label.startsWith(name) && /^[,:\s–—-]/u.test(label.slice(name.length));
  });
  if (!link || other || (link.label.length > name.length && !/^\s*[,:\u2013\u2014-] /.test(link.label.slice(name.length)))) return unverifiedOffer;
  const group = lines.find(line => line.includes('](' + link.ref + ')'));
  if (!group) return unverifiedOffer;
  const links = [...group.matchAll(/\[link: ([^\]]+)\]\((e\d+)\)/g)];
  const shown = links.find(match => match[2] === link.ref)?.[1];
  const [left, right, more] = shown?.split('…') ?? [];
  if (shown !== link.label && (!left || !right || more !== undefined || !link.label.startsWith(left) || !link.label.endsWith(right))) return unverifiedOffer;
  if (banner && (links.length < 2 || links.length !== controls.items.length
    || !controls.items.every(item => links.some(match => match[2] === item.ref)))) return unverifiedOffer;
  return followLink(initial, tool, link, 'h1', unverifiedOffer, view => {
    const [heading, body, extra] = browserOutlineLines(view.outline);
    if (view.controls?.headings?.length !== 1 || view.controls.headings[0] !== link.label || heading !== '# ' + link.label
      || !body || extra !== undefined) return unverifiedOffer;
    const code = /^(?:your |the )?(?:offer |promo |discount |coupon )?code(?: is|:) ([a-z0-9][a-z0-9_-]{1,63})(?:\.(?: (?:show|use|enter|apply) (?:it|this code) at checkout\.?)?)?$/i.exec(body)?.[1];
    return code && /\d/.test(code) ? { outcome: 'completed', response: code } : unverifiedOffer;
  });
}

/** Bounded reads from a fresh inspection. Require a verified destination
 * or a complete terminal page before answering. The outline footer ends
 * one document, never the list. All reads go through ordinary dispatch. */
export function browserListAnswer(message: string, opening: ChatPriorToolCall, maxReads: number): ListResult | undefined {
  const inspection = browserReceipt(opening, 'inspect-web-page');
  const url = inspection?.args.page;
  if (!inspection || typeof url !== 'string') return;
  const request = requestedList(message, url), start = address(url);
  if (!request || !start) return;
  const initial = wholeBrowserOutline(inspection.data);
  if (!initial || initial.url !== start.href || !owner(initial.page)) return request.kind === 'offer' ? unverifiedOffer : incomplete;
  const tool = opening.tool_name.replace(/inspect-web-page$/, 'act-on-web-page');
  if (request.kind === 'offer') return offerCode(initial, tool, inspection.data.field_evidence, request.name, request.banner);
  const title = /^# (.+)$/.exec(browserOutlineLines(initial.outline)[0] ?? '')?.[1];
  if (!title || !request.titles.includes(title.toLowerCase())) return;
  if (request.kind === 'view') return switchView(initial, tool, title, request.status);
  const { origin } = start, { status: wanted } = request;
  const records = new Map<string, string>(), seen = new Set<string>(), batches = new Set<string>();
  let rows = 0;

  function consume(view: View): ListResult {
    const { controls, page, url } = view;
    const lines = browserOutlineLines(view.outline);
    if (!controls || controls.headings?.length !== 1 || controls.headings[0] !== title
      || lines.shift() !== '# ' + title || controls.captured_editable_fields || controls.frame_documents?.length
      || controls.captured_clickable_controls !== controls.items.length) return incomplete;
    seen.add(url);
    const last = lines.pop();
    if (!last || !lines.length) return incomplete;
    for (const line of lines) {
      const row = /^(?:- )?([a-z0-9][a-z0-9_-]{0,63}) (?:[—–-] )?([a-z][a-z-]{0,31})$/i.exec(line);
      if (!row || !/\d/.test(row[1]!) || ++rows > BROWSER_COLLECT_MAX_ITEMS) return incomplete;
      const id = row[1]!, status = row[2]!.toLowerCase();
      if (records.has(id) && records.get(id) !== status) return stop('I found conflicting statuses for the same ID.');
      records.set(id, status);
    }
    if (/^end of (?:the )?(?:list|results)\.?$/i.test(last) && !controls.items.length) {
      const matches = [...records].filter(([, status]) => status === wanted);
      return { outcome: 'completed', response: matches.map(([id]) => id).join(',') || 'No matching IDs were found in the complete list.' };
    }
    const link = controls.items[0];
    if (controls.items.length !== 1 || link?.tag !== 'a' || !link.href || link.disabled || link.label_truncated
      || !link.actions.includes('click') || !/^next(?: page)?$/i.test(link.label)
      || last !== '[link: ' + link.label + '](' + link.ref + ')') return incomplete;
    const href = link.href, next = address(href);
    if (!next || next.origin !== origin || next.href !== href) return incomplete;
    const batch = lines.join('\n');
    if (seen.has(href) || batches.has(batch)) return stop('The Next link repeats a page.');
    batches.add(batch);
    if (seen.size >= BROWSER_COLLECT_MAX_PAGES || seen.size > maxReads)
      return stop('I reached the page limit before the end of the list.', 'max_rounds_exhausted');
    const steps: BrowserActStep[] = [{ do: 'read', url: href, form: 'outline' }];
    return {
      call: { tool, args: { page, bridge_id: '', steps } },
      after(observed) {
        const result = observed && readResult(observed, tool, page, href, steps);
        return result ? consume(result) : incomplete;
      },
    };
  }
  return consume(initial);
}
