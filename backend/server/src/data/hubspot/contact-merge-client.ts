/** D-138 P5 — HubSpot contact-merge client.
 *
 *  Implements `VendorMergeClient` for `hubspot:contact`. Fires `POST
 *  /crm/v3/objects/contacts/merge` per the HubSpot Merge API docs:
 *
 *    request body : { primaryObjectId: <survivor>, objectIdToMerge: <loser> }
 *    on success   : 200 + merged record body (we keep the body for the
 *                   audit trail but don't act on it)
 *    on failure   : 4xx with categorized error code (`OBJECT_NOT_FOUND`,
 *                   `INVALID_INPUT`, …) — terminal failures shouldn't
 *                   retry; 5xx is retryable
 *
 *  Idempotency: we send the outbox row's key as `Idempotency-Key`.
 *  HubSpot's docs do not mention that header for merges (read
 *  2026-12-29), so nothing may rely on it.
 *
 *  Auth: same `oauth2_refresh` shape as the search helper — single-
 *  shot 401 refresh through the connection adapter's refresh hook.
 *  401 after refresh surfaces as a terminal failure (vendor auth
 *  expired; user needs to reconnect).
 *
 *  Spec: D-138 § A.7 + § Phase 5. */

import {
  HUBSPOT_API_BASE,
  resolveBearerAccessToken,
  type ConnectionAuth,
  type ConnectionRecord,
  type UpstreamMergeError,
  type UpstreamMergeFieldOutcome,
  type UpstreamMergeVendorPair,
} from '@recued/contracts';

import { defaultProviderApiFetch } from '../provider-api-fetch.js';
import type {
  VendorMergeClient,
  VendorMergePreview,
  VendorMergeResult,
} from '../vendor-merge.js';

// ────────────────────────────────────────────────────────────────
// Public types
// ────────────────────────────────────────────────────────────────

export interface HubSpotMergeDeps {
  fetcher?: typeof fetch;
  refreshAuth: (connection: ConnectionRecord) => Promise<ConnectionAuth>;
  now?: () => number;
}

/** Fields without a rule of their own at HubSpot: the survivor's value stays, and the loser's is taken only where the
 *  survivor has none (https://knowledge.hubspot.com/records/merge-records, read 2026-12-29). Which contact was changed
 *  last plays no part. Lifecycle stage, create date and a few others do have their own rule and are not shown. */
const FIELDS_TO_PREVIEW = ['email', 'firstname', 'lastname', 'phone', 'company'];

// ────────────────────────────────────────────────────────────────
// Client
// ────────────────────────────────────────────────────────────────

const HUBSPOT_CONTACT_MERGE_URL = `${HUBSPOT_API_BASE}/crm/v3/objects/contacts/merge`;

const HUBSPOT_VENDOR_SEMANTICS_SUMMARY =
  "HubSpot merges the loser into the survivor. It keeps the survivor's values, and takes the loser's only where the survivor has none. "
  + "The loser's email address stays as a second address. The activities, deals and other linked records of both end up on the merged contact. "
  + 'A few properties, such as the lifecycle stage, follow rules of their own. HubSpot cannot undo a merge.';

// Auth-type-agnostic (see `_hubspot-search.ts`): the connection layer's
// resolver yields the bearer token for both `oauth2_refresh` and a static
// `bearer` (HubSpot Service Key). Absent ⇒ null (this client's no-token path).
const readAccessToken = (auth: ConnectionAuth): string | null =>
  resolveBearerAccessToken(auth) ?? null;

const safeReadJson = async (response: Response): Promise<Record<string, unknown> | null> => {
  try {
    const text = await response.text();
    if (!text) return null;
    return JSON.parse(text) as Record<string, unknown>;
  } catch {
    return null;
  }
};

const safeReadText = async (response: Response): Promise<string> => {
  try {
    return await response.text();
  } catch {
    return '';
  }
};

const truncate = (text: string, max: number): string =>
  text.length <= max ? text : `${text.slice(0, max)}…`;

