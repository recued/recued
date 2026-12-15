import { createHash, randomUUID } from 'node:crypto';
import {
  FILE_PREVIEW_MAX_BYTES, RpcError, type FileAttachmentSelection, type FilePdfOcrRequest, type FilePdfOcrResult, type RecipeDefinition,
} from '@recued/contracts';
import { readConfinedTempBytes } from './execution/run-scratch.js';
import { PREVIEW_CONVERSION_RECIPE_PREFIX, registerPreviewConversionInput } from './file-preview-conversion-guard.js';
import type { FilePreviewConversionDeps } from './file-preview-conversion.js';
import { registerResumedRunFinisher, takeResumedRunFinisher } from './resumed-run-finishers.js';
import { executeResponseAuditRunId, type ExecuteResponse } from './types.js';
import type { WsClient } from './ws-server.js';

export const PDF_OCR_OPERATION = 'pdf.ocr_searchable';
const MAX_JOBS = 4;
const RESULT_TTL = 15 * 60_000;
const RUN_TTL = 24 * 60 * 60_000;
const HASH = /^[a-f0-9]{64}$/u;
const FILE_ID = /^file:[a-f0-9]{32}$/u;
const LANGUAGES = /^(?:[A-Za-z0-9_]+|script\/[A-Za-z0-9_]+)(?:\+(?:[A-Za-z0-9_]+|script\/[A-Za-z0-9_]+))*$/u;
const CHANGED = 'The PDF or its OCR pack changed. Reopen the file before trying again.';
const FAILED = 'Could not make this PDF searchable. Check the OCR language and the run in Activity.';
const digest = (bytes: Buffer): string => createHash('sha256').update(bytes).digest('hex');

export interface PdfOcrSource {
  filename: string;
  content_hash: string;
  selection_revision: string;
  versionRevision(): string;
}

interface PdfOcrArtifact { bytes: Buffer; hash: string }
interface Job {
  owner: string;
  request: Extract<FilePdfOcrRequest, { action: 'start' }>;
  source: PdfOcrSource;
  sourceVerified?: boolean;
  revision: string;
  reader: string;
  result: FilePdfOcrResult;
  runId?: string;
  terminalAt?: number;
  artifact?: PdfOcrArtifact;
  saving?: Promise<FilePdfOcrResult>;
  timer?: ReturnType<typeof setTimeout>;
  disposeInput?: () => void;
}

const recipeFor = (id: string, filename: string): RecipeDefinition => ({
  recipe_id: id, version: 1, ttl: 0,
  metadata: { name: `Make ${filename} searchable`, description: 'Recognize text in one reviewed, saved PDF.',
    author: 'recued', supported_platforms: [], tags: ['kernel', 'document'], budget_ms: 110000 },
  variables: { source: { type: 'file_ref', label: 'Source PDF' }, language: 'eng' },
  prefetch_steps: [],
  steps: [{ id: 'ocr', op: `recued-core.ocrmypdf.${PDF_OCR_OPERATION}`,
    args: { source: '{{config.source}}', language: '{{config.language}}' } }],
  output: { render: [{ type: 'summary', source: 'step.ocr.filename' }] },
});

