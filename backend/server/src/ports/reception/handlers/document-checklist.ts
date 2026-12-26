import type { IncomingMessage, ServerResponse } from 'node:http';
import { DOCUMENT_CHECKLIST_ITEM_MAX, DROP_LINK_ALLOWED_MIME_TYPES, DROP_LINK_SIZE_CAP_DEFAULT_BYTES,
  isDocumentChecklistEndpoint, RecordsContractError, RpcError } from '@recued/contracts';
import type { ReceptionDocumentUploads } from '../../../reception-document-uploads.js';
import type { ReceptionEndpointContext } from '../redacted-packet.js';
import { readLiveReceptionEndpoint } from '../endpoint-authority.js';
import { createDropLinkUploadHandler, extractMultipartBoundary, writeDropHtmlResponse, type DropLinkNonceStore } from './drop-link.js';
import { renderDocumentChecklistHtml, renderDropLinkErrorHtml } from './drop-link-render.js';
import { verifyReceptionSameOrigin } from './same-origin.js';

export const checklistHref = (id: string, bearer: string): string =>
  `/reception/drop/${encodeURIComponent(id)}/checklist?${new URLSearchParams({ t: bearer })}`;

const nonceScope = (id: string, ordinal: number, generation: string) =>
  `${id}:checklist:${ordinal}:${generation}`;
const statusText = { needed: 'Needed', under_review: 'Under review', received: 'Received', unavailable: 'Unavailable' } as const;

export const serveDocumentChecklist = async (input: {
  req: IncomingMessage;
  res: ServerResponse;
  endpoint: ReceptionEndpointContext & { endpoint_id: string };
  bearer: string;
  url: URL;
  upload: ReturnType<typeof createDropLinkUploadHandler>;
  uploads: Pick<ReceptionDocumentUploads, 'readGuestChecklist' | 'startChecklistUpload' | 'canReceive'>;
  authority: Parameters<typeof readLiveReceptionEndpoint>[3];
  nonces: DropLinkNonceStore;
  trustProxy: boolean;
  uploadStarted: (endpointId: string) => void;
}): Promise<void> => {
  const { req, res, endpoint, bearer, url, uploads, authority, nonces } = input;
  const id = endpoint.endpoint_id;
  const back = checklistHref(id, bearer);
  const error = (status: number, message: string, canReturn = false) => writeDropHtmlResponse(res,
    renderDropLinkErrorHtml({ display_name: 'Document checklist', message, ...(canReturn ? { return_href: back } : {}) }), status);
  const liveParent = () => {
    const parent = readLiveReceptionEndpoint(req, id, 'drop_link', authority);
    return isDocumentChecklistEndpoint(parent) ? parent : null;
  };
  const parent = liveParent();
  if (!parent) {
    error(410, 'This shared checklist is no longer available.');
    return;
  }
  if (req.method === 'GET') {
    try {
      const items = uploads.readGuestChecklist(id).map(item => {
        const base = { label: item.label, status: statusText[item.state] };
        if (!item.generation) return base;
        const action = `${back}&${new URLSearchParams({ item: String(item.ordinal), v: item.generation })}`;
        return { ...base, upload: { action, nonce: nonces.issue(nonceScope(id, item.ordinal, item.generation), authority.now()) } };
      });
      writeDropHtmlResponse(res, renderDocumentChecklistHtml({
        items, size_cap_bytes: DROP_LINK_SIZE_CAP_DEFAULT_BYTES, allowed_mime_types: DROP_LINK_ALLOWED_MIME_TYPES,
        display_name: typeof parent.metadata?.display_name === 'string' ? parent.metadata.display_name : undefined,
        sender_name: typeof parent.metadata?.sender_name === 'string' ? parent.metadata.sender_name : undefined,
      }));
    } catch (cause) {
      if (!(cause instanceof RpcError || cause instanceof RecordsContractError)) throw cause;
      error(410, 'This shared checklist is no longer available.');
    }
    return;
  }
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'GET, POST');
    error(405, 'Method not allowed.');
    return;
  }
  if (!verifyReceptionSameOrigin(req, input.trustProxy)) {
    error(403, 'Submit the file from the checklist page.');
    return;
  }
  const ordinal = url.searchParams.get('item');
  const generation = url.searchParams.get('v');
  if (ordinal === null || !/^(0|[1-9][0-9]?)$/u.test(ordinal) || Number(ordinal) >= DOCUMENT_CHECKLIST_ITEM_MAX
    || !generation || !/^[a-zA-Z0-9_-]{1,100}$/u.test(generation) || !extractMultipartBoundary(req.headers['content-type'])) {
    error(400, 'Choose a file from the checklist.', true);
    return;
  }
  let childId: string;
  try {
    childId = uploads.startChecklistUpload(id, Number(ordinal), generation, authority.getPepper());
  } catch (cause) {
    if (!(cause instanceof RpcError || cause instanceof RecordsContractError)) throw cause;
    if (cause instanceof RpcError && cause.code === 'document_request_changed') {
      error(409, 'This item changed. Return to the checklist to try again.', true);
    } else error(410, 'This shared checklist is no longer available.');
    return;
  }
  input.uploadStarted(childId);
  await input.upload(req, res, { ...endpoint, endpoint_id: childId }, {
    nonceScope: nonceScope(id, Number(ordinal), generation),
    returnHref: back,
    readLiveEndpoint: () => {
      if (!liveParent() || !uploads.canReceive(childId, id)) return null;
      const child = authority.getStore().findById(childId);
      return child?.enabled && child.revoked_at === null && child.expires_at !== null && child.expires_at > authority.now() ? child : null;
    },
  });
};
