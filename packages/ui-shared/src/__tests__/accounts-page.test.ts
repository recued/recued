import { describe, expect, it, vi } from 'vitest';
import {
  buildOpenerRelayRedirectUri,
  type OAuthAppConfigSnapshot,
  type OAuthAppConfigStatus,
} from '@recued/contracts';
import { e } from '../template.js';

import {
  ACCOUNT_LANES,
  ACCOUNT_SLUG_REGEX,
  canSubmitAccountForm,
  firstReadLabel,
  findAccountLane,
  findAccountProvider,
  initialAccountsPanelState,
  isOAuthAccountTransport,
  mailHistoryFromChoice,
  mailHistoryLabel,
  olderMailHistoryChoices,
  renderAccountsPanel,
  seedAccountFormValues,
  splitAccountList,
  validateAccountForm,
  type AccountFormValues,
  type AccountLaneId,
  type AccountProvider,
  type AccountsPanelState,
} from '../accounts/page.js';

const imap = (): AccountProvider =>
  findAccountProvider(findAccountLane('mail')!, 'imap')!;
const gmail = (): AccountProvider =>
  findAccountProvider(findAccountLane('mail')!, 'gmail')!;
const fs = (): AccountProvider =>
  findAccountProvider(findAccountLane('file')!, 'fs')!;

const withSeed = (
  p: AccountProvider,
  over: AccountFormValues,
): AccountFormValues => ({ ...seedAccountFormValues(p), ...over });

describe('ACCOUNT_LANES structure', () => {
  it('exposes the three-lane top split with the locked providers', () => {
    expect(ACCOUNT_LANES.map((l) => l.id)).toEqual(['mail', 'calendar', 'file']);
    // Mail = IMAP + Gmail/Microsoft OAuth; Files = local fs + mutable S3
    // (OAuth document providers use connection-backed D-192 Sources + packs).
    expect(findAccountLane('mail')!.providers.map((p) => p.id)).toEqual([
      'imap',
      'smtp',
      'gmail',
      'graph',
    ]);
    expect(findAccountLane('mail')!.pending).toBeUndefined();
    // Calendar = Google + Microsoft OAuth + CalDAV (Slice 2d) + a read-only published feed (e3914fbc8a).
    expect(findAccountLane('calendar')!.providers.map((p) => p.id)).toEqual([
      'gcal',
      'graph',
      'caldav',
      'ics_feed',
    ]);
    expect(findAccountLane('calendar')!.pending).toBeUndefined();
    // S3 is connected from Data → Files, which indexes it; this lane's bucket
    // never did (2026-10-10).
    expect(findAccountLane('file')!.providers.map((p) => p.id)).toEqual(['fs']);
  });

  it('isOAuthAccountTransport flags only the OAuth transports', () => {
    expect(isOAuthAccountTransport('mail-oauth')).toBe(true);
    expect(isOAuthAccountTransport('mail-imap')).toBe(false);
    expect(isOAuthAccountTransport('file-enroll')).toBe(false);
  });

  it('seeds boolean / port / folder defaults', () => {
    const seeded = seedAccountFormValues(imap());
    expect(seeded['port']).toBe('993');
    expect(seeded['secure']).toBe('true');
    expect(seeded['folders']).toBe('INBOX');
    // 2026-12-24 — a new mailbox brings in its sent mail too, whatever its server calls that folder.
    expect(seeded['sent_mail']).toBe('true');
    // No default for an un-seeded text field.
    expect(seeded['host']).toBeUndefined();
  });
});

describe('validateAccountForm', () => {
  it('passes a complete IMAP form', () => {
    const v = withSeed(imap(), {
      name: 'fastmail',
      host: 'imap.fastmail.com',
      username: 'me@fastmail.com',
      password: 'pw',
    });
    expect(validateAccountForm(imap(), v)).toBeNull();
  });

  it('rejects a missing required field', () => {
    const v = withSeed(imap(), { name: 'fastmail', username: 'u', password: 'p' });
    expect(validateAccountForm(imap(), v)).toMatch(/IMAP Host is required/);
  });

  it('rejects an invalid slug', () => {
    const v = withSeed(imap(), {
      name: 'Bad Name',
      host: 'h',
      username: 'u',
      password: 'p',
    });
    expect(validateAccountForm(imap(), v)).toMatch(/lower-case/);
  });

  it('rejects an out-of-range port', () => {
    const v = withSeed(imap(), {
      name: 'm',
      host: 'h',
      username: 'u',
      password: 'p',
      port: '70000',
    });
    expect(validateAccountForm(imap(), v)).toMatch(/between 1 and 65535/);
  });

  it('rejects a non-integer port', () => {
    const v = withSeed(imap(), {
      name: 'm',
      host: 'h',
      username: 'u',
      password: 'p',
      port: 'abc',
    });
    expect(validateAccountForm(imap(), v)).toMatch(/whole number/);
  });

  it('rejects blank folders as required', () => {
    const v = withSeed(imap(), {
      name: 'm',
      host: 'h',
      username: 'u',
      password: 'p',
      folders: '   ',
    });
    expect(validateAccountForm(imap(), v)).toMatch(/Folders is required/);
  });

  it('rejects a non-blank folders value that splits to zero entries', () => {
    const v = withSeed(imap(), {
      name: 'm',
      host: 'h',
      username: 'u',
      password: 'p',
      folders: ',,',
    });
    expect(validateAccountForm(imap(), v)).toMatch(/at least one entry/);
  });

  it('requires SMTP Host when any SMTP sibling is filled (Codex MED-1)', () => {
    const base = withSeed(imap(), {
      name: 'm',
      host: 'h',
      username: 'u',
      password: 'p',
    });
    // The seeded smtp_secure toggle alone does NOT trip the rule.
    expect(validateAccountForm(imap(), base)).toBeNull();
    expect(
      validateAccountForm(imap(), { ...base, smtp_password: 'sp' }),
    ).toMatch(/you need the SMTP host too/);
    expect(
      validateAccountForm(imap(), { ...base, smtp_from: 'me@x.com' }),
    ).toMatch(/you need the SMTP host too/);
    // With the host, a filled sibling is fine.
    expect(
      validateAccountForm(imap(), { ...base, smtp_host: 's', smtp_password: 'sp' }),
    ).toBeNull();
  });

  it('passes fs with required config', () => {
    expect(
      validateAccountForm(fs(), { slug: 'docs', path: '/srv/docs' }),
    ).toBeNull();
  });
});

describe('splitAccountList', () => {
  it('splits on commas and newlines, trimming + dropping empties', () => {
    expect(splitAccountList('INBOX, Sent ,, \nArchive')).toEqual([
      'INBOX',
      'Sent',
      'Archive',
    ]);
    expect(splitAccountList('')).toEqual([]);
    expect(splitAccountList(undefined)).toEqual([]);
  });
});

describe('ACCOUNT_SLUG_REGEX', () => {
  it('accepts the server slug grammar and rejects others', () => {
    expect(ACCOUNT_SLUG_REGEX.test('fastmail')).toBe(true);
    expect(ACCOUNT_SLUG_REGEX.test('hub-sandbox_2')).toBe(true);
    expect(ACCOUNT_SLUG_REGEX.test('-bad')).toBe(false);
    expect(ACCOUNT_SLUG_REGEX.test('Bad')).toBe(false);
    expect(ACCOUNT_SLUG_REGEX.test('a'.repeat(65))).toBe(false);
  });
});

describe('project()', () => {
  it('IMAP coerces types + omits the smtp block when host is blank', () => {
    const out = imap().project(
      withSeed(imap(), {
        name: 'fastmail',
        host: 'imap.fastmail.com',
        username: 'me@fastmail.com',
        password: 'pw',
        port: '993',
        secure: 'true',
        folders: 'INBOX, Sent',
      }),
    );
    expect(out).toEqual({
      // D-413 slice 3 — the year setting, sent as the date it means (a year, by default).
      history_from: expect.closeTo(Date.now() - 365 * 86_400_000, -4),
      name: 'fastmail',
      host: 'imap.fastmail.com',
      port: 993,
      secure: true,
      username: 'me@fastmail.com',
      password: 'pw',
      folders: ['INBOX', 'Sent'],
      sent_mail: true,
    });
    expect('smtp' in out).toBe(false);
  });

  it('IMAP leaves its sent mail out when its owner says so', () => {
    const v = { name: 'm', host: 'h', username: 'u', password: 'p' };
    expect(imap().project(withSeed(imap(), { ...v, sent_mail: 'false' }))).toMatchObject({ folders: ['INBOX'], sent_mail: false });
    expect(imap().project(withSeed(imap(), v))).toMatchObject({ folders: ['INBOX'], sent_mail: true });
  });

  it('IMAP builds the smtp block (send-capable) when host is set', () => {
    const out = imap().project(
      withSeed(imap(), {
        name: 'm',
        host: 'h',
        username: 'u',
        password: 'p',
        smtp_host: 'smtp.x.com',
        smtp_port: '465',
        smtp_secure: 'false',
        smtp_password: 'sp',
      }),
    );
    expect(out['smtp']).toEqual({
      host: 'smtp.x.com',
      port: 465,
      secure: false,
      password: 'sp',
    });
  });

  it('fs projects an adapter_type + config.path', () => {
    expect(fs().project({ slug: 'docs', path: '/srv/docs' })).toEqual({
      slug: 'docs',
      adapter_type: 'fs',
      config: { path: '/srv/docs' },
    });
  });

});

