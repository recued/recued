/** D-194 2b-2 — the install dialog's connection section render.
 *
 *  Pure render + `defaultChosenConnection`. Three branches: no candidates
 *  (enroll-only), candidates + collapsed (pre-selected one-liner + Customize),
 *  candidates + expanded (radio list + "don't connect" + enroll). The host
 *  state machine (`packs-panel.ts`) + the end-to-end flow are covered by the
 *  webclient browser-verify pass; this proves the render + the pick/toggle
 *  callbacks + the disabled gate in isolation. Fake DOM mirrors
 *  `d-182-install-grant-picker.test.ts`.
 */

import { describe, expect, it, vi } from 'vitest';

import {
  INSTALL_CONNECT_ALSO_ATTR,
  INSTALL_CONNECT_ATTR,
  INSTALL_CONNECT_CANDIDATE_ATTR,
  INSTALL_CONNECT_CUSTOMIZE_ATTR,
  INSTALL_CONNECT_ENROLL_ATTR,
  INSTALL_CONNECT_NONE_ATTR,
  INSTALL_CONNECT_SUMMARY_ATTR,
  INSTALL_CONNECT_PICKER_STYLES,
  connectCandidates,
  connectRequirementOf,
  connectionSetUpByInstall,
  defaultChosenConnection,
  renderInstallConnectPicker,
  resolveChosenConnection,
  type ConnectionSetUpByInstall,
} from '../settings/install-connect-picker.js';
import type { ConnectionRequirement, ConnectionView, EndpointCandidate } from '@recued/contracts';

// ──────────────────────────────────────────────────────────────────
// Fake DOM (subset of d-182-install-grant-picker.test.ts's harness)
// ──────────────────────────────────────────────────────────────────

interface FakeElement {
  tagName: string;
  textContent: string;
  disabled: boolean;
  checked: boolean;
  className: string;
  type: string;
  name: string;
  children: FakeElement[];
  parent: FakeElement | null;
  attrs: Map<string, string>;
  listeners: Map<string, Array<(ev: unknown) => void>>;
  setAttribute(k: string, v: string): void;
  getAttribute(k: string): string | null;
  hasAttribute(k: string): boolean;
  appendChild(el: FakeElement): FakeElement;
  addEventListener(name: string, fn: (ev: unknown) => void): void;
  click(): void;
  dispatch(name: string): void;
}

const makeFakeElement = (tagName: string): FakeElement => {
  const listeners = new Map<string, Array<(ev: unknown) => void>>();
  const attrs = new Map<string, string>();
  const children: FakeElement[] = [];
  const el: FakeElement = {
    tagName: tagName.toUpperCase(),
    textContent: '',
    disabled: false,
    checked: false,
    className: '',
    type: '',
    name: '',
    children,
    parent: null,
    attrs,
    listeners,
    setAttribute: (k, v) => attrs.set(k, v),
    getAttribute: (k) => attrs.get(k) ?? null,
    hasAttribute: (k) => attrs.has(k),
    appendChild: (next) => {
      children.push(next);
      next.parent = el;
      return next;
    },
    addEventListener: (name, fn) => {
      const arr = listeners.get(name) ?? [];
      arr.push(fn);
      listeners.set(name, arr);
    },
    click: () => {
      for (const fn of listeners.get('click') ?? []) fn({ target: el });
    },
    dispatch: (name) => {
      for (const fn of listeners.get(name) ?? []) fn({ target: el });
    },
  };
  return el;
};

const makeFakeDocument = (): Document =>
  ({ createElement: (tag: string) => makeFakeElement(tag) }) as unknown as Document;

const findByAttr = (root: FakeElement, attr: string): FakeElement | null => {
  if (root.hasAttribute(attr)) return root;
  for (const c of root.children) {
    const hit = findByAttr(c, attr);
    if (hit) return hit;
  }
  return null;
};

const findAllByAttr = (root: FakeElement, attr: string): FakeElement[] => {
  const out: FakeElement[] = [];
  const walk = (n: FakeElement): void => {
    if (n.hasAttribute(attr)) out.push(n);
    for (const c of n.children) walk(c);
  };
  walk(root);
  return out;
};

const collectText = (root: FakeElement): string => {
  let out = root.textContent ?? '';
  for (const c of root.children) out += collectText(c);
  return out;
};

