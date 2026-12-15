import type { IncomingMessage, ServerResponse } from 'node:http';
import type { StagedPlaintext } from '../../../collections/file/staged-plaintext.js';
import type { QuoteCompletionService } from '../../../quote-completion-service.js';
import { readLiveReceptionEndpoint } from '../endpoint-authority.js';
import { parseApprovalLinkConfig } from '../transformations/approval-link.js';
import { writeReceptionLinkUnavailableResponse } from './reception-link-response.js';
import { writeReceptionFileDownload } from './file-download.js';

export type QuoteCompletionLinkFiles = Pick<QuoteCompletionService, 'deliverablesForLink' | 'stageDeliverable'>;

export const createQuoteCompletionDownloadHandler = (deps: Parameters<typeof readLiveReceptionEndpoint>[3] & {
  getQuoteCompletionFiles?: () => QuoteCompletionLinkFiles;
  getPurchaseReviewFiles?: () => QuoteCompletionLinkFiles;
  isPaused: () => boolean;
}) => async (req: IncomingMessage, res: ServerResponse, endpoint: string, number: number) => {
  const find = () => {
    if (deps.isPaused()) return undefined;
    const row = readLiveReceptionEndpoint(req, endpoint, 'approval_link', deps);
    const config = row && parseApprovalLinkConfig(row.metadata);
    if (!config) return;
    const service = config.on_action.on_approve_action === 'purchase_request'
      ? deps.getPurchaseReviewFiles?.() : deps.getQuoteCompletionFiles?.();
    const file = service?.deliverablesForLink(config, endpoint).find(entry => entry.number === number)?.file;
    return file && service ? { file, service } : undefined;
  };
  let staged: StagedPlaintext | null = null;
  try {
    const match = find();
    if (!match) { writeReceptionLinkUnavailableResponse(res); return; }
    const { file, service } = match;
    staged = await service.stageDeliverable(file);
    const current = staged && find()?.file;
    // A request or a file can be withdrawn while the CAS reader is authenticating bytes.
    if (!staged || !current || current.file_id !== file.file_id || current.version_key !== file.version_key
      || current.content_hash !== file.content_hash) {
      if (!res.destroyed) writeReceptionLinkUnavailableResponse(res);
      return;
    }
    await writeReceptionFileDownload(res, staged, file.filename);
  } catch {
    if (res.headersSent) res.destroy();
    else if (!res.destroyed) {
      res.writeHead(503, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end('The download is temporarily unavailable. Try again later.');
    }
  } finally {
    await staged?.dispose();
  }
};