const fetchHubSpotContact = async (
  fetcher: typeof fetch,
  authRefreshed: { value: boolean },
  connection: ConnectionRecord,
  contactId: string,
  refreshAuth: HubSpotMergeDeps['refreshAuth'],
): Promise<{ ok: true; record: Record<string, unknown> } | { ok: false; error: UpstreamMergeError }> => {
  let auth = connection.auth;
  for (;;) {
    const accessToken = readAccessToken(auth);
    if (accessToken === null) {
      return {
        ok: false,
        error: {
          code: 'vendor_auth_expired',
          message: `HubSpot connection '${connection.name}' is missing a current access token`,
        },
      };
    }
    const url = `${HUBSPOT_API_BASE}/crm/v3/objects/contacts/${encodeURIComponent(contactId)}?properties=${FIELDS_TO_PREVIEW.join(',')}`;
    const response = await fetcher(url, {
      method: 'GET',
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (response.ok) {
      const body = (await safeReadJson(response)) ?? {};
      return { ok: true, record: body };
    }
    if (response.status === 401 && !authRefreshed.value) {
      authRefreshed.value = true;
      auth = await refreshAuth(connection);
      continue;
    }
    if (response.status === 404) {
      return {
        ok: false,
        error: {
          code: 'vendor_record_not_found',
          message: `HubSpot contact ${contactId} not found`,
          http_status: 404,
        },
      };
    }
    const body = await safeReadText(response);
    return {
      ok: false,
      error: {
        code: response.status === 401 ? 'vendor_auth_expired' : 'vendor_http_error',
        message: `HubSpot fetch failed: ${response.status}`,
        http_status: response.status,
        vendor_detail: truncate(body, 512),
      },
    };
  }
};

const propertiesOf = (record: Record<string, unknown>): Record<string, unknown> =>
  (record.properties as Record<string, unknown> | undefined) ?? {};

const isBlank = (value: unknown): boolean => value === undefined || value === null || value === '';

const projectFieldOutcomes = (
  survivor: Record<string, unknown>,
  loser: Record<string, unknown>,
): UpstreamMergeFieldOutcome[] => {
  const stays = propertiesOf(survivor);
  const goes = propertiesOf(loser);
  return FIELDS_TO_PREVIEW
    .filter((field) => !isBlank(stays[field]) || !isBlank(goes[field]))
    .map((field) => ({
      field,
      survivor_value: stays[field],
      loser_value: goes[field],
      ...(isBlank(stays[field])
        ? { winner: 'loser' as const, reason: 'The survivor has none, so HubSpot takes this one' }
        : { winner: 'survivor' as const, reason: "HubSpot keeps the survivor's value" }),
    }));
};

/** HubSpot sends it with every contact, asked for or not. */
const lastModifiedOf = (record: Record<string, unknown>): string | undefined => {
  const at = propertiesOf(record).lastmodifieddate;
  return typeof at === 'string' && at !== '' ? at : undefined;
};

export const createHubSpotContactMergeClient = (
  deps: HubSpotMergeDeps,
): VendorMergeClient => {
  const fetcher = deps.fetcher ?? defaultProviderApiFetch;
  const refreshAuth = deps.refreshAuth;

  return {
    object_type: 'hubspot:contact',
    describe: async (
      connection: ConnectionRecord,
      pair: UpstreamMergeVendorPair,
    ): Promise<VendorMergePreview> => {
      const authRefreshed = { value: false };
      const survivor = await fetchHubSpotContact(
        fetcher,
        authRefreshed,
        connection,
        pair.survivor_platform_id,
        refreshAuth,
      );
      const loser = await fetchHubSpotContact(
        fetcher,
        authRefreshed,
        connection,
        pair.loser_platform_id,
        refreshAuth,
      );

      // Best-effort preview — describe never fails the request; if the
      // fetch errored we surface an empty field-outcomes list + the
      // semantics summary so the modal still renders something useful.
      const field_outcomes =
        survivor.ok && loser.ok
          ? projectFieldOutcomes(survivor.record, loser.record)
          : [];
      const survivor_last_modified = survivor.ok ? lastModifiedOf(survivor.record) : undefined;
      const loser_last_modified = loser.ok ? lastModifiedOf(loser.record) : undefined;
      return {
        field_outcomes,
        vendor_semantics_summary: HUBSPOT_VENDOR_SEMANTICS_SUMMARY,
        dispatchable: true,
        ...(survivor_last_modified !== undefined ? { survivor_last_modified } : {}),
        ...(loser_last_modified !== undefined ? { loser_last_modified } : {}),
      };
    },

    merge: async (
      connection: ConnectionRecord,
      pair: UpstreamMergeVendorPair,
      idempotency_key: string,
    ): Promise<VendorMergeResult> => {
      let auth = connection.auth;
      let authRefreshed = false;
      for (;;) {
        const accessToken = readAccessToken(auth);
        if (accessToken === null) {
          return {
            ok: false,
            retryable: false,
            error: {
              code: 'vendor_auth_expired',
              message: `HubSpot connection '${connection.name}' is missing a current access token`,
            },
          };
        }
        const response = await fetcher(HUBSPOT_CONTACT_MERGE_URL, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': 'application/json',
            'Idempotency-Key': idempotency_key,
          },
          body: JSON.stringify({
            primaryObjectId: pair.survivor_platform_id,
            objectIdToMerge: pair.loser_platform_id,
          }),
        });

        if (response.ok) {
          const vendor_response = (await safeReadJson(response)) ?? {};
          return { ok: true, vendor_response };
        }

        if (response.status === 401 && !authRefreshed) {
          authRefreshed = true;
          auth = await refreshAuth(connection);
          continue;
        }

        const body = await safeReadText(response);
        // 4xx other than 429 — terminal (HubSpot's documented merge
        // endpoint failures: bad input, missing record, permission).
        // 5xx + 429 — retryable.
        const retryable =
          response.status >= 500 || response.status === 429 || response.status === 408;
        const code = response.status === 401
          ? 'vendor_auth_expired'
          : response.status === 404
            ? 'vendor_record_not_found'
            : response.status === 429
              ? 'vendor_rate_limited'
              : retryable
                ? 'vendor_http_5xx'
                : 'vendor_invalid_request';
        return {
          ok: false,
          retryable,
          error: {
            code,
            message: `HubSpot merge failed: ${response.status}`,
            http_status: response.status,
            vendor_detail: truncate(body, 512),
          },
        };
      }
    },
  };
};
