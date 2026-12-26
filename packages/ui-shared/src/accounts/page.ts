/** Connections ▸ foundational account lanes (Mail · Calendar · Files).
 *
 *  The FOUNDATIONAL half of the restructured Connections surface
 *  (treemap §6, review-log R13–R16). Unlike the generic `connection.*`
 *  REACH lane (api / mcp / notification — `connections/page.ts`), these
 *  lanes bind first-class warehouse collections through the coded
 *  `collection.{mail,calendar,file}.*` adapters: mail / calendar / file
 *  → `data.mail` / `data.calendar` / `data.file`.
 *
 *  This module is PURE: the lane/provider schemas, the form validator,
 *  the value→rpc projection, and a string renderer. The webclient mount
 *  (`apps/webclient/src/connections/accounts-lane-panel.ts`) owns the
 *  state machine, the rpc callers, and the dispatchers — mirroring the
 *  `connections/page.ts` (renderer) ↔ `connections-enroll-panel.ts`
 *  (mount) split.
 *
 *  ── Slice 1 scope (non-OAuth enrollment) ───────────────────────────
 *  Mail  → IMAP / SMTP (`collection.mail.enrollImap`)
 *  Files → Local folder `fs` (`collection.file.enroll`); a bucket is
 *          connected from Data → Files (the S3 provider left 2026-10-10)
 *  Calendar carries NO enrollable provider in the UI yet. Its non-OAuth
 *  path (CalDAV) is now wire-drivable after the 2a backend fix —
 *  `enrollBasic` takes `password` + `calendar_home_url` directly and
 *  stores the password server-side under `caldav.<slug>.password` (the
 *  `vault_key` indirection is gone). Wiring the CalDAV form + the
 *  Google / Microsoft OAuth providers into this lane is the remaining
 *  Slice-2 work; until then the lane renders an honest `pending` note
 *  rather than a broken form.
 *  (`ext-downloads` is the Bridge download-stream receiver, not a
 *  user-typed enroll target, so it is deliberately absent.) */

import {
  savedOAuthAppsForIssuer,
  oauthAppStatusForSelection,
  buildOpenerRelayRedirectUri,
  isLoopbackOrigin,
  isProDdnsHost,
  OAUTH_CLOUD_CALLBACK_ORIGIN,
  oauthAppIssuerForProvider,
  selfServesOAuthCallback,
  type CollectionAuthState,
  type CalendarFeedPreview,
  type MailFirstRead,
  type MailHistory,
  type MailHistoryStart,
  type MailSyncStatus,
  type MailboxSyncWatch,
  type MailCheckerPin,
  type OAuthAppConfigSnapshot,
  type OAuthAppIssuer,
  type CloudFileSource,
  FILE_VENDOR_DECLARATIONS,
  CONNECTION_NAME_REGEX,
} from '@recued/contracts';
import { e } from '../template.js';
import { AUTHENTICATION_MANAGEMENT_STYLES, renderAuthenticationManagement, type AuthenticationManagementAction } from '../connections/manage-authentication.js';
import { button } from '../primitives/button.js';
import { textInput, select as selectField, formRow } from '../primitives/field.js';
import { inlineError, inlineHint, inlineMessage } from '../primitives/message.js';
import { formatClientDateTime } from '../date-time.js';

// ════════════════════════════════════════════════════════════════
// Schema model
// ════════════════════════════════════════════════════════════════

/** The three foundational lanes. `'others'` (generic REACH) is NOT one
 *  of these — it is the separate `connection.*` substrate the route
 *  hosts beside this panel. */
export type AccountLaneId = 'mail' | 'calendar' | 'file';

/** Closed field-type set the renderer understands. `boolean` renders as
 *  a Yes / No `<select>` (one `.value` read path for the delegator);
 *  `string-list` is a comma-separated text input the projection splits. */
export type AccountFieldType =
  | 'identifier'
  | 'text'
  | 'secret'
  | 'url'
  | 'number'
  | 'boolean'
  | 'string-list'
  /** D-413 slice 3 — one of a few options (`AccountField.choices`), as a `<select>`. */
  | 'choice';

/** Form values keyed by their flat field key — all strings, coerced at
 *  projection time (mirrors `ConnectionFormValues`). */
export type AccountFormValues = Record<string, string>;

export interface AccountField {
  key: string;
  label: string;
  type: AccountFieldType;
  help?: string;
  placeholder?: string;
  /** Empty allowed without blocking submit. */
  optional?: boolean;
  /** Seed value (string form) used when the form value is absent. */
  default?: string;
  /** D-413 slice 3 — a `choice` field's options, built when the form renders (a label may show a date). */
  choices?: (now: number) => ReadonlyArray<{ value: string; label: string }>;
}

/** How the mount routes this provider's projected payload to an rpc.
 *  `*-oauth` providers don't field-submit — they drive a consent popup
 *  (`accounts-oauth-connect`); `*-caldav` is a field-form (basic auth). */
export type AccountEnrollTransport =
  | 'mail-imap'
  | 'mail-smtp'
  | 'file-enroll'
  | 'mail-oauth'
  | 'calendar-oauth'
  | 'calendar-caldav'
  | 'calendar-feed';

/** True for providers that authenticate via the OAuth consent popup
 *  rather than a field-form submit. */
export const isOAuthAccountTransport = (
  transport: AccountEnrollTransport,
): boolean => transport === 'mail-oauth' || transport === 'calendar-oauth';

export interface AccountProvider {
  /** Stable id, unique within the lane (`'imap'` / `'fs'` / `'s3'`). */
  id: string;
  label: string;
  description: string;
  transport: AccountEnrollTransport;
  fields: readonly AccountField[];
  /** Pure value→rpc-args projection. The mount casts to the transport's
   *  caller arg type. */
  project: (values: AccountFormValues) => Record<string, unknown>;
  /** Optional cross-field rule run after the per-field checks — returns
   *  the first error or null. Used where one field's requiredness depends
   *  on another (IMAP: any SMTP sibling implies SMTP Host). */
  crossFieldValidate?: (values: AccountFormValues) => string | null;
}

export interface AccountLane {
  id: AccountLaneId;
  label: string;
  /** Visible section title when this lane already has connected accounts. */
  listTitle: string;
  blurb: string;
  /** Outcome-led first-run copy and action. Kept on the lane so the empty
   *  state stays truthful as provider support changes. */
  emptyTitle: string;
  emptyDescription: string;
  addLabel: string;
  providers: readonly AccountProvider[];
  /** Optional informational note beneath the lane heading. Plain text,
   *  escaped by the renderer. */
  pending?: string;
}

// ════════════════════════════════════════════════════════════════
// Validation helpers
// ════════════════════════════════════════════════════════════════

/** Server slug grammar shared by `collection.{mail,calendar,file}` —
 *  `requireSlug` in each enroll handler. Lowercase, digit, `-`, `_`;
 *  starts `[a-z0-9]`; length 1–64. */
export const ACCOUNT_SLUG_REGEX = /^[a-z0-9][a-z0-9_-]{0,63}$/;

const isBlank = (v: string | undefined): boolean =>
  v === undefined || v.trim().length === 0;

/** Split a `string-list` field value (comma or newline separated) into
 *  trimmed, non-empty entries. */
export const splitAccountList = (raw: string | undefined): string[] =>
  (raw ?? '')
    .split(/[\n,]/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);

/** Validate a provider form. Returns the first error message, or null
 *  when the form may submit. Cheap client-side mirror of the server
 *  rules (slug grammar, port range, folders ≥ 1, required non-empties);
 *  the enroll rpc remains authoritative. */
export const validateAccountForm = (
  provider: AccountProvider,
  values: AccountFormValues,
): string | null => {
  for (const field of provider.fields) {
    const raw = values[field.key];
    if (isBlank(raw)) {
      if (field.optional) continue;
      return `${field.label} is required.`;
    }
    const value = (raw ?? '').trim();
    if (field.type === 'identifier' && !ACCOUNT_SLUG_REGEX.test(value)) {
      return `${field.label} has to be lower-case letters, numbers, hyphens or underscores, up to 64.`;
    }
    if (field.type === 'number') {
      const n = Number(value);
      if (!Number.isInteger(n)) {
        return `${field.label} must be a whole number.`;
      }
      if (field.key === 'port' || field.key === 'smtp_port') {
        if (n < 1 || n > 65535) {
          return `${field.label} must be between 1 and 65535.`;
        }
      }
    }
    if (field.type === 'choice' && !(field.choices?.(Date.now()) ?? []).some((choice) => choice.value === value)) {
      return `${field.label} must be one of its choices.`;
    }
    if (field.type === 'string-list' && splitAccountList(value).length === 0) {
      return `${field.label} needs at least one entry.`;
    }
  }
  return provider.crossFieldValidate?.(values) ?? null;
};

// ════════════════════════════════════════════════════════════════
// Lane + provider definitions (Slice 1)
// ════════════════════════════════════════════════════════════════

const HISTORY_DAY_MS = 86_400_000;
/** D-413 slice 3 (ruling 4) — the years setup offers; a year is 365 days. */
export const MAIL_HISTORY_YEARS = [1, 3, 5, 10] as const;

/** D-413 slice 3 — where a mailbox's history starts, from the setup's choice: `'all'`, or that many days back from
 *  `now` (a year when the choice is missing). Sent as a date, which the mailbox keeps. */
export const mailHistoryFromChoice = (choice: string | undefined, now: number): MailHistoryStart => {
  if (choice === 'all') return 'all';
  const days = Number(choice);
  return now - (Number.isInteger(days) && days > 0 ? days : 365) * HISTORY_DAY_MS;
};

/** D-413 slice 3 — the setup's choices, each with the month it reaches back to ("1 year, from Dec 2025"): a phone's
 *  select shows about 24 characters, and a whole date was cut in its year. */
const mailHistoryChoices = (now: number): ReadonlyArray<{ value: string; label: string }> => [
  ...MAIL_HISTORY_YEARS.map((years) => {
    const from = new Date(now - years * 365 * HISTORY_DAY_MS).toLocaleDateString('en-GB', { month: 'short', year: 'numeric' });
    return { value: String(years * 365), label: `${years} year${years === 1 ? '' : 's'}, from ${from}` };
  }),
  { value: 'all', label: 'All mail' },
];

/** D-413 slice 3 — where a mailbox's mail starts, as its page says it. */
export const mailHistoryLabel = (history: MailHistory): string => history.from === null
  ? 'All mail'
  : `From ${new Date(history.from).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })}`
    + (history.purged ? ', where Storage purged older copies' : '');

/** D-413 slice 3 — the year settings that reach further back than where a mailbox's mail starts now (ruling 4: the
 *  same setting as at setup). None once it reads all its mail. */
export const olderMailHistoryChoices = (history: MailHistory, now: number): ReadonlyArray<{ value: string; label: string }> => {
  const from = history.from;
  if (from === null) return [];
  return mailHistoryChoices(now).filter((choice) => {
    const start = mailHistoryFromChoice(choice.value, now);
    return start === 'all' || start < from;
  });
};

const MAIL_HISTORY_FIELD: AccountField = {
  // Blank is a year, as the server takes a missing start (ruling 4).
  key: 'history', label: 'Mail history', type: 'choice', default: '365', optional: true, choices: mailHistoryChoices,
  help: 'How far back Recued reads this mailbox. The newest mail comes in first; once it starts, the mailbox shows how many emails and about how long. You can bring in older mail later, from the mailbox\'s page. Recued keeps each copy until you purge it, in Storage.',
};

const SMTP_PROVIDER: AccountProvider = {
  id: 'smtp', label: 'SMTP only', transport: 'mail-smtp',
  description: 'Send mail through Mailgun, Amazon SES or another SMTP service. Sent copies stay in Recued. This account cannot receive mail or serve approval email or email chat.',
  fields: [
    { key: 'name', label: 'Name', type: 'identifier', placeholder: 'transactional' },
    { key: 'host', label: 'SMTP Host', type: 'text', placeholder: 'smtp.mailgun.org' },
    { key: 'port', label: 'SMTP Port', type: 'number', default: '587' },
    { key: 'secure', label: 'TLS from connection start', type: 'boolean', default: 'false',
      help: 'No for port 587 (STARTTLS is required). Yes for port 465 (TLS immediately).' },
    { key: 'username', label: 'SMTP Username', type: 'text', help: 'Use the SMTP login supplied by your provider. It may differ from your From address.' },
    { key: 'password', label: 'SMTP Password', type: 'secret', help: 'Use your SMTP password. For Amazon SES, use credentials for the endpoint’s region.' },
    { key: 'from', label: 'From Address', type: 'text', placeholder: 'hello@example.com', help: 'An address your provider permits you to send from.' },
    { key: 'reply_to', label: 'Reply-To Address', type: 'text', optional: true, help: 'An inbox for replies. Connecting SMTP does not let Recued read it.' },
  ],
  crossFieldValidate: values => {
    for (const key of ['from', 'reply_to']) {
      const value = values[key]?.trim();
      if (value && !/^[^\s<>@,;]+@[^\s<>@,;]+$/.test(value)) return `${key === 'from' ? 'From' : 'Reply-To'} must be one email address.`;
    }
    return null;
  },
  project: values => ({ name: values.name?.trim(), host: values.host?.trim(), port: Number(values.port),
    secure: values.secure === 'true', username: values.username?.trim(), password: values.password,
    from: values.from?.trim(), ...(values.reply_to?.trim() ? { reply_to: values.reply_to.trim() } : {}) }),
};

const IMAP_PROVIDER: AccountProvider = {
  id: 'imap',
  label: 'IMAP / SMTP',
  description:
    'Any mailbox that works over IMAP, signed in with a username and password. Add SMTP if you want to send as well.',
  transport: 'mail-imap',
  fields: [
    {
      key: 'name',
      label: 'Name',
      type: 'identifier',
      placeholder: 'fastmail',
      help: 'A short lower-case name for this account. Recipes use it.',
    },
    MAIL_HISTORY_FIELD,
    { key: 'host', label: 'IMAP Host', type: 'text', placeholder: 'imap.fastmail.com' },
    { key: 'port', label: 'IMAP Port', type: 'number', default: '993', placeholder: '993' },
    {
      key: 'secure',
      label: 'Use TLS',
      type: 'boolean',
      default: 'true',
      help: 'On for port 993. Off for port 143.',
    },
    { key: 'username', label: 'Username', type: 'text', placeholder: 'you@fastmail.com' },
    {
      key: 'password',
      label: 'Password',
      type: 'secret',
      help: 'Use an app password if your provider requires one. Gmail does: make one at myaccount.google.com/apppasswords after turning on 2-Step Verification (host imap.gmail.com).',
    },
    {
      key: 'folders',
      label: 'Folders',
      type: 'string-list',
      default: 'INBOX',
      help: 'Which folders to bring in, separated by commas.',
    },
    {
      key: 'sent_mail',
      label: 'Sent mail',
      type: 'boolean',
      default: 'true',
      help: 'Also brings in the folder your mail server marks as Sent, whatever its name. Without it, Recued can’t follow up on an email you sent.',
    },
    {
      key: 'smtp_host',
      label: 'SMTP Host',
      type: 'text',
      optional: true,
      placeholder: 'smtp.fastmail.com',
      help: 'Fill in the SMTP boxes if you want this account to send mail too.',
    },
    { key: 'smtp_port', label: 'SMTP Port', type: 'number', optional: true, placeholder: '465' },
    { key: 'smtp_secure', label: 'SMTP TLS', type: 'boolean', optional: true, default: 'true' },
    { key: 'smtp_username', label: 'SMTP Username', type: 'text', optional: true, help: 'Defaults to the IMAP username if blank.' },
    { key: 'smtp_password', label: 'SMTP Password', type: 'secret', optional: true },
    { key: 'smtp_from', label: 'From Address', type: 'text', optional: true, placeholder: 'you@fastmail.com' },
  ],
  // SMTP is opt-in (it's what makes the account send-capable), but a sibling
  // SMTP field with no host would be silently dropped by the projection — so
  // require the host the moment any SMTP field is filled. `smtp_secure` is a
  // seeded Yes/No toggle (never blank), so it doesn't count as "filled".
  crossFieldValidate: (v) => {
    const siblings = ['smtp_port', 'smtp_username', 'smtp_password', 'smtp_from'];
    const anyFilled = siblings.some((k) => !isBlank(v[k]));
    if (anyFilled && isBlank(v['smtp_host'])) {
      return 'If you fill in any SMTP box, you need the SMTP host too.';
    }
    return null;
  },
  project: (v) => {
    const out: Record<string, unknown> = {
      name: (v['name'] ?? '').trim(),
      host: (v['host'] ?? '').trim(),
      port: Number((v['port'] ?? '').trim()),
      secure: (v['secure'] ?? 'true') === 'true',
      username: (v['username'] ?? '').trim(),
      password: v['password'] ?? '',
      folders: splitAccountList(v['folders']),
      sent_mail: (v['sent_mail'] ?? 'true') === 'true',
      history_from: mailHistoryFromChoice(v.history, Date.now()),
    };
    const smtpHost = (v['smtp_host'] ?? '').trim();
    if (smtpHost.length > 0) {
      const smtp: Record<string, unknown> = { host: smtpHost };
      const smtpPort = (v['smtp_port'] ?? '').trim();
      if (smtpPort.length > 0) smtp['port'] = Number(smtpPort);
      if (!isBlank(v['smtp_secure'])) smtp['secure'] = v['smtp_secure'] === 'true';
      const smtpUser = (v['smtp_username'] ?? '').trim();
      if (smtpUser.length > 0) smtp['username'] = smtpUser;
      if (!isBlank(v['smtp_password'])) smtp['password'] = v['smtp_password'];
      const smtpFrom = (v['smtp_from'] ?? '').trim();
      if (smtpFrom.length > 0) smtp['from'] = smtpFrom;
      out['smtp'] = smtp;
    }
    return out;
  },
};

/** The Microsoft-only "connect calendar too" opt-in.
 *
 *  Offered here and NOT on Gmail because Microsoft is the one issuer where mail
 *  and calendar genuinely share a grant: both adapters are named `graph`, so one
 *  consent's tokens live at the one prefix both lanes read. Google's `gmail` and
 *  `gcal` prefixes differ, so the same box there would need a second consent or a
 *  token fan-out — a separate change, deliberately not faked with a checkbox
 *  that behaves differently per provider.
 *
 *  ⚠ Unchecked by default, and the help text NAMES the write authority. Mail is
 *  read-only by default with send as its own opt-in; `Calendars.ReadWrite` is a
 *  strictly larger ask, so it must be a decision the owner makes rather than a
 *  default they discover on the consent screen. */
