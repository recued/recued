import { BROWSER_INTERACTION_TARGETS_CHARS, BRIDGE_INSPECT_CEILING_CHARS, isBrowserJsonColumnOrder, isBrowserJsonRowGroups,
  type BrowserInteractionTarget, type BrowserInteractionTargets, type BrowserInteractionContext, type BrowserJsonRowGroup } from '@recued/contracts';
import { capturedAriaLabel, capturedButtonCaption, capturedLinkUrl, capturedNativeLabel, parseInspectHtml, type OutlineElement, type OutlineNode } from './page-outline.js';
import { browserControlScope } from './browser-control-scope.js';
import { fieldColumns, isBrowserTable } from './browser-table-headers.js';
import { browserRecordContexts } from './browser-record-context.js';
import { declaredJsonRowArrays, isJsonTextArea, jsonRowColumns } from '../browser-json-rows.js';

const attr = (node: OutlineElement, key: string) => typeof node.attrs[key] === 'string' ? node.attrs[key] as string
  : node.attrs[key] === true ? '' : undefined;
// A plain pagination label needs the same search and one immediate page advance.
const nextQueryPage = (current: URL, address: URL, label: string): boolean => {
  if (!/^next(?: page)?$/iu.test(label) || address.pathname !== current.pathname || address.hash || current.hash) return false;
  const previous = new URLSearchParams(current.search);
  const following = new URLSearchParams(address.search);
  const [from = '1', duplicateFrom] = previous.getAll('page');
  const [to, duplicateTo] = following.getAll('page');
  const index = /^[1-9]\d{0,7}$/u;
  if (duplicateFrom !== undefined || duplicateTo !== undefined || to === undefined
    || !index.test(from) || !index.test(to) || Number(to) !== Number(from) + 1) return false;
  previous.delete('page');
  following.delete('page');
  return previous.toString() === following.toString();
};
const elementRef = /^e[1-9]\d{0,8}$/;
const simpleId = (node: OutlineElement): string | undefined => {
  const id = attr(node, 'id');
  return id !== undefined && /^[A-Za-z_][A-Za-z0-9_-]{0,79}$/.test(id) ? id : undefined;
};
const text = (node: OutlineElement, max = 160): string => {
  const stack: OutlineNode[] = [...node.children].reverse(); let value = '', visited = 0;
  while (stack.length && ++visited <= 15_000 && value.length <= max) {
    const part = stack.pop()!;
    if (part.kind === 'text') value += part.text;
    else if (!part.structuralOnly && !['input', 'textarea', 'select', 'script', 'style'].includes(part.tag)
      && !Object.hasOwn(part.attrs, 'hidden') && part.attrs['aria-hidden'] !== 'true') stack.push(...[...part.children].reverse());
  }
  return value.replace(/\s+/g, ' ').trim();
};

/** Read explicit result labels for populated, empty and access-blocked pages
 * from the full group definition. A shortened outline cannot establish this rule. */
const jsonSourceCoverage = (description: string): BrowserJsonRowGroup['source_coverage'] => {
  if (description.length > 460) return;
  const listed = /\buse\s+([a-z][a-z0-9_-]{0,31})\s+for\s+(?:a|each|every)\s+(?:[\p{L}-]+\s+){0,4}rows?\./iu.exec(description)?.[1];
  const result = /\bfor\s+an?\s+empty\s+(?:page|result)\s+or\s+(?:an?\s+)?access\s+(?:block|denial),?\s+use one row with empty (?:[\p{L}-]+\s+){0,4}cells and result ([a-z][a-z0-9_-]{0,31}) or ([a-z][a-z0-9_-]{0,31})\./iu.exec(description);
  if (listed && result?.[1] && result[2] && new Set([listed, result[1], result[2]]).size === 3) return {
    listed, empty: result[1], blocked: result[2],
    ...(/\b(?:list|include|retain|preserve) (?:all|every) (?:reached )?source rows?\./iu.test(description)
      ? { include_all_rows: true } : {}),
  };
};