// ──────────────────────────────────────────────────────────────────
// Builders
// ──────────────────────────────────────────────────────────────────

const REQUIREMENT: ConnectionRequirement = {
  authority: 'login.microsoftonline.com',
  api_base: 'https://graph.microsoft.com/v1.0',
  vendor: 'onedrive',
  auth: {
    type: 'oauth2_refresh',
    authorize_url: 'https://login.microsoftonline.com/authorize',
    token_endpoint: 'https://login.microsoftonline.com/token',
  },
};

const candidate = (name: string, display = name): EndpointCandidate => ({
  name,
  display_name: display,
  granted_scopes: [],
});

interface RenderOverrides {
  candidates?: readonly EndpointCandidate[];
  chosen?: string | undefined;
  expanded?: boolean;
  disabled?: boolean;
  current?: string | readonly string[];
  requirement?: ConnectionRequirement;
  setUpByInstall?: ConnectionSetUpByInstall;
}

const render = (over: RenderOverrides = {}) => {
  const onPick = vi.fn();
  const onToggleExpanded = vi.fn();
  const el = renderInstallConnectPicker({
    document: makeFakeDocument(),
    requirement: over.requirement ?? REQUIREMENT,
    ...(over.setUpByInstall !== undefined ? { setUpByInstall: over.setUpByInstall } : {}),
    candidates: over.candidates ?? [],
    chosen: 'chosen' in over ? over.chosen : undefined,
    expanded: over.expanded ?? false,
    disabled: over.disabled ?? false,
    ...(over.current !== undefined ? { current: over.current } : {}),
    onPick,
    onToggleExpanded,
  }) as unknown as FakeElement;
  return { el, onPick, onToggleExpanded };
};

// ──────────────────────────────────────────────────────────────────
// Tests
// ──────────────────────────────────────────────────────────────────

describe('defaultChosenConnection', () => {
  it('is undefined for no candidates', () => {
    expect(defaultChosenConnection([])).toBeUndefined();
  });
  it('is the first candidate (name-sorted upstream) otherwise', () => {
    expect(defaultChosenConnection([candidate('a'), candidate('b')])).toBe('a');
  });
});

describe('resolveChosenConnection — render↔submit agreement', () => {
  const cs = [candidate('work-od'), candidate('home-od')];

  it('untouched → the pre-selected default (first candidate)', () => {
    expect(resolveChosenConnection({ touched: false, pick: undefined }, cs)).toBe('work-od');
  });

  it('untouched + no candidates → undefined', () => {
    expect(resolveChosenConnection({ touched: false, pick: undefined }, [])).toBeUndefined();
  });

  it('honors an explicit named pick while it is still a candidate', () => {
    expect(resolveChosenConnection({ touched: true, pick: 'home-od' }, cs)).toBe('home-od');
  });

  it('honors an explicit "don\'t connect" (undefined) even with candidates present', () => {
    expect(resolveChosenConnection({ touched: true, pick: undefined }, cs)).toBeUndefined();
  });

  it('falls back to the default when the explicit pick VANISHED from the list', () => {
    // The MEDIUM fix: an async list change dropped the picked connection — submit
    // must NOT send the stale name; both render + submit fall back to the default.
    expect(resolveChosenConnection({ touched: true, pick: 'gone-od' }, cs)).toBe('work-od');
  });

  it('falls back to undefined when the pick vanished AND no candidates remain', () => {
    expect(resolveChosenConnection({ touched: true, pick: 'gone-od' }, [])).toBeUndefined();
  });
});

