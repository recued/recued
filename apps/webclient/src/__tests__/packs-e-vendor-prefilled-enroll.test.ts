import { describe, expect, it, vi } from 'vitest';
import type { BulkPackManifest, ConnectionHint, ConnectionRequirement, ConnectionView, PackListEntry } from '@recued/contracts';
import {
  buildConnectionEditDialogPatch,
  projectConnectionPayload,
  resolveConnectionSchema,
  BLUESKY_API_BASE,
  TAVILY_API_BASE,
} from '@recued/ui-shared';

import {
  bootstrapConnectionsRoute,
} from '../connections/bootstrap-connections-route.js';
import { serializeShellRoute } from '../shell/route.js';
import {
  makeFakeDocument,
  flush,
  deferred,
  clickAction,
  field,
  connection,
  httpIngredient,
  op,
  installedPackWith,
  makeEnrollCallers,
  mountPanel,
} from './helpers/vendor-prefilled-enroll-rig.js';

describe('packs item E — vendor-prefilled connection enroll deep link', () => {
  it('replaces automatic direct-app scopes when switching a generic vendor form to managed OAuth', async () => {
    const { host, panel } = mountPanel({ initialVendor: 'google', runPacksList: async () => ({ packs: [] }) });
    await panel.whenLoaded(); await flush();
    expect(panel.getState().dialog.values['auth.scopes']).toContain('drive');
    field(host, 'auth.type', 'managed_oauth');
    expect(panel.getState().dialog.values['auth.scopes']).toBe('');
    panel.dispose();
  });
  // 2026-12-24 — Google's form is Google Drive's. A person who connected YouTube read "Add Google Drive", was told to
  // enable the Drive API, and saw Drive's permissions listed as the ones Recued would ask for.
  describe('a pack of another Google service', () => {
    const googlePack = (slug: string, name: string, api_base: string, scope: string): PackListEntry => ({
      ...installedPackWith([], []), slug, name,
      connection_requirements: [{ authority: 'accounts.google.com', api_base, vendor: 'google', auth: { type: 'oauth2_refresh' } }] as unknown as ConnectionRequirement[],
      required_scopes_by_connection: { google: [scope] },
    });
    const video = googlePack('video', 'Video - YouTube', 'https://youtube.googleapis.com', 'https://www.googleapis.com/auth/youtube.force-ssl');
    const drive = googlePack('files', 'Google Drive Storage', 'https://www.googleapis.com/drive/v3', 'https://www.googleapis.com/auth/drive.readonly');
    const open = async (pack: PackListEntry, connections: ConnectionView[] = []) => {
      const { host, panel } = mountPanel({ connections, initialVendor: 'google', initialPack: { slug: pack.slug, slot: 'google' }, runPacksList: async () => ({ packs: [video, drive] }) });
      await panel.whenLoaded(); await flush();
      return { host, panel };
    };

    it('is not asked for by a form opened without a pack, which signs in to Google Drive', async () => {
      const { panel } = mountPanel({ initialVendor: 'google', runPacksList: async () => ({ packs: [video, { ...drive, required_scopes_by_connection: { google: ['drive-needs-this'] } }] }) });
      await panel.whenLoaded(); await flush();
      const scopes = panel.getState().dialog.values['auth.scopes']!.split(' ');
      expect(scopes).toContain('drive-needs-this');
      expect(scopes.filter((scope) => scope.includes('youtube'))).toEqual([]);
      panel.dispose();
    });

    it('names the pack, the API to turn on, and only the permissions it asks for', async () => {
      const { host, panel } = await open(video);
      expect(host.innerHTML).toContain('Add Google for Video - YouTube');
      expect(host.innerHTML).toContain('The Google sign-in that Video - YouTube uses.');
      expect(host.innerHTML).toContain('turn on the API this pack uses: console.cloud.google.com/apis/library/youtube.googleapis.com');
      expect(host.innerHTML).toContain('Google will request these OAuth scopes');
      expect(host.innerHTML).toContain('<code>https://www.googleapis.com/auth/youtube.force-ssl</code>');
      expect(host.innerHTML).not.toMatch(/Google Drive|auth\/drive/u);
      // Its name in the list of connections, beside a second Google sign-in for another pack.
      expect(panel.getState().dialog.values.display_name).toBe('Video - YouTube');
      panel.dispose();
    });

    it('is told apart in the list: from another Google pack by its name, from a second account of its own by a number', async () => {
      const signedIn = (name: string, display_name: string) => connection(name, { display_name });
      for (const [connections, name, label] of [
        [[signedIn('google', 'Google Drive')], 'google-2', 'Video - YouTube'],
        [[signedIn('google', 'Video - YouTube')], 'google-2', 'Video - YouTube 2'],
        [[signedIn('google', 'Video - YouTube'), signedIn('google-2', 'Video - YouTube 2')], 'google-3', 'Video - YouTube 3'],
      ] as const) {
        const { panel } = await open(video, [...connections]);
        expect(panel.getState().dialog.values).toMatchObject({ name, display_name: label });
        panel.dispose();
      }
    });

    it("Google Drive's own pack keeps the form's words", async () => {
      const { host, panel } = await open(drive);
      expect(host.innerHTML).toContain('Add Google Drive');
      expect(host.innerHTML).toContain('Enable the Google Drive API.');
      expect(panel.getState().dialog.values.display_name).toBe('Google Drive');
      panel.dispose();
    });

    it('Back, and Google Drive picked from the list: the pack is not named any more', async () => {
      const { host, panel } = await open(video);
      clickAction(host, { action: 'connections-back-to-kind' });
      clickAction(host, { action: 'connections-pick-vendor', vendor: 'google' });
      expect(host.innerHTML).toContain('Add Google Drive');
      expect(host.innerHTML).not.toContain('Video - YouTube uses');
      panel.dispose();
    });
  });
  it('requires an explicit API service if the requested pack metadata cannot be resolved', async () => {
    const { panel } = mountPanel({ initialVendor: 'google', initialPack: { slug: 'unavailable-sheets' }, runPacksList: async () => ({ packs: [] }) });
    await panel.whenLoaded(); await flush();
    expect(panel.getState().dialog.values['config.base_url']).toBe('');
    expect(panel.getState().dialog.error).toContain('unavailable or ambiguous');
    panel.dispose();
  });
  it('⛔⛔⛔ the deep-linked enroll form carries THIS origin\'s callback URL', async () => {
    /** `#connections/others/enroll/<vendor>` — where the packs "Set up" CTA lands.
     *  It opens through `openVendorEnrollForm`, which MUTATES the dialog field by
     *  field instead of rebuilding it, and its hand-written list never included the
     *  callback fields. The renderer falls back to the cloud URL on an unset field,
     *  so this form told the owner to register `https://app.recued.com/oauth-callback`
     *  while they were on `http://localhost:7891` — a URL the flow does not send and
     *  the provider cannot match. The re-authorize dialog REBUILDS its state and so
     *  showed the correct one: the same screen disagreeing with itself, which is what
     *  made it read as a caching problem rather than a code one.
     *  ⚠ Asserted on the DIALOG STATE, not the HTML, so the fallback in the renderer
     *  cannot mask an unset field — that fallback is exactly what hid this. */
    /** ⚠ The resolver reads `globalThis.location.origin` and falls back to the cloud
     *  URL off-browser — correctly. Without an origin here the test would "reproduce"
     *  the bug for an environment reason and pass on a fix that changed nothing, so
     *  the origin is supplied and restored. */
    const priorLocation = (globalThis as { location?: unknown }).location;
    Object.defineProperty(globalThis, 'location', {
      value: { origin: 'http://localhost:7891' }, configurable: true, writable: true,
    });
    const { panel } = mountPanel({ initialVendor: 'onedrive' });
    await panel.whenLoaded();
    await flush();

    const { dialog } = panel.getState();
    if (priorLocation === undefined) {
      delete (globalThis as { location?: unknown }).location;
    } else {
      Object.defineProperty(globalThis, 'location', {
        value: priorLocation, configurable: true, writable: true,
      });
    }
    expect(dialog.stage).toBe('form');
    expect(dialog.oauthCallbackUrl,
      'the deep-linked form must resolve a callback URL, not leave it unset')
      .toBeDefined();
    expect(dialog.oauthCallbackUrl,
      'and it must NOT be the cloud callback while on a loopback origin')
      .not.toBe('https://app.recued.com/oauth-callback');
    expect(dialog.oauthCallbackUrl).toBe(
      'http://localhost:7891/webclient/oauth-callback.html');
    /** ⚠ The alternate must be the OTHER one, so "register both" names a real pair. */
    expect(dialog.oauthCallbackAlternateUrl).toBe('https://app.recued.com/oauth-callback');
    panel.dispose();
  });

  it('auto-opens a registered HubSpot vendor form from initialVendor', async () => {
    const { panel } = mountPanel({ initialVendor: 'hubspot' });

    await panel.whenLoaded();
    await flush();

    const { dialog } = panel.getState();
    expect(dialog.stage).toBe('form');
    expect(dialog.kind).toBe('api');
    expect(dialog.vendor).toBe('hubspot');
    expect(dialog.values['config.vendor']).toBe('hubspot');
    panel.dispose();
  });

  it('auto-opens the registered OneDrive vendor form from initialVendor (D-192 interim enroll)', async () => {
    // The `#connections/others/enroll/onedrive` deep link — makes the already-
    // shipped OneDrive file-source leaf user-reachable. Seeds the locked hidden
    // config.vendor + base_url + token_endpoint from ONEDRIVE_SCHEMA_INITIAL_VALUES.
    const { panel } = mountPanel({ initialVendor: 'onedrive' });

    await panel.whenLoaded();
    await flush();

    const { dialog } = panel.getState();
    expect(dialog.stage).toBe('form');
    expect(dialog.kind).toBe('api');
    expect(dialog.vendor).toBe('onedrive');
    expect(dialog.values['config.vendor']).toBe('onedrive');
    expect(dialog.values['config.base_url']).toBe('https://graph.microsoft.com/v1.0');
    expect(dialog.values['auth.token_endpoint']).toBe(
      'https://login.microsoftonline.com/common/oauth2/v2.0/token',
    );
    panel.dispose();
  });

  it('auto-opens Tavily with its fixed API origin and bearer mode prefilled', async () => {
    const { panel } = mountPanel({ initialVendor: 'tavily' });

    await panel.whenLoaded();
    await flush();

    const { dialog } = panel.getState();
    expect(dialog.stage).toBe('form');
    expect(dialog.kind).toBe('api');
    expect(dialog.vendor).toBe('tavily');
    expect(dialog.values.name).toBe('tavily');
    expect(dialog.values['config.vendor']).toBe('tavily');
    expect(dialog.values['config.base_url']).toBe(TAVILY_API_BASE);
    expect(dialog.values['auth.type']).toBe('bearer');
    panel.dispose();
  });

  it('auto-opens Bluesky with AT Protocol session auth, not generic bearer', async () => {
    const { panel } = mountPanel({ initialVendor: 'bluesky' });

    await panel.whenLoaded();
    await flush();

    const { dialog } = panel.getState();
    expect(dialog.stage).toBe('form');
    expect(dialog.kind).toBe('api');
    expect(dialog.vendor).toBe('bluesky');
    expect(dialog.values['config.vendor']).toBe('bluesky');
    expect(dialog.values['config.base_url']).toBe(BLUESKY_API_BASE);
    expect(dialog.values['auth.type']).toBe('atproto_session');
    panel.dispose();
  });

  // 2026-12-24 — a released server has the manifest of few of the marketplace's packs; of the others it keeps this much.
  describe('an installed pack that the list has no row of', () => {
    const kept = { slug: 'crm', version: 1, publisher: 'recued-core', sign_in: {
      name: 'CRM - HubSpot', required_scopes_by_connection: { hubspot: ['crm.objects.deals.write'] },
      connection_requirements: [{ authority: 'app.hubspot.com', api_base: 'https://api.hubapi.com', vendor: 'hubspot', auth: { type: 'oauth2_refresh' } }] as unknown as ConnectionRequirement[],
    } };

    it('counts in what a sign-in asks for', async () => {
      const { panel } = mountPanel({ initialVendor: 'hubspot', runPacksList: async () => ({ packs: [], installed_versions: [kept] }) });
      await panel.whenLoaded(); await flush();
      expect(panel.getState().dialog.values['auth.scopes']!.split(' ')).toEqual(expect.arrayContaining(['oauth', 'crm.objects.deals.write']));
      panel.dispose();
    });

    it('is named, with the way to its page, on the connection it uses; once, when the list has it too', async () => {
      const used = connection('hubspot', { vendor: 'hubspot', granted_scopes: ['oauth'], bound_pack_slugs: ['crm'] });
      const row = { ...installedPackWith([], []), slug: 'crm', ...kept.sign_in };
      for (const packs of [[], [row]]) {
        const { host, panel } = mountPanel({ connections: [used], runPacksList: async () => ({ packs, installed_versions: [kept] }) });
        await panel.whenLoaded(); await flush();
        expect(host.innerHTML.split(`href="${serializeShellRoute('packs', 'crm')}" data-pack-usage-link>`)).toHaveLength(2);
        expect(host.innerHTML).toContain('CRM - HubSpot');
        panel.dispose();
      }
    });
  });

  it('waits for packs.list before pre-filling registered vendor scopes', async () => {
    const pack = installedPackWith(
      [httpIngredient('hubspot-catalog', 'hubspot')],
      [op('deal.read', 'hubspot-catalog', ['crm.objects.deals.read'])],
    );
    const { panel } = mountPanel({
      initialVendor: 'hubspot',
      runPacksList: async () => ({ packs: [pack] }),
    });

    await panel.whenLoaded();
    await flush();

    const scopes = (panel.getState().dialog.values['auth.scopes'] ?? '').split(/\s+/);
    expect(scopes).toContain('crm.objects.deals.read');
    panel.dispose();
  });

  it('auto-opens an unregistered API-key vendor as a bare api form', async () => {
    const { panel } = mountPanel({ initialVendor: 'stripe' });

    await panel.whenLoaded();
    await flush();

    const { dialog } = panel.getState();
    expect(dialog.stage).toBe('form');
    expect(dialog.kind).toBe('api');
    expect(dialog.vendor).toBeNull();
    expect(dialog.values.name).toBe('stripe');
    expect(dialog.values['config.vendor']).toBe('stripe');
    expect(dialog.values['auth.type']).toBe('bearer');
    panel.dispose();
  });

  it('projects the unregistered vendor tag on submit', async () => {
    const { host, panel, calls } = mountPanel({ initialVendor: 'stripe' });
    await panel.whenLoaded();
    await flush();

    field(host, 'display_name', 'Stripe');
    field(host, 'config.base_url', 'https://api.stripe.com');
    field(host, 'auth.token', 'sk_test');
    clickAction(host, { action: 'connections-submit-form' });
    await flush();

    expect(calls.runEnroll).toHaveBeenCalledTimes(1);
    const payload = calls.runEnroll.mock.calls[0]![0];
    expect(payload.name).toBe('stripe');
    expect(payload.kind).toBe('api');
    expect(payload.config.vendor).toBe('stripe');
    panel.dispose();
  });

  it('keeps bare api enroll inert when no initialVendor seeded config.vendor', async () => {
    const { host, panel, calls } = mountPanel();
    await panel.whenLoaded();

    clickAction(host, { action: 'connections-open-add' });
    clickAction(host, { action: 'connections-pick-kind', kind: 'api' });
    field(host, 'name', 'my-api');
    field(host, 'display_name', 'My API');
    field(host, 'config.base_url', 'https://api.example.com');
    field(host, 'auth.token', 'secret');
    clickAction(host, { action: 'connections-submit-form' });
    await flush();

    expect(calls.runEnroll).toHaveBeenCalledTimes(1);
    const payload = calls.runEnroll.mock.calls[0]![0];
    expect(payload.config).not.toHaveProperty('vendor');
    panel.dispose();
  });

  it('ignores an invalid initialVendor segment', async () => {
    const { panel } = mountPanel({ initialVendor: 'Not$Valid' });

    await panel.whenLoaded();
    await flush();

    expect(panel.getState().dialog.stage).toBe('closed');
    panel.dispose();
  });

  it('does not clobber user dialog navigation that wins the load race', async () => {
    const list = deferred<{ connections: ReadonlyArray<ConnectionView> }>();
    const { host, panel } = mountPanel({
      initialVendor: 'stripe',
      runList: () => list.promise,
    });

    clickAction(host, { action: 'connections-open-add' });
    expect(panel.getState().dialog.stage).toBe('kind-picker');
    list.resolve({ connections: [] });
    await panel.whenLoaded();
    await flush();

    expect(panel.getState().dialog.stage).toBe('kind-picker');
    panel.dispose();
  });

  // The list has no connection details of a pack from the marketplace: without this caller its form opens blank.
  it('hands the form the way to read a pack that the list has no details of', async () => {
    const doc = makeFakeDocument();
    const callers = makeEnrollCallers();
    const resolve = vi.fn(async (_slug: string) => ({ manifest: {
      slug: 'e-signature', name: 'E-Signature', contents: [],
      connection_requirements: [{ vendor: 'adobe_sign', api_base: 'https://api.example.test/v6', auth: { type: 'bearer' } }],
    } as unknown as BulkPackManifest }));
    const route = bootstrapConnectionsRoute({
      root: doc.createElement('div') as unknown as HTMLElement,
      document: doc as unknown as Document,
      initialTab: 'others',
      initialAddress: { kind: 'enroll', vendor: 'adobe_sign', pack: { slug: 'e-signature' } },
      connectionsPacksListCaller: async () => ({ packs: [], installed_versions: [{ slug: 'e-signature', version: 1 }] }),
      connectionsResolvePackCaller: resolve,
      connectionsEnrollListCaller: callers.runList,
      connectionsEnrollCaller: callers.runEnroll,
      connectionsUpdateCaller: callers.runUpdate,
      connectionsDeleteCaller: callers.runDelete,
      connectionsProbeCaller: callers.runProbe,
    });
    await route.connectionsEnrollPanel()!.whenLoaded();
    await flush();
    expect(resolve.mock.calls).toEqual([['e-signature']]);
    expect(route.connectionsEnrollPanel()!.getState().dialog.values).toMatchObject({ 'config.base_url': 'https://api.example.test/v6' });
    route.dispose();
  });

  it('forwards initialEnrollVendor only to the Others enroll panel', async () => {
    const doc = makeFakeDocument();
    const root = doc.createElement('div');
    const callers = makeEnrollCallers();
    const route = bootstrapConnectionsRoute({
      root: root as unknown as HTMLElement,
      document: doc as unknown as Document,
      initialTab: 'others',
      initialEnrollVendor: 'stripe',
      connectionsEnrollListCaller: callers.runList,
      connectionsEnrollCaller: callers.runEnroll,
      connectionsUpdateCaller: callers.runUpdate,
      connectionsDeleteCaller: callers.runDelete,
      connectionsProbeCaller: callers.runProbe,
    });

    expect(route.connectionsEnrollPanel()).not.toBeNull();
    await route.connectionsEnrollPanel()!.whenLoaded();
    await flush();
    expect(route.connectionsEnrollPanel()!.getState().dialog.stage).toBe('form');
    expect(route.connectionsEnrollPanel()!.getState().dialog.values['config.vendor'])
      .toBe('stripe');
    route.dispose();

    const mailDoc = makeFakeDocument();
    const mailRoot = mailDoc.createElement('div');
    const mailRoute = bootstrapConnectionsRoute({
      root: mailRoot as unknown as HTMLElement,
      document: mailDoc as unknown as Document,
      initialTab: 'mail',
      initialEnrollVendor: 'stripe',
      mail: {
        list: vi.fn(async () => ({ instances: [] })),
        enrollImap: vi.fn(async () => ({ slug: 'mail', send_capable: true })),
        delete: vi.fn(async () => ({ ok: true as const })),
      },
      connectionsEnrollListCaller: callers.runList,
      connectionsEnrollCaller: callers.runEnroll,
      connectionsUpdateCaller: callers.runUpdate,
      connectionsDeleteCaller: callers.runDelete,
      connectionsProbeCaller: callers.runProbe,
    });

    expect(mailRoute.connectionsEnrollPanel()).toBeNull();
    mailRoute.dispose();
  });

  it('round-trips config.vendor for an unregistered vendor edit patch', () => {
    const patch = buildConnectionEditDialogPatch({
      name: 'my-stripe',
      kind: 'api',
      display_name: 'Stripe',
      vendor: 'stripe',
      base_url: 'https://api.stripe.com',
    } as ConnectionView);

    expect(patch.vendor).toBeNull();
    const schema = resolveConnectionSchema(patch.kind, patch.subtype ?? undefined);
    expect(schema).toBeDefined();
    const payload = projectConnectionPayload(
      schema!,
      patch.values,
      patch.kind,
      patch.subtype,
    );

    expect(payload.name).toBe('my-stripe');
    expect(payload.config.vendor).toBe('stripe');
    expect(payload.config.vendor).not.toBe('my-stripe');
  });
});