describe('renderAccountsPanel', () => {
  const base = (over: Partial<AccountsPanelState> = {}): AccountsPanelState => ({
    ...initialAccountsPanelState('mail'),
    loading: false,
    ...over,
  });

  it('renders an outcome-led first-run card with supported providers', () => {
    const html = renderAccountsPanel({ state: base({ rows: [] }) });
    expect(html).toContain('data-accounts-lane="mail"');
    expect(html).toContain('data-accounts-empty');
    expect(html).toContain('Connect your first mailbox');
    expect(html).toContain('Find messages in Chat');
    expect(html).toContain('Available options');
    expect(html).toContain('aria-labelledby="accounts-empty-mail-providers-label"');
    expect(html).toContain('IMAP / SMTP');
    expect(html).toContain('Gmail');
    expect(html).toContain('Microsoft');
    expect(html).toContain('data-action="accounts-open-add"');
    expect(html).toContain('Connect mailbox');
    expect(html).not.toContain('+ Connect mailbox');
    // Mail OAuth is buildable now (Slice 2c) — no pending note.
    expect(html).not.toContain('Gmail and Microsoft');
    // The unified tab bar lives in the route, not this panel.
    expect(html).not.toContain('accounts-pick-lane');
  });

  it('keeps the first action out of the loading state', () => {
    const html = renderAccountsPanel({
      state: base({ loading: true, rows: [] }),
    });
    expect(html).toContain('role="status"');
    expect(html).toContain('Loading mail…');
    expect(html).not.toContain('data-action="accounts-open-add"');
    expect(html).not.toContain('data-accounts-empty');
  });

  it('does not offer enrollment when the lane list is unavailable', () => {
    const html = renderAccountsPanel({
      state: base({ error: 'This server cannot do this yet.' }),
    });
    expect(html).toContain('This server cannot do this yet');
    expect(html).not.toContain('data-action="accounts-open-add"');
  });

  it('offers cloud sources from the Files lane through working enrollment links', () => {
    const html = renderAccountsPanel({ state: base({ rows: [], lane: 'file' }) });
    expect(html).toContain('Connect cloud source');
    expect(html).toContain('href="#connections/others/enroll/s3"');
    expect(html).toContain('href="#connections/others/enroll/dropbox"');
  });

  it('renders a row with provider badge + truthful first-sync status + escapes the slug', () => {
    const html = renderAccountsPanel({
      state: base({
        rows: [
          {
            slug: 'fast<x>mail',
            adapterType: 'imap',
            authState: 'healthy',
            sendCapable: true,
            lastSyncedAt: null,
          },
        ],
      }),
    });
    expect(html).toContain('data-action="accounts-open-detail"');
    expect(html).toContain('IMAP / SMTP');
    expect(html).toContain('data-state="syncing"');
    expect(html).toContain('First sync pending');
    expect(html).toContain('can send');
    expect(html).toContain('fast&lt;x&gt;mail');
    expect(html).not.toContain('fast<x>mail');
    expect(html).toContain(
      '<h2 class="accounts-list-title">Mailboxes</h2>',
    );
    expect(html).toContain(
      'Recued can search these mailboxes and use them in your work.',
    );
    expect(html).not.toContain('Mailboxes Recued can');
    expect(html).toContain('+ Connect mailbox');
  });

  it('confirms the connected identity while the first sync is pending', () => {
    const html = renderAccountsPanel({
      state: base({
        connectionSuccess: { slug: 'work', providerId: 'gmail' },
        rows: [{
          slug: 'work',
          adapterType: 'gmail',
          authState: 'healthy',
          sublabel: 'me@example.com',
          lastSyncedAt: null,
        }],
      }),
    });

    expect(html).toContain('data-accounts-connection-success');
    expect(html).toContain('data-sync-state="pending"');
    expect(html).toContain('tabindex="-1"');
    expect(html).toContain('Gmail connected');
    expect(html).toContain('me@example.com');
    expect(html).toContain('First sync pending');
    expect(html).toContain('syncing continues on your server');
    expect(html).toContain('prepare a first question when this account is searchable');
    expect(html).toContain('Continue to Chat');
    expect(html).toContain('data-action="accounts-success-go-chat"');
    expect(html).toContain('data-action="accounts-success-open-lane" data-lane="calendar"');
    expect(html).toContain('data-action="accounts-success-refresh"');
    expect(html).toContain('data-action="accounts-dismiss-success"');
  });

  it('promotes the confirmation to complete only after the initial import finishes', () => {
    const html = renderAccountsPanel({
      state: base({
        connectionSuccess: { slug: 'work', providerId: 'gmail' },
        rows: [{
          slug: 'work',
          adapterType: 'gmail',
          authState: 'healthy',
          lastSyncedAt: 1_700_000_000_000,
          mailSync: { access_verified: true, initial_sync_complete: true },
        }],
      }),
    });

    expect(html).toContain('data-sync-state="ready"');
    expect(html).toContain('Gmail is ready');
    expect(html).toContain('Initial sync complete');
    expect(html).toContain('The initial mail import finished');
    expect(html).toContain('Ask about this account');
    expect(html).not.toContain('First sync pending');
  });

  it.each([
    { verified: false, complete: false, state: 'pending', title: 'Gmail sign-in saved', badge: 'Checking mailbox access' },
    { verified: true, complete: false, state: 'syncing', title: 'Gmail connected', badge: 'Connected — syncing' },
    { verified: true, complete: true, state: 'ready', title: 'Gmail is ready', badge: 'Initial sync complete' },
  ])('renders $badge from explicit mail evidence', ({ verified, complete, state, title, badge }) => {
    const html = renderAccountsPanel({ state: base({ connectionSuccess: { slug: 'work', providerId: 'gmail' },
      rows: [{ slug: 'work', adapterType: 'gmail', authState: 'healthy',
        lastSyncedAt: verified ? 1_700_000_000_000 : null,
        mailSync: { access_verified: verified, initial_sync_complete: complete } }],
    }) });
    expect(html).toContain(`data-sync-state="${state}"`);
    expect(html).toContain(title); expect(html).toContain(badge);
    if (!complete) expect(html).not.toContain('The initial mail import finished');
    if (!verified) expect(html).not.toContain('Gmail connected');
  });

  it('keeps a legacy sync timestamp useful without claiming that the initial import finished', () => {
    const html = renderAccountsPanel({ state: base({ connectionSuccess: { slug: 'work', providerId: 'gmail' },
      rows: [{ slug: 'work', adapterType: 'gmail', authState: 'healthy', lastSyncedAt: 1_700_000_000_000 }],
    }) });
    expect(html).toContain('Mail is available in Chat');
    expect(html).not.toContain('The first sync finished');
    expect(html).not.toContain('Initial sync complete');
  });

  it('keeps a saved connection recoverable when status refresh cannot confirm it', () => {
    const html = renderAccountsPanel({
      state: base({
        connectionSuccess: { slug: 'work', providerId: 'gmail' },
        // A failed post-enroll refresh must not promote from a stale row left
        // over from the pre-connect list.
        rows: [{
          slug: 'work',
          adapterType: 'gmail',
          authState: 'healthy',
          lastSyncedAt: 1_699_000_000_000,
        }],
        error: 'Server unavailable',
      }),
    });

    expect(html).toContain('data-sync-state="unknown"');
    expect(html).toContain('Connection saved');
    expect(html).toContain('could not refresh its sync status');
    expect(html).toContain('do not need to repeat the sign-in flow');
    expect(html).toContain('Check sync status');
    expect(html).not.toContain('Ready for Chat');
    expect(html).not.toContain('Connect your first mailbox');
  });

  it('surfaces an unhealthy post-connect row as attention, not ready', () => {
    const html = renderAccountsPanel({
      state: base({
        connectionSuccess: { slug: 'office', providerId: 'graph' },
        rows: [{
          slug: 'office',
          adapterType: 'graph',
          authState: 'unauthorized',
          lastSyncedAt: null,
        }],
      }),
    });

    expect(html).toContain('data-sync-state="attention"');
    expect(html).toContain('Microsoft connected, but needs attention');
    expect(html).toContain('Unauthorized');
    expect(html).toContain('data-action="accounts-open-detail"');
    expect(html).not.toContain('Ready for Chat');
  });

  it('details distinguish a pending first sync from an account that never syncs', () => {
    const html = renderAccountsPanel({
      state: base({
        stage: 'detail',
        detailSlug: 'work',
        rows: [{
          slug: 'work',
          adapterType: 'gmail',
          authState: 'healthy',
          lastSyncedAt: null,
        }],
      }),
    });

    expect(html).toContain('First sync pending');
    expect(html).toContain('Waiting for first sync');
    expect(html).toContain('data-accounts-detail-heading tabindex="-1"');
    expect(html).not.toContain('>never<');
  });

  it('offers Manage authentication for OAuth account details, never local file rows', () => {
    const calendar = renderAccountsPanel({
      state: base({
        lane: 'calendar',
        stage: 'detail',
        detailSlug: 'work',
        rows: [{
          slug: 'work',
          adapterType: 'gcal',
          authState: 'expired',
          authenticationSwitchAvailable: true,
        }],
      }),
    });
    const file = renderAccountsPanel({
      state: base({
        lane: 'file',
        stage: 'detail',
        detailSlug: 'archive',
        rows: [{
          slug: 'archive',
          adapterType: 's3',
          authState: 'expired',
          // Even a malformed caller cannot revive the retired file OAuth UI.
          authenticationSwitchAvailable: true,
        }],
      }),
    });

    expect(calendar).toContain('data-action="accounts-manage-authentication"');
    expect(calendar).not.toContain('data-action="accounts-reauth"');
    expect(file).not.toContain('data-action="accounts-manage-authentication"');
  });

  it('keeps busy account lifecycle actions focusable and announces their work', () => {
    const html = renderAccountsPanel({
      state: base({
        lane: 'calendar',
        stage: 'detail',
        detailSlug: 'work',
        rows: [{
          slug: 'work',
          adapterType: 'gcal',
          authState: 'expired',
          reauthAvailable: true,
        }],
        rowBusy: new Set(['resync:work', 'reauth:work']),
      }),
    });

    for (const action of ['accounts-resync']) {
      const lifecycle = html.match(
        new RegExp(`<button[^>]*data-action="${action}"[^>]*>[^<]+</button>`),
      )?.[0];
      expect(lifecycle).toBeDefined();
      expect(lifecycle).toContain('aria-disabled="true"');
      expect(lifecycle).toContain('aria-busy="true"');
      expect(lifecycle).not.toMatch(/\sdisabled(?:\s|>)/);
    }
  });

  it('offers a mailbox Re-sync once its first import is done, and not while it imports', () => {
    const mailbox = (initial_sync_complete: boolean | undefined) => renderAccountsPanel({
      state: base({
        lane: 'mail',
        stage: 'detail',
        detailSlug: 'work',
        rows: [{
          slug: 'work',
          adapterType: 'imap',
          authState: 'healthy',
          lastSyncedAt: 1_700_000_000_000,
          ...(initial_sync_complete === undefined ? {} : { mailSync: { access_verified: true, initial_sync_complete } }),
        }],
      }),
    });
    expect(mailbox(true)).toContain('data-action="accounts-resync"');
    // Before then a restart would only start the import over.
    expect(mailbox(false)).not.toContain('data-action="accounts-resync"');
    expect(mailbox(undefined)).not.toContain('data-action="accounts-resync"');
  });

  it('shows a mailbox past its first import as Connected, keeping the import on its own line', () => {
    const rows = [{
      slug: 'work',
      adapterType: 'gmail',
      authState: 'healthy' as const,
      lastSyncedAt: 1_700_000_000_000,
      mailSync: { access_verified: true, initial_sync_complete: true },
    }];
    const list = renderAccountsPanel({ state: base({ lane: 'mail', rows }) });
    const detail = renderAccountsPanel({ state: base({ lane: 'mail', stage: 'detail', detailSlug: 'work', rows }) });
    for (const html of [list, detail]) {
      expect(html).toContain('<span class="accounts-status" data-state="healthy">Connected</span>');
      expect(html).not.toContain('Initial sync complete');
    }
    expect(detail).toContain('<dt>Initial sync</dt><dd>Complete</dd>');
  });

  it('renders the IMAP form on the form stage', () => {
    const html = renderAccountsPanel({
      state: base({ stage: 'form', providerId: 'imap', values: seedAccountFormValues(imap()) }),
    });
    expect(html).toContain('data-action="accounts-submit-form"');
    expect(html).toContain('data-acct-field="host"');
    expect(html).toContain('data-acct-field="folders"');
    expect(html).toContain(
      '<h2 class="accounts-form-title" data-accounts-form-heading tabindex="-1">Connect IMAP / SMTP</h2>',
    );
    expect(html).toContain('Connect account');
  });

  it('keeps a busy IMAP submit focusable while fencing another activation', () => {
    const html = renderAccountsPanel({
      state: base({
        stage: 'form',
        providerId: 'imap',
        saving: true,
        values: {
          ...seedAccountFormValues(imap()),
          name: 'fastmail',
          host: 'imap.fastmail.com',
          username: 'me@example.com',
          password: 'app-password',
        },
      }),
    });
    const submit = html.match(
      /<button[^>]*data-action="accounts-submit-form"[^>]*>Connecting…<\/button>/,
    )?.[0];
    expect(submit).toBeDefined();
    expect(submit).toContain('aria-disabled="true"');
    expect(submit).toContain('aria-busy="true"');
    expect(submit).not.toMatch(/\sdisabled(?:\s|>)/);
  });

  it('renders a Connect button (not a field-submit) for the Gmail OAuth form', () => {
    const html = renderAccountsPanel({
      state: base({ stage: 'form', providerId: 'gmail', values: { name: 'work' } }),
    });
    // OAuth providers drive the popup, not the field-submit path.
    expect(html).toContain('data-action="accounts-oauth-connect"');
    expect(html).not.toContain('data-action="accounts-submit-form"');
    expect(html).toContain('Connect Gmail');
    // The slug + send-toggle fields are still part of the form.
    expect(html).toContain('data-acct-field="name"');
    expect(html).toContain('data-acct-field="send_enabled"');
  });

  it('renders a Connect button for the Google Calendar OAuth form', () => {
    const html = renderAccountsPanel({
      state: base({ lane: 'calendar', stage: 'form', providerId: 'gcal', values: { name: 'work' } }),
    });
    expect(html).toContain('data-action="accounts-oauth-connect"');
    expect(html).not.toContain('data-action="accounts-submit-form"');
    expect(html).toContain('Connect Google');
  });

  it('renders a field-form (not a Connect button) for the CalDAV form', () => {
    const html = renderAccountsPanel({
      state: base({ lane: 'calendar', stage: 'form', providerId: 'caldav', values: {} }),
    });
    // CalDAV is basic-auth → the normal field-submit, not the OAuth popup.
    expect(html).toContain('data-action="accounts-submit-form"');
    expect(html).not.toContain('data-action="accounts-oauth-connect"');
    expect(html).toContain('data-acct-field="server_url"');
    expect(html).toContain('data-acct-field="password"');
    expect(html).toContain('data-acct-field="calendar_home_url"');
  });

  it('shows a loading note for a deep-linked detail before the list arrives', () => {
    const html = renderAccountsPanel({
      state: base({ stage: 'detail', detailSlug: 'x', loading: true, rows: [] }),
    });
    expect(html).toContain('Loading account…');
    const gone = renderAccountsPanel({
      state: base({ stage: 'detail', detailSlug: 'x', loading: false, rows: [] }),
    });
    expect(gone).toContain('Account not found');
  });

  it('the Files lane uses the local adapter for folders and API enrollment for cloud sources', () => {
    const html = renderAccountsPanel({
      state: base({ lane: 'file', stage: 'provider-picker' }),
    });
    expect(html).toContain('data-provider="fs"');
    expect(html).not.toContain('data-provider="s3"');
    expect(html).toContain('Local folder');
    expect(renderAccountsPanel({ state: base({ lane: 'file', stage: 'list' }) }))
      .toContain('href="#connections/others/enroll/s3"');
    expect(html).toContain(
      '<h2 class="accounts-picker-title" data-accounts-picker-heading tabindex="-1">Choose a file source</h2>',
    );
  });

  // ── Operator redirect-URI hint (Setup-instruction UX) ──
  it('shows the exact OAuth redirect URI to register on the Gmail form', () => {
    const html = renderAccountsPanel({
      state: base({
        stage: 'form',
        providerId: 'gmail',
        values: { name: 'work' },
        appOrigin: 'https://app.recued.com',
      }),
    });
    expect(html).toContain('accounts-oauth-redirect');
    // Tied to the contract builder the flow itself uses (HTML-escaped as the
    // renderer emits it) — guards against drifting from the wire value.
    expect(html).toContain(e(buildOpenerRelayRedirectUri('https://app.recued.com')));
    // The app.recued.com PWA IS the cloud callback host → same-origin, so no
    // opener_origin param (byte-identical to the pre-R26.2 URL).
    expect(html).toContain('https://app.recued.com/oauth-callback?recued_relay=opener');
    expect(html).not.toContain('opener_origin');
  });

  it('shows the cloud callback + opener_origin for a self-served (cross-origin) PWA', () => {
    // A PWA served from the user's own LAN box — providers reject its
    // http://192.168.x.x origin as a redirect, so R26.2 Option A keeps the
    // redirect on the cloud host and rides the PWA origin as opener_origin.
    const html = renderAccountsPanel({
      state: base({
        lane: 'calendar',
        stage: 'form',
        providerId: 'gcal',
        values: { name: 'work' },
        appOrigin: 'http://192.168.1.50',
      }),
    });
    expect(html).toContain(e(buildOpenerRelayRedirectUri('http://192.168.1.50')));
    // Redirect host is still the cloud callback, with the cross-origin param.
    expect(html).toContain('https://app.recued.com/oauth-callback');
    expect(html).toContain('opener_origin=http%3A%2F%2F192.168.1.50');
  });

  it('omits the redirect URI hint when appOrigin is unknown', () => {
    const html = renderAccountsPanel({
      state: base({ stage: 'form', providerId: 'gmail', values: { name: 'work' } }),
    });
    expect(html).not.toContain('oauth-callback?recued_relay=opener');
    expect(html).not.toContain('accounts-oauth-redirect');
  });

  it('never shows the redirect URI hint on non-OAuth forms (IMAP, CalDAV, fs)', () => {
    const nonOAuthForms: ReadonlyArray<{
      lane: AccountLaneId;
      providerId: string;
      values: AccountFormValues;
    }> = [
      { lane: 'mail', providerId: 'imap', values: seedAccountFormValues(imap()) },
      { lane: 'calendar', providerId: 'caldav', values: {} },
      { lane: 'file', providerId: 'fs', values: {} },
    ];
    for (const form of nonOAuthForms) {
      const html = renderAccountsPanel({
        state: base({
          lane: form.lane,
          stage: 'form',
          providerId: form.providerId,
          values: form.values,
          appOrigin: 'https://app.recued.com',
        }),
      });
      // Neither the URI fragment nor the hint element/class leaks onto a
      // field-form transport.
      expect(html).not.toContain('oauth-callback?recued_relay=opener');
      expect(html).not.toContain('accounts-oauth-redirect');
    }
  });

  it('OAuth waiting state preserves work elsewhere and offers safe cancellation', () => {
    const html = renderAccountsPanel({
      state: base({
        stage: 'form',
        providerId: 'gmail',
        oauthFinishing: true,
        oauthProgressStage: 'waiting_for_consent',
      }),
    });
    expect(html).toContain('Waiting for sign-in');
    expect(html).toContain('Complete sign-in for your Gmail account');
    expect(html).toContain('keep working elsewhere');
    expect(html).toContain('data-action="accounts-oauth-dismiss"');
    expect(html).toContain('>Keep working<');
    expect(html).toContain('data-action="accounts-oauth-cancel"');
    // The OAuth form (Connect button + redirect hint) is hidden while signing in.
    expect(html).not.toContain('data-action="accounts-oauth-connect"');
    expect(html).not.toContain('accounts-oauth-redirect');
  });

  it('OAuth finishing: falls back to a generic label when the provider is unknown', () => {
    const html = renderAccountsPanel({
      state: base({ stage: 'form', providerId: null, oauthFinishing: true }),
    });
    expect(html).toContain('Finishing connection');
    expect(html).toContain('Sign-in for your account is complete');
    expect(html).not.toContain('accounts-oauth-cancel');
  });

  it('OAuth preparation explains the blank popup without calling it consent', () => {
    const html = renderAccountsPanel({
      state: base({
        stage: 'form',
        providerId: 'gmail',
        oauthFinishing: true,
        oauthProgressStage: 'preparing',
      }),
    });
    expect(html).toContain('Preparing sign-in');
    expect(html).toContain('getting sign-in for your Gmail account ready');
    expect(html).toContain('Keep the popup open');
    expect(html).toContain('accounts-oauth-cancel');
  });

  it('renders an accessible verify-before-retry reload handoff', () => {
    const checking = renderAccountsPanel({
      state: base({
        loading: true,
        oauthReloadRecovery: {
          providerLabel: 'Gmail',
          slug: 'work',
          status: 'checking',
        },
      }),
    });
    expect(checking).toContain('data-accounts-oauth-recovery');
    expect(checking).toContain('role="status"');
    expect(checking).toContain('aria-live="polite"');
    expect(checking).toContain('Checking Gmail connection');
    expect(checking).toContain('before another sign-in');
    expect(checking).not.toContain('accounts-oauth-recovery-restart');
    expect(checking).not.toContain('Loading mail');

    const retry = renderAccountsPanel({
      state: base({
        loading: false,
        oauthReloadRecovery: {
          providerLabel: 'Gmail',
          slug: 'work',
          status: 'ready_to_retry',
        },
      }),
    });
    expect(retry).toContain('Safe to restart sign-in');
    expect(retry).toContain('data-action="accounts-oauth-recovery-check"');
    expect(retry).toContain('data-action="accounts-oauth-recovery-restart"');
    expect(retry).toContain('Start signing in again');
    expect(retry.indexOf('accounts-oauth-recovery-restart')).toBeLessThan(
      retry.indexOf('accounts-oauth-recovery-check'),
    );

    const waiting = renderAccountsPanel({
      state: base({
        loading: false,
        oauthReloadRecovery: {
          providerLabel: 'Gmail',
          slug: 'work',
          status: 'check_again',
          retryAfterSeconds: 4,
        },
      }),
    });
    expect(waiting).toContain('wait about 4 seconds');
    expect(waiting).not.toContain('accounts-oauth-recovery-restart');
  });

  // ── BYO OAuth-app credentials: rendered INLINE on the provider form ──
  const status = (
    over: Partial<OAuthAppConfigStatus> = {},
  ): OAuthAppConfigStatus => ({
    client_id: null,
    has_secret: false,
    source: null,
    ...over,
  });
  const cfg = (
    google: OAuthAppConfigStatus,
    microsoft: OAuthAppConfigStatus = status(),
  ): OAuthAppConfigSnapshot => ({ google, microsoft });

  it('OAuth form turns missing config into an ordered one-time setup checklist', () => {
    const html = renderAccountsPanel({
      state: base({
        stage: 'form',
        providerId: 'gmail',
        values: { name: 'work' },
        appOrigin: 'https://app.recued.com',
        oauthAppConfig: cfg(status({ source: null })),
      }),
    });
    expect(html).toContain('data-action="accounts-oauth-connect"');
    expect(html).toContain('data-oauth-app-state="setup"');
    expect(html).toContain('One-time server setup');
    expect(html).toContain('Set up Google sign-in');
    expect(html).toContain('data-oauth-cred-field="client_id"');
    expect(html).toContain('data-oauth-cred-field="client_secret"');
    expect(html).toContain('Save setup &amp; connect Gmail');
    expect(html).toMatch(/data-action="accounts-oauth-connect" disabled/);
    // The exact redirect URI + Copy action and the open provider guide are inline.
    expect(html).toContain(e(buildOpenerRelayRedirectUri('https://app.recued.com')));
    expect(html).toContain('data-action="accounts-copy-oauth-redirect"');
    expect(html).toContain('<summary>1. Create a Google OAuth app</summary>');
    expect(html).toContain('class="accounts-oauth-guide" open');
    expect(html).toContain('href="https://console.cloud.google.com/apis/credentials"');
    expect(html).toContain('target="_blank" rel="noopener noreferrer"');
    expect(html).toContain('aria-label="Open Google Cloud Console (opens in a new tab)"');
    expect(html).toContain('One Google app covers both Gmail and Google Calendar');
    // The Google guide MUST steer an External app to "In production" and say why.
    // Left in Testing status, Google issues refresh tokens that expire after 7
    // days, so mail sync dies weekly — and (before the durable sync-outcome
    // reporting) did so silently. This is a ratchet: the warning is the whole
    // reason the step exists, so losing it must break a test rather than a
    // stranger's mailbox a week after they set it up.
    expect(html).toContain('In production');
    expect(html).toMatch(/expire after 7 days/);
    expect(html).toMatch(/Do NOT leave it in Testing/);
  });

  /** ⛔ Only routes that keep working. An External app left in Testing loses
   *  its sign-ins after 7 days, so the guide warns against it and never offers
   *  it; what lasts depends on the account, and on where the page is open. */
  describe('the Google guide: routes that keep working', () => {
    const googleSetup = (appOrigin?: string): string => renderAccountsPanel({
      state: base({
        stage: 'form',
        providerId: 'gmail',
        values: { name: 'work' },
        ...(appOrigin !== undefined ? { appOrigin } : {}),
        oauthAppConfig: cfg(status({ source: null })),
      }),
    });

    it('opens with the three kinds of account and what works for each', () => {
      const html = googleSetup('https://app.recued.com');
      expect(html).toContain('First, pick the way that keeps working for your account.');
      expect(html).toContain('<strong>Google Workspace</strong>');
      expect(html).toContain('<strong>Free Gmail, and you own a web domain:</strong>');
      expect(html).toContain('<strong>Free Gmail, no domain:</strong> skip the app.');
      // The no-domain route is complete enough to follow without leaving the page.
      for (const value of ['imap.gmail.com', 'myaccount.google.com/apppasswords', 'smtp.gmail.com']) {
        expect(html).toContain(value);
      }
      expect(html).toContain('Google Calendar has no password option');
    });

    it('never offers Testing as a way to connect', () => {
      const html = googleSetup('https://app.recued.com');
      expect(html).not.toMatch(/test users?/i);
      expect(html).not.toMatch(/reconnect/i);
      expect(html).toMatch(/Do NOT leave it in Testing/);
    });

    /** The owner went through it: "Advanced", then a link Google labels
     *  "(unsafe)". Name the exact clicks and why the label is not a reason to stop. */
    it('walks through the unverified-app screen by its real labels', () => {
      const html = googleSetup('http://127.0.0.1:7717');
      expect(html).toContain('Google hasn&rsquo;t verified this app');
      expect(html).toContain('<strong>Advanced</strong>');
      expect(html).toContain('<strong>Go to <em>your app&rsquo;s name</em> (unsafe)</strong>');
      expect(html).toContain('this one is yours and talks only to your own server');
    });

    it('says what Branding needs: a verified domain of your own, not recued.com', () => {
      const html = googleSetup('https://app.recued.com');
      expect(html).toContain('verify it in Google Search Console');
      expect(html).toContain('Do not add recued.com');
      expect(html).toContain('Leave the logo empty');
    });

    /** Its callback is on recued.com (app.recued.com itself, or a LAN address
     *  bouncing through it), and nobody but Recued can verify recued.com. */
    it('on app.recued.com or a LAN address: this page cannot connect a published app', () => {
      for (const origin of ['https://app.recued.com', 'http://192.168.1.20:7717']) {
        const html = googleSetup(origin);
        expect(html).toContain('this page cannot connect a published app');
        expect(html).toContain('http://127.0.0.1:7717/webclient');
        expect(html).toContain('ssh -L 7717:127.0.0.1:7717 you@your-server');
      }
    });

    it("at the server's own address: its callback works with a published app", () => {
      const html = googleSetup('http://127.0.0.1:7717');
      expect(html).toContain('this page is open at the server&rsquo;s own address');
      expect(html).not.toContain('this page cannot connect a published app');
    });

    /** ⛔ 2026-09-29: the server's own https address used to bounce through
     *  app.recued.com, and that page never delivered. It takes its callback
     *  itself now, so what Google allows turns on WHOSE domain it is. */
    it('at a Pro recued.net address: cannot connect a published app, and says why and where can', () => {
      const html = googleSetup('https://alice.recued.net');
      expect(html).toContain('this page cannot connect a published app');
      expect(html).toContain('recued.net, the domain of your Pro address');
      expect(html).toContain('Open Recued on your own domain instead');
      // Its callback is its own, on the server — not app.recued.com's.
      expect(html).toContain(e('https://alice.recued.net/webclient/oauth-callback.html?recued_relay=opener'));
    });

    it('on your own domain: its callback works with a published app once the domain is verified', () => {
      const html = googleSetup('https://recued.example.com');
      expect(html).toContain('this page is Recued on your own domain, so its callback (step 2 below) works with a published app');
      expect(html).toContain('Under Authorized domains in step 4');
      expect(html).not.toContain('this page cannot connect a published app');
      expect(html).toContain(e('https://recued.example.com/webclient/oauth-callback.html?recued_relay=opener'));
    });

    it('carries none of the Microsoft guide', () => {
      const html = googleSetup('https://app.recued.com');
      expect(html).not.toContain('admin consent');
      expect(html).not.toContain('http://localhost:7717/webclient');
    });
  });

  describe('the Microsoft guide: who makes the app, and where to connect', () => {
    const microsoftSetup = (appOrigin?: string): string => renderAccountsPanel({
      state: base({
        stage: 'form',
        providerId: 'graph',
        values: { name: 'office' },
        ...(appOrigin !== undefined ? { appOrigin } : {}),
        oauthAppConfig: cfg(status(), status({ source: null })),
      }),
    });

    it('opens with personal against work or school, and no password way', () => {
      const html = microsoftSetup('http://localhost:7717');
      expect(html).toContain('Create a Microsoft OAuth app');
      expect(html).toContain('First, check which kind of account you have.');
      expect(html).toContain('<strong>Personal account</strong>');
      expect(html).toContain('free Azure account');
      expect(html).toContain('<strong>Work or school account</strong>');
      expect(html).toContain('<strong>No password option:</strong>');
    });

    /** ⛔ The guide told EVERY account to register its own app. Since late
     *  November 2025 Microsoft's default consent setting stops a staff member
     *  approving Mail.* or Calendars.* for any app, whoever made it, so on a
     *  work account the guide ended at "Need admin approval" with nothing on
     *  screen saying why, or who could get past it. */
    it('says a work account needs an admin, named by role, once for the organization', () => {
      const html = microsoftSetup('http://localhost:7717');
      expect(html).toContain('an admin must make the app and approve it');
      for (const role of ['Global Administrator', 'Privileged Role Administrator',
        'Cloud Application Administrator', 'Application Administrator']) {
        expect(html).toContain(role);
      }
      expect(html).toContain('one app for the whole organization');
      expect(html).toContain('<strong>Grant admin consent</strong>');
      expect(html).toContain('Need admin approval');
      expect(html).toContain('Approval required');
      // A greyed-out button is the organization's policy, not Recued failing.
      expect(html).toContain('Greyed out? You do not hold one of the roles above');
    });

    it('says what the shared secret opens: nothing without each person’s own sign-in', () => {
      const html = microsoftSetup('http://localhost:7717');
      expect(html).toContain('The secret names the app, not a person');
      expect(html).toContain('without that person&rsquo;s own sign-in');
    });

    /** ⛔ It said "This page cannot connect the app" on app.recued.com too,
     *  whose callback carried `?recued_relay=opener`. That callback is bare now
     *  for Microsoft, so an app that takes personal accounts can register it. */
    it('on app.recued.com: its callback works, and it is the bare cloud URL', () => {
      const html = microsoftSetup('https://app.recued.com');
      expect(html).toContain('This page is app.recued.com, so its callback (step 2 below) works.');
      expect(html).not.toContain('This page cannot connect the app');
      expect(html).toContain('<code class="accounts-oauth-redirect">https://app.recued.com/oauth-callback</code>');
      expect(html).not.toContain('recued_relay');
    });

    /** A LAN page's callback names that page's address after a `?`, and Entra
     *  refuses a query string for an app that takes personal accounts. */
    it('on a LAN address: this page cannot connect the app, and says where can', () => {
      const html = microsoftSetup('http://192.168.1.20:7717');
      expect(html).toContain('This page cannot connect the app these steps make.');
      expect(html).toContain('Connect from app.recued.com instead');
      expect(html).toContain('http://localhost:7717/webclient');
      expect(html).toContain('ssh -L 7717:127.0.0.1:7717 you@your-server');
    });

    /** The Azure portal will not take an `http` callback at 127.0.0.1. */
    it('at 127.0.0.1: open the same server at localhost instead', () => {
      const html = microsoftSetup('http://127.0.0.1:7717');
      expect(html).toContain('Open this page at <code>http://localhost:7717/webclient</code> instead');
      expect(html).toContain('or use app.recued.com');
      expect(html).not.toContain('This page cannot connect the app');
    });

    /** ⛔ 2026-09-29: a Pro owner at their own address could not connect at
     *  all — the bounce through app.recued.com needs a query string. The
     *  server's own https address now takes a bare callback of its own. */
    it("at the server's own https address: its callback works, and it is bare", () => {
      for (const origin of ['https://alice.recued.net', 'https://recued.example.com']) {
        const html = microsoftSetup(origin);
        expect(html, origin).toContain('This page is the server&rsquo;s own https address, so its callback (step 2 below) works.');
        expect(html, origin).not.toContain('This page cannot connect the app');
        expect(html, origin).toContain(`<code class="accounts-oauth-redirect">${origin}/webclient/oauth-callback.html</code>`);
      }
    });

    it('a bare IP address cannot connect it either, and the answer names the https address that can', () => {
      const html = microsoftSetup('https://192.168.1.20:8443');
      expect(html).toContain('This page cannot connect the app these steps make.');
      expect(html).toContain('the server&rsquo;s own https address (a Pro recued.net address or your own domain)');
    });

    it('at localhost: its callback works', () => {
      const html = microsoftSetup('http://localhost:7717');
      expect(html).toContain('This page is open at <code>localhost</code>');
      expect(html).not.toContain('This page cannot connect the app');
      expect(html).not.toContain('Open this page at');
    });

    /** The callback is typed on the registration form itself, so the address
     *  has to be right before the first click in Azure. */
    it('leads with the address, before the registration that asks for the callback', () => {
      const html = microsoftSetup('http://192.168.1.20:7717');
      const steps = html.slice(html.indexOf('accounts-oauth-guide-steps'));
      expect(steps.indexOf('This page cannot connect the app')).toBeGreaterThan(-1);
      expect(steps.indexOf('This page cannot connect the app'))
        .toBeLessThan(steps.indexOf('New registration'));
    });

    it('carries none of the Google guide', () => {
      const html = microsoftSetup('https://app.recued.com');
      expect(html).not.toContain('imap.gmail.com');
      expect(html).not.toContain('Search Console');
      expect(html).not.toMatch(/Testing/);
    });
  });

  it('gives Gmail\u2019s values where the IMAP form asks for them', () => {
    const html = renderAccountsPanel({
      state: base({ stage: 'form', providerId: 'imap', values: seedAccountFormValues(imap()) }),
    });
    expect(html).toContain('myaccount.google.com/apppasswords');
    expect(html).toContain('imap.gmail.com');
    // Its sent mail comes in whatever Gmail calls that folder (2026-12-24), so its name is nothing to type.
    expect(html).toContain('Also brings in the folder your mail server marks as Sent, whatever its name.');
    expect(html).not.toContain('[Gmail]/Sent Mail');
  });

  it('OAuth form, unknown config (null): preserves the legacy optional-settings path', () => {
    const html = renderAccountsPanel({
      state: base({
        stage: 'form',
        providerId: 'gmail',
        values: { name: 'work' },
        oauthAppConfig: null,
      }),
    });
    expect(html).toContain('data-action="accounts-oauth-connect"');
    expect(html).toContain('data-oauth-app-state="unknown"');
    expect(html).toContain('If this server already provides Google sign-in');
    expect(html).toContain('data-oauth-cred-field="client_id"');
    expect(html).not.toContain('One-time server setup');
  });

  it('OAuth form, configured (stored): keeps credentials behind a closed manage disclosure', () => {
    const html = renderAccountsPanel({
      state: base({
        stage: 'form',
        providerId: 'gmail',
        values: { name: 'work' },
        oauthCredValues: { client_id: 'SAVED-CID', client_secret: '' },
        oauthAppConfig: cfg(status({ client_id: 'SAVED-CID', has_secret: true, source: 'stored' })),
      }),
    });
    expect(html).toContain('value="SAVED-CID"');
    expect(html).toContain('data-oauth-app-state="ready"');
    expect(html).toContain('Google sign-in is ready');
    expect(html).toContain('Saved securely on this server');
    expect(html).toContain('<summary>Change Google sign-in app</summary>');
    expect(html).toContain('<details class="accounts-oauth-manage">');
    expect(html).not.toContain('One-time server setup');
  });

  // 'OAuth form, configured via env: renders the same lightweight ready state'
  // was deleted with the six `RECUED_*` OAuth env vars (2026-07-28). Its whole
  // claim was that an env-sourced status renders the SAME ready state as a
  // stored one — with `source: 'env'` gone from the union, that is verbatim the
  // preceding test, not a second case. No coverage is lost.

  it('OAuth form, client_id present but NO secret: still demands the secret', () => {
    const html = renderAccountsPanel({
      state: base({
        stage: 'form',
        providerId: 'gmail',
        values: { name: 'work' },
        // has_secret false → NOT reusable, whatever the client_id says. The
        // store writes id+secret atomically so the product cannot produce this
        // row, but `isReusableOAuthApp` gates on has_secret and that gate is
        // what this pins: drop the has_secret conjunct and the panel would
        // wrongly render "ready" and stop asking for a secret it does not have.
        oauthAppConfig: cfg(status({ client_id: 'STORED-CID', has_secret: false, source: 'stored' })),
      }),
    });
    expect(html).toContain('data-oauth-app-state="setup"');
    expect(html).toContain('needs a Google OAuth app');
    expect(html).toContain('Stored encrypted on your server');
    expect(html).not.toContain('Google sign-in is ready');
  });

  it('Calendar OAuth (graph) renders the microsoft app section + Entra guide', () => {
    const html = renderAccountsPanel({
      state: base({
        lane: 'calendar',
        stage: 'form',
        providerId: 'graph',
        values: { name: 'work' },
        oauthAppConfig: cfg(
          status({ client_id: 'G', has_secret: true, source: 'stored' }), // google
          status({ source: null }),                                       // microsoft
        ),
      }),
    });
    expect(html).toContain('Set up Microsoft sign-in');
    expect(html).toContain('1. Create a Microsoft OAuth app');
    // Entra only issues a scope the app registration LISTS, so every scope
    // Recued can request must appear in this checklist. The guide previously
    // omitted Mail.Send, so anyone who followed it and then ticked "Allow
    // sending mail" had a registration that could not grant it. Ratcheted per
    // scope, because a partial list is the failure mode — it reads complete.
    for (const scope of [
      'Mail.Read',
      'offline_access',
      'User.Read',
      'Mail.Send',
      'Calendars.ReadWrite',
    ]) {
      expect(html).toContain(scope);
    }
    // offline_access is the one whose absence looks like "it worked, then died".
    expect(html).toMatch(/without offline_access there is no refresh token/);
    expect(html).toContain('href="https://entra.microsoft.com/"');
    expect(html).toContain('One Microsoft app covers both Outlook mail and calendar');
    expect(html).toContain('data-action="accounts-oauth-connect"');
  });

  it('Microsoft form on a loopback origin shows a BARE redirect URI (Entra rejects query strings)', () => {
    const html = renderAccountsPanel({
      state: base({
        stage: 'form',
        providerId: 'graph',
        values: { name: 'work' },
        appOrigin: 'http://localhost:7843',
        oauthAppConfig: cfg(status({ source: null })),
      }),
    });
    // The Microsoft redirect URI drops the recued_relay marker on loopback.
    expect(html).toContain(e(buildOpenerRelayRedirectUri('http://localhost:7843', true)));
    expect(html).not.toContain('recued_relay=opener');
  });

  it('Google form on a loopback origin keeps the recued_relay marker', () => {
    const html = renderAccountsPanel({
      state: base({
        stage: 'form',
        providerId: 'gmail',
        values: { name: 'work' },
        appOrigin: 'http://localhost:7843',
        oauthAppConfig: cfg(status({ source: null })),
      }),
    });
    expect(html).toContain(e(buildOpenerRelayRedirectUri('http://localhost:7843')));
    expect(html).toContain('recued_relay=opener');
  });

  it('the secret field hint distinguishes replacement from first-time setup', () => {
    const saved = renderAccountsPanel({
      state: base({
        stage: 'form',
        providerId: 'gmail',
        oauthAppConfig: cfg(status({ client_id: 'C', has_secret: true, source: 'stored' })),
      }),
    });
    expect(saved).toContain('A secret is already saved');
    const fresh = renderAccountsPanel({
      state: base({ stage: 'form', providerId: 'gmail', oauthAppConfig: cfg(status({ source: null })) }),
    });
    expect(fresh).toContain('Stored encrypted on your server');
  });

  it('OAuth submit readiness requires setup credentials only when the server needs them', () => {
    const provider = gmail();
    const configured = base({
      stage: 'form',
      providerId: 'gmail',
      values: { name: 'work' },
      oauthAppConfig: cfg(status({ client_id: 'SAVED', has_secret: true, source: 'stored' })),
    });
    expect(canSubmitAccountForm(provider, configured)).toBe(true);
    expect(canSubmitAccountForm(provider, {
      ...configured,
      oauthCredValues: { client_id: 'SAVED', client_secret: '' },
    })).toBe(true);
    expect(canSubmitAccountForm(provider, {
      ...configured,
      oauthCredValues: { client_id: 'REPLACEMENT', client_secret: '' },
    })).toBe(false);
    expect(canSubmitAccountForm(provider, {
      ...configured,
      oauthCredValues: { client_id: 'REPLACEMENT', client_secret: 'SECRET' },
    })).toBe(true);

    const unconfigured = {
      ...configured,
      oauthAppConfig: cfg(status({ source: null })),
      oauthCredValues: { client_id: '', client_secret: '' },
    };
    expect(canSubmitAccountForm(provider, unconfigured)).toBe(false);
    expect(canSubmitAccountForm(provider, {
      ...unconfigured,
      oauthCredValues: { client_id: 'NEW', client_secret: 'SECRET' },
    })).toBe(true);
    expect(canSubmitAccountForm(provider, {
      ...unconfigured,
      oauthCredValues: { client_id: '', client_secret: 'SECRET' },
    })).toBe(false);
    expect(canSubmitAccountForm(provider, {
      ...unconfigured,
      oauthCredValues: { client_id: 'NEW', client_secret: '   ' },
    })).toBe(false);
    expect(canSubmitAccountForm(provider, {
      ...unconfigured,
      oauthAppConfig: null,
      oauthCredValues: { client_id: 'DRAFT', client_secret: '' },
    })).toBe(false);
  });

  it('non-OAuth forms (IMAP) render NO inline credential section', () => {
    const html = renderAccountsPanel({
      state: base({ stage: 'form', providerId: 'imap', values: seedAccountFormValues(imap()) }),
    });
    expect(html).not.toContain('data-oauth-cred-field');
    expect(html).not.toContain('sign-in app');
  });
});


