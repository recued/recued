import { assetConditionHolds, assetDocumentDetails, assetEvidenceReview, canonicalJSONStringify,
  type Asset, type AssetAddEvidenceCommand, type AssetEvidence, type Link, type YoursCommandResult } from '@recued/contracts';
import { renderIcon } from '@recued/ui-shared/icon-render';
import { classifyRpcError } from '../shell/rpc-error-copy.js';
import { assetObservationFieldName, observationTime } from './asset-observation-editor.js';
import { evidenceButton, fileContext, showVersion, versionLabel, type FileInfo, type Selection } from './asset-evidence-files.js';
import type { AssetRequests } from './asset-requests.js';
import type { YoursRouteOptions } from './bootstrap-yours-route.js';
import { readingValueWords } from './reading-words.js';
import { yoursNode as node } from './yours-view.js';

interface Options {
  form: HTMLFormElement;
  actions: HTMLElement;
  asset: Asset;
  field: string;
  group: 'readings' | 'observations';
  cited?: AssetEvidence;
  links?: readonly Link[];
  supported: boolean;
  rpc: Pick<YoursRouteOptions, 'files' | 'links' | 'read' | 'change'>;
  metadata(id: string): Promise<FileInfo>;
  requests: AssetRequests;
  active(): boolean;
  write(action: () => Promise<YoursCommandResult | undefined>): Promise<void>;
}

const same = (a: unknown, b: unknown) => canonicalJSONStringify(a) === canonicalJSONStringify(b);
const attached = (links?: readonly Link[]) => links?.filter(link => link.role === 'attachment' && link.to_collection === 'file');
const identity = (asset: Asset) => [asset.name, asset.serial_number].filter(Boolean).join(' · ');
const describe = (item: AssetAddEvidenceCommand['expected']['value']) => 'value' in item
  ? readingValueWords(item.value, item.unit)
  : (assetConditionHolds(item, Date.now()) ? 'Present' : item.active ? 'Ended' : 'Clear') + ' · ' + item.certainty;

