import type { CloudFileUpdateRequest, CloudFileUpdateResult } from '@recued/contracts';
import { humanFileSize } from '@recued/ui-shared';
import { createFilePickerDialog } from '../chat/existing-file-picker.js';
import { renderFilePreviewBody } from '../files/file-preview.js';
import { humanizeRpcError } from '../shell/rpc-error-copy.js';

export type CloudFileUpdateCaller = (input: CloudFileUpdateRequest) => Promise<CloudFileUpdateResult>;
type Review = Extract<CloudFileUpdateResult, { state: 'review' }>;
type Outcome = Extract<CloudFileUpdateResult, { state: 'current' | 'saved' }>;

export const openCloudFileUpdate = (
  doc: Document,
  options: { recordId: string; revision: string; call: CloudFileUpdateCaller; signal: AbortSignal },
): Promise<Outcome | null> => {
  const ui = createFilePickerDialog<Outcome>(doc, 'Check original', options.signal);
  const description = doc.createElement('p');
  description.hidden = true;
  const status = doc.createElement('p');
  status.setAttribute('role', 'status');
  const error = doc.createElement('p');
  error.setAttribute('role', 'alert'); error.hidden = true;
  const preview = doc.createElement('div');
  preview.setAttribute('aria-label', 'Preview downloaded update');
  const action = doc.createElement('button');
  action.type = 'button';
  const urls = new Set<string>();
  let review: Review | undefined;
  let stage: 'check' | 'preview' | 'save' = 'check';
  let busy = false;
  let saved = false;

  const draw = () => {
    action.hidden = busy && stage !== 'save';
    action.disabled = busy;
    ui.cancel.disabled = busy && stage === 'save';
    action.textContent = stage === 'save' ? 'Save as new version' : stage === 'preview' ? 'Retry preview' : 'Check again';
  };
  const fail = (cause: unknown) => {
    if (ui.alive()) { error.textContent = humanizeRpcError(cause); error.hidden = false; status.textContent = ''; }
  };
  const drop = (id: string) => { void options.call({ action: 'discard', review_id: id }).catch(() => {}); };

  const showPreview = async (entry: Review) => {
    stage = 'preview';
    status.textContent = 'Opening the downloaded copy…';
    preview.replaceChildren();
    try {
      await renderFilePreviewBody({
        doc, body: preview, signal: ui.signal, isCurrent: ui.alive,
        status: value => { if (ui.alive()) status.textContent = value; },
        onFailure: fail,
        urlFor(bytes, mime) {
          const url = URL.createObjectURL(new Blob([new Uint8Array(bytes).buffer], { type: mime }));
          if (ui.alive()) urls.add(url);
          else URL.revokeObjectURL(url);
          return url;
        },
        onMeta: () => { stage = 'save'; },
      }, { record_id: entry.record_id, filename: entry.filename }, {
        preview: async () => {
          const result = await options.call({ action: 'preview', review_id: entry.review_id });
          if (result.state !== 'preview' || result.preview.content_hash !== entry.capture.content_hash
            || result.preview.size_bytes !== entry.size_bytes) throw new Error('The server returned a different copy. Check the original again.');
          return result.preview;
        },
      });
    } catch (cause) { fail(cause); }
  };

  const run = async () => {
    if (!ui.alive() || busy) return;
    busy = true; error.hidden = true;
    draw();
    try {
      if (stage === 'save' && review) {
        status.textContent = 'Saving a new version…';
        const result = await options.call({ action: 'save', review_id: review.review_id });
        if (result.state !== 'saved' || result.record_id !== options.recordId)
          throw new Error('The server did not confirm the new version.');
        saved = true;
        if (ui.alive()) ui.close(result);
        return;
      }
      if (stage === 'preview' && review) {
        await showPreview(review);
        return;
      }
      status.textContent = 'Checking the original…';
      const result = await options.call({ action: 'check', record_id: options.recordId, revision: options.revision });
      if (!ui.alive()) { if (result.state === 'review') drop(result.review_id); return; }
      if (result.state === 'current' && result.record_id === options.recordId) {
        ui.close(result);
        return;
      }
      if (result.state !== 'review' || result.record_id !== options.recordId) {
        if (result.state === 'review') drop(result.review_id);
        throw new Error('The server did not confirm this file’s original.');
      }
      review = result;
      description.textContent = `${result.filename} · ${humanFileSize(result.size_bytes)} · ${result.capture.source_label}`;
      description.hidden = false;
      await showPreview(result);
    } catch (cause) { fail(cause); }
    finally {
      busy = false;
      if (ui.alive()) draw();
    }
  };
  action.addEventListener('click', () => { void run(); });
  ui.body.append(description, status, error, preview);
  ui.actions.append(action);
  ui.show();
  void run();
  return ui.result.finally(() => {
    if (review && !saved) drop(review.review_id);
    for (const url of urls) URL.revokeObjectURL(url);
  });
};