const CALENDAR_TOO_FIELD: AccountField = {
  key: 'calendar_enabled',
  label: 'Also connect Calendar',
  type: 'boolean',
  optional: true,
  default: 'false',
  help:
    'This adds Calendars.ReadWrite to the same sign-in, so you do not have to agree '
    + 'twice. It lets Recued read AND change your calendar. It also improves '
    + 'your contacts, which Recued builds from your mail and calendar together. You can '
    + 'still say no on the Microsoft screen.',
};

/** Shared field set for the mail OAuth providers — a slug for the mailbox
 *  instance + an opt-in send toggle (widens the OAuth scopes). The `code`
 *  comes from the consent popup, not the form. */
const mailOAuthFields = (
  sendHelp: string,
  extra: readonly AccountField[] = [],
): readonly AccountField[] => [
  MAIL_HISTORY_FIELD,
  {
    key: 'name',
    label: 'Mailbox name',
    type: 'identifier',
    placeholder: 'work',
    help: 'A short name for it inside Recued, like work or personal. Use lower-case letters, numbers, - or _.',
  },
  {
    key: 'send_enabled',
    label: 'Allow sending mail',
    type: 'boolean',
    optional: true,
    default: 'false',
    help: sendHelp,
  },
  ...extra,
];

/** OAuth providers carry slug + send toggle as form values; the mount reads
 *  them to build the authorize URL + the enrollOAuth call.
 *
 *  `calendar_enabled` is present for every mail provider but only ever TRUE for
 *  Microsoft, whose form is the only one carrying the field. The authorize-URL
 *  builder ignores it for Google rather than widening that consent. */
const projectMailOAuth = (v: AccountFormValues): Record<string, unknown> => ({
  account_slug: (v['name'] ?? '').trim(),
  history_from: mailHistoryFromChoice(v.history, Date.now()),
  send_enabled: v['send_enabled'] === 'true',
  calendar_enabled: v['calendar_enabled'] === 'true',
});

const GMAIL_PROVIDER: AccountProvider = {
  id: 'gmail',
  label: 'Gmail',
  description: 'Sign in with Google to read — and optionally send — Gmail.',
  transport: 'mail-oauth',
  fields: mailOAuthFields(
    'This asks Google for permission to send, so Recipes can send mail for you. You can still say no on the Google screen.',
  ),
  project: projectMailOAuth,
};

const MICROSOFT_MAIL_PROVIDER: AccountProvider = {
  id: 'graph',
  label: 'Microsoft',
  description:
    'Sign in with Microsoft to read — and optionally send — Outlook / Microsoft 365 mail.',
  transport: 'mail-oauth',
  fields: mailOAuthFields(
    'Requests the Mail.Send and Mail.ReadWrite scopes so recipes can send on your behalf: Recued writes each email as a draft in your mailbox, then sends it. You can still say no on the Microsoft screen.',
    [CALENDAR_TOO_FIELD],
  ),
  project: projectMailOAuth,
};

const FS_PROVIDER: AccountProvider = {
  id: 'fs',
  label: 'Local folder',
  description:
    'A folder on the computer running your server. Recued reads files from there.',
  transport: 'file-enroll',
  fields: [
    { key: 'slug', label: 'Name', type: 'identifier', placeholder: 'documents', help: 'Lowercase identifier for this source.' },
    {
      key: 'path',
      label: 'Folder path',
      type: 'text',
      placeholder: '/home/me/documents',
      help: 'The full path to a folder that already exists on that computer.',
    },
  ],
  project: (v) => ({
    slug: (v['slug'] ?? '').trim(),
    adapter_type: 'fs',
    config: { path: (v['path'] ?? '').trim() },
  }),
};

/** The lanes, in the locked top-split order. Mail + Files carry their
 *  Slice-1 non-OAuth providers; Calendar is enroll-pending. */
/** Slug-only field for the calendar OAuth providers — the consent popup
 *  supplies the code; calendar scopes are fixed (read/write, no toggle). */
const calendarOAuthFields: readonly AccountField[] = [
  {
    key: 'name',
    label: 'Calendar name',
    type: 'identifier',
    placeholder: 'work',
    help: 'A short name for it inside Recued, like work or personal. Use lower-case letters, numbers, - or _.',
  },
];

const projectCalendarOAuth = (v: AccountFormValues): Record<string, unknown> => ({
  slug: (v['name'] ?? '').trim(),
});

const GOOGLE_CALENDAR_PROVIDER: AccountProvider = {
  id: 'gcal',
  label: 'Google',
  description: 'Sign in with Google to read and write Google Calendar events.',
  transport: 'calendar-oauth',
  fields: calendarOAuthFields,
  project: projectCalendarOAuth,
};

const MICROSOFT_CALENDAR_PROVIDER: AccountProvider = {
  id: 'graph',
  label: 'Microsoft',
  description:
    'Sign in with Microsoft to read and write Outlook / Microsoft 365 calendar events.',
  transport: 'calendar-oauth',
  fields: calendarOAuthFields,
  project: projectCalendarOAuth,
};

/** CalDAV (Fastmail / iCloud / Nextcloud / …) — basic / app-password. The
 *  password is stored server-side under `caldav.<slug>.password` (Slice 2a),
 *  never on the config row. */
const CALDAV_PROVIDER: AccountProvider = {
  id: 'caldav',
  label: 'CalDAV',
  description:
    'Any CalDAV calendar, such as Fastmail, iCloud, Nextcloud or SOGo, with a username and app password.',
  transport: 'calendar-caldav',
  fields: [
    {
      key: 'name',
      label: 'Calendar account name',
      type: 'identifier',
      placeholder: 'fastmail',
      help: 'A short name for this calendar, in lower-case letters, numbers, - and _.',
    },
    {
      key: 'server_url',
      label: 'Server URL',
      type: 'url',
      placeholder: 'https://caldav.fastmail.com',
      help: 'The CalDAV server base URL.',
    },
    { key: 'username', label: 'Username', type: 'text', placeholder: 'me@fastmail.com' },
    {
      key: 'password',
      label: 'Password / app password',
      type: 'secret',
      help: 'Kept on your server, never with the calendar settings.',
    },
    {
      key: 'calendar_home_url',
      label: 'Calendar home URL',
      type: 'url',
      placeholder: 'https://caldav.fastmail.com/dav/calendars/user/me/',
      help: 'The address of your calendar. Your provider may call this the principal or calendar URL.',
    },
    {
      key: 'scheduling_outbox_url',
      label: 'Scheduling outbox URL',
      type: 'url',
      optional: true,
      help: 'Turn this on to reply to invitations, if your server supports it.',
    },
  ],
  project: (v) => {
    const out: Record<string, unknown> = {
      slug: (v['name'] ?? '').trim(),
      server_url: (v['server_url'] ?? '').trim(),
      username: (v['username'] ?? '').trim(),
      password: v['password'] ?? '',
      calendar_home_url: (v['calendar_home_url'] ?? '').trim(),
    };
    const outbox = (v['scheduling_outbox_url'] ?? '').trim();
    if (outbox.length > 0) out['scheduling_outbox_url'] = outbox;
    return out;
  },
};

const CALENDAR_FEED_PROVIDER: AccountProvider = {
  id: 'ics_feed',
  label: 'Calendar feed',
  description: 'Follow a published iCalendar schedule. Recued refreshes this read-only calendar automatically.',
  transport: 'calendar-feed',
  fields: [
    { key: 'name', label: 'Calendar name', type: 'identifier', placeholder: 'school-dates' },
    { key: 'url', label: 'HTTPS calendar feed link', type: 'secret', help: 'Paste the .ics subscription link from the calendar publisher.' },
  ],
  project: values => ({ slug: values.name?.trim(), url: values.url?.trim() }),
};

export const ACCOUNT_LANES: readonly AccountLane[] = [
  {
    id: 'mail',
    label: 'Mail',
    listTitle: 'Mailboxes',
    blurb: 'Recued can search these mailboxes and use them in your work. Sending is up to you.',
    emptyTitle: 'Connect your first mailbox',
    emptyDescription:
      'Find messages in Chat, and let Recued help with your inbox. You decide whether it can send.',
    addLabel: 'Connect mailbox',
    providers: [IMAP_PROVIDER, SMTP_PROVIDER, GMAIL_PROVIDER, MICROSOFT_MAIL_PROVIDER],
  },
  {
    id: 'calendar',
    label: 'Calendar',
    listTitle: 'Calendars',
    blurb: 'Recued can use these calendars to understand your schedule and help with events.',
    emptyTitle: 'Connect your first calendar',
    emptyDescription:
      'Bring upcoming work into context and let Recued help with calendar tasks.',
    addLabel: 'Connect calendar',
    providers: [
      GOOGLE_CALENDAR_PROVIDER,
      MICROSOFT_CALENDAR_PROVIDER,
      CALDAV_PROVIDER,
      CALENDAR_FEED_PROVIDER,
    ],
  },
  {
    id: 'file',
    label: 'Files',
    listTitle: 'File sources',
    blurb: 'Recued can search approved folders for file tasks.',
    emptyTitle: 'Add your first file source',
    emptyDescription:
      'Make a folder on the computer running your server available to Recued when you need it.',
    addLabel: 'Add file source',
    // ⛔ NO S3 HERE (2026-10-10). A bucket added in this lane was listed and its
    // events dropped: no records, no search, a Files tab source that failed.
    // Data → Files mirrors S3 and S3-compatible stores (endpoint, path style)
    // with search, preview and download, so a bucket is connected there.
    providers: [FS_PROVIDER],
  },
];

export const findAccountLane = (id: string): AccountLane | undefined =>
  ACCOUNT_LANES.find((l) => l.id === id);

export const findAccountProvider = (
  lane: AccountLane,
  providerId: string,
): AccountProvider | undefined =>
  lane.providers.find((p) => p.id === providerId);

// ════════════════════════════════════════════════════════════════
// Render model (state shape owned by the mount; rendered here)
// ════════════════════════════════════════════════════════════════

/** A normalized list row — the mount maps each lane's raw rpc rows
 *  (`collection.mail.list` / `collection.calendar.list` /
 *  `collection.listInstances`) onto this shape. */
export interface AccountRow {
  cloudSource?: CloudFileSource;
  passwordRepairAvailable?: boolean;
  slug: string;
  /** Adapter / provider key (`'imap'` / `'gmail'` / `'fs'` / `'s3'` …)
   *  for the provider badge. */
  adapterType: string;
  authState: CollectionAuthState;
  /** Secondary line — account email, S3 bucket, etc. */
  sublabel?: string;
  /** True for send-capable mail rows (a small "can send" hint). */
  sendCapable?: boolean;
  /** A borrowed API account; owner write choices are not evidence of grants. */
  managedConnectionName?: string;
  sourceAuthentication?: 'direct_oauth' | 'broker';
  authenticationSwitchAvailable?: boolean;
  oauthAppSwitchAvailable?: boolean;
  /** True only when this lane owns an executable reauthorization action. */
  reauthAvailable?: boolean;
  /** Unix-ms of last successful sync, or null before the first tick. */
  lastSyncedAt?: number | null;
  /** Mail read access is separate from completion of its initial import. */
  mailSync?: MailSyncStatus;
  mailSyncWatch?: MailboxSyncWatch;
  /** D-413 slice 2 — this lane can pause and resume the mailbox's first read. */
  firstReadPausable?: boolean;
  /** D-413 slice 3 — this lane can move the mailbox's start further back, from its page. */
  historyMovable?: boolean;
  /** Whether this app can ask the server to bring in the mailbox's sent mail. */
  sentMailAddable?: boolean;
  /** D-410 ruling 28 — an IMAP mailbox's sender check: whether its server's checker is pinned. Absent: not read, or not
   *  an IMAP mailbox, and its page shows no such section. */
  checkerPin?: MailCheckerPin;
  folderPathChangeAvailable?: boolean;
}

export type AccountsPanelStage =
  | 'list'
  | 'provider-picker'
  | 'form'
  | 'detail';

export type AccountsOAuthProgressStage =
  | 'preparing'
  | 'waiting_for_consent'
  | 'finishing';

/** The BYO OAuth-app credential fields (client_id + client_secret) rendered
 *  INLINE on the OAuth provider form, alongside the account name / send
 *  toggle. Held separately from the account-form `values` so the secret never
 *  mixes with the enroll args; saved via `setOAuthAppConfig` as part of
 *  Connect when entered. */
export interface OAuthCredValues {
  client_id: string;
  client_secret: string;
}

/** The most recent OAuth account saved by this mounted panel. Kept separate
 *  from the list row because enrollment can succeed before the follow-up list
 *  can prove that account's first sync state. */
export interface AccountConnectionSuccess {
  slug: string;
  providerId: string;
  /** A partial-outcome note for a connect that mostly worked.
   *
   *  Today: the Microsoft "Also connect Calendar" opt-in, whose calendar half
   *  can fail after the mail half has already succeeded. The mailbox IS
   *  connected, so this must not render as a failure — but it must not be
   *  swallowed into a plain "connected" card either, because the owner ticked a
   *  box that did not happen. */
  note?: string;
}

/** An open "really remove this account?" prompt.
 *
 *  Account removal was INSTANT: one click on a row's Remove button and the
 *  account was gone. It is not catastrophic — already-synced mail/events stay in
 *  the warehouse, the server only stops syncing and drops the sign-in — but it
 *  is irreversible without re-running the whole OAuth consent, and the button
 *  sits inline in a list where a mis-click is easy.
 *
 *  The generic `connection.*` lane has confirmed deletes since D-192; this is the
 *  foundational Mail / Calendar / Files lanes catching up, with the same shape so
 *  the two surfaces do not teach different habits. */
export interface AccountsDeleteConfirm {
  slug: string;
  /** Provider label for the prompt title, resolved when the prompt opens (the
   *  row may leave `rows` while a delete is in flight). */
  providerLabel: string;
  /** A folder on the server's machine (Files lane, `fs`). Its records mirror
   *  the files on disk and go with it while the files stay, so its prompt says
   *  that instead of the account copy. */
  localFolder?: true;
  /** True once Remove is pressed — disables both buttons so a double-click
   *  cannot fire two deletes. */
  deleting: boolean;
}

/** Recovery for a reload that landed after the OAuth provider returned but
 * before the browser observed the enrollment result. The account list is the
 * authority: never label this connected, or offer another consent, until that
 * read resolves. Repeated clean misses plus a short grace make an explicit
 * restart available. */
export interface AccountsOAuthReloadRecovery {
  providerLabel: string;
  slug: string;
  status: 'checking' | 'check_again' | 'ready_to_retry';
  /** A failed verification read, kept inside the recovery card so the stale
   * account list is not presented as an authoritative empty result. */
  error?: string;
  /** Rounded wait remaining before a fresh consent can be offered. */
  retryAfterSeconds?: number;
}

export interface AccountsPanelState {
  calendarFeedSupported?: boolean;
  calendarFeedPreview?: CalendarFeedPreview;
  calendarFeedNameConflict?: boolean;
  filters?: { query?: string; provider?: string; status?: string } | undefined;
  cloudFilesError?: string | undefined;
  localFilesError?: string | undefined;
  authenticationManagement?: { slug: string; action: AuthenticationManagementAction };
  authenticationManagementBusy?: boolean;
  bulkOAuthAppSwitchAvailable?: boolean;
  /** Selected lane tab. */
  lane: AccountLaneId;
  /** App origin (e.g. `https://app.recued.com`), seeded by the mount from
   *  the same env the OAuth flow uses. Drives the OAuth forms' "register
   *  this exact redirect URI" operator hint. Absent in renders that don't
   *  seed it (non-browser / unit tests) — the hint is simply omitted. */
  appOrigin?: string;
  stage: AccountsPanelStage;
  /** Rows for the selected lane (mount-hydrated). */
  rows: readonly AccountRow[];
  loading: boolean;
  /** Lane-level error (list load). */
  error: string | null;
  /** Add flow — chosen provider id (form stage). */
  providerId: string | null;
  /** Add-form values. */
  values: AccountFormValues;
  /** Add-form submit error. */
  formError: string | null;
  /** Add-form submit in flight. */
  saving: boolean;
  /** OAuth flow — true from popup-open through the server exchange. The
   *  boot-scoped transaction can outlive this route presentation. */
  oauthFinishing: boolean;
  /** Truthful phase within the visible OAuth progress card. `null` outside the
   *  flow. Preparing covers credential/config work before popup navigation;
   *  finishing begins once the server owns the authorization code. */
  oauthProgressStage: AccountsOAuthProgressStage | null;
  /** Ambiguous post-reload exchange outcome, verified before retry. */
  oauthReloadRecovery: AccountsOAuthReloadRecovery | null;
  /** Post-connect confirmation. Persists while the refreshed list moves from
   *  "saved" to a first successful sync, or until the user dismisses it. */
  connectionSuccess: AccountConnectionSuccess | null;
  /** Open removal prompt, or null. */
  deleteConfirm: AccountsDeleteConfirm | null;
  /** BYO OAuth-app status per issuer (`server.getOAuthAppConfig`), mount-
   *  hydrated on the Mail / Calendar lanes. `null` = not loaded (or the
   *  caller is absent on this mount) → the OAuth form falls back to the
   *  legacy Connect button + operator env-var error. When loaded, an issuer
   *  with `source === null` is gated behind a "Set up … sign-in" step. */
  oauthAppConfig: OAuthAppConfigSnapshot | null;
  /** Undefined on mounts that do not offer managed OAuth. */
  managedConnections?: readonly ManagedAccountConnection[];
  managedConnectionsError?: string | null;
  /** Inline OAuth-app credential field values (client_id pre-filled from the
   *  effective id; client_secret always starts blank — it is write-only).
   *  Saved via `setOAuthAppConfig` as part of Connect when entered. */
  oauthCredValues: OAuthCredValues;
  /** Detail stage — selected account slug. */
  detailSlug: string | null;
  /** Per-row in-flight action keys (delete / resync / reauth). */
  rowBusy: ReadonlySet<string>;
  /** Most-recent per-row action error keyed by slug. */
  rowError: Readonly<Record<string, string>>;
  /** D-413 slice 3 — the older start chosen on a mailbox's page (a year setting's value), before it is brought in. */
  historyChoice?: { slug: string; value: string } | undefined;
}

