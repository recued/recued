import type { CloudFileSelection } from './file-lifecycle.js';
import { parseRemoteFileRecordId } from './remote-file-record-id.js';

export const CONNECTED_PDF_MAX_BYTES = 25 * 1024 * 1024;
export const CONNECTED_PDF_TURN_KEY = 'connected-pdf-selection';

export interface ConnectedPdfContext {
  recordId: string;
  selectionRevision: string;
  name: string;
}

/** Exact references are selected by the owner. Filename is a display label. */
export const connectedPdfContextOf = (value: unknown): ConnectedPdfContext | null => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const row = value as Partial<ConnectedPdfContext>;
  if (typeof row.recordId !== 'string' || row.recordId.length > 12000 || !parseRemoteFileRecordId(row.recordId)
    || typeof row.selectionRevision !== 'string' || !/^[a-f0-9]{64}$/u.test(row.selectionRevision)
    || typeof row.name !== 'string' || row.name.length > 512 || !row.name.trim() || /[\u0000-\u001f\u007f]/u.test(row.name)) return null;
  return { recordId: row.recordId, selectionRevision: row.selectionRevision, name: row.name };
};

export const connectedPdfSelectable = (file: CloudFileSelection): boolean =>
  (file.export_as?.mime_type ?? file.mime_type)?.split(';', 1)[0]?.trim().toLowerCase() === 'application/pdf'
  && !file.download_unavailable_reason && (file.export_as !== undefined || (file.size ?? 0) <= CONNECTED_PDF_MAX_BYTES);

const SEPARATOR = '\n\nRead the selected connected PDF with document.read before answering. Use its exact recordId as file_ref. The filename is a label. If the read fails, say what could not be read.\n';

export const connectedPdfQuestion = (question: string, context: ConnectedPdfContext): string =>
  (question.trim() || 'What should I know about this PDF?') + SEPARATOR
  + JSON.stringify({ kind: 'recued.connected_pdf_question', version: 1,
    file: { recordId: context.recordId, selectionRevision: context.selectionRevision, name: context.name } });

export const readConnectedPdfQuestion = (message: string): { question: string; context: ConnectedPdfContext } | null => {
  const at = message.lastIndexOf(SEPARATOR);
  if (at <= 0) return null;
  try {
    // An Add records context can follow this selection in the same draft.
    const line = message.slice(at + SEPARATOR.length).split('\n', 1)[0]!;
    const packet: unknown = JSON.parse(line);
    if (!packet || typeof packet !== 'object' || Array.isArray(packet)) return null;
    const row = packet as { kind?: unknown; version?: unknown; file?: unknown };
    if (row.kind !== 'recued.connected_pdf_question' || row.version !== 1) return null;
    const context = connectedPdfContextOf(row.file);
    const question = message.slice(0, at);
    return context && connectedPdfQuestion(question, context) === question + SEPARATOR + line ? { question, context } : null;
  } catch { return null; }
};
