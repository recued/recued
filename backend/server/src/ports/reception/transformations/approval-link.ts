/** D-149 P8 § A.4 + § A.5.5 — `approval_link_packet` transformation
 *  helpers (server-side, per-kind).
 *
 *  Source-query → raw-input adapter. The substrate owns the closed-list
 *  pick + the `context_raw → context_summary` redaction step
 *  (counterparty aliases + private notes stripped at the boundary —
 *  the public payload carries only `context_summary`).
 *
 *  P2 shipped the typed builder skeleton; P8 wires:
 *    - `parseApprovalLinkConfig` reads the registry row's `metadata_blob`
 *      into the canonical `ApprovalLinkConfig` shape (returns null on
 *      corrupt JSON / validation failure so the dispatcher can degrade
 *      to the placeholder page rather than crash).
 *    - `buildApprovalLinkSourceView` projects the config into the
 *      `ApprovalLinkSourceView` the packet builder consumes. The
 *      expiry_display is derived from the registry row's expires_at +
 *      now so the visitor sees an honest "expires in about X days". */

import {
  validateApprovalLinkConfig,
  APPROVAL_LINK_WRITE_ONLY_REFUSAL_CODE_SET,
  type ApprovalLinkActionKind,
  type ApprovalLinkConfig,
  type ApprovalLinkContextRaw,
  type ApprovalLinkOption,
  type ApprovalLinkPacketRawInput,
  type ApprovalLinkVisitorFieldConstraints,
} from '@recued/contracts';

export interface ApprovalLinkSourceView {
  readonly action_kind: ApprovalLinkActionKind;
  readonly prompt: string;
  readonly options?: ReadonlyArray<ApprovalLinkOption>;
  readonly expiry_display: string;
  readonly visitor_field_constraints: ApprovalLinkVisitorFieldConstraints;
  readonly context_raw: ApprovalLinkContextRaw;
}

/** Parse a registry-row's `metadata_blob` into a canonical
 *  `ApprovalLinkConfig`. Returns `null` on shape failure so the
 *  dispatcher can degrade to the placeholder rather than crash. */
export const parseApprovalLinkConfig = (
  raw: Readonly<Record<string, unknown>> | unknown,
): ApprovalLinkConfig | null => {
  // ⛔ This is the ONLY read caller of the shared validator, and it returns
  // `null` for any failure — so a refusal added to gate new WRITES would, from
  // here, refuse to read rows written before the refusal existed. Drop the
  // write-only policy codes; every SHAPE failure still nulls the parse.
  // See `APPROVAL_LINK_WRITE_ONLY_REFUSAL_CODES` for what this cost once.
  const failures = validateApprovalLinkConfig(raw)
    .filter((f) => !APPROVAL_LINK_WRITE_ONLY_REFUSAL_CODE_SET.has(f.code));
  if (failures.length > 0) return null;
  // Validator only confirms shape; the `as ApprovalLinkConfig` cast
  // is sound because validateApprovalLinkConfig gates every required
  // field + closed-list value.
  return raw as ApprovalLinkConfig;
};

/** Build the source-view feeding the packet raw input. The
 *  `expiry_display` is the only user-derived rendering string the
 *  substrate emits to the visitor (per § A.5.5 packet payload
 *  closed list line 183-190). */
export const buildApprovalLinkSourceView = (
  config: ApprovalLinkConfig,
  expires_at: number | null,
  now: number,
): ApprovalLinkSourceView => {
  const view: {
    action_kind: ApprovalLinkActionKind;
    prompt: string;
    options?: ReadonlyArray<ApprovalLinkOption>;
    expiry_display: string;
    visitor_field_constraints: ApprovalLinkVisitorFieldConstraints;
    context_raw: ApprovalLinkContextRaw;
  } = {
    action_kind: config.action_kind,
    prompt: config.prompt,
    expiry_display: formatExpiryDisplay(expires_at, now),
    visitor_field_constraints: config.visitor_field_constraints,
    // The raw context flows through to the packet builder; the
    // substrate redacts at the build boundary (counterparty_aliases +
    // private_notes are dropped — see redacted-packets.ts).
    context_raw: config.context_raw,
  };
  if (config.options !== undefined) {
    view.options = config.options;
  }
  return view;
};

/** Adapter — produces the raw input the substrate transform consumes.
 *  The substrate strips `counterparty_aliases` + `private_notes` at
 *  the boundary (`context_raw.summary` is the only field that
 *  reaches the visitor payload). */
export const buildApprovalLinkPacketRawInput = (
  source: ApprovalLinkSourceView,
): ApprovalLinkPacketRawInput => {
  const raw: {
    action_kind: ApprovalLinkActionKind;
    prompt: string;
    options?: ReadonlyArray<ApprovalLinkOption>;
    expiry_display: string;
    visitor_field_constraints: ApprovalLinkVisitorFieldConstraints;
    context_raw: ApprovalLinkContextRaw;
  } = {
    action_kind: source.action_kind,
    prompt: source.prompt,
    expiry_display: source.expiry_display,
    visitor_field_constraints: source.visitor_field_constraints,
    context_raw: source.context_raw,
  };
  if (source.options !== undefined) raw.options = source.options;
  return raw;
};

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

/** How long the link still works, as its visitor reads it. Coarse on purpose: the precise moment stays
 *  server-internal. Rounded to the nearest day, and to the hour in the last two days, as the owner's own
 *  view of the same link says it (`customer-request-expiry.ts`): rounding down told the visitor of a
 *  7-day link "6 days" in the minute it was made. */
const formatExpiryDisplay = (expires_at: number | null, now: number): string => {
  if (expires_at === null) return 'This link does not expire.';
  const remaining = expires_at - now;
  if (remaining <= 0) return 'This link has expired.';
  if (remaining < HOUR_MS) return 'This link expires within the hour.';
  if (remaining >= 2 * DAY_MS) return `This link expires in about ${Math.round(remaining / DAY_MS)} days.`;
  const hours = Math.round(remaining / HOUR_MS);
  return `This link expires in about ${hours === 1 ? 'an hour' : `${hours} hours`}.`;
};