export interface ManagedAccountConnection {
  name: string;
  label: string;
  origin: string;
  basePath: string;
}

export const managedConnectionsForAccount = (
  providerId: string,
  connections: readonly ManagedAccountConnection[],
): readonly ManagedAccountConnection[] => connections.filter(connection => {
  if (providerId === 'gmail') return connection.origin === 'https://gmail.googleapis.com';
  if (providerId === 'gcal') return connection.origin === 'https://www.googleapis.com'
    && /^\/calendar(?:\/|$)/.test(connection.basePath);
  return providerId === 'graph' && connection.origin === 'https://graph.microsoft.com';
});

export const initialAccountsPanelState = (
  lane: AccountLaneId = 'mail',
): AccountsPanelState => ({
  lane,
  stage: 'list',
  rows: [],
  loading: true,
  error: null,
  providerId: null,
  values: {},
  formError: null,
  saving: false,
  oauthFinishing: false,
  oauthProgressStage: null,
  oauthReloadRecovery: null,
  connectionSuccess: null,
  deleteConfirm: null,
  oauthAppConfig: null,
  oauthCredValues: { client_id: '', client_secret: '' },
  detailSlug: null,
  rowBusy: new Set(),
  rowError: {},
});

/** Seed a provider's form with field defaults so an untouched boolean /
 *  port projects the intended value rather than an empty string. */
export const seedAccountFormValues = (
  provider: AccountProvider,
): AccountFormValues => {
  const values: AccountFormValues = {};
  for (const field of provider.fields) {
    if (field.default !== undefined) values[field.key] = field.default;
  }
  return values;
};

// ════════════════════════════════════════════════════════════════
// Renderers
// ════════════════════════════════════════════════════════════════

const AUTH_STATE_LABEL: Record<CollectionAuthState, string> = {
  healthy: 'Connected',
  expired: 'Needs re-auth',
  unauthorized: 'Unauthorized',
  degraded: 'Degraded',
};

/** Display name for an OAuth-app issuer. */
const OAUTH_ISSUER_LABEL: Record<OAuthAppIssuer, string> = {
  google: 'Google',
  microsoft: 'Microsoft',
};

/** One line stating that the issuer's single app covers both the mail and
 *  the calendar lane (the per-issuer model — one Google app for Gmail +
 *  Google Calendar, one Microsoft app for Outlook mail + calendar). */
const OAUTH_ISSUER_COVERS: Record<OAuthAppIssuer, string> = {
  google: 'One Google app covers both Gmail and Google Calendar sign-in.',
  microsoft: 'One Microsoft app covers both Outlook mail and calendar sign-in.',
};

/** Direct entry points for the one-time provider work. Keeping these beside
 *  the issuer copy makes the checklist actionable without asking the owner to
 *  search for the right console first. */
const OAUTH_ISSUER_CONSOLE: Readonly<Record<OAuthAppIssuer, {
  readonly href: string;
  readonly label: string;
}>> = {
  google: {
    href: 'https://console.cloud.google.com/apis/credentials',
    label: 'Open Google Cloud Console',
  },
  microsoft: {
    href: 'https://entra.microsoft.com/',
    label: 'Open Microsoft Entra',
  },
};

/** Resolve the OAuth-app issuer for an OAuth provider (id is one of
 *  `gmail` / `gcal` / `graph`). Returns null for non-OAuth providers. */
const issuerForProvider = (provider: AccountProvider): OAuthAppIssuer | null =>
  isOAuthAccountTransport(provider.transport)
    ? oauthAppIssuerForProvider(provider.id as 'gmail' | 'gcal' | 'graph')
    : null;

const isReusableOAuthApp = (
  status: OAuthAppConfigSnapshot[OAuthAppIssuer] | null,
): boolean => status !== null && status.source !== null && status.has_secret;

/** Whether the active provider form has everything needed to submit.
 *  OAuth forms additionally require either a reusable server-side app or a
 *  complete replacement Client ID + secret. A null app snapshot is the legacy
 *  unknown state: blank fields may still reuse operator-provided config, but a
 *  newly typed secret must always have a Client ID beside it. */
export const canSubmitAccountForm = (
  provider: AccountProvider,
  state: AccountsPanelState,
): boolean => {
  if (validateAccountForm(provider, state.values) !== null) return false;
  const issuer = issuerForProvider(provider);
  if (issuer === null) return true;
  if (state.values.auth_method === 'managed_oauth') {
    return managedConnectionsForAccount(provider.id, state.managedConnections ?? [])
      .some(connection => connection.name === state.values.connection_name);
  }

  const clientId = state.oauthCredValues.client_id.trim();
  const clientSecret = state.oauthCredValues.client_secret.trim();
  if (clientSecret.length > 0) return clientId.length > 0;
  if (state.oauthAppConfig === null) return clientId.length === 0;

  const status = oauthAppStatusForSelection(state.oauthAppConfig, issuer, state.values.oauth_app_id);
  if (!isReusableOAuthApp(status)) return false;
  // The configured Client ID is prefilled as reference. Leaving it alone (or
  // clearing the optional replacement draft) reuses the server app; changing
  // it starts a replacement and therefore also requires its matching secret.
  const configuredClientId = status?.client_id?.trim() ?? '';
  return clientId.length === 0 || clientId === configuredClientId;
};

const fieldDomId = (key: string): string => `acct-field-${key.replace(/_/g, '-')}`;

const renderField = (field: AccountField, values: AccountFormValues, error?: string | null): string => {
  const id = fieldDomId(field.key);
  const value = values[field.key] ?? field.default ?? '';
  let control: string;
  if (field.type === 'choice') {
    control = selectField({
      id,
      options: (field.choices?.(Date.now()) ?? []).map((choice) => ({ value: choice.value, label: choice.label, selected: value === choice.value })),
      data: { 'acct-field': field.key },
    });
  } else if (field.type === 'boolean') {
    control = selectField({
      id,
      options: [
        { value: 'true', label: 'Yes', selected: value !== 'false' },
        { value: 'false', label: 'No', selected: value === 'false' },
      ],
      data: { 'acct-field': field.key },
    });
  } else {
    const inputType =
      field.type === 'secret'
        ? 'password'
        : field.type === 'number'
          ? 'number'
          : field.type === 'url'
            ? 'url'
            : 'text';
    control = textInput({
      id,
      type: inputType,
      value,
      ...(field.placeholder !== undefined ? { placeholder: field.placeholder } : {}),
      ...(field.type === 'secret' ? { autocomplete: 'off' as const } : {}),
      spellcheck: false,
      ...(error ? { ariaInvalid: true, ariaErrormessage: `${id}-error` } : {}),
      data: { 'acct-field': field.key },
    });
  }
  return formRow({
    // A choice always shows a value: "(optional)" would say nothing true.
    label: field.optional && field.type !== 'choice' ? `${field.label} (optional)` : field.label,
    htmlFor: id,
    control: error ? `${control}<p id="${e(id)}-error" class="rx-msg rx-msg-error" role="alert">${e(error)}</p>` : control,
    ...(field.help !== undefined ? { hint: field.help } : {}),
  });
};

/** Exact callback control for provider-console setup. The URI comes from the
 *  same builder used by the authorize + enroll paths, and stays visible for
 *  manual selection if clipboard access is unavailable. */
const renderOAuthRedirectControl = (
  appOrigin: string,
  issuer: OAuthAppIssuer,
  numbered: boolean,
): string => {
  const redirectUri = buildOpenerRelayRedirectUri(
    appOrigin,
    issuer === 'microsoft',
  );
  return `
    <div class="accounts-oauth-callback">
      <p class="accounts-oauth-step-title">
        ${numbered ? '2. ' : ''}Register this callback URL
      </p>
      <p class="accounts-oauth-step-desc">
        Add this exact value to the app's authorized redirect URIs.
      </p>
      <div class="accounts-oauth-callback-row">
        <code class="accounts-oauth-redirect">${e(redirectUri)}</code>
        ${button({
          label: 'Copy',
          size: 'xs',
          action: 'accounts-copy-oauth-redirect',
          data: { 'copy-value': redirectUri },
          ariaLabel: 'Copy authorized redirect URI',
        })}
      </div>
    </div>
  `;
};

/** Progressive server OAuth-app setup. A reusable app renders as one compact
 *  ready row; replacement credentials live behind native disclosure. Missing
 *  config renders the one-time provider checklist in the order users need it. */
const renderOAuthAppSection = (
  issuer: OAuthAppIssuer,
  state: AccountsPanelState,
): string => {
  const label = OAUTH_ISSUER_LABEL[issuer];
  const status = oauthAppStatusForSelection(state.oauthAppConfig, issuer, state.values.oauth_app_id);
  const configKnown = state.oauthAppConfig !== null;
  const choices = savedOAuthAppsForIssuer(state.oauthAppConfig, issuer).filter(app => app.has_secret);
  const appId = state.values.oauth_app_id ?? 'default';
  const picker = choices.length ? `<label>Saved ${e(label)} app <select data-acct-field="oauth_app_id"${state.saving ? ' disabled' : ''}>
    ${choices.map(app => `<option value="${e(app.id)}"${app.id === appId ? ' selected' : ''}>${e(app.label)} · ${e(app.client_id)}</option>`).join('')}</select></label>
    <p>${button({ label: 'Manage saved apps', action: 'accounts-manage-saved-apps', size: 'sm' })}</p>` : '';
  const reusable = isReusableOAuthApp(status);
  const clientId = state.oauthCredValues.client_id ?? '';
  const clientSecret = state.oauthCredValues.client_secret ?? '';

  const clientIdField = formRow({
    label: `${label} Client ID`,
    htmlFor: 'oauth-app-client-id',
    control: textInput({
      id: 'oauth-app-client-id',
      type: 'text',
      value: clientId,
      spellcheck: false,
      placeholder:
        issuer === 'google'
          ? '1234567890-abc.apps.googleusercontent.com'
          : '00000000-0000-0000-0000-000000000000',
      data: { 'oauth-cred-field': 'client_id' },
    }),
    hint:
      issuer === 'google'
        ? 'The "Client ID" from your OAuth client.'
        : 'The Application (client) ID from the app registration Overview.',
  });
  const clientSecretField = formRow({
    label: `${label} Client secret`,
    htmlFor: 'oauth-app-client-secret',
    control: textInput({
      id: 'oauth-app-client-secret',
      type: 'password',
      value: clientSecret,
      autocomplete: 'off',
      spellcheck: false,
      data: { 'oauth-cred-field': 'client_secret' },
    }),
    hint: status?.has_secret
      ? 'A secret is already saved. Enter a new one only when replacing this app.'
      : 'From your OAuth app. Stored encrypted on your server; never shown again.',
  });

  const callback = (numbered: boolean): string =>
    state.appOrigin === undefined
      ? ''
      : renderOAuthRedirectControl(state.appOrigin, issuer, numbered);

  const credentials = (title: string): string => `
    <div class="accounts-oauth-credentials">
      <p class="accounts-oauth-step-title">${e(title)}</p>
      <p class="accounts-oauth-step-desc">
        These credentials are encrypted and stored only on your Recued server.
      </p>
      <div class="accounts-form-fields">
        ${clientIdField}
        ${clientSecretField}
      </div>
    </div>
  `;

  if (reusable) {
    // One source since the `RECUED_*` OAuth env vars were deleted (2026-07-28):
    // `reusable` implies `source === 'stored'`, so there is no longer an
    // "provided by this server" (env) variant of this line.
    const sourceCopy = 'Saved securely on this server. No app credentials are needed here.';
    return `
      <section class="accounts-oauth-app accounts-oauth-app--ready"
        data-oauth-app-state="ready" aria-label="${e(label)} sign-in status">
        <div class="accounts-oauth-app-header">
          <span class="accounts-oauth-state-icon" aria-hidden="true">✓</span>
          <div>
            <p class="accounts-oauth-app-title">${e(label)} sign-in is ready</p>
            <p class="accounts-oauth-app-desc">${e(sourceCopy)}</p>
            ${picker}
          </div>
        </div>
        ${appId !== 'default' ? '<p>Edit this named app in Apps &amp; APIs.</p>' : `<details class="accounts-oauth-manage">
          <summary>Change ${e(label)} sign-in app</summary>
          <div class="accounts-oauth-manage-body">
            ${inlineHint(OAUTH_ISSUER_COVERS[issuer])}
            ${oauthAppGuide(issuer, false, state.appOrigin)}
            ${callback(false)}
            ${credentials(`Replacement ${label} app credentials`)}
          </div>
        </details>`}
      </section>
    `;
  }

  if (configKnown) {
    // The old `source === 'env'` arm read "only partly configured — add the
    // matching secret", covering an env client_id whose secret was unset. With
    // the six `RECUED_*` OAuth vars deleted (2026-07-28) `configKnown &&
    // !reusable` means `source === null` — genuinely unconfigured. (`hasSecret`
    // is presence-only, so a LOCKED server holding stored creds still reports
    // `has_secret: true` and takes the `reusable` branch above, not this one.)
    const setupCopy = `This server needs a ${label} OAuth app before it can connect ${label} accounts.`;
    return `
      <section class="accounts-oauth-app accounts-oauth-app--setup"
        data-oauth-app-state="setup" aria-labelledby="accounts-${e(issuer)}-setup-title">
        <div class="accounts-oauth-app-header">
          <span class="accounts-oauth-setup-badge">One-time server setup</span>
          <div>
            <h3 class="accounts-oauth-app-title" id="accounts-${e(issuer)}-setup-title">
              Set up ${e(label)} sign-in
            </h3>
            <p class="accounts-oauth-app-desc">${e(setupCopy)}</p>
          </div>
        </div>
        <p class="accounts-oauth-shared-note">${e(OAUTH_ISSUER_COVERS[issuer])}</p>
        ${oauthAppGuide(issuer, true, state.appOrigin)}
        ${callback(true)}
        ${credentials('3. Paste the app credentials')}
      </section>
    `;
  }

  return `
    <section class="accounts-oauth-app accounts-oauth-app--unknown"
      data-oauth-app-state="unknown">
      <div class="accounts-oauth-app-header">
        <div>
          <p class="accounts-oauth-app-title">${e(label)} sign-in settings</p>
          <p class="accounts-oauth-app-desc">
            If this server already provides ${e(label)} sign-in, leave these blank.
            Otherwise enter an OAuth app below.
          </p>
        </div>
      </div>
      ${oauthAppGuide(issuer, false, state.appOrigin)}
      ${callback(false)}
      ${credentials(`${label} app credentials`)}
    </section>
  `;
};

const renderCalendarFeedPreview = (preview: CalendarFeedPreview): string => `
  <section class="accounts-calendar-feed-preview" aria-label="Calendar feed preview">
    <h3 data-calendar-feed-preview-heading tabindex="-1">Upcoming events</h3>
    ${preview.events.length === 0 ? '<p>No upcoming events in this feed.</p>' : `<ul role="list">${preview.events.map(event => {
      const date = new Date(event.start_at);
      const start = event.is_all_day
        ? date.toLocaleDateString(undefined, { timeZone: 'UTC' })
        : formatClientDateTime(event.start_at, { includeSeconds: false });
      return `<li>
        <span class="accounts-calendar-feed-event-title">${e(event.summary || 'Untitled event')}</span>
        <time datetime="${date.toISOString()}">${e(start)}${event.is_all_day ? ' · All day' : ''}</time>
      </li>`;
    }).join('')}</ul>`}
  </section>`;

const renderCalendarFeedForm = (provider: AccountProvider, state: AccountsPanelState, backAction: string): string => {
  const preview = state.calendarFeedPreview;
  const nameError = state.calendarFeedNameConflict ? state.formError : null;
  return `
    <div class="accounts-form accounts-calendar-feed">
      <h2 class="accounts-form-title" data-accounts-form-heading tabindex="-1">Connect ${e(provider.label)}</h2>
      <p class="accounts-form-desc">${e(provider.description)}</p>
      <div class="accounts-calendar-feed-layout">
        <div class="accounts-form-fields"${state.saving ? ' inert' : ''}>
          ${provider.fields.map(field => renderField(field, state.values, field.key === 'name' ? nameError : null)).join('')}
        </div>
        ${preview ? renderCalendarFeedPreview(preview)
          : '<div class="accounts-calendar-feed-preview"><p>Preview the feed to see upcoming events.</p></div>'}
        <div class="accounts-calendar-feed-controls" data-calendar-feed-controls>
          ${state.formError && !nameError ? inlineError(state.formError) : ''}
          <div class="accounts-form-actions">
            ${button({
              label: preview ? (state.saving ? 'Subscribing…' : 'Subscribe') : (state.saving ? 'Checking feed…' : 'Preview calendar'),
              variant: 'primary', size: 'sm',
              action: preview ? 'accounts-subscribe-calendar-feed' : 'accounts-preview-calendar-feed',
              data: { 'calendar-feed-submit': 'true' },
              disabled: !canSubmitAccountForm(provider, state), ariaDisabled: state.saving, ariaBusy: state.saving,
            })}
            ${button({ label: 'Back', size: 'sm', action: backAction, disabled: state.saving })}
          </div>
        </div>
      </div>
    </div>
  `;
};