describe('unified account authentication controls', () => {
  it.each(['healthy', 'expired'] as const)('shows one entry point for %s Mail and the three explicit choices inside it', authState => {
    const state: ReturnType<typeof initialAccountsPanelState> = { ...initialAccountsPanelState('mail'), lane: 'mail', stage: 'detail', detailSlug: 'work', rows: [{ slug: 'work', adapterType: 'gmail', authState,
      authenticationSwitchAvailable: true, oauthAppSwitchAvailable: true }], authenticationManagement: { slug: 'work', action: 'reauthorize' } };
    const html = renderAccountsPanel({ state });
    expect(html).toContain('Manage authentication'); expect(html).toContain('Re-authorize current sign-in');
    expect(html).toContain('Change OAuth app'); expect(html).toContain('Change authentication method');
    expect(html).not.toContain('data-action="accounts-switch-authentication"'); expect(html).not.toContain('data-action="accounts-switch-oauth-app"');
  });
  it('routes a broker-backed account to its current connection without offering a native app switch', () => {
    const state: ReturnType<typeof initialAccountsPanelState> = { ...initialAccountsPanelState('mail'), lane: 'mail', stage: 'detail', detailSlug: 'work', rows: [{ slug: 'work', adapterType: 'gmail', authState: 'healthy',
      managedConnectionName: 'work-google', sourceAuthentication: 'broker', authenticationSwitchAvailable: true, oauthAppSwitchAvailable: true }],
      authenticationManagement: { slug: 'work', action: 'reauthorize' } };
    const html = renderAccountsPanel({ state }); expect(html).toContain('Continue to current sign-in');
    expect(html).not.toContain('Change OAuth app'); expect(html).toContain('Broker sign-in');
  });
});


