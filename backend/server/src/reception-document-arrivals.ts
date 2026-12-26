/** D-149 § A.5.4 — telling the owner that documents they asked a client for have arrived, and (2026-12-25) a new version of
 *  a file of theirs that they asked somebody for: that one waited in the dialog it was asked for from, and nobody said so.
 *
 *  A file sent through a shared checklist, a monthly list or the link for one document goes
 *  straight to its line on the checklist: no Inbox row, no ask, no run. Until this (2026-12-24)
 *  the owner found it only by opening the request again.
 *
 *  ⚠ ONE NOTICE FOR ALL OF IT, NEVER ONE PER FILE. A client sends five files one after the other,
 *  so a request is told of when nobody has sent it anything for a few minutes, and what arrived in
 *  quiet hours is told together when they end. A document is told of once (`takeArrivals`).
 *
 *  ⛔ IT CARRIES NOTHING THE VISITOR TYPED: no file name, no name or note of theirs. A history row
 *  is readable by the owner's AI, and a push leaves the server. The client's name and the
 *  documents' are the owner's own words, from the request; a new version's is their own file's. */

import { DOCUMENT_INTAKE_ITEM, DOCUMENT_INTAKE_OWNER } from '@recued/contracts';
import type { NotificationBlock, NotificationMessage } from '@recued/notification';
import type { AuditLogStore } from '@recued/storage';

import { andList } from './goals/goal-automation-words.js';

/** What one client handed in that the owner has not been told of. */
export interface DocumentArrivals {
  readonly client_name: string;
  readonly documents: { readonly id: string; readonly label: string; readonly endpoint_id: string }[];
}

/** A new version somebody sent of a file in the owner's library: named as the owner's own copy is. */
export interface FileVersionArrival {
  readonly record_id: string;
  readonly filename: string;
  readonly endpoint_id: string;
}

/** How long a request stays without a new file before the owner is told. */
export const DOCUMENT_ARRIVAL_SETTLE_MS = 10 * 60 * 1000;
/** The most documents, or clients, a notice names. */
const NAMED_MAX = 4;

/** A name as a notice can carry it: one line, bounded. */
const name = (text: string): string => text.replace(/\s+/g, ' ').trim().slice(0, 80);
/** "Passport and Lease"; "Passport, Lease, Payslip and 3 more". */
export const named = (texts: readonly string[], most = NAMED_MAX): string => andList(texts.length <= most ? texts.map(name)
  : [...texts.slice(0, most - 1).map(name), `${texts.length - most + 1} more`]);

/** The owner's notice, and the app address it opens: the first document it names, whose page has the
 *  button to look at it. The page of a whole request leads to none of them. */
export const documentArrivalMessage = (
  arrivals: readonly DocumentArrivals[],
  publicBaseUrl?: string | null,
): { readonly message: NotificationMessage; readonly hash: string } => {
  const [first] = arrivals as [DocumentArrivals, ...DocumentArrivals[]];
  const labels = (of: DocumentArrivals): string => named(of.documents.map(({ label }) => label));
  const single = arrivals.length === 1 && first.documents.length === 1;
  const others = arrivals.length - NAMED_MAX;
  const title = single ? `A document from ${name(first.client_name)}`
    : `Documents from ${arrivals.length === 1 ? name(first.client_name) : `${arrivals.length} clients`}`;
  const what = arrivals.length === 1 ? `Arrived: ${labels(first)}.`
    : [...arrivals.slice(0, NAMED_MAX).map(of => `${name(of.client_name)}: ${labels(of)}.`),
      ...(others > 0 ? [`And ${others} more ${others === 1 ? 'client' : 'clients'}.`] : [])].join(' ');
  const hash = `#data/records/${DOCUMENT_INTAKE_OWNER.publisher}/${DOCUMENT_INTAKE_OWNER.pack_slug}/${DOCUMENT_INTAKE_ITEM}/${encodeURIComponent(first.documents[0]!.id)}`;
  const base = publicBaseUrl?.replace(/\/+$/, '');
  return {
    hash,
    message: {
      title,
      text: `${what} Open ${single ? 'it' : 'each'} in Data → Pack records → Client Document Intake to look at it and mark it received.`,
      ...(base ? { link_url: `${base}/${hash}` } : {}),
    },
  };
};

/** The notice about new versions, and the page it opens: the first one's file, with the version to look at. */
export const versionArrivalMessage = (
  arrivals: readonly FileVersionArrival[],
  publicBaseUrl?: string | null,
): { readonly message: NotificationMessage; readonly hash: string } => {
  const [first] = arrivals as [FileVersionArrival, ...FileVersionArrival[]];
  const single = arrivals.length === 1;
  const hash = `#data/files/record/received/${encodeURIComponent(first.record_id)}/new-version`;
  const base = publicBaseUrl?.replace(/\/+$/, '');
  return {
    hash,
    message: {
      title: single ? `A new version of ${name(first.filename)}` : `New versions of ${arrivals.length} files`,
      text: `Arrived: ${named(arrivals.map(({ filename }) => filename))}. Open ${single ? 'the file' : 'each file'} in Data → Files and choose Manage file to look at the new version and add it.`,
      ...(base ? { link_url: `${base}/${hash}` } : {}),
    },
  };
};

export interface DocumentArrivalNoticeDeps {
  /** `ReceptionDocumentUploads.takeArrivals`. */
  readonly takeArrivals?: (settledBefore: number) => readonly DocumentArrivals[];
  /** `FileVersionRequests.takeArrivals`. */
  readonly takeVersions?: (settledBefore: number) => readonly FileVersionArrival[];
  readonly auditLog: Pick<AuditLogStore, 'logActivity'>;
  readonly notifier: Pick<NotificationBlock, 'notify'>;
  readonly isQuiet: (now: number) => boolean;
  readonly now: () => number;
  /** Read per notice: the server's public address can appear or change while it runs. */
  readonly getPublicBaseUrl?: () => string | null;
}

/** One look: tells the owner what has arrived since the last notice, or nothing. In quiet hours it
 *  leaves everything for the first look after them. */
export const createDocumentArrivalNotice = (deps: DocumentArrivalNoticeDeps) => async (): Promise<void> => {
  const at = deps.now();
  if (deps.isQuiet(at)) return;
  let base: string | null = null;
  try { base = deps.getPublicBaseUrl?.() ?? null; } catch { /* the notice goes out without its link */ }
  const tell = async (endpoint_id: string, { message, hash }: ReturnType<typeof documentArrivalMessage>): Promise<void> => {
    const persisted_activity_id = `document-arrival:${endpoint_id}`;
    try {
      await deps.auditLog.logActivity({
        activity_id: persisted_activity_id, timestamp: at, action: 'notification_fired', target: '',
        detail: JSON.stringify({ ...message, link_url: message.link_url ?? hash }),
      });
    } catch { /* The push below still reaches the owner. */ }
    try {
      await deps.notifier.notify(message, undefined, { persisted_activity_id, ui_link_url: hash });
    } catch { /* Best-effort, like every owner notice; the history row above holds it. */ }
  };
  const settled = at - DOCUMENT_ARRIVAL_SETTLE_MS;
  const documents = deps.takeArrivals?.(settled) ?? [];
  if (documents.length > 0) await tell(documents[0]!.documents[0]!.endpoint_id, documentArrivalMessage(documents, base));
  const versions = deps.takeVersions?.(settled) ?? [];
  if (versions.length > 0) await tell(versions[0]!.endpoint_id, versionArrivalMessage(versions, base));
};