const renderProviderForm = (
  lane: AccountLane,
  provider: AccountProvider,
  state: AccountsPanelState,
): string => {
  const backAction = lane.providers.length > 1 ? 'accounts-open-add' : 'accounts-back-to-list';
  if (provider.transport === 'calendar-feed') return renderCalendarFeedForm(provider, state, backAction);
  const managed = isOAuthAccountTransport(provider.transport) && state.values.auth_method === 'managed_oauth';
  const managedFields: AccountField[] = provider.transport === 'mail-oauth'
    ? [
      { key: 'send_enabled', label: 'Allow sending mail', type: 'boolean', default: 'false', optional: true },
      { key: 'mutation_enabled', label: 'Allow moving, marking and deleting mail', type: 'boolean', default: 'false', optional: true },
    ]
    : [{ key: 'write_enabled', label: 'Allow calendar changes', type: 'boolean', default: 'false', optional: true }];
  const fields = (managed ? [...provider.fields.filter(field => field.key === 'name' || field.key === 'history'), ...managedFields] : provider.fields)
    .map((f) => renderField(f, state.values)).join('');

  const isOAuth = isOAuthAccountTransport(provider.transport);
  const issuer = issuerForProvider(provider);
  const canSubmit = canSubmitAccountForm(provider, state);
  const needsOAuthSetup = !managed && issuer !== null
    && state.oauthAppConfig !== null
    && !isReusableOAuthApp(oauthAppStatusForSelection(state.oauthAppConfig, issuer, state.values.oauth_app_id));
  const formVerb = lane.id === 'file' ? 'Add' : 'Connect';
  const submitLabel = state.saving
    ? lane.id === 'file' ? 'Adding…' : 'Connecting…'
    : lane.id === 'file' ? 'Add file source' : 'Connect account';
  // BYO OAuth-app credential fields render INLINE on the provider form.
  const authChoice = isOAuth && state.managedConnections !== undefined ? formRow({
    label: 'Sign-in method',
    htmlFor: 'acct-field-auth-method',
    control: selectField({ id: 'acct-field-auth-method', data: { 'acct-field': 'auth_method' },
      options: [
        { value: 'direct', label: 'Recued direct OAuth (recommended)', selected: !managed },
        { value: 'managed_oauth', label: 'OAuth broker (Nango)', selected: managed },
      ] }),
  }) : '';
  const compatible = managedConnectionsForAccount(provider.id, state.managedConnections ?? []);
  const managedSection = managed ? `
    ${formRow({ label: 'Managed API connection', htmlFor: 'acct-field-connection-name', control: selectField({
      id: 'acct-field-connection-name', data: { 'acct-field': 'connection_name' }, options: [
        { value: '', label: 'Select a connection', selected: !state.values.connection_name },
        ...compatible.map(connection => ({ value: connection.name, label: connection.label,
          selected: connection.name === state.values.connection_name })),
      ],
    }) })}
    <p class="accounts-form-desc">Use an account authorized through an OAuth broker. Add the needed mail or calendar scopes in its API connection before enabling writes here. Requested scopes do not confirm permissions; the vendor checks each action. Write actions also require Recued approval.</p>
    ${state.managedConnectionsError ? inlineError(state.managedConnectionsError) : ''}
    ${compatible.length === 0 ? inlineHint('Connect a managed '+provider.label+' API account in Apps & APIs first, then return here.') : ''}
    ${button({ label: 'Set up broker connection', action: 'accounts-open-managed-connection', size: 'sm' })}
  ` : '';
  const oauthSection = managed ? managedSection : isOAuth && issuer !== null ? renderOAuthAppSection(issuer, state) : '';

  const primary = isOAuth
    ? button({
        label: state.saving
          ? 'Connecting…'
          : needsOAuthSetup
            ? 'Save setup & connect ' + provider.label
            : 'Connect ' + provider.label,
        variant: 'primary',
        size: 'sm',
        action: 'accounts-oauth-connect',
        // A started write is handler-fenced but remains focusable. Replacing
        // the clicked button with a native-disabled node would strand keyboard
        // focus on <body> during the provider round trip.
        disabled: !canSubmit,
        ariaDisabled: state.saving,
        ariaBusy: state.saving,
      })
    : button({
        label: submitLabel,
        variant: 'primary',
        size: 'sm',
        action: 'accounts-submit-form',
        disabled: !canSubmit,
        ariaDisabled: state.saving,
        ariaBusy: state.saving,
      });

  return `
    <div class="accounts-form${isOAuth ? ' accounts-form--oauth' : ''}">
      <h2 class="accounts-form-title" data-accounts-form-heading tabindex="-1">${formVerb} ${e(provider.label)}</h2>
      <p class="accounts-form-desc">${e(provider.description)}</p>
      ${state.formError !== null ? inlineError(state.formError) : ''}
      ${authChoice}
      ${isOAuth ? '<p class="accounts-form-section-title">Connection details</p>' : ''}
      <div class="accounts-form-fields">${fields}</div>
      ${oauthSection}
      ${isOAuth ? '<div data-account-oauth-help-host></div>' : ''}
      <div class="accounts-form-actions">
        ${primary}
        ${button({
          label: 'Back',
          size: 'sm',
          action: backAction,
          disabled: state.saving,
        })}
      </div>
    </div>
  `;
};

const renderProviderPicker = (lane: AccountLane, calendarFeedSupported: boolean): string => {
  const title = lane.id === 'file'
    ? 'Choose a file source'
    : `Choose a ${lane.label.toLowerCase()} provider`;
  return `
  <div class="accounts-picker">
    <h2 class="accounts-picker-title" data-accounts-picker-heading tabindex="-1">${e(title)}</h2>
    <div class="accounts-picker-grid">
      ${lane.providers
        .filter(provider => provider.transport !== 'calendar-feed' || calendarFeedSupported)
        .map(
          (p) => `
        <button type="button" class="accounts-picker-card"
          data-action="accounts-pick-provider" data-provider="${e(p.id)}">
          <strong>${e(p.label)}</strong>
          <span class="accounts-picker-card-desc">${e(p.description)}</span>
        </button>`,
        )
        .join('')}
    </div>
    <div class="accounts-form-actions">
      ${button({ label: 'Cancel', size: 'sm', action: 'accounts-back-to-list' })}
    </div>
  </div>
`;
};

const providerLabelFor = (lane: AccountLane, adapterType: string): string => {
  const match = lane.providers.find((p) => p.id === adapterType);
  return match ? match.label : lane.id === 'file' ? FILE_VENDOR_DECLARATIONS.find(vendor => vendor.vendor === adapterType)?.display_name ?? adapterType : adapterType;
};

type AccountDisplayState = CollectionAuthState | 'syncing';

/** D-413 — about how long, in the largest unit that reads plainly. */
const durationPhrase = (ms: number): string => {
  const minutes = Math.round(ms / 60_000);
  if (minutes < 1) return 'less than a minute';
  if (minutes < 90) return `about ${minutes} minute${minutes === 1 ? '' : 's'}`;
  const hours = Math.round(ms / 3_600_000);
  if (hours < 48) return `about ${hours} hours`;
  return `about ${Math.round(ms / 86_400_000)} days`;
};

/** D-413 slice 2 — how long a first read has left. */
const firstReadTimeLeft = (ms: number): string => `${durationPhrase(ms)} left`;

/** D-413 slice 2 — a mailbox's first read as its owner reads it: "Bringing in mail: back to March 2019, about 6 hours
 *  left", or that it is paused. */
export const firstReadLabel = (read: MailFirstRead): string => {
  const back = read.through === null
    ? null
    : `back to ${new Date(read.through).toLocaleDateString('en-US', { month: 'long', year: 'numeric' })}`;
  if (read.paused) return `Bringing in mail is paused${back === null ? '' : ` (${back})`}`;
  const parts = [back, read.eta_ms === null ? null : firstReadTimeLeft(read.eta_ms)]
    .filter((part): part is string => part !== null);
  return parts.length > 0 ? `Bringing in mail: ${parts.join(', ')}` : 'Bringing in mail';
};

/** What the mailbox's page adds to its status line: how many of the emails it found missing it has brought in
 *  ("read" would read as opened). */
const firstReadDetail = (read: MailFirstRead): string => read.total === null
  ? read.paused ? 'Paused' : 'Finding the emails to bring in'
  : `${read.read.toLocaleString('en-US')} of ${read.total.toLocaleString('en-US')} emails brought in${read.paused ? ', paused' : ''}`;

const displayStatusFor = (
  row: AccountRow,
): { state: AccountDisplayState; label: string } => {
  if (row.cloudSource) {
    if (row.cloudSource.stale) return { state: 'degraded', label: 'Sync needs refresh' };
    return row.cloudSource.last_synced_at === null
      ? { state: 'syncing', label: 'First sync pending' }
      : { state: 'healthy', label: 'Metadata available' };
  }
  if (row.adapterType === 'smtp') return { state: row.authState,
    label: row.authState === 'healthy' ? 'Send only' : AUTH_STATE_LABEL[row.authState] };
  if (row.adapterType === 'ics_feed' && row.authState === 'degraded') return { state: 'degraded', label: 'Sync failed' };
  if (row.mailSync !== undefined) {
    if (row.authState !== 'healthy') return { state: row.authState, label: row.authState === 'degraded' ? 'Sync interrupted' : AUTH_STATE_LABEL[row.authState] };
    if (!row.mailSync.access_verified) return { state: 'syncing', label: 'Checking mailbox access' };
    // D-413 slice 3 — also older mail coming in after the first read.
    if (row.mailSync.first_read) {
      return { state: 'syncing', label: firstReadLabel(row.mailSync.first_read) };
    }
    // After its first import a mailbox reads like any account: that milestone
    // has its own line on the detail page, and "Last mailbox read" says whether
    // mail still comes in. It used to read "Initial sync complete" for as long
    // as the mailbox lived.
    return row.mailSync.initial_sync_complete
      ? { state: 'healthy', label: AUTH_STATE_LABEL.healthy }
      : { state: 'syncing', label: 'Connected — syncing' };
  }
  return row.authState === 'healthy'
    && (row.lastSyncedAt === undefined || row.lastSyncedAt === null)
    ? { state: 'syncing', label: 'First sync pending' }
    : { state: row.authState, label: AUTH_STATE_LABEL[row.authState] };
};

const renderConnectionSuccess = (
  lane: AccountLane,
  state: AccountsPanelState,
): string => {
  const success = state.connectionSuccess;
  if (success === null) return '';

  const row = state.rows.find((candidate) => candidate.slug === success.slug);
  const provider = findAccountProvider(lane, success.providerId);
  const isFeed = provider?.transport === 'calendar-feed';
  const providerLabel = provider?.label
    ?? providerLabelFor(lane, row?.adapterType ?? success.providerId);
  const identity = row?.sublabel ?? success.slug;

  let syncState: 'checking' | 'pending' | 'syncing' | 'ready' | 'attention' | 'unknown';
  let title: string;
  let badge: string;
  let description: string;
  let detail = '';

  if (state.loading) {
    syncState = 'checking';
    title = lane.id === 'mail' ? `${providerLabel} sign-in saved` : `${providerLabel} connected`;
    badge = 'Checking sync status';
    description = 'The connection is saved. Checking whether its first sync has finished…';
  } else if (state.error !== null || row === undefined) {
    syncState = 'unknown';
    title = 'Connection saved';
    badge = 'Sync status unavailable';
    description = state.error === null
      ? `Recued saved ${success.slug}, but it has not appeared in the account list yet.`
      : `Recued saved ${success.slug}, but could not refresh its sync status.`;
    detail = 'Try checking again. You do not need to repeat the sign-in flow.';
  } else if (row.authState !== 'healthy' && row.mailSync !== undefined) {
    syncState = 'attention';
    const verified = row.mailSync.access_verified;
    const retryable = row.authState === 'degraded';
    title = retryable
      ? verified ? `${providerLabel} connected` : `${providerLabel} sign-in saved`
      : `${providerLabel} sign-in needs attention`;
    badge = retryable ? 'Sync interrupted' : 'Sign-in needs attention';
    description = retryable
      ? 'Your sign-in is saved, but a sync attempt failed. Recued will keep trying in the background.'
      : 'The vendor refused mailbox access. Review this account’s sign-in and permissions.';
    detail = retryable ? 'You can check the status again without repeating sign-in.' : 'Open the account details to review or repair access.';
  } else if (row.authState !== 'healthy') {
    syncState = 'attention';
    title = `${providerLabel} connected, but needs attention`;
    badge = AUTH_STATE_LABEL[row.authState];
    description = 'The account is saved, but the server reports a connection problem that needs attention.';
    detail = 'Open the account details to review it. You do not need to repeat setup unless the issue persists.';
  } else if (row.adapterType === 'smtp') {
    syncState = 'ready';
    title = 'SMTP account connected';
    badge = 'Send only';
    description = 'SMTP login was verified. You can use this account for compose and recipe mail.';
    detail = 'Sent copies stay in Recued. This account does not receive mail and cannot be used for approval email or email chat.';
  } else if (row.mailSync !== undefined) {
    if (!row.mailSync.access_verified) {
      syncState = 'pending';
      title = `${providerLabel} sign-in saved`;
      badge = 'Checking mailbox access';
      description = 'Your sign-in is saved. Recued is checking that it can read this mailbox.';
      detail = 'You can leave this page; checking and syncing continue on your server.';
    } else if (!row.mailSync.initial_sync_complete) {
      syncState = 'syncing';
      title = `${providerLabel} connected`;
      badge = row.mailSync.first_read ? firstReadLabel(row.mailSync.first_read) : 'Connected — syncing';
      description = 'Mailbox access is verified. You can use mail already received while the rest syncs in the background.';
      detail = 'Large mailboxes can take longer. You can leave this page; syncing continues on your server.';
    } else {
      syncState = 'ready';
      title = `${providerLabel} is ready`;
      badge = 'Initial sync complete';
      description = 'The initial mail import finished. Recued will keep checking for new mail.';
      if (row.lastSyncedAt !== undefined && row.lastSyncedAt !== null) detail = `Last checked ${formatClientDateTime(row.lastSyncedAt)}.`;
    }
  } else if (row.lastSyncedAt === undefined || row.lastSyncedAt === null) {
    syncState = 'pending';
    title = `${providerLabel} connected`;
    badge = 'First sync pending';
    description = 'You can leave this page—syncing continues on your server.';
    detail = 'Continue to Chat now; Recued will prepare a first question when this account is searchable.';
  } else {
    syncState = 'ready';
    title = `${providerLabel} is ready`;
    badge = isFeed ? 'Calendar synced' : 'Ready for Chat';
    description = isFeed ? 'This read-only feed is available in Calendar.' : lane.id === 'mail'
      ? 'Mail is available in Chat. The initial import may still be running.'
      : 'The first sync finished. This account is now available in Chat.';
    detail = `Last brought in ${formatClientDateTime(row.lastSyncedAt)}.`;
  }

  const primary = syncState === 'unknown'
    ? button({
        label: 'Check sync status',
        variant: 'primary',
        size: 'sm',
        action: 'accounts-success-refresh',
      })
    : syncState === 'attention' || row?.adapterType === 'smtp'
      ? button({
          label: 'View account',
          variant: 'primary',
          size: 'sm',
          action: 'accounts-open-detail',
          data: { slug: success.slug },
        })
      : isFeed
        ? '<a class="rx-btn rx-btn-primary rx-btn-sm" href="#data/calendar">Open Calendar</a>'
        : button({
          label: syncState === 'ready' ? 'Ask about this account' : 'Continue to Chat',
          variant: 'primary',
          size: 'sm',
          action: 'accounts-success-go-chat',
        });
  const adjacentLane = isFeed ? null : lane.id === 'mail'
    ? { id: 'calendar', label: 'Connect a calendar' }
    : lane.id === 'calendar'
      ? { id: 'mail', label: 'Connect a mailbox' }
      : null;
  const adjacentAction = adjacentLane === null
    ? ''
    : button({
        label: adjacentLane.label,
        size: 'sm',
        action: 'accounts-success-open-lane',
        data: { lane: adjacentLane.id },
      });
  const checkAction = syncState === 'pending' || syncState === 'syncing' || syncState === 'attention'
    ? button({
        label: 'Check status',
        variant: 'link',
        size: 'sm',
        action: 'accounts-success-refresh',
      })
    : '';

  return `
    <section class="accounts-success" data-accounts-connection-success
      data-sync-state="${e(syncState)}"
      tabindex="-1"
      aria-labelledby="accounts-success-${e(lane.id)}-${e(success.slug)}-title">
      <div class="accounts-success-icon" aria-hidden="true">✓</div>
      <div class="accounts-success-content">
        <div class="accounts-success-live" role="status" aria-live="polite" aria-atomic="true">
          <div class="accounts-success-heading">
            <p class="accounts-success-eyebrow">${lane.id === 'mail' && row?.mailSync?.access_verified !== true ? 'Sign-in saved' : 'Account connected'}</p>
            <span class="accounts-success-badge" data-state="${e(syncState)}">${e(badge)}</span>
          </div>
          <h2 class="accounts-success-title"
            id="accounts-success-${e(lane.id)}-${e(success.slug)}-title">${e(title)}</h2>
          <p class="accounts-success-identity">${e(identity)}</p>
          <p class="accounts-success-desc">${e(description)}</p>
          ${detail ? `<p class="accounts-success-detail">${e(detail)}</p>` : ''}
          ${success.note
            ? `<p class="accounts-success-note" data-accounts-success-note>${e(success.note)}</p>`
            : ''}
        </div>
        <div class="accounts-success-actions">
          ${primary}
          ${adjacentAction}
          ${checkAction}
          ${button({
            label: 'Dismiss',
            variant: 'link',
            size: 'sm',
            action: 'accounts-dismiss-success',
          })}
        </div>
      </div>
    </section>
  `;
};

const renderOAuthReloadRecovery = (state: AccountsPanelState): string => {
  const recovery = state.oauthReloadRecovery;
  if (recovery === null) return '';
  const checking = recovery.status === 'checking';
  const ready = recovery.status === 'ready_to_retry';
  const title = checking
    ? `Checking ${recovery.providerLabel} connection`
    : ready
      ? 'Safe to restart sign-in'
      : 'Connection not confirmed yet';
  const description = checking
    ? `This tab reloaded while Recued may have been saving ${recovery.slug}. Checking the server before another sign-in…`
    : ready
      ? `Repeated checks did not find ${recovery.slug}. The interrupted code will not be reused; start a fresh sign-in when you are ready.`
      : recovery.error !== undefined
        ? 'Recued could not verify the server result. Do not repeat sign-in yet; check again when the connection is available.'
        : recovery.retryAfterSeconds !== undefined
          ? `Recued did not find ${recovery.slug} yet. Do not repeat sign-in yet; wait about ${recovery.retryAfterSeconds} seconds, then check again.`
          : `Recued did not find ${recovery.slug} yet. Do not repeat sign-in yet; give the server a moment, then check once more.`;

  return `
    <section class="accounts-oauth-recovery"
      data-accounts-oauth-recovery data-recovery-state="${e(recovery.status)}"
      aria-labelledby="accounts-oauth-recovery-title">
      <div class="accounts-oauth-recovery-icon" aria-hidden="true">↻</div>
      <div class="accounts-oauth-recovery-content">
        <div role="status" aria-live="polite" aria-atomic="true">
          <p class="accounts-oauth-recovery-eyebrow">Sign-in interrupted</p>
          <h2 class="accounts-oauth-recovery-title" id="accounts-oauth-recovery-title">${e(title)}</h2>
          <p class="accounts-oauth-recovery-desc">${e(description)}</p>
          ${recovery.error !== undefined
            ? `<p class="accounts-oauth-recovery-error">${e(recovery.error)}</p>`
            : ''}
        </div>
        ${checking ? '' : `<div class="accounts-oauth-recovery-actions">
          ${ready ? button({
            label: 'Start signing in again',
            size: 'sm',
            variant: 'primary',
            action: 'accounts-oauth-recovery-restart',
          }) : ''}
          ${button({
            label: 'Check again',
            size: 'sm',
            variant: ready ? 'link' : 'primary',
            action: 'accounts-oauth-recovery-check',
          })}
        </div>`}
      </div>
    </section>
  `;
};