const jsonEnumValues = (definition: string, column: 'decision' | 'reason'): string[] | undefined => {
  if (definition.length > 460) return;
  const declarations = [...definition.matchAll(/(?:^|[.!?]\s+)(Decision|Reason) values (?:are|must be) ([^.]+)(?=\.)/giu)]
    .filter(match => match[1]!.toLowerCase() === column);
  if (declarations.length !== 1) return;
  const labels = declarations[0]![2]!.split(/\s*,\s*(?:and\s+)?|\s+and\s+/iu);
  if (labels.length >= 2 && labels.length <= (column === 'decision' ? 4 : 8) && new Set(labels).size === labels.length
    && labels.every(label => /^[a-z][a-z0-9_-]{0,31}$/u.test(label))) return labels;
};

const jsonFieldContainer = (field: OutlineElement, scope: ReturnType<typeof browserControlScope>) => {
  let container = scope.parents.get(field);
  while (container && !['form', 'main', 'section', 'article'].includes(container.tag) && attr(container, 'role') !== 'form') {
    container = scope.parents.get(container);
  }
  return container;
};

/** Recover a field's named definitions before outline line shortening. */
const namedJsonRows = (container: OutlineElement, scope: ReturnType<typeof browserControlScope>) => {
  const instructions = text(container, 2_400);
  if (!/\bJSON object\b/iu.test(instructions) || !/\b(?:each|every) row (?:is|must be|should be) an array of (?:text cells|string cells|strings)\b/iu.test(instructions)) return;
  const area = container;
  const lists = scope.nodes.filter(node => node.tag === 'dl' && scope.allowed.has(node) && scope.inside(node, area));
  const options: BrowserJsonRowGroup[][] = [];
  for (const list of lists) {
    const entries = list.children.filter((node): node is OutlineElement => node.kind === 'element');
    if (entries.length === 0 || entries.length > 8 || entries.length % 2 !== 0
      || !entries.every((node, i) => node.tag === (i % 2 === 0 ? 'dt' : 'dd') && scope.allowed.has(node))) continue;
    const groups = entries.flatMap((node, i) => {
      if (node.tag !== 'dt') return [];
      const definition = text(entries[i + 1]!, 460);
      const columns = jsonRowColumns(definition);
      const source_coverage = columns ? jsonSourceCoverage(definition) : undefined;
      const decision_values = columns?.some(column => /^decision$/iu.test(column)) ? jsonEnumValues(definition, 'decision') : undefined;
      const reason_values = columns?.some(column => /^reason$/iu.test(column)) ? jsonEnumValues(definition, 'reason') : undefined;
      return columns ? [{ key: text(node), columns, ...(source_coverage ? { source_coverage } : {}),
        ...(decision_values ? { decision_values } : {}), ...(reason_values ? { reason_values } : {}) }] : [];
    });
    if (groups.length * 2 === entries.length && isBrowserJsonRowGroups(groups)) options.push(groups);
  }
  if (options.length !== 1) return;
  const groups = options[0]!;
  const declaration = /(?:^|[.!?]\s+)(?:enter|paste|provide|supply|submit|input) (?:a|one) JSON object containing (one|two|three|four|[1-4]) named arrays?(?: of rows)?\./iu;
  const declared = new Set([instructions, ...scope.nodes.filter(node => node.tag === 'p' && scope.allowed.has(node)
    && scope.inside(node, area)).map(node => text(node, 460))].flatMap(line => {
    const count = declaration.exec(line)?.[1]?.toLowerCase();
    return count ? [Number(count) || ['one', 'two', 'three', 'four'].indexOf(count) + 1] : [];
  }));
  const required = declared.size === 1 && declared.has(groups.length)
    && !/\b(?:groups?|arrays?) (?:is|are|may be) optional\b/iu.test(instructions);
  return { groups, required };
};

