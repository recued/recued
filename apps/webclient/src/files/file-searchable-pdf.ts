import { FILE_PREVIEW_MAX_BYTES, type FileAttachmentSelection, type FilePdfOcrRequest, type FilePdfOcrResult } from '@recued/contracts';
import { classifyRpcError, humanizeRpcError } from '../shell/rpc-error-copy.js';
import { renderPdfPreview } from './file-preview-pdf.js';

export type PdfOcrCaller = (request: FilePdfOcrRequest) => Promise<FilePdfOcrResult>;

export const mountSearchablePdf = (opts: {
  doc: Document;
  body: HTMLElement;
  original: HTMLElement;
  recordId: string;
  revision: string;
  call: PdfOcrCaller;
  signal: AbortSignal;
  isCurrent(): boolean;
  onReview?(reviewing: boolean): void;
  onSaved(file: FileAttachmentSelection, message: string): void;
}): void => {
  const { doc, body, original, signal } = opts;
  const panel = doc.createElement('section');
  panel.setAttribute('aria-label', 'Make PDF searchable');
  panel.className = 'pdf-ocr';
  const style = doc.createElement('style');
  style.textContent = `
    .pdf-ocr { margin-block-end:12px; font-size:.875rem; }
    .pdf-ocr .pdf-ocr-controls { display:flex; flex-wrap:wrap; align-items:center; gap:8px; }
    .pdf-ocr [hidden] { display:none !important; }
    .pdf-ocr :is(button,input) { font:inherit; min-height:40px; }
    .pdf-ocr input { width:7em; padding:6px 8px; color:var(--fg); background:var(--surface); border:1px solid var(--border); border-radius:6px; }
    .pdf-ocr p { margin:8px 0 0; }
    .pdf-ocr p:empty { display:none; }
  `;
  const button = (text: string, action: () => void) => {
    const item = doc.createElement('button');
    item.type = 'button'; item.className = 'data-button'; item.textContent = text;
    item.addEventListener('click', action, { signal });
    return item;
  };
  const controls = doc.createElement('div'); controls.className = 'pdf-ocr-controls'; controls.hidden = true;
  const open = button('Make searchable', () => {
    open.hidden = true; controls.hidden = false; language.focus();
  });
  const label = doc.createElement('label'); label.textContent = 'OCR language ';
  const language = doc.createElement('input'); language.value = 'eng'; language.required = true;
  language.maxLength = 4096; language.autocomplete = 'off'; language.spellcheck = false;
  language.title = 'Use installed OCR language codes, such as eng or eng+spa.';
  label.append(language);
  const start = button('Preview searchable PDF', () => { void prepare(); });
  const save = button('Save as new version', () => { void saveVersion(); }); save.hidden = true;
  const back = button('Back to original', () => reset()); back.hidden = true;
  const cancel = button('Cancel', () => reset());
  const approvals = doc.createElement('a');
  approvals.href = '#approvals'; approvals.target = '_blank'; approvals.rel = 'noopener';
  approvals.textContent = 'Review approval (new tab)'; approvals.hidden = true;
  const status = doc.createElement('p'); status.setAttribute('role', 'status'); status.setAttribute('aria-label', 'OCR status');
  const review = doc.createElement('div'); review.hidden = true;
  controls.append(label, start, save, back, cancel, approvals);
  panel.append(style, open, controls, status); body.prepend(panel); body.append(review);
  let pending: Extract<FilePdfOcrRequest, { action: 'start' }> | undefined;
  let job: string | undefined, poll: ReturnType<typeof setTimeout> | undefined, rendering: AbortController | undefined;
  let busy = false, reviewedHash: string | undefined;
  const current = () => !signal.aborted && opts.isCurrent();
  const show = (message: string, failed = false) => {
    status.setAttribute('role', failed ? 'alert' : 'status');
    if (status.textContent !== message) status.textContent = message;
  };
  const discard = (id: string | undefined) => {
    if (id) void opts.call({ action: 'discard', job_id: id }).catch(() => {});
  };
  const closeReview = () => {
    rendering?.abort(); rendering = undefined; reviewedHash = undefined;
    review.replaceChildren(); review.hidden = true; original.hidden = false;
    opts.onReview?.(false);
  };
  const reset = () => {
    clearTimeout(poll); poll = undefined; discard(job); job = undefined; pending = undefined; busy = false; closeReview();
    controls.hidden = true; label.hidden = start.hidden = cancel.hidden = false;
    start.disabled = language.disabled = save.disabled = back.disabled = cancel.disabled = false;
    start.textContent = 'Preview searchable PDF'; approvals.hidden = save.hidden = back.hidden = true;
    show(''); open.hidden = false; open.focus({ preventScroll: true });
  };
  const accept = (result: FilePdfOcrResult): void => {
    if (result.record_id !== opts.recordId || (job !== undefined && result.job_id !== job)) {
      throw new Error('The server returned a different OCR preview. Reopen the PDF and try again.');
    }
    job = result.job_id;
  };
  const render = async (result: FilePdfOcrResult) => {
    accept(result);
    show(result.message, result.state === 'failed');
    approvals.hidden = result.state !== 'awaiting_approval';
    if (result.state === 'running' || result.state === 'awaiting_approval') {
      poll = setTimeout(() => { poll = undefined; void prepare(); }, 1200);
      return;
    }
    if (result.state !== 'ready') { discard(job); job = undefined; pending = undefined; return; }
    const preview = await opts.call({ action: 'preview', job_id: job! });
    if (!current()) return;
    accept(preview);
    if (preview.state !== 'ready' || !preview.preview) throw new Error(preview.message);
    const payload = preview.preview;
    if (payload.bytes_b64.length > Math.ceil(FILE_PREVIEW_MAX_BYTES / 3) * 4) throw new Error('The searchable PDF is too large to preview.');
    const bytes = Uint8Array.from(doc.defaultView!.atob(payload.bytes_b64), char => char.charCodeAt(0));
    if (bytes.length !== payload.size_bytes || bytes.length > FILE_PREVIEW_MAX_BYTES) throw new Error('The OCR preview download was incomplete.');
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
    if (!current()) return;
    if (Array.from(digest, byte => byte.toString(16).padStart(2, '0')).join('') !== payload.content_hash) {
      throw new Error('The preview does not match the searchable PDF. Try again.');
    }
    rendering = new AbortController();
    const focus = controls.contains(doc.activeElement);
    original.hidden = true; review.hidden = false;
    await renderPdfPreview(doc, review, bytes, rendering.signal, error => show(humanizeRpcError(error), true));
    if (!current()) return;
    reviewedHash = payload.content_hash;
    opts.onReview?.(true);
    label.hidden = start.hidden = cancel.hidden = true; save.hidden = back.hidden = false;
    if (focus) save.focus({ preventScroll: true });
  };
  const prepare = async () => {
    if (!current() || busy || (!pending && !language.reportValidity())) return;
    busy = start.disabled = cancel.disabled = language.disabled = true;
    if (!pending) {
      pending = { action: 'start', record_id: opts.recordId, selection_revision: opts.revision,
        request_id: crypto.randomUUID(), language: language.value.trim() };
      show('Recognizing text in the PDF…');
    }
    try {
      const result = await opts.call(job ? { action: 'status', job_id: job } : pending);
      if (!current()) { discard(result.job_id); return; }
      await render(result);
    } catch (error) {
      if (!current()) return;
      closeReview(); show(humanizeRpcError(error), true);
      const failure = classifyRpcError(error);
      if ((!job && !failure.connectionCaused) || failure.code === 'not_found') { job = undefined; pending = undefined; }
      start.textContent = job ? 'Check OCR preview' : 'Try again';
    } finally {
      if (current()) {
        busy = cancel.disabled = false;
        start.disabled = poll !== undefined;
        language.disabled = pending !== undefined;
      }
    }
  };
  const saveVersion = async () => {
    if (!current() || busy || !job || !reviewedHash) return;
    busy = save.disabled = back.disabled = true;
    show('Saving a new version…');
    try {
      const result = await opts.call({ action: 'save', job_id: job, content_hash: reviewedHash });
      accept(result);
      if (result.state !== 'saved' || result.saved?.file_id !== opts.recordId) throw new Error(result.message);
      opts.onSaved(result.saved, result.message);
    } catch (error) { if (current()) show(humanizeRpcError(error), true); }
    finally { if (current()) busy = save.disabled = back.disabled = false; }
  };
  signal.addEventListener('abort', () => {
    clearTimeout(poll); rendering?.abort(); discard(job);
  }, { once: true });
};