const renderFileSourceLinks = (row: AccountRow, inWorkspace = false): string => {
  const source = row.cloudSource;
  const slug = source ? 'remote:' + source.source_id : row.slug;
  const variant = inWorkspace ? 'primary' : source ? 'secondary' : 'outline';
  const browse = `<a class="rx-btn rx-btn-${variant} rx-btn-sm" data-accounts-file-link="browse" data-slug="${e(row.slug)}" href="#data/files/source/${encodeURIComponent(slug)}">Browse files</a>`;
  if (!source?.authentication_connection || !CONNECTION_NAME_REGEX.test(source.authentication_connection)) return browse;
  const repair = ['google', 'onedrive', 'sharepoint', 'dropbox', 'box'].includes(source.provider) ? 'switch-file-authentication' : 'review-access';
  return browse + `<a class="rx-btn rx-btn-secondary rx-btn-sm" data-accounts-file-link="authentication" data-slug="${e(row.slug)}" href="#connections/others/${repair}/api/${encodeURIComponent(source.authentication_connection)}">Manage authentication</a>`;
};

const renderRow = (
  lane: AccountLane,
  row: AccountRow,
  workspace?: Pick<AccountsPanelState, 'detailSlug' | 'rowBusy' | 'rowError'>,
): string => {
  if (row.cloudSource && !workspace) {
    const source = row.cloudSource;
    const provider = providerLabelFor(lane, source.provider);
    return `<li class="accounts-row"><div class="accounts-row-main accounts-cloud-source"><strong class="accounts-row-name">${e(source.label)}</strong>
      <span class="accounts-row-meta">${e(provider)} · Cloud source · ${source.stale ? 'File list may be out of date' : source.last_synced_at === null ? 'Waiting for first sync' : 'Metadata available'}</span>
      <div class="accounts-form-actions">${renderFileSourceLinks(row)}</div>
    </div></li>`;
  }
  const status = displayStatusFor(row);
  const name = `<span class="accounts-row-name">${e(row.cloudSource?.label ?? row.slug)}</span>`;
  const statusText = `<span class="accounts-status" data-state="${e(status.state)}">${e(status.label)}</span>`;
  const resyncing = workspace?.rowBusy.has(`resync:${row.slug}`);
  const error = workspace && workspace.detailSlug !== row.slug && Object.hasOwn(workspace.rowError, row.slug)
    ? workspace.rowError[row.slug] : undefined;
  return `
    <li class="accounts-row" data-account-slug="${e(row.slug)}">
      <button type="button" class="accounts-row-main"
        data-action="accounts-open-detail" data-slug="${e(row.slug)}"${workspace?.detailSlug === row.slug ? ' aria-current="true"' : ''}>
        ${workspace ? `<span class="accounts-workspace-row-heading">${name}${statusText}</span>` : name}
        <span class="accounts-row-meta">
          <span class="accounts-badge">${e(providerLabelFor(lane, row.adapterType))}</span>
          ${workspace ? '' : statusText}
          ${row.sendCapable ? '<span class="accounts-badge accounts-badge--send">'+(row.managedConnectionName ? 'sending enabled' : 'can send')+'</span>' : ''}
          ${row.managedConnectionName ? '<span class="accounts-badge">' + (row.sourceAuthentication === 'direct_oauth' ? 'direct OAuth' : 'managed OAuth') + '</span>' : ''}
          ${resyncing ? '<span class="accounts-status" data-state="syncing">Re-syncing…</span>' : ''}
        </span>
        ${row.sublabel ? `<span class="accounts-row-sub">${e(row.sublabel)}</span>` : ''}
      </button>
      ${error ? `<p class="accounts-workspace-row-error" role="alert">${e(error)}</p>` : ''}
    </li>
  `;
};

const renderEmptyState = (lane: AccountLane): string => `
  <section class="accounts-empty" data-accounts-empty
    aria-labelledby="accounts-empty-${e(lane.id)}-title">
    <div class="accounts-empty-copy">
      <h2 class="accounts-empty-title" id="accounts-empty-${e(lane.id)}-title">
        ${e(lane.emptyTitle)}
      </h2>
      <p class="accounts-empty-desc">${e(lane.emptyDescription)}</p>
      <div class="accounts-empty-providers">
        <p class="accounts-empty-providers-label"
          id="accounts-empty-${e(lane.id)}-providers-label">Available options</p>
        <ul class="accounts-empty-provider-list"
          aria-labelledby="accounts-empty-${e(lane.id)}-providers-label">
          ${lane.providers
            .map((provider) => `<li>${e(provider.label)}</li>`)
            .join('')}
        </ul>
      </div>
    </div>
    <div class="accounts-empty-action">
      ${button({
        label: lane.addLabel,
        variant: 'primary',
        size: 'sm',
        action: 'accounts-open-add',
      })}
    </div>
  </section>
`;

const renderList = (lane: AccountLane, state: AccountsPanelState, inWorkspace = false): string => {
  const filters = state.filters;
  const visible = state.rows.filter(row => (!filters?.query || [row.slug, row.sublabel, row.cloudSource?.label, row.adapterType].join(' ').toLowerCase().includes(filters.query.toLowerCase()))
    && (!filters?.provider || row.adapterType === filters.provider)
    && (!filters?.status || (filters.status === 'attention' ? row.cloudSource?.stale || row.authState !== 'healthy' : row.cloudSource ? !row.cloudSource.stale : row.authState === 'healthy')));
  const filterBar = state.rows.length ? `<div class="${inWorkspace ? 'accounts-workspace-filters' : 'accounts-inventory-filters'}" role="group" aria-label="Filter connections">
    <label>Search connections<input type="search" data-acct-filter="query" value="${e(filters?.query ?? '')}" autocomplete="off"></label>
    <label>Provider<select data-acct-filter="provider"><option value="">All providers</option>${[...new Set(state.rows.map(row => row.adapterType))].map(provider => `<option value="${e(provider)}"${filters?.provider === provider ? ' selected' : ''}>${e(providerLabelFor(lane, provider))}</option>`).join('')}</select></label>
    <label>Status<select data-acct-filter="status"><option value="">All statuses</option><option value="healthy"${filters?.status === 'healthy' ? ' selected' : ''}>No recorded problems</option><option value="attention"${filters?.status === 'attention' ? ' selected' : ''}>Needs attention</option></select></label>
    ${filters?.query || filters?.provider || filters?.status ? button({ label: 'Clear filters', action: 'accounts-clear-filters', size: 'sm' }) : ''}
    <span role="status">${visible.length} of ${state.rows.length}</span></div>` : '';
  const hasSuccess = state.connectionSuccess !== null;
  const hasRecovery = state.oauthReloadRecovery !== null;
  const isEmpty = !hasSuccess
    && !hasRecovery
    && !state.loading
    && state.error === null
    && !state.cloudFilesError && !state.localFilesError
    && state.rows.length === 0;
  const fileInventoryError = lane.id === 'file' && (state.localFilesError || state.cloudFilesError);
  const retry = button({
    label: lane.id === 'mail' ? 'Refresh mailboxes' : lane.id === 'calendar' ? 'Refresh calendars' : 'Refresh file sources',
    action: 'accounts-retry-inventory', size: 'sm', ariaDisabled: state.loading, ariaBusy: state.loading,
  });
  const inventoryRetry = fileInventoryError ? '' : retry;
  let body: string;
  const rows = () => visible.length
    ? `<ul class="accounts-rows"${inWorkspace ? ' role="list"' : ''}>${visible.map(r => renderRow(lane, r, inWorkspace ? state : undefined)).join('')}</ul>`
    : inlineHint('No connections match these filters.');
  if (inWorkspace) {
    const feedback = state.error !== null ? inlineError(state.error) + inventoryRetry : '';
    body = `${feedback}${filterBar}${rows()}`;
  } else if (state.loading) {
    body = hasSuccess || hasRecovery ? '' : `
      <div class="accounts-loading-state" role="status" aria-live="polite">
        <span class="accounts-loading-dot" aria-hidden="true"></span>
        <span>Loading ${e(lane.label.toLowerCase())}…</span>
      </div>${inventoryRetry}
    `;
  } else if (state.error !== null) {
    body = inlineError(state.error) + inventoryRetry;
  } else if (isEmpty) {
    body = renderEmptyState(lane);
  } else if (state.rows.length === 0) {
    body = '';
  } else {
    body = `${filterBar}${rows()}`;
  }
  const canAdd = lane.providers.length > 0;
  const addRow = canAdd
    && !state.loading
    && state.error === null
    && state.rows.length > 0
    && (!inWorkspace || state.stage === 'list')
    ? button({
        label: `+ ${lane.addLabel}`,
        variant: 'primary',
        size: 'sm',
        action: 'accounts-open-add',
      })
    : '';
  const pending = lane.pending ? inlineHint(lane.pending) : '';
  return `
    ${renderOAuthReloadRecovery(state)}
    ${renderConnectionSuccess(lane, state)}
    ${isEmpty || state.rows.length === 0
      ? ''
      : `<header class="accounts-list-header">
          <h2 class="accounts-list-title">${e(lane.listTitle)}</h2>
          ${inWorkspace ? addRow : ''}
          <p class="accounts-blurb">${e(lane.blurb)}</p>
        </header>`}
    ${!inWorkspace && addRow ? `<div class="accounts-add-row">${addRow}</div>` : ''}
    ${lane.id === 'file' ? `<details class="accounts-cloud-connect"><summary>Connect cloud source</summary><p>Files stay with the provider. Recued mirrors their metadata and reads downloads or exports when requested.</p><div class="accounts-form-actions">${FILE_VENDOR_DECLARATIONS.map(vendor => `<a class="rx-btn rx-btn-outline rx-btn-sm" href="#connections/others/enroll/${encodeURIComponent(vendor.vendor)}">${e(vendor.display_name)}</a>`).join('')}</div></details>
      ${state.localFilesError ? inlineError(state.localFilesError) : ''}${state.cloudFilesError ? inlineError(state.cloudFilesError) : ''}
      ${fileInventoryError ? retry : ''}` : ''}
    ${body}
    ${pending}
  `;
};

/** D-413 slice 3 — the same year setting, later (ruling 4): on a mailbox's page, the settings that reach further back
 *  and the button that brings that mail in (ruling 6: no count first; the read shows how many once it has listed). Only for a mailbox whose sign-in works and
 *  that does not read all its mail yet. */
/** D-410 ruling 28 — what an IMAP mailbox's sender check says, in the owner's words, by its pin: the line, and a hint. */
export const checkerPinWords = (pin: MailCheckerPin, address: string): { readonly line: string; readonly hint?: string } => {
  switch (pin.state) {
    case 'unpinned':
      return {
        line: 'Not pinned. Recued cannot tell whether this mailbox\'s server checks who sent each email, so no sender here is'
          + ' confirmed. Each AI automation\'s reply to its mail asks you. A recipe that its mail starts asks you too, even with'
          + ' “Always allow”. An email from a tenant or a customer is handled as a stranger\'s.',
        hint: `Pinning takes one email: Recued shows a code, and you send it to ${address} from another address of yours.`,
      };
    case 'waiting':
      return {
        line: `Send an email to ${address} from another address of yours, with this code in its subject:`,
        hint: `The code works until ${formatClientDateTime(pin.expires_at, { includeSeconds: false })}. That email is yours: no`
          + ' automation answers it. Once it arrives, check again.',
      };
    case 'pinned':
      return {
        line: `Pinned. This mailbox's server checks each sender as ${pin.checker}, so a sender who passes its check is confirmed.`,
      };
    case 'no_stamp':
      return {
        line: 'Your email came with no check on it: this mailbox\'s server does not check who sends its mail, so no sender'
          + ' here can be confirmed. Each AI automation\'s reply to its mail asks you. A recipe that its mail starts asks you too,'
          + ' even with “Always allow”.',
      };
    case 'failed':
      return {
        line: pin.failure === 'foreign_check'
          ? 'Not pinned: your email was checked only by its own provider, which says nothing about this mailbox\'s server.'
            + ' Send the code from an address at another provider.'
          : pin.failure === 'own_address'
            ? 'Not pinned: that email came from this mailbox itself, which its server may not check. Send the code from'
              + ' another address of yours.'
            : pin.failure === 'expired'
              ? 'Not pinned: the code ran out before its email came.'
              : 'Not pinned: too many emails came with a wrong code, so that code no longer works.',
      };
  }
};

/** D-410 ruling 28 — on an IMAP mailbox's page, its sender check: whether its server's checker is pinned, and pinning
 *  it with an email from another of the owner's addresses carrying a code. Until it is pinned, no sender who writes here
 *  is confirmed, so each AI automation's reply to its mail asks. */
const renderCheckerPin = (row: AccountRow, state: AccountsPanelState): string => {
  const pin = row.checkerPin;
  if (pin === undefined) return '';
  const busy = state.rowBusy.has(`checker-pin:${row.slug}`);
  const words = checkerPinWords(pin, row.sublabel ?? row.slug);
  const act = (label: string, busyLabel: string, action: string, variant?: 'secondary'): string => button({
    label: busy ? busyLabel : label, action, data: { slug: row.slug }, size: 'sm', ariaDisabled: busy, ariaBusy: busy,
    ...(variant !== undefined ? { variant } : {}),
  });
  const actions = pin.state === 'waiting'
    ? [act('Check again', 'Checking…', 'accounts-checker-pin-refresh'), act('Cancel', 'Saving…', 'accounts-checker-pin-forget', 'secondary')]
    : pin.state === 'pinned'
      ? [act('Pin again', 'Starting…', 'accounts-checker-pin-start', 'secondary'), act('Forget it', 'Saving…', 'accounts-checker-pin-forget', 'secondary')]
      : [act(pin.state === 'unpinned' ? 'Pin it' : 'Pin again', 'Starting…', 'accounts-checker-pin-start')];
  return `
      <section class="accounts-checker-pin" data-accounts-checker-pin data-state="${e(pin.state)}">
        <h3 class="accounts-checker-pin-title">Sender check</h3>
        <p class="accounts-checker-pin-line">${e(words.line)}</p>
        ${pin.state === 'waiting' ? `<p class="accounts-checker-pin-code" data-accounts-checker-pin-code>${e(pin.code)}</p>` : ''}
        ${words.hint !== undefined ? inlineHint(words.hint) : ''}
        <div class="accounts-form-actions">${actions.join('')}</div>
      </section>`;
};

/** 2026-12-24 — on the page of a mailbox, over IMAP or at Outlook, that reads its inbox alone, as its setup did until then:
 *  bringing in what the owner sent, without which no email of theirs can be followed up. */
const renderSentMail = (row: AccountRow, state: AccountsPanelState): string => {
  const sent = row.mailSync?.sent_mail;
  if (sent === undefined || sent === 'on' || row.authState !== 'healthy') return '';
  const busy = state.rowBusy.has(`sent-mail:${row.slug}`);
  const why = 'Without it, Recued can’t follow up on an email you sent.';
  if (sent === 'not_found') {
    return `
      <section class="accounts-older-mail" data-accounts-sent-mail data-state="not_found">
        <h3 class="accounts-older-mail-title">Sent mail</h3>
        <p>Recued found no folder marked as Sent on this mail server, so your sent mail doesn’t come in. ${why}</p>
      </section>`;
  }
  if (!row.sentMailAddable) return '';
  return `
      <section class="accounts-older-mail" data-accounts-sent-mail data-state="off">
        <h3 class="accounts-older-mail-title">Sent mail</h3>
        <p>Your sent mail doesn’t come in. ${why}</p>
        ${inlineHint('It comes in as old mail, from where this mailbox’s history starts: it starts no recipe and sends no reply.')}
        <div class="accounts-form-actions">
          ${button({ label: busy ? 'Starting…' : 'Bring in sent mail', action: 'accounts-sent-mail-add', data: { slug: row.slug }, size: 'sm',
            ariaDisabled: busy, ariaBusy: busy })}
        </div>
      </section>`;
};

const renderOlderMail = (row: AccountRow, state: AccountsPanelState): string => {
  const history = row.mailSync?.history;
  if (!row.historyMovable || !history || row.authState !== 'healthy') return '';
  const choices = olderMailHistoryChoices(history, Date.now());
  if (choices.length === 0) return '';
  const chosen = state.historyChoice?.slug === row.slug ? state.historyChoice.value : '';
  const busy = state.rowBusy.has(`history:${row.slug}`);
  const id = `acct-older-mail-${row.slug}`;
  const hint = chosen === ''
    ? 'Recued reads only the older part, newest first. It comes in as old mail: it starts no recipe and sends no reply.'
    : 'Recued lists that mail first, then reads it newest first. This page then shows how many emails and about how long, and you can pause it.';
  const control = selectField({
    id,
    options: [
      { value: '', label: 'Choose how far back', selected: chosen === '' },
      ...choices.map((choice) => ({ ...choice, selected: choice.value === chosen })),
    ],
    data: { 'acct-history': row.slug },
    ...(busy ? { disabled: true } : {}),
  });
  return `
      <section class="accounts-older-mail" data-accounts-older-mail>
        <h3 class="accounts-older-mail-title">Bring in older mail</h3>
        ${formRow({ label: 'Further back', htmlFor: id, control, hint })}
        <div class="accounts-form-actions">
          ${button({
            label: busy ? 'Starting…' : 'Bring in older mail',
            action: 'accounts-history-set',
            data: { slug: row.slug },
            size: 'sm',
            ariaDisabled: busy || chosen === '',
            ariaBusy: busy,
          })}
        </div>
      </section>`;
};