describe('D-294 — an update starts at the connection the pack uses now', () => {
  /** An update RE-BINDS the pack. Pre-selecting the first matching connection by
   *  name silently moved an owner with two connections of one vendor to the other. */
  const cs = [candidate('home-od', 'home@live'), candidate('work-od', 'work@contoso')];

  it('untouched → the connection it uses now, even when another sorts first', () => {
    expect(resolveChosenConnection({ touched: false, pick: undefined }, cs, 'work-od')).toBe('work-od');
  });

  it('a vanished default does not silently select another account', () => {
    expect(resolveChosenConnection({ touched: false, pick: undefined }, cs, 'gone-od')).toBeUndefined();
  });

  it('keeps the list while candidates load and if a new pick vanishes', () => {
    const current = ['Archive', 'Third'];
    const { el } = render({ candidates: [], current });
    expect(collectText(findByAttr(el, INSTALL_CONNECT_SUMMARY_ATTR)!)).toBe('Keep its connections (Archive, Third)');
    expect(resolveChosenConnection({ touched: true, pick: 'gone-od' }, cs, current)).toBeUndefined();
  });

  it('the owner\'s own pick still wins', () => {
    expect(resolveChosenConnection({ touched: true, pick: 'home-od' }, cs, 'work-od')).toBe('home-od');
  });

  it('says it KEEPS the connection — and says so only for that connection', () => {
    const kept = render({ candidates: cs, chosen: 'work-od', current: 'work-od' }).el;
    const summary = findByAttr(kept, INSTALL_CONNECT_SUMMARY_ATTR)!;
    expect(summary.hasAttribute('data-carried-over')).toBe(true);
    expect(collectText(summary)).toBe('Keeps using: work@contoso');
    const moved = render({ candidates: cs, chosen: 'home-od', current: 'work-od' }).el;
    expect(findByAttr(moved, INSTALL_CONNECT_SUMMARY_ATTR)!.hasAttribute('data-carried-over')).toBe(false);
  });

  it('says so when the connection it used is no longer set up', () => {
    const { el } = render({ candidates: cs, chosen: 'home-od', current: 'gone-od' });
    expect(collectText(el)).toContain('This Pack used “gone-od”, which is no longer set up. Pick the connection to use.');
  });
});

describe('renderInstallConnectPicker — no candidates (enroll-only)', () => {
  it('renders the vendor enroll deep-link + hint, no radios', () => {
    const { el } = render({ candidates: [] });
    expect(el.hasAttribute(INSTALL_CONNECT_ATTR)).toBe(true);
    const enroll = findByAttr(el, INSTALL_CONNECT_ENROLL_ATTR);
    expect(enroll).not.toBeNull();
    expect(enroll?.getAttribute('href')).toBe('#connections/others/enroll/onedrive');
    expect(findAllByAttr(el, INSTALL_CONNECT_CANDIDATE_ATTR)).toHaveLength(0);
    expect(findByAttr(el, INSTALL_CONNECT_NONE_ATTR)).toBeNull();
    // The optional-connect hint is present.
    expect(collectText(el)).toContain('set up the connection later');
  });
});

describe('renderInstallConnectPicker — a service that asks for no key', () => {
  const requirement: ConnectionRequirement = {
    api_base: 'https://api.open-meteo.com', vendor: 'open_meteo', auth: { type: 'none' },
  };
  const address = 'https://api.open-meteo.com';

  it('says the install connects it, and where to, with nothing left to set up', () => {
    const { el } = render({ requirement, setUpByInstall: { address } });
    expect(collectText(findByAttr(el, INSTALL_CONNECT_SUMMARY_ATTR)!)).toBe('Will connect: Open Meteo');
    expect(collectText(el)).toContain(`It asks for no key, so installing sets this up for you, at ${address}.`);
    expect(findByAttr(el, INSTALL_CONNECT_ENROLL_ATTR)).toBeNull();
    expect(collectText(el)).not.toContain('later');
  });

  it('is offered the owner\'s own connection first', () => {
    const { el } = render({ requirement, setUpByInstall: { address }, candidates: [candidate('mine', 'My weather')], chosen: 'mine' });
    expect(collectText(findByAttr(el, INSTALL_CONNECT_SUMMARY_ATTR)!)).toBe('Will connect: My weather');
  });

  it('asks for nothing while the server is yet to say', () => {
    const { el } = render({ requirement, setUpByInstall: 'checking' });
    expect(collectText(el)).toBe('Open Meteo connectionChecking its connection…');
  });

  it('is the server\'s to say: one that doesn\'t leaves it to the owner', () => {
    const said = [{ pack_slug: 'open-meteo', address }];
    expect(connectionSetUpByInstall('open-meteo', requirement, said)).toMatchObject({ address });
    expect(connectionSetUpByInstall('nominatim', requirement, said)).toBeUndefined();
    expect(connectionSetUpByInstall('open-meteo', requirement, undefined)).toBeUndefined();
    expect(connectionSetUpByInstall('open-meteo', requirement, undefined, true)).toBe('checking');
    for (const theirs of [REQUIREMENT, { ...requirement, per_org: true }]) {
      expect(connectionSetUpByInstall('open-meteo', theirs, undefined, true)).toBeUndefined();
    }
  });
});