describe('D-325 mail history choice (D-413 slice 3: years, or all mail)', () => {
  it.each(['imap', 'gmail', 'graph'])('offers and projects history on %s', id => {
    const provider = findAccountProvider(findAccountLane('mail')!, id)!;
    const values: AccountFormValues = { ...seedAccountFormValues(provider), name: 'personal', host: 'imap.example.test', username: 'ana', password: 'fixture' };
    // A year, chosen (ruling 4).
    expect(values.history).toBe('365');
    expect(provider.project({ ...values, history: '3650' }).history_from).toBeCloseTo(Date.now() - 3650 * 86_400_000, -4);
    expect(provider.project({ ...values, history: 'all' }).history_from).toBe('all');
    expect(validateAccountForm(provider, { ...values, history: '-1' })).toBe('Mail history must be one of its choices.');
    for (const method of ['direct_oauth', 'managed_oauth']) {
      const state = { ...initialAccountsPanelState('mail'), stage: 'form' as const, providerId: id, values: { ...values, auth_method: method } };
      expect(renderAccountsPanel({ state })).toContain('acct-field-history');
    }
  });
});

describe('D-413 slice 2 — a mailbox\'s first read on the Accounts page', () => {
  const base = (over: Partial<AccountsPanelState> = {}): AccountsPanelState => ({
    ...initialAccountsPanelState('mail'),
    loading: false,
    ...over,
  });
  const MARCH_2019 = Date.UTC(2019, 2, 15);
  const read = (o: Partial<import('@recued/contracts').MailFirstRead> = {}) => ({
    through: MARCH_2019, read: 1_204, total: 48_000, eta_ms: 6 * 3_600_000, paused: false, ...o,
  });

  it('says how far back the read has come and about how long is left, in a unit that reads plainly', () => {
    expect(firstReadLabel(read())).toBe('Bringing in mail: back to March 2019, about 6 hours left');
    expect(firstReadLabel(read({ eta_ms: 40 * 60_000 }))).toBe('Bringing in mail: back to March 2019, about 40 minutes left');
    expect(firstReadLabel(read({ eta_ms: 60_000 }))).toBe('Bringing in mail: back to March 2019, about 1 minute left');
    expect(firstReadLabel(read({ eta_ms: 10_000 }))).toBe('Bringing in mail: back to March 2019, less than a minute left');
    expect(firstReadLabel(read({ eta_ms: 4 * 86_400_000 }))).toBe('Bringing in mail: back to March 2019, about 4 days left');
    // Still listing: how far back and how long are not known yet.
    expect(firstReadLabel(read({ through: null, eta_ms: null }))).toBe('Bringing in mail');
    expect(firstReadLabel(read({ paused: true, eta_ms: null }))).toBe('Bringing in mail is paused (back to March 2019)');
    expect(firstReadLabel(read({ paused: true, through: null, eta_ms: null }))).toBe('Bringing in mail is paused');
  });

  const rows = (first_read: ReturnType<typeof read>, extra: Record<string, unknown> = {}) => [{
    slug: 'work', adapterType: 'gmail', authState: 'healthy' as const, lastSyncedAt: 1_700_000_000_000,
    mailSync: { access_verified: true, initial_sync_complete: false, first_read }, ...extra,
  }];

  it('shows it as the mailbox\'s status, and on its page how many of the missing emails it has brought in', () => {
    const list = renderAccountsPanel({ state: base({ lane: 'mail', rows: rows(read()) }) });
    expect(list).toContain('<span class="accounts-status" data-state="syncing">Bringing in mail: back to March 2019, about 6 hours left</span>');
    const detail = (r: ReturnType<typeof read>) =>
      renderAccountsPanel({ state: base({ lane: 'mail', stage: 'detail', detailSlug: 'work', rows: rows(r) }) });
    expect(detail(read())).toContain('<dt>Status</dt><dd><span class="accounts-status" data-state="syncing">Bringing in mail: back to March 2019, about 6 hours left</span></dd>');
    // The page adds the counts, not the status again.
    expect(detail(read())).toContain('<dt>Initial sync</dt><dd>1,204 of 48,000 emails brought in</dd>');
    expect(detail(read({ paused: true, eta_ms: null }))).toContain('<dt>Initial sync</dt><dd>1,204 of 48,000 emails brought in, paused</dd>');
    expect(detail(read({ through: null, total: null, read: 0, eta_ms: null }))).toContain('<dt>Initial sync</dt><dd>Finding the emails to bring in</dd>');
  });

  it('offers Pause while it runs and Resume while paused, only where the lane can, and not once it is done', () => {
    const detail = (first_read: ReturnType<typeof read>, extra: Record<string, unknown> = {}, busy = false) => renderAccountsPanel({
      state: base({ lane: 'mail', stage: 'detail', detailSlug: 'work', rows: rows(first_read, extra),
        ...(busy ? { rowBusy: new Set(['first-read:work']) } : {}) }),
    });
    expect(detail(read(), { firstReadPausable: true })).toMatch(/data-action="accounts-first-read"[^>]*>Pause</);
    expect(detail(read({ paused: true }), { firstReadPausable: true })).toMatch(/data-action="accounts-first-read"[^>]*>Resume</);
    expect(detail(read(), { firstReadPausable: true }, true)).toMatch(/data-action="accounts-first-read"[^>]*aria-busy="true"[^>]*>Saving…</);
    expect(detail(read())).not.toContain('accounts-first-read');
    // Done: the mailbox list sends no read.
    const done = renderAccountsPanel({ state: base({ lane: 'mail', stage: 'detail', detailSlug: 'work', rows: [{
      ...rows(read(), { firstReadPausable: true })[0]!, mailSync: { access_verified: true, initial_sync_complete: true },
    }] }) });
    expect(done).not.toContain('accounts-first-read');
    // D-413 slice 3 — older mail coming in after the first read (its start moved back) pauses the same way, and its page
    // says how far it has come.
    const older = renderAccountsPanel({ state: base({ lane: 'mail', stage: 'detail', detailSlug: 'work', rows: [{
      ...rows(read(), { firstReadPausable: true })[0]!, mailSync: { access_verified: true, initial_sync_complete: true, first_read: read() },
    }] }) });
    expect(older).toMatch(/data-action="accounts-first-read"[^>]*>Pause</);
    expect(older).toContain('<dt>Status</dt><dd><span class="accounts-status" data-state="syncing">Bringing in mail: back to March 2019, about 6 hours left</span></dd>');
    expect(older).toContain('<dt>Initial sync</dt><dd>Complete</dd>');
    expect(older).toMatch(/<dt>Older mail<\/dt><dd>[^<]* emails brought in<\/dd>/);
  });
});