const renderDetail = (lane: AccountLane, state: AccountsPanelState, inWorkspace = false): string => {
  const back = button({ label: inWorkspace ? 'Close details' : 'Back', size: 'sm', action: 'accounts-back-to-list' });
  const row = state.rows.find((r) => r.slug === state.detailSlug);
  if (row === undefined) {
    return `
      <div class="accounts-detail">
        ${
          state.loading
            ? '<p class="accounts-loading">Loading account…</p>'
            : inlineError('Account not found — it may have been removed.')
        }
        <div class="accounts-form-actions">
          ${back}
        </div>
      </div>
    `;
  }
  const busyKey = (op: string): boolean => state.rowBusy.has(`${op}:${row.slug}`);
  const rowErr = Object.hasOwn(state.rowError, row.slug) ? state.rowError[row.slug] : undefined;
  const status = displayStatusFor(row);
  const watch = lane.id === 'mail' ? row.mailSyncWatch : undefined;
  const lastSyncedAt = row.lastSyncedAt;
  const hasSynced = lastSyncedAt !== undefined && lastSyncedAt !== null;
  const synced =
    !hasSynced
      ? row.authState === 'healthy' && !row.cloudSource?.stale ? 'Waiting for first sync' : 'No successful sync yet'
      : inWorkspace ? formatClientDateTime(lastSyncedAt, { includeSeconds: false }) : formatClientDateTime(lastSyncedAt);
  // Re-sync is independent of authorization. A mailbox offers it once its first
  // import is done: before that, a restart would only start the import over.
  const lifecycle = !row.cloudSource && row.adapterType !== 'smtp' && (lane.id !== 'mail' || row.mailSync?.initial_sync_complete === true);
  const apiConnection = row.cloudSource?.authentication_connection ?? row.managedConnectionName;
  const title = `<h2 class="accounts-detail-title" data-accounts-detail-heading tabindex="-1">${e(row.cloudSource?.label ?? row.slug)}</h2>`;
  return `
    <div class="accounts-detail">
      ${inWorkspace ? `<header class="accounts-workspace-detail-header">${title}${back}</header>` : title}
      <dl class="accounts-detail-grid">
        <dt>Provider</dt><dd>${e(providerLabelFor(lane, row.adapterType))}</dd>
        <dt>Status</dt><dd><span class="accounts-status" data-state="${e(status.state)}">${e(status.label)}</span></dd>
        ${row.adapterType === 'ics_feed' ? '<dt>Access</dt><dd>Read-only</dd>' : ''}
        ${row.sublabel ? `<dt>Account</dt><dd>${e(row.sublabel)}</dd>` : ''}
        ${apiConnection ? `<dt>API connection</dt><dd>${e(apiConnection)}</dd>` : ''}
        ${row.adapterType === 'smtp' ? '<dt>Mail history</dt><dd>Local Sent copies only. This account does not receive mail.</dd>' : `<dt>${hasSynced ? row.mailSync ? 'Last mailbox read' : 'Last synced' : 'Sync'}</dt><dd>${e(synced)}</dd>`}
        ${row.mailSync ? `<dt>Initial sync</dt><dd>${row.mailSync.initial_sync_complete ? 'Complete' : row.mailSync.access_verified ? row.mailSync.first_read ? e(firstReadDetail(row.mailSync.first_read)) : 'Importing mail in the background' : 'Waiting for mailbox access'}</dd>` : ''}
        ${row.mailSync?.history ? `<dt>Mail history</dt><dd data-accounts-mail-history>${e(mailHistoryLabel(row.mailSync.history))}</dd>` : ''}
        ${row.mailSync?.initial_sync_complete && row.mailSync.first_read ? `<dt>Older mail</dt><dd>${e(firstReadDetail(row.mailSync.first_read))}</dd>` : ''}
        ${watch ? `<dt>Sync alerts</dt><dd>${watch.waiting_for_sync ? 'Starts after the next successful sync' : watch.enabled ? 'On' : 'Off'}</dd>` : ''}
      </dl>
      ${row.adapterType === 'ics_feed' && row.authState === 'degraded'
        ? inlineHint(hasSynced ? 'The last synced events are still available in Calendar.' : 'Check the feed link and refresh to load its events.') : ''}
      ${renderSentMail(row, state)}
      ${renderOlderMail(row, state)}
      ${renderCheckerPin(row, state)}
      ${rowErr ? inlineError(rowErr) : ''}
      ${['gmail', 'gcal', 'graph'].includes(row.adapterType) ? '<div data-account-oauth-help-host></div>' : ''}
      ${row.managedConnectionName ? inlineHint('Reconnect this account in Apps & APIs if authorization expires. Vendor permissions are checked when an action runs.') : ''}

      <div class="accounts-form-actions">
        ${row.mailSync && (!row.mailSync.initial_sync_complete || row.mailSync.first_read)
          ? button({ label: 'Check sync status', action: 'accounts-success-refresh', size: 'sm' }) : ''}
        ${row.firstReadPausable && row.mailSync?.first_read
          ? button({
              label: busyKey('first-read') ? 'Saving…' : row.mailSync.first_read.paused ? 'Resume' : 'Pause',
              action: 'accounts-first-read',
              data: { slug: row.slug },
              size: 'sm',
              ariaDisabled: busyKey('first-read'),
              ariaBusy: busyKey('first-read'),
            })
          : ''}
        ${row.passwordRepairAvailable ? button({ label: 'Update credentials', action: 'accounts-update-credentials', size: 'sm', data: { slug: row.slug } }) : ''}
        ${lane.id === 'file' ? renderFileSourceLinks(row, inWorkspace) : ''}
        ${row.folderPathChangeAvailable ? button({
          label: 'Change folder path…', action: 'accounts-folder-path', size: 'sm', data: { slug: row.slug },
          disabled: busyKey('resync') || busyKey('delete'),
        }) : ''}
        ${(row.authenticationSwitchAvailable || row.oauthAppSwitchAvailable) && ((lane.id === 'mail' && ['gmail', 'graph'].includes(row.adapterType))
          || (lane.id === 'calendar' && ['gcal', 'graph'].includes(row.adapterType)))
          ? button({ label: 'Manage authentication', action: 'accounts-manage-authentication', size: 'sm', data: { slug: row.slug } }) : ''}
        ${
          lifecycle
            ? button({
                label: row.adapterType === 'ics_feed' ? busyKey('resync') ? 'Refreshing…' : 'Refresh now'
                  : busyKey('resync') ? 'Re-syncing…' : 'Re-sync',
                size: 'sm',
                action: 'accounts-resync',
                data: { slug: row.slug },
                ariaDisabled: busyKey('resync'),
                ariaBusy: busyKey('resync'),
              })
            : ''
        }
        ${watch ? button({
          label: busyKey('sync-watch') ? 'Saving…' : watch.enabled ? 'Stop watching sync' : 'Watch sync',
          action: 'accounts-sync-watch',
          data: { slug: row.slug },
          size: 'sm',
          ariaDisabled: busyKey('sync-watch'),
          ariaBusy: busyKey('sync-watch'),
        }) : ''}
        ${row.cloudSource ? '' : button({
          label: busyKey('delete') ? 'Removing…' : 'Remove',
          variant: 'danger',
          size: 'sm',
          action: 'accounts-delete',
          data: { slug: row.slug },
          disabled: busyKey('delete'),
        })}
        ${inWorkspace ? '' : back}
      </div>
    </div>
  `;
};

/** Route presentation for a boot-owned OAuth transaction. The owner may leave
 *  without interrupting it; explicit cancellation remains available only
 *  until the authorization code is accepted. */
const renderOAuthFinishing = (
  provider: AccountProvider | undefined,
  progress: AccountsOAuthProgressStage | null,
): string => {
  const who = provider ? `your ${provider.label} account` : 'your account';
  const stage = progress ?? 'finishing';
  const canCancel = stage !== 'finishing';
  const title = stage === 'preparing'
    ? 'Preparing sign-in…'
    : stage === 'waiting_for_consent'
      ? 'Waiting for sign-in…'
      : 'Finishing connection…';
  const description = stage === 'preparing'
    ? `Recued is getting sign-in for ${who} ready. Keep the popup open; you can work elsewhere.`
    : stage === 'waiting_for_consent'
      ? `Complete sign-in for ${who} in the popup. You can keep working elsewhere; Recued will keep this connection in progress.`
      : `Sign-in for ${who} is complete. Recued is saving the connection; you can keep working elsewhere.`;
  return `
    <div class="accounts-finishing">
      <div class="accounts-finishing-progress"
           role="status" aria-live="polite" aria-atomic="true">
        <div class="accounts-finishing-spinner" aria-hidden="true"></div>
        <h3 class="accounts-finishing-title">${title}</h3>
        <p class="accounts-finishing-desc">${e(description)}</p>
      </div>
      <div class="accounts-form-actions">
        ${button({ label: 'Keep working', size: 'sm', action: 'accounts-oauth-dismiss' })}
        ${canCancel
          ? button({ label: 'Cancel sign-in', size: 'sm', action: 'accounts-oauth-cancel' })
          : ''}
      </div>
    </div>
  `;
};

/** Per-issuer, step-by-step "create your own OAuth app" guide, in a native
 *  `<details>` so it stays collapsed until the user needs it. Static text
 *  (no interpolation of untrusted input) — it references the exact redirect
 *  URI rendered above it rather than repeating the value.
 *
 *  ⛔ GOOGLE: ONLY ROUTES THAT KEEP WORKING. An External app left in Testing
 *  gets sign-ins that expire after 7 days, so it is warned against, never
 *  offered. What lasts depends on the account: Workspace → Internal; a free
 *  Gmail account with a domain its owner has verified → a published app;
 *  a free Gmail account without one → IMAP with an app password for mail, and
 *  no Google Calendar (its CalDAV takes no password). Publishing needs Branding
 *  on that verified domain, and every domain the OAuth client uses must be
 *  listed too — so a page whose callback is on a Recued domain cannot connect
 *  a published app, and says so: app.recued.com and a LAN address (recued.com),
 *  and a Pro `<handle>.recued.net` address (recued.net). The server at the
 *  owner's OWN domain takes its callback there, which they can verify.
 *  `appOrigin` is the page's own address; absent, the guide names them all.
 *
 *  ⛔ MICROSOFT IS THE OTHER WAY AROUND. A personal account makes its own app
 *  (in a directory of its own). A work or school account usually cannot: since
 *  late November 2025 Microsoft's default consent setting stops a staff member
 *  approving Mail.* or Calendars.* for any app, whoever made it, so the IT
 *  admin must register it and grant admin consent. (A tenant with its own
 *  consent policy is untouched, hence "usually".) And there is no password
 *  fallback: Outlook.com and Microsoft 365 both refuse passwords from other
 *  mail apps.
 *
 *  ⛔ AND ONLY THREE KINDS OF PAGE CAN CONNECT IT: app.recued.com,
 *  `http://localhost`, and the server's own https address (a Pro recued.net
 *  address or the owner's own domain — added 2026-09-29, as a Pro owner who
 *  opened Recued there could not connect at all). An app that takes personal
 *  accounts may not have a query string in its callback. app.recued.com's is
 *  bare (the cloud page relays a `frelay_` state to its own origin), and the
 *  other two serve their own bare callback; but a page that bounces through
 *  app.recued.com (a LAN or bare IP address) names itself in the query, and
 *  the Azure portal refuses an `http` callback at 127.0.0.1. app.recued.com's
 *  callback is the same for every owner, and Microsoft ignores the port of a
 *  localhost one, so one registered URL serves an organization. */
const oauthAppGuide = (
  issuer: OAuthAppIssuer,
  open = false,
  appOrigin?: string,
): string => {
  const loopback = appOrigin !== undefined && isLoopbackOrigin(appOrigin);
  // The server's own https address takes its callback itself, like loopback
  // (`selfServesOAuthCallback`). Its domain decides what Google allows: the
  // owner's own domain can be verified, a Pro recued.net address cannot.
  const ownHttps = appOrigin !== undefined && !loopback && selfServesOAuthCallback(appOrigin);
  const proAddress = ownHttps && isProDdnsHost(new URL(appOrigin).hostname);
  const addressStep = appOrigin === undefined
    ? 'External only — a published app needs this form open where its callback is on a domain you can verify: Recued on your own domain, or the server&rsquo;s own address, such as <code>http://127.0.0.1:7717/webclient</code>. From app.recued.com, a Pro recued.net address or a LAN address the callback is on a Recued domain, which you cannot verify.'
    : loopback
      ? 'External only — this page is open at the server&rsquo;s own address, so its callback (step 2 below) works with a published app.'
      : ownHttps && !proAddress
        ? 'External only — this page is Recued on your own domain, so its callback (step 2 below) works with a published app. Under Authorized domains in step 4, list this page&rsquo;s domain too if it is not there already, and verify it.'
        : `<strong>External only — this page cannot connect a published app.</strong> Its callback (step 2 below) is on ${proAddress ? 'recued.net, the domain of your Pro address' : 'recued.com'}, which you cannot verify. Open Recued on your own domain instead, or at the server&rsquo;s own address: <code>http://127.0.0.1:7717/webclient</code> on the server, or through a tunnel from your computer with <code>ssh -L 7717:127.0.0.1:7717 you@your-server</code>. You connect once. After that the account keeps working here too.`;
  const localhostPage = '<code>http://localhost:7717/webclient</code>';
  const tunnel = 'No screen on the server? Make a tunnel from your computer with <code>ssh -L 7717:127.0.0.1:7717 you@your-server</code> and open that address there.';
  const onLocalhost = loopback && new URL(appOrigin).hostname === 'localhost';
  const microsoftAddressStep = appOrigin === undefined
    ? `Open this form on app.recued.com, at the server&rsquo;s own https address (a Pro recued.net address or your own domain), or at ${localhostPage}. Microsoft refuses the callback of a LAN address or a bare IP address, and an <code>http</code> one at 127.0.0.1. ${tunnel} You connect once. After that the account keeps working from any address.`
    : appOrigin === OAUTH_CLOUD_CALLBACK_ORIGIN
      ? 'This page is app.recued.com, so its callback (step 2 below) works.'
      : onLocalhost
        ? 'This page is open at <code>localhost</code>, the server&rsquo;s own address, so its callback (step 2 below) works.'
        : loopback
          ? `<strong>Open this page at ${localhostPage} instead</strong>, or use app.recued.com. Microsoft refuses an <code>http</code> callback at a numbered address like this one: the Azure portal will not take it. <code>localhost</code> is the same server under another name.`
          : ownHttps
            ? 'This page is the server&rsquo;s own https address, so its callback (step 2 below) works.'
            : `<strong>This page cannot connect the app these steps make.</strong> Its callback (step 2 below) names this page&rsquo;s address after a <code>?</code>, and Microsoft refuses that for an app that takes personal accounts. Connect from app.recued.com instead, from the server&rsquo;s own https address (a Pro recued.net address or your own domain), or from the server&rsquo;s own address, ${localhostPage}. ${tunnel} You connect once. After that the account keeps working here too.`;
  const routes =
    issuer === 'google'
      ? `
      <div class="accounts-oauth-guide-routes">
        <p><strong>First, pick the way that keeps working for your account.</strong></p>
        <ul>
          <li><strong>Google Workspace</strong> (a work or school account): make the app below as <strong>Internal</strong>. There is nothing to publish, and its sign-in does not expire after 7 days — that only happens to an External app left in Testing.</li>
          <li><strong>Free Gmail, and you own a web domain:</strong> make the app below as <strong>External</strong> and publish it.</li>
          <li><strong>Free Gmail, no domain:</strong> skip the app. For mail, go back and pick <strong>IMAP / SMTP</strong>: host <code>imap.gmail.com</code>, port 993, your Gmail address, and an app password from <code>myaccount.google.com/apppasswords</code> (turn on 2-Step Verification first). To send, add SMTP host <code>smtp.gmail.com</code>, port 465. Google Calendar has no password option, so it needs Workspace or your own domain.</li>
        </ul>
      </div>`
      : `
      <div class="accounts-oauth-guide-routes">
        <p><strong>First, check which kind of account you have.</strong></p>
        <ul>
          <li><strong>Personal account</strong> (Outlook.com, Hotmail, Live): make the app below yourself. It lives in a Microsoft Entra directory of your own. No directory yet? Sign up for a free Azure account first. You approve the app yourself when you sign in.</li>
          <li><strong>Work or school account</strong> (Microsoft 365): an admin must make the app and approve it. Microsoft&rsquo;s default setting stops everyone else from approving an app that reads mail or calendars, whoever made it. The admin needs one of these roles: Global Administrator, Privileged Role Administrator, Cloud Application Administrator or Application Administrator. They make one app for the whole organization. Do the first step below, then send them this page and the callback URL shown in step 2 below. They send back the Client ID and secret, and everyone in the organization connects with the same two. Hold one of those roles yourself? Follow the steps below.</li>
          <li><strong>No password option:</strong> Outlook.com and Microsoft 365 no longer let other mail apps sign in with a password, so IMAP / SMTP cannot reach them.</li>
        </ul>
      </div>`;
  const steps =
    issuer === 'google'
      ? [
          'Open the Google Cloud Console and create (or pick) a project.',
          'Under APIs &amp; Services → Library, enable the Gmail API (and the Google Calendar API if you will sync calendars).',
          'Open Google Auth Platform → Audience. Google Workspace account: choose <strong>Internal</strong>, then skip to step 7. Free Gmail account: choose <strong>External</strong>.',
          'External only — open <strong>Branding</strong>. Fill in the app name, your support email and the developer contact. Leave the logo empty. Add a home page link and a privacy policy link (and terms, if you have them), on a site at your own domain. Under Authorized domains, add that domain and verify it in Google Search Console. Do not add recued.com: you cannot verify it, and Google will not publish an app that lists it.',
          'External only — go to Audience → <strong>Publish app</strong>, so its status is <strong>In production</strong>. Do NOT leave it in Testing: Google makes its sign-ins <strong>expire after 7 days</strong>, so your mail sync would stop every week. At sign-in Google shows "Google hasn&rsquo;t verified this app". Choose <strong>Advanced</strong>, then <strong>Go to <em>your app&rsquo;s name</em> (unsafe)</strong>. &ldquo;Unsafe&rdquo; is Google&rsquo;s word for any app it has not reviewed; this one is yours and talks only to your own server. Then allow the access it asks for. Unverified apps are capped at 100 users.',
          addressStep,
          'Go to Credentials → Create credentials → OAuth client ID → Web application.',
          'Under Authorized redirect URIs, add the exact callback URL shown in step 2 below.',
          'Create it, then copy the Client ID and Client secret into step 3 below.',
        ]
      : [
          microsoftAddressStep,
          'Open the Azure portal → Microsoft Entra ID → App registrations → New registration. (Personal account with no directory yet: sign up for a free Azure account first.) Under "Supported account types" choose "Accounts in any organizational directory and personal Microsoft accounts". Recued signs in through Microsoft&rsquo;s shared /common address, so the other choices fail at sign-in: a personal account cannot use an organizations-only app ("not enabled for consumers"), and nobody can use a single-tenant app (AADSTS50194). An admin making the app for a work or school account picks this option too.',
          'Under "Redirect URI" pick the Web platform (NOT "Single-page application" — Web uses the client-secret flow Recued needs), paste the exact callback URL shown in step 2 below, then Register.',
          'Open API permissions → Add a permission → Microsoft Graph → Delegated permissions. Add <strong>Mail.Read</strong>, <strong>offline_access</strong> and <strong>User.Read</strong> — all three are required, and without offline_access there is no refresh token, so syncing stops about an hour after you connect. Then add <strong>Mail.Send</strong> if you want Recued to send mail, and <strong>Calendars.ReadWrite</strong> if you tick "Also connect Calendar". Entra only issues a scope the app registration lists, so a permission missing here cannot be granted at sign-in no matter what you tick on the form.',
          '<strong>Work or school account:</strong> on the same API permissions page, the admin chooses <strong>Grant admin consent</strong> for the organization. Greyed out? You do not hold one of the roles above; that is your organization&rsquo;s policy, not a fault in Recued, so send this page to someone who does. Without this consent, sign-in stops at "Need admin approval". Some organizations show "Approval required" instead: send the request it offers, then connect again once an admin approves. A personal account skips this step.',
          'Open Certificates &amp; secrets → New client secret, then copy its Value immediately (it is shown only once). For a work or school account, the admin sends this Value and the Client ID to each person who connects. The secret names the app, not a person: it opens no mailbox without that person&rsquo;s own sign-in.',
          'From the Overview page copy the Application (client) ID, and paste it plus the secret Value into step 3 below.',
        ];
  const provider = OAUTH_ISSUER_LABEL[issuer];
  const providerConsole = OAUTH_ISSUER_CONSOLE[issuer];
  return `
    <details class="accounts-oauth-guide"${open ? ' open' : ''}>
      <summary>${open ? '1. ' : ''}Create a ${e(provider)} OAuth app</summary>
      <a class="accounts-oauth-console-link" href="${e(providerConsole.href)}"
        target="_blank" rel="noopener noreferrer"
        aria-label="${e(providerConsole.label)} (opens in a new tab)">
        ${e(providerConsole.label)} <span aria-hidden="true">↗</span>
      </a>
      ${routes}
      <ol class="accounts-oauth-guide-steps">
        ${steps.map((s) => `<li>${s}</li>`).join('')}
      </ol>
    </details>
  `;
};

