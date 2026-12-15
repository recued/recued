import { isObservedFileAddress, type BrowserExtractionTargets } from '@recued/contracts';
import { capturedLinkUrl, parseInspectHtml, type OutlineElement } from './page-outline.js';
import { browserCollectHint } from './browser-collect.js';
import { browserTableHeaders } from './browser-table-headers.js';

const FILE_FORMAT = 'zip|pdf|csv|xlsx?|docx?|pptx?|tar|gz|tgz|exe|msi|dmg|pkg|deb|rpm|apk|json|txt';
const FILE_PATH = new RegExp(`\\.(${FILE_FORMAT})$`, 'i');
const DOWNLOAD_LABEL = new RegExp(`^download\\b.*\\b(?:${FILE_FORMAT})\\)?$`, 'i');
// Match plain displayed fields. An outline link or control adds brackets and a locator.
const FILE_ADDRESS_LINE = /^([^\[\]<>]*?)\b(?:file|download)\s+(?:address|url)\s*:\s*(\S+)$/iu;

/** Reuses the captured source. Frames and structural placeholders never become page-level CSS
 * targets. A selector is an observed first-match locator, not a guessed positional path. */
export const browserExtractionTargets = (html: string, input: {
  url: string; whole: boolean; complete: boolean; target?: { ref?: string; selector?: string };
  collection?: ReturnType<typeof browserCollectHint>;
  displayedText?: string;
}): BrowserExtractionTargets => {
  const root = parseInspectHtml(html);
  const pending = [{ node: root, embedded: false }];
  const tables: Array<{ node: OutlineElement; tableRef?: string }> = [];
  const ids = new Map<string, number>();
  const files: NonNullable<BrowserExtractionTargets['files']> = [];
  let visited = 0, complete = true;
  while (pending.length) {
    const { node, embedded } = pending.pop()!;
    if (++visited > 5_000) { complete = false; break; }
    const frame = ['iframe', 'frame', 'object'].includes(node.tag);
    if (frame) complete = false;
    const inside = embedded || frame;
    const id = node.attrs.id;
    // A bound table already owns its target. Its ID must not compete with a
    // page selector for another table.
    const ref = node.attrs['data-recued-table-ref'];
    const tableRef = typeof ref === 'string' && /^e[1-9]\d{0,8}$/.test(ref) ? ref : undefined;
    if (!inside && !tableRef && typeof id === 'string') ids.set(id, (ids.get(id) ?? 0) + 1);
    if (node.structuralOnly) continue;
    if (!inside && (node.tag === 'a' || node.tag === 'area') && typeof node.attrs.ref === 'string' && /^e[1-9]\d{0,8}$/.test(node.attrs.ref)) {
      const address = capturedLinkUrl(node, input.url);
      if (address) {
        const parts: string[] = [], children = [...node.children].reverse();
        while (children.length) { const child = children.pop()!; if (child.kind === 'text') parts.push(child.text);
          else if (!child.structuralOnly && !['input', 'textarea', 'select', 'iframe', 'frame'].includes(child.tag)) children.push(...[...child.children].reverse()); }
        const name = node.attrs['data-recued-labelledby-name'] ?? node.attrs['aria-label']
          ?? (node.tag === 'area' ? node.attrs.alt : undefined);
        const label = (typeof name === 'string' ? name : parts.join('')).replace(/\s+/g, ' ').trim();
        const named = typeof node.attrs.download === 'string' ? node.attrs.download.trim() : '';
        const format = FILE_PATH.exec(named)?.[1]?.toLowerCase();
        if (Object.hasOwn(node.attrs, 'data-recued-download') || typeof node.attrs.download === 'string' || FILE_PATH.test(address.pathname) || DOWNLOAD_LABEL.test(label)) {
          const filename = format && named.length <= 120 && !/[\\/\p{Cc}]/u.test(named) ? named : undefined;
          files.push({ step: { do: 'download', ref: node.attrs.ref }, ...(format ? { format } : {}), ...(filename ? { filename } : {}),
            ...(label ? { label: label.slice(0, 80), ...(label.length > 80 ? { label_truncated: true as const } : {}) } : {}) });
        }
      }
    }
    const role = typeof node.attrs.role === 'string' ? node.attrs.role.trim().split(/\s+/)[0] : '';
    // An inline document can offer its own bound table. Its IDs and other
    // references still cannot become page-level extraction targets.
    if ((!inside || tableRef) && (node.tag === 'table' ? !['presentation', 'none'].includes(role ?? '')
      : ['table', 'grid', 'treegrid'].includes(role ?? ''))) tables.push({ node, tableRef });
    for (const child of [...node.children].reverse()) if (child.kind === 'element') pending.push({ node: child, embedded: inside });
  }
  const addresses = new Map<string, NonNullable<BrowserExtractionTargets['file_addresses']>[number]>();
  for (const line of input.displayedText?.split('\n') ?? []) {
    const match = FILE_ADDRESS_LINE.exec(line.trim());
    if (!match) continue;
    const [, sourceLabel, address] = match;
    if (!isObservedFileAddress(address) || addresses.has(address)) continue;
    const label = sourceLabel!.replace(/^(?:[-*] |#{1,6} )/u, '').trim();
    addresses.set(address, { address, ...(label
      ? { label: label.slice(0, 80), ...(label.length > 80 ? { label_truncated: true as const } : {}) } : {}) });
  }
  const out: BrowserExtractionTargets = { source: 'captured_dom', scope: input.whole ? 'page' : 'element', source_complete: input.complete,
    tables_complete: input.complete && complete && tables.length <= 3,
    tables: tables.slice(0, 3).map(({ node, tableRef }, index) => {
      const id = typeof node.attrs.id === 'string' && /^[A-Za-z_][A-Za-z0-9_-]{0,79}$/.test(node.attrs.id) && ids.get(node.attrs.id) === 1 ? node.attrs.id : undefined;
      const ref = tableRef ?? (typeof node.attrs.ref === 'string' && /^e[1-9]\d{0,8}$/.test(node.attrs.ref) ? node.attrs.ref : undefined);
      const label = typeof node.attrs['aria-label'] === 'string' ? node.attrs['aria-label'].trim() : '';
      // The existing table reader's descendant/default query matches exact role
      // attributes. A fallback role list still needs its own observed locator.
      const defaultMatches = node.tag === 'table' || ['table', 'grid', 'treegrid'].includes(String(node.attrs.role));
      const target = ref ? { ref } : !input.whole ? index === 0 && defaultMatches ? input.target : undefined
        : id ? { selector: `#${id}` } : index === 0 && defaultMatches ? {} : undefined;
      return { ...(target ? { step: { do: 'table' as const, ...target } } : {}), ...browserTableHeaders(node, input.complete),
        ...(label ? { label: label.slice(0, 80), ...(label.length > 80 ? { label_truncated: true as const } : {}) } : {}) };
    }) };
  if (files.length) out.files = files.slice(0, 3);
  if (files.length > 3) out.files_truncated = true;
  if (addresses.size) out.file_addresses = [...addresses.values()].slice(0, 3);
  if (addresses.size > 3) out.file_addresses_truncated = true;
  const hint = input.collection;
  if (hint) out.collection = { items: hint.step.items, fields: Object.keys(hint.step.fields), rows_in_snapshot: hint.rows_in_snapshot,
    ...(input.whole && input.complete && hint.linked_rows ? { linked_rows: hint.linked_rows,
      ...(hint.table_fields ? { table_fields: hint.table_fields } : {}) } : {}) };
  if (out.collection?.table_fields && JSON.stringify(out).length > 2_000) delete out.collection.table_fields;
  if (out.collection?.linked_rows && JSON.stringify(out).length > 2_000) delete out.collection.linked_rows;
  while (JSON.stringify(out).length > 2_000 && out.file_addresses?.length) { out.file_addresses.pop(); out.file_addresses_truncated = true; }
  for (const table of [...out.tables].reverse()) {
    while (JSON.stringify(out).length > 2_000 && table.columns?.length) { table.columns.pop(); table.columns_complete = false; }
    while (JSON.stringify(out).length > 2_000 && table.headers?.length) table.headers.pop();
  }
  while (JSON.stringify(out).length > 2_000 && out.files?.length) { out.files.pop(); out.files_truncated = true; }
  while (JSON.stringify(out).length > 2_000 && out.tables.length) { out.tables.pop(); out.tables_complete = false; }
  if (JSON.stringify(out).length > 2_000) delete out.collection;
  return out;
};