describe('D-321 P8 — a connection set up from a pack offers the way back to it', () => {
  /** A pack's Set up link opens this form for its sign-in. Saving it used to end
   *  on Connections, with the pack a click away in another part of the app. */
  const billingPack = (): PackListEntry => ({
    ...installedPackWith([], []),
    slug: 'billing-pack',
    name: 'Billing',
    connection_requirements: [{ vendor: 'stripe', api_base: 'https://api.stripe.com', auth: { type: 'bearer' } }],
  }) as unknown as PackListEntry;

  const saveStripe = async (opts: { initialPack?: { slug: string; slot?: string } } = {}) => {
    const mounted = mountPanel({
      initialVendor: 'stripe',
      ...(opts.initialPack !== undefined ? { initialPack: opts.initialPack } : {}),
      runPacksList: async () => ({ packs: [billingPack()] }),
    });
    await mounted.panel.whenLoaded();
    await flush();
    expect(mounted.panel.getState().dialog.error).toBeNull();
    if (!mounted.panel.getState().dialog.values['config.base_url']) {
      field(mounted.host, 'config.base_url', 'https://api.stripe.com');
    }
    field(mounted.host, 'display_name', 'Stripe');
    field(mounted.host, 'auth.token', 'sk_test');
    clickAction(mounted.host, { action: 'connections-submit-form' });
    await flush();
    expect(mounted.panel.getState().dialog.error).toBeNull();
    expect(mounted.calls.runEnroll).toHaveBeenCalledTimes(1);
    return mounted;
  };

  it("names the pack, by its name, and links to the pack's page", async () => {
    const { host, panel } = await saveStripe({ initialPack: { slug: 'billing-pack', slot: 'stripe' } });
    const href = serializeShellRoute('packs', 'billing-pack');
    expect(panel.getState().dialog.recentProbe).toMatchObject({
      name: 'stripe',
      return_to: { href, label: 'Billing' },
    });
    expect(host.innerHTML).toContain(`href="${href}" data-connections-return-to>Back to Billing →</a>`);
    panel.dispose();
  });

  it('a connection set up from Connections itself offers no way back', async () => {
    const { host, panel } = await saveStripe();
    expect(panel.getState().dialog.recentProbe).toMatchObject({ name: 'stripe' });
    expect(panel.getState().dialog.recentProbe).not.toHaveProperty('return_to');
    expect(host.innerHTML).not.toContain('data-connections-return-to');
    panel.dispose();
  });

  it('a pack whose name is not known yet is named by its slug', async () => {
    const mounted = mountPanel({
      initialVendor: 'stripe',
      initialPack: { slug: 'unlisted-pack' },
      runPacksList: async () => ({ packs: [] }),
    });
    await mounted.panel.whenLoaded();
    await flush();
    // A pack it cannot find leaves the service to the owner, with OAuth chosen.
    field(mounted.host, 'auth.type', 'bearer');
    field(mounted.host, 'display_name', 'Stripe');
    field(mounted.host, 'config.base_url', 'https://api.stripe.com');
    field(mounted.host, 'auth.token', 'sk_test');
    clickAction(mounted.host, { action: 'connections-submit-form' });
    await flush();
    expect(mounted.panel.getState().dialog.error).toBeNull();
    expect(mounted.panel.getState().dialog.recentProbe).toMatchObject({
      return_to: { href: serializeShellRoute('packs', 'unlisted-pack'), label: 'unlisted-pack' },
    });
    mounted.panel.dispose();
  });
});

