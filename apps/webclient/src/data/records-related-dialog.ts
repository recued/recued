import {
  isRecordsRowIncarnation, recordFieldLabel, type RecordsEntitySnapshot, type RecordsFriendlyRecord, type RecordsNamespaceView,
  type RecordsOwnerGetRequest, type RecordsOwnerGetResponse, type RecordsOwnerSearchRequest, type RecordsOwnerSearchResult,
  type RecordsRelatedAddress, type RecordsRelatedCursor, type RecordsRelatedLink, type RecordsRelatedLinkRequest,
  type RecordsRelatedListRequest, type RecordsRelatedPage, type RecordsRelatedUnlinkRequest,
} from '@recued/contracts';
import { createFilePickerDialog } from '../chat/existing-file-picker.js';
import { classifyRpcError } from '../shell/rpc-error-copy.js';
import { recordsRecordAddress } from './records-navigation.js';
import { recordsFieldLabel } from './records-view-controls.js';

export const RECORDS_RELATED_OPEN_ACTION = 'records-related-open';

export interface RecordsRelatedCallers {
  list(input: RecordsRelatedListRequest): Promise<RecordsRelatedPage>;
  link(input: RecordsRelatedLinkRequest): Promise<{ link_id: string }>;
  unlink(input: RecordsRelatedUnlinkRequest): Promise<{ removed: boolean }>;
}

const stringFields = (entity?: RecordsEntitySnapshot) =>
  entity?.fields.filter(field => field.kind === 'string' && field.privacy === undefined) ?? [];
const preferredField = (entity?: RecordsEntitySnapshot) =>
  ['title', 'name', 'label', 'description'].find(key => stringFields(entity).some(field => field.key === key));
const labelFor = (row: RecordsFriendlyRecord, entity?: RecordsEntitySnapshot): string => {
  const fields = stringFields(entity);
  const keys = [...new Set([preferredField(entity), ...fields.map(field => field.key)])];
  for (const key of keys) {
    const value = key?.split('.').reduce<unknown>(
      (parent, part) => parent && typeof parent === 'object' ? (parent as Record<string, unknown>)[part] : undefined, row);
    if (typeof value === 'string' && value.trim()) return value.trim().slice(0, 160);
  }
  return row.id;
};
const packName = (namespace: RecordsNamespaceView) => namespace.display_name?.trim() || recordFieldLabel(namespace.owner.pack_slug);