export function mountAssetEvidenceEditor(options: Options) {
  const { form, actions, group, field, rpc, requests, active } = options;
  const path = `${group}.${field}` as const;
  const title = assetObservationFieldName(field);
  let asset = options.asset;
  let links = attached(options.links);
  let cited = options.cited;
  let chosen: Selection | undefined;
  let pending = requests.read();
  let working = false;
  let step: 'choose' | 'review' | 'compare' | 'replace' | 'pending' | 'conflict';
  let generation = 0;
  let previews = new AbortController();
  const heading = form.querySelector('h2')!;
  heading.tabIndex = -1;
  form.dataset.yoursEvidenceEditor = '';
  const grid = node(form, 'div', 'evidence-grid');
  const target = node(grid, 'aside', 'evidence-target');
  const panel = node(grid, 'section', 'evidence-panel');
  const caption = node(panel, 'h3', '');
  caption.tabIndex = -1;
  const body = node(panel, 'div', 'evidence-body');
  panel.append(actions);
  const submit = actions.querySelector<HTMLButtonElement>('[type=submit]')!;
  const cancel = actions.querySelector<HTMLButtonElement>('[type=button]')!;
  const observation = () => asset[group][field]!;
  const drawTarget = () => {
    target.replaceChildren();
    const mark = node(target, 'div', 'evidence-identity');
    node(mark, 'span', 'evidence-symbol').innerHTML = renderIcon('asset', undefined, { decorative: true, size: 24 });
    node(mark, 'strong', '', asset.name);
    if (asset.serial_number) node(mark, 'span', 'yours-muted', 'Serial ' + asset.serial_number);
    const metric = node(target, 'div', 'evidence-metric');
    node(metric, 'strong', '', title);
    node(metric, 'span', 'evidence-value', describe(observation()));
    node(target, 'small', 'yours-muted', 'Observed ' + observationTime(observation().as_of));
    const source = asset.field_sources[path];
    if (source) node(target, 'small', 'yours-muted', source.kind === 'owner' ? 'Entered by you' : 'Source · ' + source.kind);
  };
  const focus = () => {
    caption.focus({ preventScroll: true });
    (grid.getBoundingClientRect().height < (form.ownerDocument.defaultView?.innerHeight ?? 0) - 150 ? form : panel)
      .scrollIntoView({ block: 'start' });
  };
  const begin = (next: typeof step, label: string, back = 'Cancel') => {
    step = next; generation++;
    previews.abort(); previews = new AbortController();
    body.replaceChildren();
    caption.textContent = label;
    submit.hidden = true;
    cancel.textContent = back;
    return generation;
  };
  const offer = (label: string) => {
    submit.textContent = label;
    submit.hidden = false;
    submit.disabled = false;
  };
  const note = (words: string) => node(body, 'p', 'evidence-note', words);
  const filesLink = () => {
    node(body, 'a', '', 'Open this asset’s files').href = '#yours/asset/' + encodeURIComponent(asset.id) + '/view/files';
  };
  const current = (version: number) => active() && version === generation;
  const conflict = (message: string) => {
    begin('conflict', 'Review the current details', 'Leave unchanged');
    note(message).setAttribute('role', 'alert');
    if (chosen) {
      node(body, 'strong', '', 'Previously selected');
      fileContext(body, asset, chosen.link.to_id, chosen.file);
    }
    offer('Review current files');
    focus();
  };
  const preview = (host: HTMLElement, label: string, file: FileInfo) =>
    showVersion(host, label, file, rpc.files!, previews.signal, () => {
      conflict('The file changed. Nothing was saved.');
      if (chosen) void refresh(false, true);
    });
  const keep = 'The cited version stays with this observation even if you remove the attachment from the asset.';
  const summary = () => node(body, 'strong', 'evidence-summary', title + ' · ' + describe(observation()));
  const review = async (selection: Selection, replacing: boolean) => {
    chosen = selection;
    const version = begin(replacing ? 'replace' : 'review', replacing ? 'Replace the citation?' : 'Review the evidence',
      replacing ? 'Back to comparison' : 'Choose another file');
    summary();
    const details = assetDocumentDetails(asset, selection.link.to_id);
    if (details.purpose || details.revision || details.applies_to) fileContext(body, asset, selection.link.to_id);
    const loaded = preview(body, replacing ? 'Current version' : 'Selected version', selection.file);
    note(replacing ? 'Only the citation changes. The observation stays the same and the previous cited file remains retained.' : keep);
    focus();
    await loaded;
    if (current(version)) offer(replacing ? 'Replace citation' : 'Cite this version');
  };

  const metadata = async (id: string) => {
    const file = await options.metadata(id);
    if (file.file_id !== id || !file.selection_revision || !file.filename?.trim()) throw new Error('File details unavailable.');
    return file;
  };
  const compare = async (item: AssetEvidence) => {
    cited = item; chosen = undefined;
    const version = begin('compare', 'Compare document versions', 'Keep cited version');
    const status = node(body, 'p', '', 'Loading document versions…');
    status.setAttribute('role', 'status');
    const read = (id: string) => metadata(id).catch(() => undefined);
    const original = read(item.id);
    const source = item.file_version?.source_id;
    const latest = source ? (source === item.id ? original : read(source))
      : original.then(file => file?.source_file_id && file.source_file_id !== item.id ? read(file.source_file_id) : file);
    const [before, next] = await Promise.all([original, latest]);
    if (!current(version)) return;
    const previous = item.file_version && before?.library_version_key !== item.file_version.key ? undefined : before;
    const identical = !!item.file_version && !!previous && next?.library_version_key === item.file_version.key;
    const link = next && links?.find(link => link.to_id === next.file_id || link.to_id === item.id);
    if (!item.file_version) cancel.textContent = 'Leave unconfirmed';
    status.textContent = !item.file_version ? 'Version unconfirmed.' : identical ? 'The cited version is current.'
      : !next ? 'The current version is unavailable.' : !previous ? 'The cited version is unavailable.'
      : 'The current file differs from the cited version.';
    if (link) {
      const details = assetDocumentDetails(asset, link.to_id);
      if (details.purpose || details.applies_to || details.revision) fileContext(body, asset, link.to_id);
    }
    if (!identical) summary();
    const versions = node(body, 'div', 'evidence-versions');
    const loading: Promise<void>[] = [];
    if (previous && (item.file_version || previous.file_id !== next?.file_id))
      loading.push(preview(versions, item.file_version ? 'Cited version' : 'Previously referenced file', previous));
    if (next && !identical) loading.push(preview(versions, 'Current version', next));
    if (!next || (item.file_version && !previous))
      evidenceButton(body, 'Retry file details', () => { void compare(item); focus(); });
    if (next && !identical && !link) {
      note('Attach this file to the asset before confirming its current version.');
      filesLink();
    }
    await Promise.all(loading);
    if (!current(version) || !next || identical || !link) return;
    if (!options.supported) { note('Update the server before confirming a file version.'); return; }
    chosen = { link, file: next };
    if (!item.file_version) note(keep);
    offer(item.file_version ? 'Review replacement' : 'Confirm current version');
  };

  const choose = () => {
    chosen = undefined; cited = undefined;
    const version = begin('choose', 'Choose a supporting file');
    if (!links || !rpc.files) {
      note('File details are unavailable. Refresh to check the attachments.');
      filesLink(); return;
    }
    if (!links.length) {
      note('Attach a supporting file to this asset first.');
      filesLink(); return;
    }
    if (!options.supported) { note('Update the server to review evidence before saving.'); filesLink(); return; }
    node(body, 'p', 'yours-muted', 'Preview a report and check it against this observation.');
    const list = node(body, 'ul', 'evidence-list');
    list.setAttribute('aria-label', 'Attached files');
    for (const link of links) {
      const row = node(list, 'li', 'evidence-file');
      const load = async (retry = false) => {
        row.replaceChildren();
        fileContext(row, asset, link.to_id);
        node(row, 'span', 'yours-muted', 'Loading file…').setAttribute('role', 'status');
        let file: FileInfo | undefined;
        try { file = await metadata(link.to_id); } catch { /* Retry just this lookup. */ }
        if (!current(version)) return;
        row.replaceChildren();
        fileContext(row, asset, link.to_id, file);
        if (!file) {
          node(row, 'small', 'yours-muted', 'File details unavailable.').setAttribute('role', 'status');
          const again = evidenceButton(row, 'Retry file name', () => { void load(true); });
          if (retry) again.focus();
          return;
        }
        const existing = observation().evidence.find(item => item.collection === 'file' && (item.file_version?.source_id ?? item.id) === file.file_id);
        const control = evidenceButton(row, existing ? 'Review citation' : 'Preview', () => {
          if (existing) { void compare(existing); focus(); }
          else void review({ link, file }, false);
        });
        const label = assetDocumentDetails(asset, link.to_id);
        control.setAttribute('aria-label', [control.textContent, label.purpose, file.filename, label.revision, versionLabel(file)].filter(Boolean).join(' · '));
        if (retry) control.focus();
      };
      void load();
    }
    note(keep);
    filesLink();
  };

  const unconfirmed = (failed = false) => {
    begin('pending', failed ? 'Couldn’t confirm the save' : 'Check the original save', 'Leave and check later');
    if (chosen) { summary(); fileContext(body, asset, chosen.link.to_id, chosen.file); }
    note('The request may already have saved. Checking stops it if it hasn’t arrived yet. Nothing will be sent again.').setAttribute('role', 'status');
    offer(failed ? 'Check again' : 'Check save');
  };

  const refresh = async (restart = false, afterRefusal = false) => {
    if (pending || working || !active()) return;
    // Starting over supersedes any outstanding comparison of the prior selection.
    const version = restart ? ++generation : generation;
    try {
      const [data, latestLinks] = await Promise.all([
        rpc.read({ asset_id: asset.id, mark_shown: false }), rpc.links?.(asset.id),
      ]);
      if (!current(version) || working) return;
      const next = data.assets.find(row => row.id === asset.id);
      const value = next?.[group][field];
      if (!next || next.created_at !== asset.created_at || !value || next.sync_state !== 'live' || !['active', 'lent'].includes(next.status)) {
        conflict('This observation is no longer available. Return to the asset.');
        submit.hidden = true; return;
      }
      const latest = attached(latestLinks);
      const selection = chosen;
      if (restart) {
        asset = next; links = latest;
        drawTarget();
        if (cited && value.evidence.some(item => same(item, cited))) void compare(cited);
        else choose();
        focus(); return;
      }
      if (step === 'conflict' && !afterRefusal) return;
      if (identity(asset) !== identity(next)) {
        conflict('Asset details changed. Now · ' + identity(next));
      } else if (!same(observation(), value) || !same(asset.field_sources[path] ?? null, next.field_sources[path] ?? null)) {
        conflict('The observation changed. Now · ' + describe(value) + ' · ' + observationTime(value.as_of));
      } else if (selection) {
        const id = selection.link.to_id;
        if (!latest?.some(link => link._id === selection.link._id && link.to_id === id)) {
          conflict('This file is no longer attached.'); return;
        }
        if (!same(assetEvidenceReview(asset, id), assetEvidenceReview(next, id))) {
          conflict('The asset or document details changed.');
          node(body, 'strong', '', 'Current details'); fileContext(body, next, id, selection.file);
          return;
        }
        const file = await options.metadata(selection.file.file_id);
        if (current(version) && !working && file.selection_revision !== selection.file.selection_revision) {
          conflict('The file changed. Check the new version.');
          node(body, 'strong', '', 'Current version'); fileContext(body, next, id, file);
        }
      } else if (!afterRefusal) {
        asset = next; links = latest;
        if (cited) void compare(cited);
        else choose();
      }
    } catch {
      if (current(version) && !working && !afterRefusal) conflict('Couldn’t check the current details. Try again when connected.');
    }
  };

  const send = async (selection: Selection) => {
    const request_id = 'evidence:' + globalThis.crypto.randomUUID();
    const input: AssetAddEvidenceCommand = {
      action: 'asset.add_evidence', id: asset.id, request_id, path,
      expected: { value: observation(), source: asset.field_sources[path] ?? null },
      reviewed: assetEvidenceReview(asset, selection.link.to_id),
      attachment_id: selection.link._id, evidence: { collection: 'file', id: selection.file.file_id },
      selection_revision: selection.file.selection_revision, ...(cited ? { replace_evidence: cited } : {}),
    };
    requests.remember(request_id);
    try {
      const result = await rpc.change(input);
      const outcome = result.evidence_resolution;
      if (result.id !== asset.id || outcome?.status !== 'saved' || !outcome.version_id || outcome.path !== path
        || outcome.as_of !== observation().as_of || outcome.replaced !== !!cited) throw new Error('Unconfirmed evidence.');
      if (active()) requests.forget(request_id);
      return result;
    } catch (error) {
      const { code } = classifyRpcError(error);
      if (code === 'bad_request' || code === 'resource_changed') {
        requests.forget(request_id);
        if (active()) conflict(error instanceof Error ? error.message : 'The evidence could not be saved. Check the current details.');
      } else {
        pending = request_id;
        if (active()) unconfirmed();
      }
    }
  };

  const afterWrite = () => {
    if (!active()) return;
    if (step === 'conflict') void refresh(false, true);
    focus();
  };

  const save = async () => {
    if (!active() || working || submit.hidden || submit.disabled) return;
    if (step === 'conflict') return refresh(true);
    if (step === 'compare' && chosen && cited?.file_version) return review(chosen, true);
    const request = pending ?? requests.read();
    if (request && !pending) { pending = request; unconfirmed(); focus(); return; }
    working = true;
    try {
      await options.write(async () => {
        if (request) {
          try { return await requests.check(rpc.change, request); }
          catch { if (active()) unconfirmed(true); return; }
        }
        if (chosen) return send(chosen);
      });
    } finally {
      working = false;
      afterWrite();
    }
  };
  drawTarget();
  if (pending) unconfirmed();
  else if (cited && rpc.files) void compare(cited);
  else choose();
  return {
    save, refresh: () => refresh(),
    back() {
      if (step === 'review') { choose(); focus(); return false; }
      if (step === 'replace' && cited) { void compare(cited); focus(); return false; }
      return true;
    },
    dispose() { generation++; previews.abort(); },
  };
}