describe('D-413 slice 3 — the setup\'s year setting', () => {
  const NOW = Date.UTC(2026, 11, 2, 12, 0, 0);
  const DAY = 86_400_000;

  it('offers 1, 3, 5 or 10 years or all mail, each with the date it means, a year chosen', () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    try {
      const provider = gmail();
      const html = renderAccountsPanel({ state: { ...initialAccountsPanelState('mail'), stage: 'form' as const, providerId: 'gmail',
        values: seedAccountFormValues(provider) } });
      const options = [...html.matchAll(/<option value="([^"]*)"( selected)?>([^<]*)<\/option>/gu)]
        .filter((m) => ['365', '1095', '1825', '3650', 'all'].includes(m[1]!));
      // The month each reaches back to: a whole date was cut in its year on a phone.
      expect(options.map((m) => m[3])).toEqual([
        '1 year, from Dec 2025', '3 years, from Dec 2023', '5 years, from Dec 2021', '10 years, from Dec 2016', 'All mail',
      ]);
      expect(Math.max(...options.map((m) => m[3]!.length))).toBeLessThanOrEqual(23);
      expect(options.filter((m) => m[2]).map((m) => m[1])).toEqual(['365']);
      expect(html).not.toContain('Mail history (days)');
      expect(html).not.toContain('Mail history (optional)');
    } finally {
      vi.useRealTimers();
    }
  });

  it('sends the choice as the date it means, all mail as all, a year when none is chosen', () => {
    expect(mailHistoryFromChoice('1825', NOW)).toBe(NOW - 1825 * DAY);
    expect(mailHistoryFromChoice('all', NOW)).toBe('all');
    expect(mailHistoryFromChoice(undefined, NOW)).toBe(NOW - 365 * DAY);
    expect(mailHistoryFromChoice('soon', NOW)).toBe(NOW - 365 * DAY);
  });
});