/** Prose can establish the named arrays and their displayed columns. */
const namedJsonArrays = (container: OutlineElement, scope: ReturnType<typeof browserControlScope>) => {
  const paragraphs = scope.nodes.filter(node => node.tag === 'p' && scope.allowed.has(node) && scope.inside(node, container))
    .map(node => text(node, 460));
  if (paragraphs.some(paragraph => paragraph.length > 460)) return;
  const instructions = paragraphs.join('\n');
  const names = declaredJsonRowArrays(instructions);
  if (!names) return;
  const declaredKeys = new Set(names.map(name => name.toLowerCase()));
  const groups = names.flatMap(key => {
    const lower = key.toLowerCase();
    const singular = lower.endsWith('s') ? lower.slice(0, -1) : '';
    const heading = singular && !declaredKeys.has(singular) ? '(?:' + key + '|' + singular + ')' : key;
    const pattern = new RegExp('(?:^|[.!?]\\s+)(?:For ' + key + ' use (?:the columns )?|'
      + heading + ' columns are )([^.!?\\r\\n]{1,350})\\.', 'gimu');
    const declarations = [...instructions.matchAll(pattern)];
    if (declarations.length !== 1) return [];
    const columns = declarations[0]![1]!.split(/\s*,\s*(?:and\s+)?/iu).map(column => column.trim());
    return isBrowserJsonColumnOrder(columns) && columns.every(column => !/…|\.\.\./u.test(column))
      ? [{ key, columns }] : [];
  });
  if (groups.length === names.length && isBrowserJsonRowGroups(groups)) {
    const positional = /\b(?:each|every) row (?:is|must be|should be) an array in (?:the )?(?:(?:displayed|listed|stated) )?column order\b/iu
      .test(instructions);
    return { groups, positional };
  }
};

/** Scoped HTML can ground small text-only replacements without rebuilding the editor. */
export const browserEditorTextTargets = (html: string) => {
  if (html.length > BRIDGE_INSPECT_CEILING_CHARS) return undefined;
  const root = parseInspectHtml(html);
  const editor = root.children.length === 1 && root.children[0]?.kind === 'element' ? root.children[0] : undefined;
  if (!editor || !['', 'true'].includes(attr(editor, 'contenteditable')?.toLowerCase() ?? '')) return undefined;
  if (!Object.hasOwn(editor.attrs, 'contenteditable') || attr(editor, 'aria-readonly') === 'true') return undefined;
  const id = simpleId(editor);
  if (!id) return undefined;
  const scope = browserControlScope(root);
  if (!scope.complete || scope.ids.get(id) !== editor || !scope.allowed.has(editor)) return undefined;
  const tags = new Map<string, number>();
  for (const node of scope.nodes) if (node !== editor && scope.inside(node, editor)) {
    tags.set(node.tag, (tags.get(node.tag) ?? 0) + 1);
  }
  const targets: Array<{ text: string; selector: string }> = [];
  for (const node of scope.nodes) {
    if (targets.length === 8) break;
    if (node === editor || !scope.allowed.has(node) || !scope.inside(node, editor) || !node.children.every(child => child.kind === 'text')) continue;
    // Use an observed unique child ID or a unique tag within this editor. A live type still verifies the selector.
    const child = simpleId(node);
    const suffix = child && scope.ids.get(child) === node ? `#${child}`
      : /^[a-z][a-z0-9-]*$/.test(node.tag) && tags.get(node.tag) === 1 ? node.tag : undefined;
    if (!suffix) continue;
    let editable = true;
    for (let at: OutlineElement | undefined = node; at && at !== editor; at = scope.parents.get(at)) {
      if (attr(at, 'contenteditable')?.toLowerCase() === 'false' || attr(at, 'aria-readonly') === 'true'
        || attr(at, 'aria-disabled') === 'true') { editable = false; break; }
    }
    const value = node.children.map(part => part.kind === 'text' ? part.text : '').join('');
    if (editable && value.trim() !== '' && value.length <= 100 && !value.endsWith('…')) {
      targets.push({ text: value, selector: `#${id} ${suffix}` });
    }
  }
  return targets.length ? targets : undefined;
};

/** Positive targets from this capture, even while resources load. Zero counts
 * concern this capture/scope only; source_complete never upgrades a loading read. */