describe('renderInstallConnectPicker — candidates, collapsed', () => {
  it('shows the chosen candidate in the one-liner + a Customize button, no radios', () => {
    const { el } = render({
      candidates: [candidate('work-od', 'work@contoso'), candidate('home-od', 'home@live')],
      chosen: 'work-od',
      expanded: false,
    });
    expect(collectText(el)).toContain('work@contoso');
    expect(findByAttr(el, INSTALL_CONNECT_CUSTOMIZE_ATTR)).not.toBeNull();
    expect(findAllByAttr(el, INSTALL_CONNECT_CANDIDATE_ATTR)).toHaveLength(0);
  });

  it('reads "install only" when chosen is undefined (owner declined)', () => {
    const { el } = render({ candidates: [candidate('work-od')], chosen: undefined, expanded: false });
    expect(collectText(el)).toContain('Just install it');
  });

  it('Customize click fires onToggleExpanded', () => {
    const { el, onToggleExpanded } = render({ candidates: [candidate('work-od')], chosen: 'work-od' });
    findByAttr(el, INSTALL_CONNECT_CUSTOMIZE_ATTR)?.click();
    expect(onToggleExpanded).toHaveBeenCalledTimes(1);
  });
});

describe('renderInstallConnectPicker — candidates, expanded', () => {
  const expandedEl = () =>
    render({
      candidates: [candidate('work-od', 'work@contoso'), candidate('home-od', 'home@live')],
      chosen: 'work-od',
      expanded: true,
    });

  it('renders one radio per candidate + a "don\'t connect" radio + the enroll link', () => {
    const { el } = expandedEl();
    const radios = findAllByAttr(el, INSTALL_CONNECT_CANDIDATE_ATTR);
    expect(radios.map((r) => r.getAttribute(INSTALL_CONNECT_CANDIDATE_ATTR))).toEqual([
      'work-od',
      'home-od',
    ]);
    expect(findByAttr(el, INSTALL_CONNECT_NONE_ATTR)).not.toBeNull();
    expect(findByAttr(el, INSTALL_CONNECT_ENROLL_ATTR)).not.toBeNull();
  });

  it('checks the chosen candidate radio (and not the others / the none option)', () => {
    const { el } = expandedEl();
    const radios = findAllByAttr(el, INSTALL_CONNECT_CANDIDATE_ATTR);
    const work = radios.find((r) => r.getAttribute(INSTALL_CONNECT_CANDIDATE_ATTR) === 'work-od');
    const home = radios.find((r) => r.getAttribute(INSTALL_CONNECT_CANDIDATE_ATTR) === 'home-od');
    expect(work?.checked).toBe(true);
    expect(home?.checked).toBe(false);
    expect(findByAttr(el, INSTALL_CONNECT_NONE_ATTR)?.checked).toBe(false);
  });

  it('checks the "don\'t connect" radio when chosen is undefined', () => {
    const { el } = render({ candidates: [candidate('work-od')], chosen: undefined, expanded: true });
    expect(findByAttr(el, INSTALL_CONNECT_NONE_ATTR)?.checked).toBe(true);
    expect(findAllByAttr(el, INSTALL_CONNECT_CANDIDATE_ATTR)[0]?.checked).toBe(false);
  });

  it('a candidate radio change fires onPick(name); the none radio fires onPick(undefined)', () => {
    const { el, onPick } = expandedEl();
    const home = findAllByAttr(el, INSTALL_CONNECT_CANDIDATE_ATTR).find(
      (r) => r.getAttribute(INSTALL_CONNECT_CANDIDATE_ATTR) === 'home-od',
    );
    home?.dispatch('change');
    expect(onPick).toHaveBeenCalledWith('home-od');
    findByAttr(el, INSTALL_CONNECT_NONE_ATTR)?.dispatch('change');
    expect(onPick).toHaveBeenCalledWith(undefined);
  });
});