describe('the sent mail of a mailbox read over IMAP, on its page (2026-12-24)', () => {
  const page = (sent_mail: import('@recued/contracts').MailSentState | undefined, extra: Record<string, unknown> = {}, over: Record<string, unknown> = {}) =>
    renderAccountsPanel({ state: { ...initialAccountsPanelState('mail'), loading: false, stage: 'detail' as const, detailSlug: 'work',
      rows: [{ slug: 'work', adapterType: 'imap', authState: 'healthy' as const, lastSyncedAt: 1, sentMailAddable: true,
        mailSync: { access_verified: true, initial_sync_complete: true, ...(sent_mail ? { sent_mail } : {}) }, ...extra }], ...over } });

  it('says when it does not come in, what that costs, and brings it in with one press', () => {
    const html = page('off');
    expect(html).toContain('<h3 class="accounts-older-mail-title">Sent mail</h3>');
    expect(html).toContain('Your sent mail doesn’t come in. Without it, Recued can’t follow up on an email you sent.');
    expect(html).toContain('it starts no recipe and sends no reply');
    expect(html).toMatch(/data-action="accounts-sent-mail-add"[^>]*>Bring in sent mail</);
    expect(page('off', {}, { rowBusy: new Set(['sent-mail:work']) })).toMatch(/data-action="accounts-sent-mail-add"[^>]*aria-busy="true"[^>]*>Starting…</);
  });

  it('says that the mail server marks no Sent folder, with nothing to press', () => {
    const html = page('not_found');
    expect(html).toContain('Recued found no folder marked as Sent on this mail server, so your sent mail doesn’t come in.');
    expect(html).not.toContain('accounts-sent-mail-add');
  });

  it('is silent where sent mail comes in, where it is not known, with a sign-in that needs attention, and on a server that cannot add it', () => {
    for (const html of [page('on'), page(undefined), page('off', { authState: 'expired' }), page('off', { sentMailAddable: undefined })]) {
      expect(html).not.toContain('data-accounts-sent-mail');
    }
  });
});