export interface AccountsPanelProps {
  state: AccountsPanelState;
  /** An opt-in presentation for the webclient's wide foundational account views. */
  desktopAccountWorkspace?: boolean;
}

/** Pure renderer for ONE foundational-account lane — the active stage
 *  (list / provider-picker / form / detail). The unified
 *  `[Mail · Calendar · Files · Apps & APIs]` tab bar lives in the
 *  webclient route (it spans this panel + the separate `connection.*`
 *  enroll panel), so this renderer draws lane content only. */
/** Removal prompt. Mirrors the `connection.*` lane's dialog (same modal shape,
 *  same Cancel / danger-Remove pair) so the two Connections surfaces behave
 *  identically.
 *
 *  The copy states what removal ACTUALLY does, which is narrower than "delete":
 *  the server stops syncing and forgets the sign-in, but everything already
 *  pulled into the warehouse stays (`onDeleted` only stops the live collection —
 *  it does not drop the collection's table). Saying "this deletes your mail"
 *  would be a scarier lie; saying nothing leaves people guessing.
 *
 *  ⛔ A LOCAL FOLDER IS THE EXCEPTION (2026-10-10). Its records mirror the files
 *  on disk, and removing it DROPS them (`watched-folders.ts` `drop`): kept, they
 *  would answer searches for files Recued can no longer read. It has no sign-in
 *  either. The account copy said both the opposite way. */
const renderAccountsDeleteConfirm = (state: AccountsPanelState): string => {
  const dc = state.deleteConfirm;
  if (dc === null) return '';
  return `
    <div class="accounts-delete-backdrop" data-accounts-delete-backdrop>
      <div class="accounts-delete-confirm" role="dialog" aria-modal="true"
           aria-label="Remove account ${e(dc.slug)}"
           data-accounts-delete-dialog tabindex="-1">
        <h3 class="accounts-delete-title">Remove ${e(dc.slug)}?</h3>
        <p class="accounts-delete-body">${dc.localFolder
          ? `
          Recued stops watching this folder and removes what it recorded about
          its files. The files stay in the folder, untouched. Adding the folder
          again records them again.`
          : `
          Recued stops syncing this ${e(dc.providerLabel)} account and forgets its
          sign-in. Everything already synced stays in your warehouse. Reconnecting
          means signing in again.`}
        </p>
        <div class="accounts-delete-actions">
          ${button({
            label: 'Cancel',
            size: 'sm',
            action: 'accounts-delete-cancel',
            ariaDisabled: dc.deleting,
          })}
          ${button({
            label: dc.deleting ? 'Removing…' : 'Remove',
            size: 'sm',
            variant: 'danger',
            action: 'accounts-delete-confirm',
            data: { slug: dc.slug },
            ariaDisabled: dc.deleting,
            ariaBusy: dc.deleting,
          })}
        </div>
      </div>
    </div>
  `;
};

export const renderAccountsPanel = (props: AccountsPanelProps): string => {
  const { state, desktopAccountWorkspace } = props;
  const lane = findAccountLane(state.lane) ?? ACCOUNT_LANES[0]!;
  const inWorkspace = desktopAccountWorkspace && state.rows.length > 0
    && !state.oauthFinishing && state.oauthReloadRecovery === null && state.connectionSuccess === null
    && (state.stage === 'list' || state.stage === 'detail');
  const authentication = state.stage === 'detail' && state.authenticationManagement?.slug === state.detailSlug ? (() => {
    const row = state.rows.find(r => r.slug === state.detailSlug);
    return row ? renderAuthenticationManagement({ prefix: 'accounts', action: state.authenticationManagement!.action,
      current: row.sourceAuthentication === 'broker' ? 'Broker sign-in' : 'Recued direct OAuth', account: row.sublabel,
      canChangeApp: row.oauthAppSwitchAvailable === true && !row.managedConnectionName,
      ...((state.lane === 'mail' || state.lane === 'calendar') ? { historyScope: { kind: 'collection' as const, platform: state.lane, slug: row.slug } } : {}),
      canChangeMethod: row.authenticationSwitchAvailable === true, busy: state.authenticationManagementBusy })
      + (row.managedConnectionName && state.authenticationManagement!.action === 'reauthorize'
        ? '<p>Re-authorize the saved API connection shared by this account. Review its linked connections before applying.</p>'
          + button({ label: 'Continue to current sign-in', action: 'accounts-open-managed-connection', size: 'sm' }) : '') : '';
  })() : '';
  const detailTools = `
    <div data-account-password-host></div>
    <div data-collection-authentication-host></div>
    <div data-collection-oauth-app-host></div>`;

  let stageHtml: string;
  if (inWorkspace) {
    const accountName = { mail: 'Mailbox', calendar: 'Calendar', file: 'File source' }[lane.id];
    stageHtml = `
      <section class="accounts-workspace-roster" aria-label="${e(lane.listTitle)}"${state.loading ? ' aria-busy="true"' : ''}>
        ${renderList(lane, state, true)}
      </section>
      <section class="accounts-workspace-inspector" aria-label="${accountName} details" data-accounts-workspace-inspector="${e(state.detailSlug ?? '')}">
        ${state.stage === 'detail'
          ? renderDetail(lane, state, true) + authentication + detailTools
          : `<p class="accounts-workspace-inspector-empty">Select a ${accountName.toLowerCase()} to review its sync status.</p>`}
      </section>`;
  } else if (state.oauthFinishing) {
    // Overlays the OAuth `form` for the whole connect span (popup-open through
    // the code-exchange) — see `renderOAuthFinishing`.
    const provider =
      state.providerId !== null ? findAccountProvider(lane, state.providerId) : undefined;
    stageHtml = renderOAuthFinishing(provider, state.oauthProgressStage);
  } else if (state.stage === 'provider-picker') {
    stageHtml = renderProviderPicker(lane, state.calendarFeedSupported === true);
  } else if (state.stage === 'form') {
    const provider =
      state.providerId !== null ? findAccountProvider(lane, state.providerId) : undefined;
    stageHtml =
      provider !== undefined
        ? renderProviderForm(lane, provider, state)
        : renderList(lane, state);
  } else if (state.stage === 'detail') {
    stageHtml = renderDetail(lane, state);
  } else {
    stageHtml = renderList(lane, state);
  }

  return `
    <div class="accounts-panel" data-accounts-lane="${e(state.lane)}">
      <div class="accounts-stage"${inWorkspace ? ' data-accounts-workspace' : ''}>${stageHtml}</div>
      ${state.bulkOAuthAppSwitchAvailable && state.stage === 'list' && !state.oauthFinishing && ['mail', 'calendar'].includes(state.lane)
        && state.rows.some(row => ['gmail', 'gcal', 'graph'].includes(row.adapterType) && !row.managedConnectionName)
        ? button({ label: 'Switch OAuth app for several accounts', action: 'accounts-bulk-switch-oauth-app', size: 'sm' }) : ''}
      ${inWorkspace ? '' : authentication}
      <div data-bulk-collection-oauth-app-host></div>
      ${inWorkspace || state.stage === 'list' && !state.oauthFinishing ? '<div data-accounts-list-footer-host></div>' : ''}
      ${inWorkspace ? '' : detailTools}
      ${renderAccountsDeleteConfirm(state)}
    </div>
  `;
};

// ════════════════════════════════════════════════════════════════
// Styles (scoped to [data-accounts-lane])
// ════════════════════════════════════════════════════════════════