describe('a pack the list has no details of, from the marketplace, still opens its form filled in', () => {
  /** The list has no connection details of a pack the server does not ship: it names
   *  the pack (`installed_versions`) and says nothing else. */
  const requirement = (over: Partial<ConnectionRequirement> = {}): ConnectionRequirement => ({
    vendor: 'adobe_sign', api_base: 'https://api.example.test/v6', auth: { type: 'header', header_names: ['X-Key'] }, ...over,
  } as ConnectionRequirement);
  const manifest = (over: Partial<BulkPackManifest> & { slot?: string } = {}): BulkPackManifest => {
    const { slot = 'adobe-sign', ...rest } = over;
    return {
      slug: 'e-signature', publisher: 'recued-core', name: 'E-Signature - Adobe Acrobat Sign',
      connection_requirements: [requirement()],
      connection_hints: [{ connection: slot, values: { 'auth.type': 'header' } }] as ConnectionHint[],
      contents: [{ type: 'composition', composition: {
        schema_version: 1, slug: 'c', ingredients: [httpIngredient('i', slot)], operations: [op('a.b', 'i', ['agreement_read'])],
      } }],
      ...rest,
    } as unknown as BulkPackManifest;
  };
  const open = async (opts: {
    vendor?: string; pack?: { slug: string; slot?: string }; manifest?: BulkPackManifest | null; installed?: boolean;
    connections?: ConnectionView[]; packs?: PackListEntry[];
  } = {}) => {
    const runResolvePack = vi.fn(async (_slug: string) => {
      if (opts.manifest === null) throw new Error('offline');
      return { manifest: opts.manifest ?? manifest() };
    });
    const mounted = mountPanel({
      initialVendor: opts.vendor ?? 'adobe_sign',
      initialPack: opts.pack ?? { slug: 'e-signature', slot: 'adobe-sign' },
      runPacksList: async () => ({
        packs: opts.packs ?? [],
        ...(opts.installed === false ? {} : { installed_versions: [{ slug: 'e-signature', version: 1 }] }),
      }),
      runResolvePack,
      ...(opts.connections !== undefined ? { connections: opts.connections } : {}),
    });
    await mounted.panel.whenLoaded();
    await flush();
    return { ...mounted, runResolvePack, dialog: mounted.panel.getState().dialog };
  };

  it('fills in the address, the sign-in, the scopes and both names', async () => {
    const { panel, dialog, runResolvePack } = await open();
    expect(runResolvePack.mock.calls).toEqual([['e-signature']]);
    expect(dialog).toMatchObject({ stage: 'form', kind: 'api', vendor: null, error: null });
    expect(dialog.values).toMatchObject({
      name: 'adobe-sign', display_name: 'Adobe Sign', 'config.vendor': 'adobe_sign',
      'config.base_url': 'https://api.example.test/v6', 'auth.type': 'header', 'auth.scopes': 'agreement_read',
    });
    panel.dispose();
  });

  it("opens by the pack's own name for the connection, when a page knows no more", async () => {
    const { panel, dialog } = await open({ vendor: 'adobe-sign' });
    expect(dialog.error).toBeNull();
    expect(dialog.values).toMatchObject({ name: 'adobe-sign', 'config.vendor': 'adobe_sign', 'config.base_url': 'https://api.example.test/v6' });
    panel.dispose();
  });

  it('takes the only connection its operations name, when the address names none', async () => {
    const { panel, dialog } = await open({
      vendor: 'atlassian', pack: { slug: 'e-signature' },
      manifest: manifest({ slot: 'atlassian-compass', name: 'Compass - Atlassian', connection_requirements: [requirement({ vendor: 'atlassian' })] }),
    });
    expect(dialog.values).toMatchObject({ name: 'atlassian-compass', display_name: 'Atlassian', 'auth.type': 'header' });
    panel.dispose();
  });

  it('with several services, opens the one asked for', async () => {
    const { panel, dialog } = await open({
      vendor: 'openai_admin', pack: { slug: 'e-signature', slot: 'openai-admin' },
      manifest: manifest({ name: 'Organization Access - OpenAI', connection_requirements: [
        requirement({ vendor: 'openai' }), requirement({ vendor: 'openai_admin', api_base: 'https://admin.example.test' })] }),
    });
    expect(dialog.error).toBeNull();
    expect(dialog.values).toMatchObject({ name: 'openai-admin', display_name: 'OpenAI Admin', 'config.base_url': 'https://admin.example.test' });
    // Its other connection's suggestions are not this one's.
    expect(dialog.values['auth.type']).not.toBe('header');
    panel.dispose();
  });

  it('takes none of several connections its operations name, when the address names none', async () => {
    const { panel, dialog } = await open({
      vendor: 'openai_admin', pack: { slug: 'e-signature' },
      manifest: manifest({
        connection_requirements: [requirement({ vendor: 'openai' }), requirement({ vendor: 'openai_admin' })],
        contents: [{ type: 'composition', composition: {
          schema_version: 1, slug: 'c', ingredients: [httpIngredient('i', 'openai'), httpIngredient('j', 'openai-admin')], operations: [],
        } }] as unknown as BulkPackManifest['contents'],
      }),
    });
    expect(dialog.values.name).toBe('openai-admin');
    panel.dispose();
  });

  it('suggests a free name when the name is taken, and leaves telling them apart to the owner', async () => {
    const { panel, dialog } = await open({ connections: [connection('adobe-sign'), connection('adobe-sign-2')] });
    expect(dialog.values.name).toBe('adobe-sign-3');
    expect(dialog.values.display_name).toBeUndefined();
    panel.dispose();
  });

  it('asks a service that takes no sign-in for none, and saves it so', async () => {
    const { host, panel, dialog, calls } = await open({
      vendor: 'exchange_rates', pack: { slug: 'e-signature', slot: 'exchange-rates' },
      manifest: manifest({ slot: 'exchange-rates', connection_hints: [], connection_requirements: [requirement({ vendor: 'exchange_rates', auth: { type: 'none' } })] }),
    });
    expect(dialog.values['auth.type']).toBe('none');
    expect(host.innerHTML).toContain('This service needs no sign-in.');
    clickAction(host, { action: 'connections-submit-form' });
    await flush();
    expect(panel.getState().dialog.error).toBeNull();
    expect(calls.runEnroll.mock.calls[0]?.[0]).toMatchObject({
      name: 'exchange-rates', display_name: 'Exchange Rates', auth: { type: 'none' },
      config: { vendor: 'exchange_rates', base_url: 'https://api.example.test/v6' },
    });
    expect(panel.getState().dialog.recentProbe).toMatchObject({
      return_to: { href: serializeShellRoute('packs', 'e-signature'), label: 'E-Signature - Adobe Acrobat Sign' },
    });
    panel.dispose();
  });

  it("a pack that is not installed gives its service's address, and none of its suggestions", async () => {
    const { panel, dialog } = await open({ installed: false });
    expect(dialog.values['config.base_url']).toBe('https://api.example.test/v6');
    expect(dialog.values['auth.type']).not.toBe('header');
    expect(dialog.hintedFields).toEqual({});
    panel.dispose();
  });

  it('reads no pack the list already describes', async () => {
    const listed = { ...installedPackWith([], []), slug: 'e-signature', name: 'Listed', connection_requirements: [requirement()] } as PackListEntry;
    const { panel, dialog, runResolvePack } = await open({ packs: [listed] });
    expect(runResolvePack).not.toHaveBeenCalled();
    expect(dialog.values['config.base_url']).toBe('https://api.example.test/v6');
    panel.dispose();
  });

  it('asks for the address when the pack cannot be read, under a name it can save', async () => {
    const { panel, dialog } = await open({ vendor: 'home_assistant', pack: { slug: 'home' }, manifest: null });
    expect(dialog.stage).toBe('form');
    expect(dialog.error).toContain('unavailable or ambiguous');
    expect(dialog.values).toMatchObject({ name: 'home-assistant', 'config.vendor': 'home_assistant', 'config.base_url': '' });
    panel.dispose();
  });

  it('leaves the owner in what they opened while the pack was being read', async () => {
    const reading = deferred<{ manifest: BulkPackManifest }>();
    const { host, panel } = mountPanel({
      initialVendor: 'adobe_sign', initialPack: { slug: 'e-signature' },
      runPacksList: async () => ({ packs: [] }), runResolvePack: () => reading.promise,
    });
    await panel.whenLoaded();
    await flush();
    clickAction(host, { action: 'connections-open-add' });
    const { stage } = panel.getState().dialog;
    reading.resolve({ manifest: manifest() });
    await flush();
    expect(stage).not.toBe('closed');
    expect(panel.getState().dialog.stage).toBe(stage);
    panel.dispose();
  });
});

it('a service whose id has an underscore opens its form, under a name it can save', async () => {
  const { panel } = mountPanel({ initialVendor: 'home_assistant' });
  await panel.whenLoaded();
  await flush();
  expect(panel.getState().dialog.values).toMatchObject({ name: 'home-assistant', 'config.vendor': 'home_assistant' });
  panel.dispose();
});