describe('D-413 slice 3 — the same year setting, later, on a mailbox\'s page', () => {
  const NOW = Date.UTC(2026, 11, 2, 12, 0, 0);
  const DAY = 86_400_000;
  const page = (history: import('@recued/contracts').MailHistory, extra: Record<string, unknown> = {}, over: Record<string, unknown> = {}) =>
    renderAccountsPanel({ state: { ...initialAccountsPanelState('mail'), loading: false, stage: 'detail' as const, detailSlug: 'work',
      rows: [{ slug: 'work', adapterType: 'gmail', authState: 'healthy' as const, lastSyncedAt: NOW, historyMovable: true,
        mailSync: { access_verified: true, initial_sync_complete: true, history }, ...extra }], ...over } });
  const at = <T>(run: () => T): T => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    try { return run(); } finally { vi.useRealTimers(); }
  };
  const optionsOf = (html: string) => [...html.matchAll(/<option value="([^"]*)"( selected)?>([^<]*)<\/option>/gu)].map((m) => m[3]);

  it('says where the mailbox\'s mail starts: a date, all mail, or a purge\'s date', () => {
    expect(mailHistoryLabel({ from: NOW - 365 * DAY })).toBe('From 2 December 2025');
    expect(mailHistoryLabel({ from: null })).toBe('All mail');
    expect(mailHistoryLabel({ from: NOW - 100 * DAY, purged: true })).toBe('From 24 August 2026, where Storage purged older copies');
    expect(page({ from: NOW - 365 * DAY })).toContain('<dt>Mail history</dt><dd data-accounts-mail-history>From 2 December 2025</dd>');
  });

  it('offers only the settings that reach further back, and none once it reads all its mail', () => {
    const values = (from: number | null) => olderMailHistoryChoices({ from }, NOW).map((choice) => choice.value);
    expect(values(NOW - 365 * DAY)).toEqual(['1095', '1825', '3650', 'all']);
    expect(values(NOW - 300 * DAY)).toEqual(['365', '1095', '1825', '3650', 'all']);
    expect(values(NOW - 3650 * DAY)).toEqual(['all']);
    expect(values(null)).toEqual([]);
    expect(at(() => optionsOf(page({ from: NOW - 365 * DAY })))).toEqual([
      'Choose how far back', '3 years, from Dec 2023', '5 years, from Dec 2021', '10 years, from Dec 2016', 'All mail',
    ]);
    expect(page({ from: null })).not.toContain('data-accounts-older-mail');
  });

  it('brings in nothing until a setting is chosen; then says the read shows how many, with no count first (ruling 6)', () => {
    const history = { from: NOW - 365 * DAY };
    const unchosen = at(() => page(history));
    expect(unchosen).toContain('<h3 class="accounts-older-mail-title">Bring in older mail</h3>');
    expect(unchosen).toContain('it starts no recipe and sends no reply');
    expect(unchosen).toMatch(/data-action="accounts-history-set"[^>]*aria-disabled="true"/);
    const chosen = (busy = false) => at(() => page(history, {}, {
      historyChoice: { slug: 'work', value: '3650' },
      ...(busy ? { rowBusy: new Set(['history:work']) } : {}),
    }));
    expect(chosen()).toMatch(/<option value="3650" selected>10 years, from Dec 2016<\/option>/);
    expect(chosen()).toContain('Recued lists that mail first, then reads it newest first. This page then shows how many emails and about how long, and you can pause it.');
    expect(chosen()).not.toContain('Counting');
    expect(chosen()).not.toMatch(/data-action="accounts-history-set"[^>]*aria-disabled="true"/);
    const busy = chosen(true);
    expect(busy).toMatch(/data-action="accounts-history-set"[^>]*aria-busy="true"[^>]*>Starting…</);
    expect(busy).toMatch(/<select[^>]*disabled/);
  });

  it('is not offered where the lane cannot move it, for a sign-in that needs attention, nor for an account that only sends', () => {
    const history = { from: NOW - 365 * DAY };
    expect(page(history, { historyMovable: false })).not.toContain('data-accounts-older-mail');
    expect(page(history, { authState: 'expired' })).not.toContain('data-accounts-older-mail');
    expect(page(history, { adapterType: 'smtp', mailSync: undefined })).not.toContain('data-accounts-older-mail');
  });
});