export const ACCOUNTS_PANEL_STYLES = `
${AUTHENTICATION_MANAGEMENT_STYLES}
.accounts-panel { min-width: 0; display: grid; gap: 14px; }
.accounts-panel > div:empty,
.accounts-panel > [data-accounts-list-footer-host]:not(:has(> :not([hidden]))) { display: none; }
.accounts-inventory-filters{display:flex;flex-wrap:wrap;align-items:end;gap:10px;margin:12px 0;font-size:13px}
:is(.accounts-inventory-filters, .accounts-workspace-filters) label,.accounts-password-repair label{display:grid;gap:5px;min-width:0}
:is(.accounts-inventory-filters, .accounts-workspace-filters) :is(input, select),.accounts-password-repair input{box-sizing:border-box;max-width:100%;min-width:0;font:inherit;padding:9px;border:1px solid var(--border);border-radius:7px;background:var(--surface);color:var(--fg)}
.accounts-inventory-filters label:first-child{flex:1 1 180px}.accounts-cloud-connect{margin:12px 0;font-size:13px}.accounts-cloud-connect summary{cursor:pointer;font-size:14px;font-weight:600}.accounts-cloud-connect p{color:var(--fg-muted)}
.accounts-password-repair{border:1px solid var(--border);padding:16px;border-radius:10px;overflow-wrap:anywhere;font-size:13px;line-height:1.5}.accounts-password-repair h3{margin-top:0;font-size:16px}.accounts-password-repair form{display:grid;gap:12px}
.accounts-password-repair p{color:var(--fg-muted);font-weight:400}.accounts-password-repair label{font-weight:500}
.accounts-cloud-source{cursor:default}.accounts-cloud-source:hover{background:transparent}.accounts-cloud-source .accounts-row-meta{font-size:12px;color:var(--fg-muted);line-height:1.5}
.accounts-delete-backdrop {
  box-sizing: border-box; min-width: 0; max-width: 100%;
  position: fixed; inset: 0; z-index: 40;
  display: grid; place-items: center;
  padding: 24px; background: rgba(24, 24, 27, 0.45);
}
.accounts-delete-confirm {
  box-sizing: border-box; min-width: 0; max-width: 100%;
  width: min(420px, 100%);
  display: grid; gap: 12px; padding: 20px;
  border: 1px solid var(--border); border-radius: 14px;
  background: var(--surface);
  box-shadow: 0 12px 32px rgba(24, 24, 27, 0.18);
}
.accounts-delete-title {
  min-width: 0; margin: 0; overflow-wrap: anywhere; font-size: 15px;
}
.accounts-delete-body {
  min-width: 0; margin: 0; overflow-wrap: anywhere;
  color: var(--muted); font-size: 13px; line-height: 1.5;
}
.accounts-delete-actions {
  min-width: 0; display: flex; gap: 8px; justify-content: flex-end; flex-wrap: wrap;
}
.accounts-stage { min-width: 0; }
.accounts-list-header { margin: 0 0 10px; }
.accounts-list-title {
  margin: 0 0 3px; color: var(--fg-strong, var(--fg));
  font-size: 16px; line-height: 1.3; font-weight: 680;
}
.accounts-blurb { margin: 0; color: var(--muted); font-size: 13px; }
.accounts-empty {
  position: relative; overflow: hidden;
  display: grid; grid-template-columns: minmax(0, 1fr) auto;
  align-items: center; gap: 24px;
  padding: 24px 24px 24px 27px;
  border: 1px solid var(--border); border-radius: 14px;
  background: var(--surface);
  box-shadow: 0 1px 2px rgba(24, 24, 27, 0.04);
}
.accounts-empty::before {
  content: ''; position: absolute; inset: 0 auto 0 0; width: 3px;
  background: var(--accent);
}
.accounts-empty-copy { min-width: 0; }
.accounts-empty-title {
  margin: 0; color: var(--fg-strong, var(--fg));
  font-size: 18px; line-height: 1.3; font-weight: 680;
}
.accounts-empty-desc {
  max-width: 650px; margin: 6px 0 0;
  color: var(--muted); font-size: 13px; line-height: 1.55;
}
.accounts-empty-providers { margin-top: 14px; }
.accounts-empty-providers-label {
  display: block; margin-bottom: 7px;
  color: var(--muted); font-size: 11px; font-weight: 650;
  letter-spacing: 0.04em; text-transform: uppercase;
}
.accounts-empty-provider-list {
  list-style: none; display: flex; flex-wrap: wrap; gap: 6px;
  margin: 0; padding: 0;
}
.accounts-empty-provider-list li {
  padding: 4px 9px; border: 1px solid var(--border); border-radius: 999px;
  background: var(--surface-sunk); color: var(--fg); font-size: 11px;
  font-weight: 600; line-height: 1.3;
}
.accounts-empty-action { flex: 0 0 auto; }
.accounts-loading-state {
  display: flex; align-items: center; gap: 9px;
  min-height: 72px; padding: 0 2px;
  color: var(--muted); font-size: 13px;
}
.accounts-loading-dot {
  width: 8px; height: 8px; flex: 0 0 auto; border-radius: 50%;
  background: var(--accent); animation: accounts-loading-pulse 1.2s ease-in-out infinite;
}
@keyframes accounts-loading-pulse {
  0%, 100% { opacity: 0.35; transform: scale(0.86); }
  50% { opacity: 1; transform: scale(1); }
}
.accounts-oauth-recovery {
  position: relative; overflow: hidden;
  display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 14px;
  margin-bottom: 16px; padding: 18px 20px;
  border: 1px solid var(--border-strong); border-radius: 14px;
  background: var(--surface-sunk);
}
.accounts-oauth-recovery::before {
  content: ''; position: absolute; inset: 0 auto 0 0; width: 3px;
  background: var(--warn, #ef6c00);
}
.accounts-oauth-recovery-icon {
  display: grid; place-items: center; width: 34px; height: 34px;
  border-radius: 50%; background: var(--surface); color: var(--warn, #ef6c00);
  font-size: 20px; font-weight: 750; line-height: 1;
}
.accounts-oauth-recovery-content { min-width: 0; }
.accounts-oauth-recovery-eyebrow {
  margin: 0; color: var(--muted); font-size: 10px; line-height: 1.3;
  font-weight: 750; letter-spacing: 0.075em; text-transform: uppercase;
}
.accounts-oauth-recovery-title {
  margin: 4px 0 0; color: var(--fg-strong, var(--fg));
  font-size: 16px; line-height: 1.35; font-weight: 700;
}
.accounts-oauth-recovery-desc,
.accounts-oauth-recovery-error {
  margin: 7px 0 0; color: var(--fg); font-size: 13px; line-height: 1.5;
}
.accounts-oauth-recovery-error { color: var(--danger); }
.accounts-oauth-recovery-actions {
  display: flex; align-items: center; gap: 9px; flex-wrap: wrap; margin-top: 13px;
}
.accounts-success {
  position: relative; overflow: hidden;
  display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 14px;
  margin-bottom: 16px; padding: 19px 20px;
  border: 1px solid var(--border-strong); border-radius: 14px;
  background:
    linear-gradient(135deg, var(--accent-weak), transparent 58%),
    var(--surface);
  box-shadow: 0 4px 16px rgba(24, 24, 27, 0.06);
}
.accounts-success::before {
  content: ''; position: absolute; inset: 0 auto 0 0; width: 3px;
  background: var(--accent);
}
.accounts-success:focus {
  outline: 2px solid var(--accent); outline-offset: 2px;
}
.accounts-success-icon {
  display: grid; place-items: center; width: 34px; height: 34px;
  border-radius: 50%; background: var(--accent); color: var(--on-accent);
  font-size: 17px; font-weight: 800; line-height: 1;
}
.accounts-success-content, .accounts-success-live { min-width: 0; }
.accounts-success-heading {
  display: flex; align-items: center; justify-content: space-between;
  gap: 10px; flex-wrap: wrap;
}
.accounts-success-eyebrow {
  margin: 0; color: var(--muted); font-size: 10px; line-height: 1.3;
  font-weight: 750; letter-spacing: 0.075em; text-transform: uppercase;
}
.accounts-success-badge {
  display: inline-flex; align-items: center; gap: 6px;
  padding: 3px 8px; border: 1px solid var(--border); border-radius: 999px;
  background: var(--surface); color: var(--fg); font-size: 10px;
  line-height: 1.35; font-weight: 700;
}
.accounts-success-badge::before {
  content: ''; width: 6px; height: 6px; flex: 0 0 auto;
  border-radius: 50%; background: currentColor;
}
.accounts-success-badge[data-state='checking']::before,
.accounts-success-badge[data-state='pending']::before,
.accounts-success-badge[data-state='syncing']::before { background: var(--accent); }
.accounts-success-badge[data-state='ready'] { color: var(--ok, #2e7d32); }
.accounts-success-badge[data-state='attention'] { color: var(--danger); }
.accounts-success-badge[data-state='unknown'] { color: var(--warn); }
.accounts-success-title {
  margin: 4px 0 0; color: var(--fg-strong, var(--fg));
  font-size: 17px; line-height: 1.35; font-weight: 700;
}
.accounts-success-identity {
  margin: 3px 0 0; overflow-wrap: anywhere; color: var(--fg);
  font-size: 12px; line-height: 1.45; font-weight: 620;
}
.accounts-success-desc {
  margin: 9px 0 0; color: var(--fg); font-size: 13px; line-height: 1.5;
}
.accounts-success-detail {
  margin: 2px 0 0; color: var(--muted); font-size: 12px; line-height: 1.5;
}
.accounts-success-actions {
  display: flex; align-items: center; gap: 9px; flex-wrap: wrap; margin-top: 14px;
}
.accounts-rows { min-width: 0; list-style: none; margin: 0; padding: 0; display: grid; gap: 8px; }
.accounts-row { min-width: 0; border: 1px solid var(--border); border-radius: 8px; background: var(--surface); }
.accounts-row-main {
  box-sizing: border-box; min-width: 0; max-width: 100%;
  appearance: none; width: 100%; text-align: left; background: transparent;
  border: 0; padding: 12px 14px; font: inherit; color: var(--fg);
  cursor: pointer; display: grid; gap: 4px;
}
.accounts-row-main:hover { background: var(--surface-subtle); }
.accounts-row-name {
  min-width: 0; overflow-wrap: anywhere; font-weight: 650; font-size: 14px;
}
.accounts-row-meta { min-width: 0; display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.accounts-row-sub {
  min-width: 0; overflow-wrap: anywhere; color: var(--muted); font-size: 12px;
}
.accounts-badge {
  min-width: 0; max-width: 100%; overflow-wrap: anywhere;
  font-size: 11px; font-weight: 600; padding: 2px 7px; border-radius: 999px;
  background: var(--surface-sunk); color: var(--muted); border: 1px solid var(--border);
}
.accounts-badge--send { color: var(--accent); }
.accounts-status { font-size: 12px; font-weight: 600; color: var(--muted); }
.accounts-status[data-state='healthy'] { color: var(--ok, #2e7d32); }
.accounts-status[data-state='syncing'] { color: var(--accent); }
.accounts-status[data-state='expired'],
.accounts-status[data-state='unauthorized'] { color: var(--danger, #c62828); }
.accounts-status[data-state='degraded'] { color: var(--warn, #ef6c00); }
.accounts-add-row { margin-top: 4px; }
.accounts-panel > [data-action='accounts-bulk-switch-oauth-app'] { justify-self: start; }
.accounts-picker-grid { display: grid; gap: 10px; grid-template-columns: repeat(auto-fill, minmax(220px, 1fr)); }
.accounts-picker-card {
  appearance: none; text-align: left; cursor: pointer; display: grid; gap: 4px;
  padding: 14px; border: 1px solid var(--border); border-radius: 10px;
  background: var(--surface); font: inherit; color: var(--fg);
}
.accounts-picker-card:hover { border-color: var(--accent); }
.accounts-picker-card-desc { color: var(--muted); font-size: 12px; }
.accounts-picker-title, .accounts-form-title { margin: 0 0 4px; font-size: 16px; font-weight: 650; }
.accounts-form-desc { margin: 0 0 12px; color: var(--muted); font-size: 13px; }
.accounts-form--oauth { max-width: 780px; }
.accounts-form-section-title {
  margin: 18px 0 9px; color: var(--fg); font-size: 12px; font-weight: 700;
  letter-spacing: 0.035em; text-transform: uppercase;
}
.accounts-form-fields { display: grid; gap: 12px; }
.accounts-form-actions { display: flex; gap: 8px; margin-top: 14px; flex-wrap: wrap; }
.accounts-calendar-feed { max-width: 620px; }
.accounts-calendar-feed .accounts-form-fields { gap: 10px; }
.accounts-calendar-feed .accounts-form-fields input { scroll-margin-bottom: 72px; }
.accounts-calendar-feed .rx-msg-error { margin: 0; }
.accounts-calendar-feed-preview {
  min-width: 0; margin-top: 14px; padding: 12px 14px;
  border: 1px solid var(--border); border-radius: var(--wc-radius-lg, 12px); background: var(--surface-subtle);
}
.accounts-calendar-feed-preview h3 { margin: 0 0 6px; font-size: 14px; scroll-margin-bottom: 132px; }
.accounts-calendar-feed-preview p { margin: 0; color: var(--muted); font-size: 13px; }
.accounts-calendar-feed-preview ul { margin: 0; padding: 0; list-style: none; }
.accounts-calendar-feed-preview li { display: grid; gap: 3px; padding: 8px 0; }
.accounts-calendar-feed-preview li + li { border-top: 1px solid var(--border); }
.accounts-calendar-feed-event-title { min-width: 0; overflow-wrap: anywhere; font-size: 13px; font-weight: 600; }
.accounts-calendar-feed-preview time { min-width: 0; color: var(--muted); font-size: 12px; }
.accounts-calendar-feed-controls {
  position: sticky; bottom: 0; z-index: 1; display: grid; gap: 8px;
  margin-top: 10px; padding: 8px 0 max(8px, env(safe-area-inset-bottom));
  border-top: 1px solid var(--border); background: var(--surface);
}
.accounts-calendar-feed-controls .accounts-form-actions { margin: 0; }
@media (min-width: 1100px) and (hover: hover) and (pointer: fine) {
  .accounts-calendar-feed { max-width: none; }
  .accounts-calendar-feed-layout {
    display: grid; grid-template-columns: minmax(310px, 0.8fr) minmax(0, 1.2fr);
    grid-template-rows: max-content 1fr; grid-template-areas: 'fields preview' 'actions preview';
    gap: 0 24px; align-items: start;
  }
  .accounts-calendar-feed-layout .accounts-form-fields { grid-area: fields; }
  .accounts-calendar-feed-preview { grid-area: preview; margin: 0; padding: 12px 16px; }
  .accounts-calendar-feed-preview h3 { scroll-margin-bottom: 16px; }
  .accounts-calendar-feed-preview li {
    grid-template-columns: minmax(0, 1fr) minmax(152px, 30%); align-items: baseline; gap: 12px;
  }
  .accounts-calendar-feed-controls {
    grid-area: actions; position: static; padding: 0; border: 0; background: transparent;
  }
}
.accounts-finishing { display: grid; gap: 12px; justify-items: center; text-align: center; padding: 28px 0; }
.accounts-finishing-progress { display: grid; gap: 12px; justify-items: center; }
.accounts-finishing-spinner {
  width: 28px; height: 28px; border-radius: 50%;
  border: 3px solid var(--border); border-top-color: var(--accent);
  animation: accounts-spin 0.8s linear infinite;
}
@keyframes accounts-spin { to { transform: rotate(360deg); } }
@media (prefers-reduced-motion: reduce) {
  .accounts-finishing-spinner, .accounts-loading-dot { animation: none; }
}
.accounts-finishing-title { margin: 0; font-size: 16px; font-weight: 650; }
.accounts-finishing-desc { margin: 0; color: var(--muted); font-size: 13px; }
.accounts-oauth-app {
  display: grid; gap: 14px; margin-top: 20px;
  padding: 16px; border: 1px solid var(--border); border-radius: 12px;
  background: var(--surface);
}
.accounts-oauth-app--ready {
  border-color: var(--border-strong);
  background: var(--accent-weak);
}
.accounts-oauth-app--setup { background: var(--surface-sunk); }
.accounts-oauth-app-header {
  display: flex; align-items: flex-start; gap: 11px; min-width: 0;
}
.accounts-oauth-app-title {
  margin: 0; color: var(--fg-strong, var(--fg));
  font-size: 14px; line-height: 1.35; font-weight: 680;
}
.accounts-oauth-app-desc {
  margin: 3px 0 0; color: var(--muted); font-size: 12px; line-height: 1.5;
}
.accounts-oauth-state-icon {
  display: grid; place-items: center; flex: 0 0 auto;
  width: 24px; height: 24px; border-radius: 50%;
  background: var(--accent); color: var(--on-accent); font-size: 13px; font-weight: 800;
}
.accounts-oauth-setup-badge {
  flex: 0 0 auto; padding: 4px 8px; border-radius: 999px;
  background: var(--accent-weak); color: var(--accent);
  font-size: 10px; line-height: 1.3; font-weight: 750;
  letter-spacing: 0.04em; text-transform: uppercase;
}
.accounts-oauth-shared-note {
  margin: -2px 0 0; padding: 9px 10px; border-radius: 8px;
  background: var(--surface); color: var(--muted); font-size: 12px; line-height: 1.45;
}
.accounts-oauth-manage {
  border-top: 1px solid var(--border); padding-top: 11px;
}
.accounts-oauth-manage > summary,
.accounts-oauth-guide > summary {
  cursor: pointer; color: var(--fg); font-size: 12px; font-weight: 650;
}
.accounts-oauth-manage-body {
  display: grid; gap: 14px; margin-top: 13px;
}
.accounts-oauth-credentials,
.accounts-oauth-callback { display: grid; gap: 7px; }
.accounts-oauth-step-title {
  margin: 0; color: var(--fg); font-size: 12px; line-height: 1.4; font-weight: 700;
}
.accounts-oauth-step-desc {
  margin: -3px 0 0; color: var(--muted); font-size: 11px; line-height: 1.45;
}
.accounts-oauth-callback-row {
  display: grid; grid-template-columns: minmax(0, 1fr) auto;
  align-items: stretch; gap: 8px;
}
.accounts-oauth-redirect {
  display: block; min-width: 0; overflow-wrap: anywhere;
  padding: 8px 10px; border: 1px solid var(--border); border-radius: 7px;
  background: var(--surface-sunk);
  font-family: var(--font-mono, ui-monospace, SFMono-Regular, Menlo, monospace);
  font-size: 11px; line-height: 1.4;
}
.accounts-oauth-app .accounts-form-fields { gap: 12px; }
.accounts-oauth-guide {
  border: 1px solid var(--border); border-radius: 8px;
  background: var(--surface); padding: 9px 11px;
}
.accounts-oauth-console-link {
  display: inline-flex; align-items: center; gap: 4px; margin-top: 10px;
  color: var(--accent); font-size: 12px; line-height: 1.4; font-weight: 650;
  text-decoration: none;
}
.accounts-oauth-console-link:hover { text-decoration: underline; }
.accounts-oauth-console-link:focus-visible {
  border-radius: 3px; outline: 2px solid var(--accent); outline-offset: 3px;
}
.accounts-oauth-guide-steps {
  margin: 10px 0 2px; padding-left: 20px; display: grid; gap: 8px;
  color: var(--muted); font-size: 12px; line-height: 1.5;
}
.accounts-oauth-guide-routes {
  margin: 10px 0 0; padding: 8px 10px; border-radius: 7px;
  background: var(--surface-sunk); color: var(--fg); font-size: 12px; line-height: 1.5;
}
.accounts-oauth-guide-routes p { margin: 0 0 4px; }
.accounts-oauth-guide-routes ul { margin: 0; padding-left: 18px; display: grid; gap: 5px; }
.accounts-oauth-guide-steps li,
.accounts-oauth-guide-routes li { min-width: 0; overflow-wrap: anywhere; }
.accounts-oauth-guide code {
  font-family: var(--font-mono, ui-monospace, SFMono-Regular, Menlo, monospace);
  font-size: 11px; overflow-wrap: anywhere;
}
.accounts-detail { min-width: 0; }
.accounts-detail-title {
  min-width: 0; margin: 0 0 10px; overflow-wrap: anywhere;
  font-size: 16px; font-weight: 650;
}
.accounts-detail-grid {
  min-width: 0; display: grid; grid-template-columns: max-content minmax(0, 1fr);
  gap: 6px 16px; margin: 0; font-size: 13px;
}
.accounts-detail-grid dt { color: var(--muted); }
.accounts-detail-grid dd { min-width: 0; margin: 0; overflow-wrap: anywhere; }
.accounts-older-mail { min-width: 0; margin-top: 14px; padding-top: 12px; border-top: 1px solid var(--border); }
.accounts-older-mail-title { margin: 0 0 8px; font-size: 13px; font-weight: 650; }
.accounts-checker-pin { min-width: 0; margin-top: 14px; padding-top: 12px; border-top: 1px solid var(--border); }
.accounts-checker-pin-title { margin: 0 0 8px; font-size: 13px; font-weight: 650; }
.accounts-checker-pin-line { margin: 0 0 8px; font-size: 13px; overflow-wrap: anywhere; }
.accounts-checker-pin-code { margin: 0 0 8px; font: 600 20px/1.2 ui-monospace, SFMono-Regular, Menlo, monospace; letter-spacing: 0.12em; }
/* As wide as its longest setting, not the page: a 950px select for "3 years" reads as a text box. */
.accounts-older-mail .rx-select { width: auto; max-width: 100%; justify-self: start; }
.accounts-stage[data-accounts-workspace] {
  --accounts-workspace-pane-height: clamp(20rem, calc(100dvh - var(--wc-header-height, 64px) - var(--wc-connection-banner-h, 0px) - 14.5rem), 48rem);
  display: grid;
  grid-template-columns: minmax(17rem, 36%) minmax(0, 1fr);
  align-items: start;
  gap: var(--wc-space-lg, 24px);
}
.accounts-workspace-roster {
  min-width: 0;
  max-height: var(--accounts-workspace-pane-height);
  display: flex;
  flex-direction: column;
}
.accounts-workspace-roster > :not(.accounts-rows) { flex: none; }
.accounts-workspace-roster .accounts-list-header {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: center;
  gap: 4px 12px;
  margin: 0;
}
.accounts-workspace-roster .accounts-list-title { min-height: var(--wc-control-h, 40px); display: flex; align-items: center; margin: 0; }
.accounts-workspace-roster .accounts-blurb { grid-column: 1 / -1; }
.accounts-workspace-filters { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px 12px; margin: 12px 0 8px; font-size: 13px; }
.accounts-workspace-filters label { font-size: 12px; font-weight: 600; color: var(--muted); }
.accounts-workspace-filters label:first-child { grid-column: 1 / -1; }
.accounts-workspace-filters :is(input, select) { width: 100%; min-height: var(--wc-control-h, 40px); font-size: 13px; font-weight: 400; }
.accounts-workspace-filters button { justify-self: start; }
.accounts-workspace-filters [role="status"] { align-self: center; color: var(--muted); font-size: 12px; }
.accounts-stage[data-accounts-workspace] .accounts-workspace-roster .accounts-rows { min-height: 0; overflow: auto; gap: 8px; padding: 2px; scrollbar-width: thin; }
.accounts-stage[data-accounts-workspace] .accounts-workspace-roster .accounts-row-main { gap: 3px; padding: 9px 12px; border-radius: inherit; text-align: start; }
.accounts-workspace-roster .accounts-row-main[aria-current="true"] { background: var(--accent-weak); box-shadow: inset 3px 0 var(--accent); }
.accounts-workspace-roster .accounts-row-main:focus-visible { outline-offset: -2px; }
.accounts-workspace-row-heading { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: baseline; gap: 8px; }
.accounts-workspace-row-error { margin: 3px 12px 9px; color: var(--danger); font-size: 12px; overflow-wrap: anywhere; }
.accounts-workspace-inspector {
  min-width: 0;
  max-height: var(--accounts-workspace-pane-height);
  overflow: auto;
  scrollbar-width: thin;
  padding: 0 18px 18px;
  border: 1px solid var(--border);
  border-radius: var(--wc-radius-lg, 12px);
  background: var(--surface);
  overflow-wrap: anywhere;
}
.accounts-workspace-inspector > :not(:empty) + :not(:empty) { margin-top: 16px; }
.accounts-workspace-inspector-empty { margin: 16px 0 0; color: var(--muted); font-size: 13px; }
.accounts-workspace-detail-header {
  position: sticky;
  top: 0;
  z-index: 1;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 16px;
  padding: 12px 0;
  background: var(--surface);
  border-bottom: 1px solid var(--border);
}
.accounts-workspace-inspector .accounts-workspace-detail-header .accounts-detail-title { margin: 0; font-size: 18px; }
.accounts-workspace-detail-header button { flex-shrink: 0; }
.accounts-workspace-inspector .accounts-form-actions > [data-action="accounts-delete"] { margin-inline-start: auto; }
.accounts-loading { color: var(--muted); font-size: 13px; }
@media (max-width: 640px) {
  .accounts-empty {
    grid-template-columns: minmax(0, 1fr); gap: 18px;
    padding: 21px 19px 21px 22px;
  }
  .accounts-empty-action .rx-btn { width: 100%; justify-content: center; }
  .accounts-success { padding: 17px 16px 17px 18px; }
  .accounts-success-actions .rx-btn-primary { flex: 1 1 100%; }
  .accounts-oauth-recovery { padding: 17px 16px 17px 18px; }
  .accounts-oauth-recovery-actions .rx-btn-primary { flex: 1 1 100%; }
  .accounts-oauth-app-header { flex-wrap: wrap; }
  .accounts-oauth-callback-row { grid-template-columns: minmax(0, 1fr); }
  .accounts-oauth-callback-row .rx-btn { width: 100%; }
}
`;