export const browserInteractionTargets = (html: string, input: { whole: boolean; truncated: boolean; loading?: boolean; url?: string }): BrowserInteractionTargets => {
  const result: BrowserInteractionTargets = { source: 'captured_dom', scope: input.whole ? 'page' : 'region',
    source_complete: !input.truncated && input.loading !== true, items_complete: true,
    captured_editable_fields: 0, captured_clickable_controls: 0, items: [] };
  if (html.length > BRIDGE_INSPECT_CEILING_CHARS) return { ...result, source_complete: false, items_complete: false };
  const root = parseInspectHtml(html);
  const scope = browserControlScope(root);
  if (!scope.complete) return { ...result, source_complete: false, items_complete: false };
  if (scope.modal_open) result.scope = 'dialog';
  const records = browserRecordContexts(scope);
  const isFrame = (node: OutlineElement) => node.tag === 'iframe' || node.tag === 'frame';
  const frames = scope.nodes.filter(isFrame);
  const pathTo = (element: OutlineElement | undefined): string[] | undefined => {
    const path: string[] = [];
    for (let at = element; at; at = scope.parents.get(at)) {
      if (!isFrame(at)) continue;
      const title = (attr(at, 'title') || attr(at, 'data-recued-frame-document-title'))?.trim();
      if (!title || title.length > 80 || path.length >= 8) return;
      path.push(title);
    }
    return path.reverse();
  };
  const labels = new Map<string, string[]>();
  for (const node of scope.nodes) if (node.tag === 'label' && attr(node, 'for')) {
    const id = attr(node, 'for')!; labels.set(id, [...(labels.get(id) ?? []), text(node)]);
  }
  const candidates: Array<{ node: OutlineElement; item: BrowserInteractionTarget; priority: number; field: boolean; labelTarget: boolean; context?: BrowserInteractionContext }> = [];
  for (const node of scope.nodes) {
    if (!scope.allowed.has(node)) continue;
    const ref = attr(node, 'ref');
    const type = attr(node, 'type'), editable = attr(node, 'contenteditable');
    const labelChoice = node.tag === 'label' ? attr(node, 'data-recued-label-choice') : undefined;
    const role = labelChoice === 'radio' || labelChoice === 'checkbox' ? labelChoice : attr(node, 'role');
    const nativeType = (type ?? 'text').toLowerCase();
    const upload = node.tag === 'input' && nativeType === 'file';
    const draggable = attr(node, 'draggable')?.toLowerCase() === 'true'
      || (node.tag === 'img' && node.attrs['data-recued-native-image-drag'] === true);
    const dragSelection = Object.hasOwn(node.attrs, 'data-recued-drag-selection')
      && Boolean(attr(node, 'data-recued-selected-text')?.trim());
    const selectAllText = node.attrs['data-recued-select-all-text'] === true && Boolean(text(node));
    const disclosure = node.tag === 'summary' || node.tag === 'details' ? attr(node, 'data-recued-summary-expanded') : undefined;
    const nativeSummary = disclosure === 'true' || disclosure === 'false';
    const pointerTarget = node.attrs['data-recued-pointer-target'] === true && ['div', 'span', 'li'].includes(node.tag);
    const field = !upload && (node.tag === 'textarea' || node.tag === 'select' || node.tag === 'input'
      && !['hidden', 'button', 'submit', 'reset', 'image', 'file'].includes(nativeType)
      || editable !== undefined && ['true', '', 'plaintext-only'].includes(editable.toLowerCase()));
    const clickable = node.tag === 'button' || node.tag === 'a' || node.tag === 'area' && ref !== undefined
      || pointerTarget || nativeSummary || node.tag === 'input'
      && ['button', 'submit', 'reset', 'image'].includes(nativeType)
      || ['button', 'link', 'checkbox', 'radio', 'combobox', 'switch', 'option'].includes(role ?? '');
    if (!field && !clickable && !upload && !draggable && !dragSelection && !selectAllText) continue;
    let disabled = false;
    for (let at: OutlineElement | undefined = node; at; at = scope.parents.get(at)) {
      if (attr(at, 'aria-disabled') === 'true' || ['input', 'textarea', 'select', 'button', 'optgroup'].includes(at.tag)
        && Object.hasOwn(at.attrs, 'disabled')) disabled = true;
      if (at.tag === 'fieldset' && Object.hasOwn(at.attrs, 'disabled')) {
        const legend = at.children.find((child): child is OutlineElement => child.kind === 'element' && child.tag === 'legend');
        if (!legend || !scope.inside(node, legend)) disabled = true;
      }
    }
    const readonly = Object.hasOwn(node.attrs, 'readonly') && (node.tag === 'textarea' || node.tag === 'input'
      && !['hidden', 'checkbox', 'radio', 'range', 'color', 'button', 'submit', 'reset', 'image', 'file'].includes(nativeType))
      || attr(node, 'aria-readonly') === 'true';
    const actions: BrowserInteractionTarget['actions'] = disabled ? [] : [
      ...(field && !readonly ? ['type' as const] : []), ...(clickable || dragSelection ? ['click' as const] : []),
      ...(upload && !readonly ? ['upload' as const] : []),
      ...(draggable || dragSelection || selectAllText ? ['drag' as const] : []),
    ];
    if (actions.includes('type')) result.captured_editable_fields++;
    if (actions.includes('click')) result.captured_clickable_controls++;
    if (actions.includes('upload')) result.captured_upload_fields = (result.captured_upload_fields ?? 0) + 1;
    if (actions.includes('drag')) result.captured_drag_sources = (result.captured_drag_sources ?? 0) + 1;
    if (!ref || !elementRef.test(ref)) { result.items_complete = false; continue; }
    let label = nativeSummary && node.tag === 'details' ? 'Details' : capturedAriaLabel(node);
    const nativeLabel = capturedNativeLabel(node);
    if (!label && nativeLabel === undefined && attr(node, 'aria-labelledby')) {
      const parts = attr(node, 'aria-labelledby')!.split(/\s+/).map(id => scope.ids.get(id));
      if (parts.every(part => part)) label = parts.map(part => text(part!)).join(' ');
    }
    label ||= nativeLabel ?? (attr(node, 'id') ? labels.get(attr(node, 'id')!)?.join(' ') : undefined);
    if (!label && nativeLabel === undefined) for (let at = scope.parents.get(node); at; at = scope.parents.get(at)) {
      if (at.tag === 'label') { label = text(at); break; }
    }
    label ||= (node.tag === 'area' || node.tag === 'img' ? attr(node, 'alt') : undefined)
      || attr(node, 'placeholder') || attr(node, 'title') || (field || upload ? attr(node, 'name') || attr(node, 'id')
      : node.tag === 'input' ? attr(node, 'value') || capturedButtonCaption(node) : text(node)) || attr(node, 'data-recued-svg-label') || '';
    const item: BrowserInteractionTarget = { ref, tag: node.tag, label: label.slice(0, 160),
      ...(label.length > 160 ? { label_truncated: true } : {}), actions,
      ...(type !== undefined && ['input', 'button'].includes(node.tag) && type.length <= 64 ? { type } : {}),
      ...(role !== undefined && role.length <= 64 ? { role } : {}),
      ...(nativeSummary ? { expanded: disclosure === 'true' } : {}),
      ...(editable !== undefined && editable.length <= 64 ? { contenteditable: editable } : {}),
      ...(draggable ? { draggable: true } : {}),
      ...(dragSelection ? { drag_selection: true } : {}),
      ...(selectAllText ? { select_all_text: true } : {}),
      ...(pointerTarget ? { pointer_hint: true } : {}),
      ...(upload && Object.hasOwn(node.attrs, 'multiple') ? { multiple: true } : {}),
      ...(disabled ? { disabled: true } : {}), ...(readonly ? { readonly: true } : {}) };
    let primary = false, navigation = false;
    for (let at: OutlineElement | undefined = node; at; at = scope.parents.get(at)) {
      if (['main', 'form', 'dialog'].includes(at.tag) || ['main', 'dialog'].includes(attr(at, 'role') ?? '')) primary = true;
      if (['nav', 'header', 'footer'].includes(at.tag) || ['navigation', 'banner', 'contentinfo'].includes(attr(at, 'role') ?? '')) navigation = true;
    }
    const framePath = frames.length ? pathTo(scope.parents.get(node)) : undefined;
    if (framePath) item.frame_path = framePath;
    candidates.push({ node, item, field, labelTarget: records.isLabelTarget(node), context: records.forNode(node),
      priority: field ? 0 : primary && !navigation ? 1 : node.tag === 'button' || role === 'button' ? 2 : 3 });
  }
  const fits = (value: BrowserInteractionTargets) => JSON.stringify(value).length <= BROWSER_INTERACTION_TARGETS_CHARS - 8;
  const add = (candidate: typeof candidates[number], withContext: boolean) => {
    const context = withContext ? candidate.context : undefined;
    const item = { ...candidate.item, ...(context ? { context: context.id } : {}) };
    const contexts = context && !result.contexts?.some(value => value.id === context.id) ? [...(result.contexts ?? []), context] : result.contexts;
    const next = { ...result, items: [...result.items, item], ...(contexts?.length ? { contexts } : {}) };
    if (result.items.length === 12 || !fits(next)) { result.items_complete = false; return; }
    Object.assign(result, next);
  };
  // Base field facts retain priority over optional context. Then distribute
  // action slots across records, interleaving page-level navigation controls.
  const fields = candidates.filter(candidate => candidate.field);
  for (const candidate of fields) add(candidate, false);
  for (const candidate of fields) {
    const context = candidate.context, at = result.items.findIndex(item => item.ref === candidate.item.ref);
    if (!context || at < 0) continue;
    const contexts = result.contexts?.some(value => value.id === context.id) ? result.contexts : [...(result.contexts ?? []), context];
    const next = { ...result, contexts, items: result.items.map((item, index) => index === at ? { ...item, context: context.id } : item) };
    if (fits(next)) Object.assign(result, next);
  }
  const grouped = new Map<string, typeof candidates>();
  const general = candidates.filter(candidate => !candidate.field && !candidate.context && candidate.item.label)
    .sort((a, b) => a.priority - b.priority || Number(b.item.type === 'submit') - Number(a.item.type === 'submit'));
  for (const candidate of candidates) if (!candidate.field && candidate.context && candidate.item.label)
    grouped.set(candidate.context.id, [...(grouped.get(candidate.context.id) ?? []), candidate]);
  for (const group of grouped.values()) group.sort((a, b) => {
    const rank = (candidate: typeof candidates[number]) => candidate.labelTarget ? 0
      : candidate.item.tag === 'button' || candidate.item.role === 'button' ? 1 : 2;
    return rank(a) - rank(b);
  });
  const ordered: typeof candidates = []; let remaining = true;
  while (remaining) {
    remaining = false;
    for (const group of grouped.values()) if (group.length) { ordered.push(group.shift()!); remaining = true; }
  }
  for (let i = 0; i < ordered.length || general.length; i += 2) {
    for (const candidate of ordered.slice(i, i + 2)) add(candidate, true);
    if (general.length) add(general.shift()!, true);
  }
  for (const candidate of candidates) if (!candidate.field && !candidate.item.label) add(candidate, true);
  if (result.captured_drag_sources) {
    for (const node of scope.nodes) {
      if ((result.drag_destinations?.length ?? 0) >= 6) break;
      const id = simpleId(node);
      if (!id || scope.ids.get(id) !== node || !scope.allowed.has(node) || attr(node, 'draggable')?.toLowerCase() === 'true'
        || Object.hasOwn(node.attrs, 'data-recued-drag-selection') || node.attrs['data-recued-select-all-text'] === true
        || !(['div', 'section', 'ul', 'ol'].includes(node.tag) || ['region', 'list', 'grid', 'group'].includes(attr(node, 'role') ?? ''))) continue;
      const heading = node.children.find(child => child.kind === 'element' && /^h[1-6]$/.test(child.tag));
      const named = (attr(node, 'aria-labelledby') ?? '').split(/\s+/).slice(0, 4)
        .map(part => scope.ids.get(part)).filter(part => part !== null && part !== undefined);
      const label = (attr(node, 'aria-label')?.trim() || named.map(item => text(item)).join(' ').trim()
        || (heading?.kind === 'element' ? text(heading) : '')).slice(0, 100);
      if (!label) continue;
      const drag_destinations = [...(result.drag_destinations ?? []), { label, selector: `#${id}` }];
      if (!fits({ ...result, drag_destinations })) break;
      result.drag_destinations = drag_destinations;
    }
  }
  for (const frame of frames) {
    if ((result.frame_documents?.length ?? 0) >= 6) break;
    const page = attr(frame, 'page');
    if (!page || !scope.allowed.has(frame) || page.length > 256 || !/^(?:bridge:[^:]+:)?\d{1,10}:[\w-]{1,128}$/.test(page)) continue;
    const frame_path = pathTo(frame);
    if (!frame_path?.length) continue;
    const frame_documents = [...(result.frame_documents ?? []), { frame_path, page }];
    if (fits({ ...result, frame_documents })) result.frame_documents = frame_documents;
  }
  if (result.scope === 'page' && result.source_complete) {
    const inputs = candidates.filter(({ item }) => item.tag === 'input' && item.type?.toLowerCase() === 'search' && item.actions.includes('type'));
    if (inputs.length) {
      const formOwner = (node: OutlineElement) => {
        if (Object.hasOwn(node.attrs, 'data-recued-unassigned-form') || frames.some(frame => scope.inside(node, frame))) return;
        const assigned = attr(node, 'form');
        if (assigned !== undefined) {
          const owner = scope.ids.get(assigned);
          return owner?.tag === 'form' && scope.allowed.has(owner) ? owner : undefined;
        }
        for (let owner = scope.parents.get(node); owner; owner = scope.parents.get(owner)) {
          if (owner.tag === 'form') return scope.allowed.has(owner) ? owner : undefined;
        }
      };
      const fields = inputs.map(candidate => ({ ...candidate, owner: formOwner(candidate.node) }));
      const submitters = candidates.filter(({ item, node }) => ['input', 'button'].includes(item.tag)
        && (attr(node, 'data-recued-button-type') ?? item.type)?.toLowerCase() === 'submit' && item.actions.includes('click'))
        .map(candidate => ({ ...candidate, owner: formOwner(candidate.node) }));
      for (const field of fields) {
        if ((result.search_forms?.length ?? 0) >= 2 || !field.owner || fields.some(other => other !== field && other.owner === field.owner)) continue;
        const [submit, another] = submitters.filter(candidate => candidate.owner === field.owner);
        const parameter = attr(field.node, 'name');
        const route = submit && attr(submit.node, 'data-recued-submit-route');
        const target = submit && attr(submit.node, 'data-recued-submit-target');
        if (!parameter || parameter.length > 80 || /[\u0000-\u001f\u007f]/u.test(parameter)
          || !submit || another || (target && target !== '_self') || !route || !/^GET \/(?!\/)[^\\\s\u0000-\u001f\u007f]*$/u.test(route)
          || route.length > 260 || ![field, submit].every(({ item }) => result.items.some(shown => shown.ref === item.ref))) continue;
        const search_forms = [...(result.search_forms ?? []),
          { input_ref: field.item.ref, submit_ref: submit.item.ref, parameter, action: route.slice(4) }];
        if (fits({ ...result, search_forms })) result.search_forms = search_forms;
      }
    }
  }
  if (records.headings.length && fits({ ...result, headings: records.headings })) result.headings = records.headings;
  if (result.scope === 'page' && result.source_complete && result.items_complete) {
    const [field, other] = candidates.filter(({ item, node }) => isJsonTextArea(item) && !frames.some(frame => scope.inside(node, frame)));
    const target = field && !other ? result.items.find(item => item.ref === field.item.ref) : undefined;
    const area = target && field ? jsonFieldContainer(field.node, scope) : undefined;
    const rowFormat = area ? namedJsonRows(area, scope) : undefined;
    if (target && rowFormat) {
      target.json_row_groups = rowFormat.groups;
      if (rowFormat.required) target.json_row_groups_required = true;
      if (!fits(result)) {
        delete target.json_row_groups;
        delete target.json_row_groups_required;
      }
    } else if (target && area) {
      const arrays = namedJsonArrays(area, scope);
      if (arrays) {
        target.json_named_arrays = arrays.groups;
        if (arrays.positional) target.json_rows_in_column_order = true;
        if (!fits(result)) {
          delete target.json_named_arrays;
          delete target.json_rows_in_column_order;
        }
      }
    }
  }
  if (input.url && result.scope === 'page' && result.source_complete) {
    // Add addresses with the remaining room after the actionable items and their context.
    const current = URL.canParse(input.url) ? new URL(input.url) : undefined;
    for (const item of result.items) {
      if (item.tag !== 'a' || !item.actions.includes('click') || item.frame_path) continue;
      const node = candidates.find(candidate => candidate.item.ref === item.ref)?.node;
      if (!node || frames.some(frame => scope.inside(node, frame))
        || Object.hasOwn(node.attrs, 'download') || Object.hasOwn(node.attrs, 'data-recued-download')) continue;
      const target = attr(node, 'data-recued-link-target');
      if (target !== undefined && target !== '_self' && target !== '_blank') continue;
      const address = capturedLinkUrl(node, input.url);
      if (!address || address.href.length > 512) continue;
      const href = address.href;
      if (href.split('#', 1)[0] === input.url.split('#', 1)[0]) {
        if (address.hash) {
          item.fragment_href = href;
          if (!fits(result)) delete item.fragment_href;
        }
        continue;
      }
      item.href = href;
      if (!fits(result)) { delete item.href; continue; }
      const relations = attr(node, 'rel')?.toLowerCase().split(/\s+/u);
      if (current && address.origin === current.origin && !relations?.includes('prev')
        && (relations?.includes('next') || !item.label_truncated && nextQueryPage(current, address, item.label))) {
        item.next_page = true;
        if (!fits(result)) delete item.next_page;
      }
    }
  }
  if (result.scope === 'page' && result.source_complete && result.items_complete) for (const item of result.items) {
    if (item.href || item.frame_path || !item.actions.includes('click')) continue;
    const node = candidates.find(candidate => candidate.item.ref === item.ref)?.node;
    if (!node || !elementRef.test(attr(node, 'data-recued-controlled-region') ?? '')
      || attr(node, 'aria-expanded')?.trim().toLowerCase() === 'true'
      || frames.some(frame => scope.inside(node, frame))) continue;
    item.controls_region = true;
    if (!fits(result)) delete item.controls_region;
  }
  const tableFields: Array<{ node: OutlineElement; item: BrowserInteractionTarget }> = [];
  // A region can recover fields beyond the page's target limit. Only a
  // complete table at the region root has its own column coordinate system.
  const regionRoots = result.scope === 'region' ? root.children.filter(child => child.kind === 'element' || child.text.trim()) : [];
  const regionTable = regionRoots.length === 1 && regionRoots[0]?.kind === 'element' && regionRoots[0].tag === 'table'
    ? regionRoots[0] : undefined;
  if ((result.scope === 'page' || regionTable) && result.source_complete) for (const item of result.items) {
    const node = candidates.find(candidate => candidate.item.ref === item.ref)?.node;
    if (!node || frames.some(frame => scope.inside(node, frame))) continue;
    if (item.actions.includes('type') && ['input', 'select', 'textarea'].includes(node.tag)) {
      tableFields.push({ node, item });
    }
    if (regionTable || Object.hasOwn(node.attrs, 'data-recued-id-unaddressable')) continue;
    const id = simpleId(node);
    if (!id || scope.ids.get(id) !== node) continue;
    item.dom_id = id;
    if (!fits(result)) delete item.dom_id;
  }
  // Existing targets and IDs take priority over optional column context.
  const columns = new Map<OutlineElement, ReturnType<typeof fieldColumns>>();
  for (const { node, item } of tableFields) {
    let cell: OutlineElement | undefined;
    for (let at = scope.parents.get(node); at; at = scope.parents.get(at)) {
      if (at.tag === 'td') cell = at;
      if (at.tag !== 'table' && !isBrowserTable(at)) continue;
      if (!cell || regionTable && at !== regionTable) break;
      if (!columns.has(at)) columns.set(at, fieldColumns(at, scope.allowed));
      const column = columns.get(at)?.get(cell);
      if (column) {
        item.table_column = column;
        if (!fits(result)) delete item.table_column;
      }
      break;
    }
  }
  return result;
};