describe('renderInstallConnectPicker — disabled (install in flight)', () => {
  it('disables the radios + drops their change listeners', () => {
    const { el, onPick } = render({
      candidates: [candidate('work-od')],
      chosen: 'work-od',
      expanded: true,
      disabled: true,
    });
    const radio = findAllByAttr(el, INSTALL_CONNECT_CANDIDATE_ATTR)[0];
    expect(radio?.disabled).toBe(true);
    radio?.dispatch('change');
    expect(onPick).not.toHaveBeenCalled();
  });

  it('disables the Customize button', () => {
    const { el, onToggleExpanded } = render({
      candidates: [candidate('work-od')],
      chosen: 'work-od',
      expanded: false,
      disabled: true,
    });
    const btn = findByAttr(el, INSTALL_CONNECT_CUSTOMIZE_ATTR);
    expect(btn?.disabled).toBe(true);
    btn?.click();
    expect(onToggleExpanded).not.toHaveBeenCalled();
  });
});

describe('renderInstallConnectPicker — presentation contract', () => {
  it('ships a card-based, bullet-free connection chooser with a visible selected state', () => {
    expect(INSTALL_CONNECT_PICKER_STYLES).toContain(
      '[data-recued-install-connect] .packs-dialog-connect-list',
    );
    expect(INSTALL_CONNECT_PICKER_STYLES).toContain('list-style: none');
    expect(INSTALL_CONNECT_PICKER_STYLES).toContain(
      'label:has(input:checked)',
    );
    expect(INSTALL_CONNECT_PICKER_STYLES).toMatch(
      /\.packs-dialog-connect-customize,[\s\S]*?\.packs-dialog-connect-enroll \{[\s\S]*?min-height: 36px;/,
    );
  });
});

describe('D-320 slice 2j — the connections the sign-in shares, offered beside the pick', () => {
  const shared = [
    { connection_name: 'work-od', display_name: 'work@contoso' },
    { connection_name: 'team-od', display_name: 'team@contoso' },
  ];
  const renderShared = (over: { chosen?: string; current?: string; expanded?: boolean; unticked?: string[]; disabled?: boolean } = {}) => {
    const onToggleAlso = vi.fn();
    const el = renderInstallConnectPicker({
      document: makeFakeDocument(),
      requirement: REQUIREMENT,
      candidates: [candidate('work-od', 'work@contoso'), candidate('team-od', 'team@contoso')],
      chosen: 'chosen' in over ? over.chosen : 'work-od',
      expanded: over.expanded ?? false,
      disabled: over.disabled ?? false,
      ...(over.current !== undefined ? { current: over.current } : {}),
      onPick: vi.fn(),
      onToggleExpanded: vi.fn(),
      shared,
      alsoUnticked: new Set(over.unticked ?? []),
      onToggleAlso,
    }) as unknown as FakeElement;
    return { el, onToggleAlso };
  };

  it('offers each shared connection but the pick, ticked, collapsed or expanded', () => {
    for (const expanded of [false, true]) {
      const { el } = renderShared({ expanded });
      const boxes = findAllByAttr(el, INSTALL_CONNECT_ALSO_ATTR);
      expect(boxes.map((b) => [b.getAttribute(INSTALL_CONNECT_ALSO_ATTR), b.checked])).toEqual([['team-od', true]]);
      expect(collectText(el)).toContain('Also let it use, as your other OneDrive packs do:');
    }
  });

  it('shows one the owner unticked as unticked, and a change asks the host', () => {
    const { el, onToggleAlso } = renderShared({ unticked: ['team-od'] });
    const box = findByAttr(el, INSTALL_CONNECT_ALSO_ATTR)!;
    expect(box.checked).toBe(false);
    box.dispatch('change');
    expect(onToggleAlso).toHaveBeenCalledWith('team-od');
  });

  it('offers none on an update, without a pick, or while installing', () => {
    expect(findAllByAttr(renderShared({ current: 'work-od' }).el, INSTALL_CONNECT_ALSO_ATTR)).toEqual([]);
    expect(findAllByAttr(renderShared({ chosen: undefined }).el, INSTALL_CONNECT_ALSO_ATTR)).toEqual([]);
    const { el, onToggleAlso } = renderShared({ disabled: true });
    const box = findByAttr(el, INSTALL_CONNECT_ALSO_ATTR)!;
    expect(box.disabled).toBe(true);
    box.dispatch('change');
    expect(onToggleAlso).not.toHaveBeenCalled();
  });
});

describe('which connection a pack needs, and which of the owner\'s fit', () => {
  it('is the pack\'s own first requirement; only a pack that doesn\'t say takes the shipped one', () => {
    const other = { ...REQUIREMENT, vendor: 'other' };
    expect(connectRequirementOf('onedrive', [other, REQUIREMENT])).toBe(other);
    expect(connectRequirementOf('onedrive', [])).toBeUndefined();
    expect(connectRequirementOf('onedrive', undefined)?.vendor).toBe('onedrive');
    expect(connectRequirementOf('acme', undefined)).toBeUndefined();
  });

  it('puts one that Recued signs in for itself first, then one a broker signs in for, then by name', () => {
    const view = (name: string, over: Partial<ConnectionView> = {}): ConnectionView => ({
      name, kind: 'api', display_name: name, base_url: REQUIREMENT.api_base, auth_type: 'oauth2_refresh', ...over,
    });
    const connections = [
      view('admin', { vendor: 'another_service' }), view('a-broker', { auth_type: 'managed_oauth' }),
      view('b-own', { vendor: 'microsoft' }), view('a-own'), view('elsewhere', { base_url: 'https://api.acme.com' }),
    ];
    expect(connectCandidates(REQUIREMENT, connections).map(({ name }) => name)).toEqual(['a-own', 'b-own', 'a-broker']);
    expect(connectCandidates(undefined, connections)).toEqual([]);
  });
});

describe('what the section calls the service, and where it leads', () => {
  const show = (over: Partial<Parameters<typeof renderInstallConnectPicker>[0]>) => renderInstallConnectPicker({
    document: makeFakeDocument(), requirement: REQUIREMENT, candidates: [], chosen: undefined, expanded: false, disabled: false,
    onPick: vi.fn(), onToggleExpanded: vi.fn(), ...over,
  }) as unknown as FakeElement;
  const requirement = { ...REQUIREMENT, vendor: 'home_assistant' };

  it('writes it as the pack\'s name does, else in the words of its id', () => {
    expect(collectText(show({ requirement, packName: 'Fleet - Home Assistant' }))).toContain('No Home Assistant connection is set up yet.');
    expect(collectText(show({ requirement: { ...REQUIREMENT, vendor: 'openai_admin' }, packName: 'Usage' }))).toContain('OpenAI Admin connection');
  });

  it('leads to the form by the service\'s own id, unless it may not lead away', () => {
    const cs = [candidate('home')];
    for (const over of [{}, { candidates: cs, chosen: 'home', expanded: true }]) {
      expect(findByAttr(show({ requirement, ...over }), INSTALL_CONNECT_ENROLL_ATTR)?.getAttribute('href')).toMatch(/enroll\/home_assistant$/);
      expect(findByAttr(show({ requirement, ...over, linksToSetUp: false }), INSTALL_CONNECT_ENROLL_ATTR)).toBeNull();
    }
  });

  // The recipe dialog can ask for several packs at once: picking for one must not untick the other's.
  it('keeps the choices of two packs apart', () => {
    const cs = [candidate('home')];
    const names = ['a', 'b'].map((packSlug) => findByAttr(show({ packSlug, candidates: cs, expanded: true }), INSTALL_CONNECT_NONE_ATTR)?.name);
    expect(new Set(names).size).toBe(2);
  });
});

describe('D-320 ruling 17 — the section says connection, never account', () => {
  const cs = [candidate('work-od', 'work@contoso'), candidate('home-od', 'home@live')];
  const states = {
    empty: render({ candidates: [] }).el,
    collapsed: render({ candidates: cs, chosen: 'work-od' }).el,
    gone: render({ candidates: cs, chosen: 'home-od', current: 'gone-od' }).el,
    expanded: render({ candidates: cs, chosen: 'work-od', expanded: true }).el,
  };

  it('in every state', () => {
    for (const [state, el] of Object.entries(states)) {
      expect(collectText(el), state).toContain('OneDrive connection');
      expect(collectText(el), state).not.toMatch(/account/i);
    }
    expect(collectText(states.empty)).toContain('No OneDrive connection is set up yet.');
    expect(collectText(findByAttr(states.collapsed, INSTALL_CONNECT_CUSTOMIZE_ATTR)!)).toBe('Use a different connection');
    expect(collectText(findByAttr(states.expanded, INSTALL_CONNECT_ENROLL_ATTR)!)).toBe('Set up a new connection →');
  });
});