export const openRecordsRelatedDialog = (doc: Document, row: RecordsRelatedAddress, deps: {
  callers: RecordsRelatedCallers;
  namespaces: readonly RecordsNamespaceView[];
  search(input: RecordsOwnerSearchRequest): Promise<RecordsOwnerSearchResult>;
  get(input: RecordsOwnerGetRequest): Promise<RecordsOwnerGetResponse>;
}, signal: AbortSignal) => {
  const { callers } = deps;
  const ui = createFilePickerDialog<void>(doc, 'Related records', signal);
  const button = (label: string) => {
    const control = doc.createElement('button');
    control.type = 'button'; control.textContent = label;
    return control;
  };
  const paragraph = (text = '') => {
    const element = doc.createElement('p'); element.textContent = text; return element;
  };
  const label = (text: string, control: HTMLElement) => {
    const element = doc.createElement('label');
    control.setAttribute('aria-label', text);
    element.style.cssText = 'display:grid; gap:4px; margin:8px 0;';
    element.append(text, control); return element;
  };
  const choices = deps.namespaces.filter(ns => ns.state.state === 'ready' && Object.keys(ns.schema.entities).length);
  const labelCounts = new Map<string, number>();
  for (const ns of deps.namespaces) {
    const name = packName(ns);
    labelCounts.set(name, (labelCounts.get(name) ?? 0) + 1);
  }
  const packLabel = (ns: RecordsNamespaceView) => {
    const name = packName(ns);
    return (labelCounts.get(name) ?? 0) > 1 ? name + ' · ' + ns.owner.publisher + '/' + ns.owner.pack_slug : name;
  };
  const roster = doc.createElement('section');
  const links = doc.createElement('ul'); links.setAttribute('aria-label', 'Linked records');
  const moreLinks = button('Load more links');
  const retryLinks = button('Reload links'); retryLinks.hidden = true;
  const empty = paragraph('No related records yet.'); empty.hidden = true;
  roster.append(links, empty, moreLinks, retryLinks);

  const picker = doc.createElement('section');
  const pack = doc.createElement('select');
  choices.forEach((choice, index) => pack.add(new Option(packLabel(choice), String(index))));
  const kind = doc.createElement('select');
  const field = doc.createElement('select');
  const query = doc.createElement('input');
  query.type = 'search'; query.maxLength = 512;
  const search = button('Search records'), moreRows = button('Load more records');
  const results = doc.createElement('ul'); results.setAttribute('aria-label', 'Matching records');
  const selection = paragraph(); selection.hidden = true;
  picker.append(label('Pack', pack), label('Record type', kind), label('Search field', field),
    label('Search text', query), search, results, moreRows, selection);

  const status = paragraph();
  status.setAttribute('role', 'status');
  status.style.cssText = 'flex-basis:100%; margin:0; overflow-wrap:anywhere;';
  const report = (text: string) => { status.textContent = text; status.hidden = !text; };
  const back = button('Back to links'), primary = button('Link record');
  ui.body.append(roster, picker);
  ui.actions.append(status, back, primary);

  let picking = false;
  let writing = false;
  let readingLinks = false;
  let readingRows = false;
  let rowRead = 0;
  let choosing = false;
  let linkCursor: RecordsRelatedCursor | undefined;
  let rowCursor: string | undefined;
  let chosen: RecordsRelatedAddress | undefined;
  const namespace = () => choices[Number(pack.value)];
  const definition = () => namespace()?.schema.entities[kind.value];
  const describe = (ref: RecordsRelatedAddress) => {
    const ns = deps.namespaces.find(item => item.owner.publisher === ref.owner.publisher && item.owner.pack_slug === ref.owner.pack_slug);
    return (ns ? packLabel(ns) : ref.owner.publisher + '/' + ref.owner.pack_slug) + ' · ' + recordFieldLabel(ref.entity);
  };
  const controls = () => {
    roster.hidden = picking;
    picker.hidden = !picking;
    back.hidden = !picking;
    ui.cancel.disabled = back.disabled = writing;
    ui.cancel.textContent = picking ? 'Cancel' : 'Close';
    primary.textContent = picking ? 'Link selected record' : 'Link record';
    primary.disabled = writing || (picking ? !chosen || choosing || readingRows : choices.length === 0 || readingLinks);
    pack.disabled = kind.disabled = field.disabled = query.disabled = writing;
    search.disabled = writing || readingRows;
    moreLinks.hidden = linkCursor === undefined;
    moreLinks.disabled = writing || readingLinks;
    retryLinks.disabled = writing || readingLinks;
    moreRows.hidden = rowCursor === undefined;
    moreRows.disabled = writing || readingRows;
    for (const control of links.querySelectorAll('button')) control.disabled = writing || readingLinks;
    for (const control of results.querySelectorAll('button')) control.disabled = writing || choosing || readingRows;
  };

  const renderLink = (link: RecordsRelatedLink) => {
    const item = doc.createElement('li');
    if (link.available) {
      const open = doc.createElement('a');
      open.href = recordsRecordAddress(link.record);
      open.textContent = link.label;
      open.setAttribute('aria-label', 'Open ' + link.label);
      open.addEventListener('click', ev => { if (writing) ev.preventDefault(); });
      item.append(open);
    } else item.append(link.label + ' · Unavailable');
    const detail = doc.createElement('small');
    detail.style.display = 'block';
    detail.textContent = describe(link.record) + (link.label === link.record.id ? '' : ' · ' + link.record.id);
    const remove = button('Remove link');
    remove.setAttribute('aria-label', 'Remove link to ' + link.label);
    remove.addEventListener('click', () => { void mutate(() => callers.unlink({ row, link_id: link.link_id }), 'Link removed.'); });
    item.append(detail, remove);
    return item;
  };
  const loadLinks = async (more = false, message = '') => {
    if (!ui.alive() || readingLinks || picking) return;
    readingLinks = true;
    retryLinks.hidden = true;
    report('Loading related records…'); controls();
    try {
      const page = await callers.list({ row, ...(more && linkCursor ? { before: linkCursor } : {}) });
      if (!ui.alive()) return;
      if (!more) links.replaceChildren();
      links.append(...page.links.map(renderLink));
      empty.hidden = links.childElementCount > 0;
      linkCursor = page.next_cursor;
      report(message);
    } catch (error) {
      if (!ui.alive()) return;
      retryLinks.hidden = false;
      report(classifyRpcError(error).copy);
    } finally {
      readingLinks = false;
      if (ui.alive()) controls();
    }
  };

  const clearSelection = () => { chosen = undefined; selection.hidden = true; };
  const resetRows = () => {
    rowRead++; readingRows = choosing = false; rowCursor = undefined;
    clearSelection(); results.replaceChildren();
  };
  const choose = async (scope: { owner: RecordsRelatedAddress['owner']; entity: string }, id: string) => {
    if (!picking || writing || choosing || readingRows) return;
    const visit = ++rowRead;
    choosing = true; clearSelection(); report('Checking record…'); controls();
    try {
      const reply = await deps.get({ ...scope, id });
      if (!ui.alive() || visit !== rowRead) return;
      const record = reply.record, incarnation = reply.verified_incarnation;
      if (record?.id !== id || record._record.entity !== scope.entity || !isRecordsRowIncarnation(incarnation)) {
        throw new Error('This record is unavailable. Search again.');
      }
      chosen = { ...scope, id, expected_incarnation: incarnation! };
      const name = labelFor(record, definition());
      selection.textContent = 'Selected ' + name + ' · ' + describe(chosen) + (name === id ? '' : ' · ' + id);
      selection.hidden = false;
      report('');
    } catch (error) {
      if (ui.alive() && visit === rowRead) report(classifyRpcError(error).copy);
    } finally {
      if (ui.alive() && visit === rowRead) { choosing = false; controls(); }
    }
  };
  const searchRows = async (more = false) => {
    const ns = namespace(), entity = kind.value;
    if (!ns || !entity || !ui.alive() || !picking || writing || readingRows) return;
    if (!more) resetRows();
    const visit = ++rowRead;
    const owner = ns.owner;
    const text = query.value.trim();
    readingRows = true; choosing = false; report('Finding records…'); controls();
    try {
      const page = text && field.value === 'id'
        ? { records: [(await deps.get({ owner, entity, id: text })).record].filter((record): record is RecordsFriendlyRecord => !!record) }
        : await deps.search({ owner, entity, limit: 20,
          ...(text ? { filters: { [field.value]: { op: 'prefix', value: text } } } : {}),
          ...(more && rowCursor ? { cursor: rowCursor } : {}) });
      if (!ui.alive() || visit !== rowRead) return;
      for (const record of page.records) {
        if (record.id === row.id && entity === row.entity
          && owner.publisher === row.owner.publisher && owner.pack_slug === row.owner.pack_slug) continue;
        const item = doc.createElement('li');
        const title = labelFor(record, definition());
        const choice = button(title === record.id ? title : title + ' · ' + record.id);
        choice.setAttribute('aria-label', 'Select ' + (title === record.id ? title : title + ' · ' + record.id));
        choice.addEventListener('click', () => { void choose({ owner, entity }, record.id); });
        item.append(choice); results.append(item);
      }
      rowCursor = 'next_cursor' in page ? page.next_cursor : undefined;
      report(results.childElementCount ? '' : 'No matching records.');
    } catch (error) {
      if (ui.alive() && visit === rowRead) report(classifyRpcError(error).copy);
    } finally {
      if (ui.alive() && visit === rowRead) { readingRows = false; controls(); }
    }
  };
  const configureFields = () => {
    field.replaceChildren(new Option('Record ID', 'id'));
    for (const option of stringFields(definition())) field.add(new Option(recordsFieldLabel(option), option.key));
    field.value = preferredField(definition()) ?? 'id';
    query.placeholder = field.value === 'id' ? 'Exact record ID' : 'Starts with';
    query.value = '';
    resetRows();
    void searchRows();
  };
  const configureKinds = () => {
    kind.replaceChildren(...Object.keys(namespace()?.schema.entities ?? {}).map(key => new Option(recordFieldLabel(key), key)));
    configureFields();
  };
  const showPicker = () => {
    picking = true;
    const index = choices.findIndex(ns => ns.owner.publisher !== row.owner.publisher || ns.owner.pack_slug !== row.owner.pack_slug);
    pack.value = String(Math.max(index, 0));
    configureKinds(); ui.body.scrollTop = 0; pack.focus({ preventScroll: true });
  };
  const mutate = async (write: () => Promise<unknown>, message: string) => {
    if (!ui.alive() || writing || readingLinks) return;
    writing = true; report('Saving links…'); controls();
    try {
      await write();
      if (!ui.alive()) return;
      picking = false;
      resetRows();
    } catch (error) {
      if (!ui.alive()) return;
      const failure = classifyRpcError(error);
      if (failure.code === 'resource_changed') clearSelection();
      report(failure.copy);
      return;
    } finally {
      writing = false;
      if (ui.alive()) controls();
    }
    if (ui.alive()) { ui.cancel.focus({ preventScroll: true }); await loadLinks(false, message); }
  };

  primary.addEventListener('click', () => {
    if (!picking) showPicker();
    else if (chosen) {
      const related = chosen;
      void mutate(() => callers.link({ row, related }), 'Records linked.');
    }
  });
  back.addEventListener('click', () => {
    picking = false; resetRows(); controls();
    primary.focus({ preventScroll: true });
    void loadLinks();
  });
  pack.addEventListener('change', configureKinds);
  kind.addEventListener('change', configureFields);
  field.addEventListener('change', () => {
    query.placeholder = field.value === 'id' ? 'Exact record ID' : 'Starts with';
    resetRows(); controls(); report('');
  });
  query.addEventListener('input', () => { resetRows(); controls(); report(''); });
  query.addEventListener('keydown', event => {
    if (event.key === 'Enter') { event.preventDefault(); void searchRows(); }
  });
  search.addEventListener('click', () => { void searchRows(); });
  moreRows.addEventListener('click', () => { void searchRows(true); });
  moreLinks.addEventListener('click', () => { void loadLinks(true); });
  retryLinks.addEventListener('click', () => { void loadLinks(); });
  controls();
  ui.show(); ui.cancel.focus({ preventScroll: true });
  void loadLinks();
  return { result: ui.result, pending: () => writing };
};