export const createFileSearchablePdfJobs = (deps: Pick<FilePreviewConversionDeps, 'ocrReader' | 'execute' | 'runStatus' | 'now'> & {
  source(id: string): PdfOcrSource | undefined;
  save(input: {
    id: string; jobId: string; revision: string; filename: string; artifact: PdfOcrArtifact;
  }): Promise<FileAttachmentSelection>;
}) => {
  const jobs = new Map<string, Job>();
  const now = deps.now ?? Date.now;
  const reader = (): string | undefined => {
    try { return deps.ocrReader?.(); } catch { return undefined; }
  };
  const availability = (id: string, revision: string): boolean => {
    if (!FILE_ID.test(id) || !reader()) return false;
    try { return deps.source(id)?.selection_revision === revision; }
    catch { return false; }
  };
  const retire = (job: Job) => {
    if (job.timer) clearTimeout(job.timer);
    job.disposeInput?.();
    if (job.runId) takeResumedRunFinisher(job.runId);
    job.artifact = undefined;
    jobs.delete(job.result.job_id);
  };
  const expire = (job: Job, ttl: number) => {
    if (job.timer) clearTimeout(job.timer);
    if (jobs.get(job.result.job_id) !== job) return;
    job.timer = setTimeout(() => { if (job.saving) expire(job, RESULT_TTL); else retire(job); }, ttl);
    job.timer.unref();
  };
  const current = (job: Job): boolean => {
    if (jobs.get(job.result.job_id) !== job || reader() !== job.reader) return false;
    try { return deps.source(job.request.record_id)?.selection_revision === job.request.selection_revision; }
    catch { return false; }
  };
  const settle = (job: Job, state: 'ready' | 'failed' | 'saved', message: string) => {
    if (state !== 'ready') job.artifact = undefined;
    job.result = { ...job.result, state, message };
    job.disposeInput?.();
    if (job.runId) takeResumedRunFinisher(job.runId);
    expire(job, RESULT_TTL);
  };
  const finish = (job: Job, response: ExecuteResponse) => {
    job.runId = executeResponseAuditRunId(response) ?? job.runId;
    if (!current(job)) { settle(job, 'failed', CHANGED); return; }
    if (response.awaiting_approval && job.runId) {
      job.result = { ...job.result, state: 'awaiting_approval', message: 'Review the OCR request in Approvals to continue.' };
      registerResumedRunFinisher(job.runId, { tool_name: 'file.preview', finish: async resumed => {
        finish(job, resumed);
        return { ok: true, result: { status: job.result.state, hint: 'Return to the file preview to review the searchable PDF.' } };
      } });
    } else if (response.success && job.artifact) {
      settle(job, 'ready', 'Review the searchable PDF, then save it as a new version.');
    } else settle(job, 'failed', FAILED);
  };
  const start = (request: Extract<FilePdfOcrRequest, { action: 'start' }>, client: WsClient): FilePdfOcrResult => {
    if (typeof request.record_id !== 'string' || !FILE_ID.test(request.record_id)
      || typeof request.selection_revision !== 'string' || !HASH.test(request.selection_revision)
      || typeof request.request_id !== 'string' || !/^[a-z0-9-]{16,80}$/iu.test(request.request_id)
      || typeof request.language !== 'string' || request.language.length > 4096 || !LANGUAGES.test(request.language)) {
      throw new RpcError('bad_request', 'Choose a saved PDF and an installed OCR language, such as eng.', 400);
    }
    for (const job of jobs.values()) {
      if (job.owner !== client.instance_id || job.request.request_id !== request.request_id) continue;
      if (job.request.record_id !== request.record_id || job.request.selection_revision !== request.selection_revision
        || job.request.language !== request.language) throw new RpcError('conflict', 'That OCR request was already used.', 409);
      return job.result;
    }
    const source = deps.source(request.record_id), binding = reader();
    if (!source || source.selection_revision !== request.selection_revision) throw new RpcError('resource_changed', CHANGED, 409);
    if (!binding) throw new RpcError('not_configured', 'Enable the local OCRmyPDF pack to make this file searchable.', 503);
    if (jobs.size >= MAX_JOBS) {
      const completed = [...jobs.values()].find(job => ['failed', 'saved'].includes(job.result.state));
      if (completed) retire(completed);
    }
    if (jobs.size >= MAX_JOBS) throw new RpcError('busy', 'Close another OCR preview or wait for it to finish, then try again.', 429);
    const jobId = randomUUID();
    const id = PREVIEW_CONVERSION_RECIPE_PREFIX + jobId;
    const job: Job = { owner: client.instance_id!, request, source, revision: source.versionRevision(), reader: binding,
      result: { job_id: jobId, record_id: request.record_id, state: 'running', message: 'Recognizing text in the PDF…' } };
    jobs.set(jobId, job);
    job.disposeInput = registerPreviewConversionInput(id, record => {
      if (record !== job.request.record_id || !current(job)) throw new Error(CHANGED);
      return FILE_PREVIEW_MAX_BYTES;
    }, hash => {
      if (hash !== job.source.content_hash) throw new Error(CHANGED);
      job.sourceVerified = true;
    }, (ref, runId) => {
      if (!job.sourceVerified || !current(job)) throw new Error(CHANGED);
      const { bytes, mime_type } = readConfinedTempBytes(ref, runId, FILE_PREVIEW_MAX_BYTES);
      if (mime_type !== 'application/pdf' || bytes.subarray(0, 5).toString('ascii') !== '%PDF-') throw new Error(FAILED);
      const hash = digest(bytes);
      if (hash === job.source.content_hash) throw new Error('OCR returned the original PDF.');
      job.artifact = { bytes, hash };
    });
    expire(job, RUN_TTL);
    void Promise.resolve().then(() => deps.execute({
      recipe: recipeFor(id, source.filename),
      config: { source: { backing: 'cas', record_id: request.record_id, content_sha256: source.content_hash }, language: request.language },
    }, client)).then(response => finish(job, response), () => settle(job, 'failed', current(job) ? FAILED : CHANGED));
    return job.result;
  };
  const call = async (request: FilePdfOcrRequest, client: WsClient): Promise<FilePdfOcrResult> => {
    if (!client.instance_id || client.client_kind !== 'webclient')
      throw new RpcError('unauthorized', 'A paired webclient is required to create searchable PDFs.', 401);
    if (request?.action === 'start') return start(request, client);
    if (!request || typeof request.job_id !== 'string' || !['status', 'preview', 'save', 'discard'].includes(request.action))
      throw new RpcError('bad_request', 'Choose a searchable PDF preview.', 400);
    const job = jobs.get(request.job_id);
    if (!job || job.owner !== client.instance_id)
      throw new RpcError('not_found', 'This OCR preview is no longer available. Open the PDF and try again.', 404);
    if (job.saving) return job.saving;
    if (request.action === 'discard') {
      retire(job);
      return { ...job.result, state: 'discarded', message: 'OCR preview closed.' };
    }
    if (job.result.state === 'saved') return job.result;
    if (job.result.state !== 'failed' && !current(job)) settle(job, 'failed', CHANGED);
    if (request.action === 'status' && job.result.state === 'awaiting_approval' && job.runId && deps.runStatus) {
      const status = await deps.runStatus(job.runId);
      if (job.result.state === 'awaiting_approval' && status) {
        if (status === 'succeeded') {
          job.terminalAt ??= now();
          if (now() - job.terminalAt > 3000) settle(job, 'failed', FAILED);
        } else if (!['pending', 'running', 'awaiting_peer', 'awaiting_approval'].includes(status)) settle(job, 'failed', FAILED);
      }
    }
    const artifact = job.result.state === 'ready' ? job.artifact : undefined;
    if (request.action === 'preview' && artifact) {
      return { ...job.result, preview: { bytes_b64: artifact.bytes.toString('base64'),
        size_bytes: artifact.bytes.length, content_hash: artifact.hash } };
    }
    if (request.action === 'save' && artifact) {
      if (request.content_hash !== artifact.hash) throw new RpcError('resource_changed', 'Preview this OCR result before saving it.', 409);
      job.saving = deps.save({ id: job.request.record_id, jobId: job.result.job_id, revision: job.revision,
        filename: job.source.filename, artifact }).then(saved => {
        settle(job, 'saved', 'Searchable PDF saved as a new version.');
        job.result.saved = saved;
        return job.result;
      }).finally(() => { job.saving = undefined; });
      return job.saving;
    }
    return job.result;
  };
  return { availability, call };
};
