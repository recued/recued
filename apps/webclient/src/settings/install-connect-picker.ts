/** D-194 2b-2 — the install dialog's connection section.
 *
 *  A pure model + render sibling of `install-grant-picker.ts` (host owns the
 *  state; this reads props + wires callbacks). Where the grant picker chooses
 *  WHAT access a connection gets, this chooses WHICH connection instance the
 *  pack binds — the owner's `chosen_connection`, threaded into `packs.install`
 *  (2b-1) so the grant + catalog binding re-source to it (step 3a).
 *
 *  Model A (owner-decided): connect is OPTIONAL. The pack installs whether or
 *  not a connection is picked; deny-until-granted keeps an unconnected pack
 *  inert, and the pack-list-row readiness control
 *  (`connections-readiness-controls.ts`) already surfaces the post-install
 *  "not set up" + Connect CTA. So the Install button is NEVER gated on this
 *  section.
 *
 *  Reuse presentation (spec §6 — collapse + Customize): when the pack's
 *  endpoint (`api_base`) matches ≥1 existing connection (`findEndpointCandidates`,
 *  step 2a), the host pre-selects the first candidate and this renders a
 *  COLLAPSED one-liner ("Will connect: <connection>") with a "Use a different
 *  connection" expander → a radio list of candidates + a "Don't connect now" option
 *  + a deep-link to enroll a NEW connection. With NO candidate it renders just the
 *  enroll deep-link + "install now, connect later" hint, unless the service asks
 *  for no key: the install then sets the connection up itself, and this says so.
 *
 *  "Set up a new connection" is a DEEP-LINK to the existing BYO enroll form
 *  (`#connections/others/enroll/<vendor>`), identical to the readiness control's
 *  CTA — it navigates away (v1; inline enroll is a later improvement). Because
 *  connect is optional, navigating away never strands an install.
 */

import { serializeShellRoute } from '../shell/route.js';
import { connectionsEnrollAddress } from '../connections/connections-navigation.js';
import {
  findEndpointCandidates,
  matchesPackService,
  getSeededConnectionRequirements,
  signInLabel,
  type ConnectionRequirement,
  type ConnectionView,
  type EndpointCandidate,
  type PackListEntry,
} from '@recued/contracts';

/** The section wrapper — carries no value (presence marks the Connect section). */
export const INSTALL_CONNECT_ATTR = 'data-recued-install-connect';
/** One reuse-candidate radio. `data-connection` = the connection's name. */
export const INSTALL_CONNECT_CANDIDATE_ATTR = 'data-recued-install-connect-candidate';
/** The "Don't connect now" radio (chosen = undefined). */
export const INSTALL_CONNECT_NONE_ATTR = 'data-recued-install-connect-none';
/** The "Use a different connection" expander toggle (collapsed → expanded). */
export const INSTALL_CONNECT_CUSTOMIZE_ATTR = 'data-recued-install-connect-customize';
/** The deep-link to the BYO enroll form for this vendor. */
export const INSTALL_CONNECT_ENROLL_ATTR = 'data-recued-install-connect-enroll';
/** D-320 slice 2j — one connection the pack's sign-in shares, offered ticked
 *  beside the pick; its value is the connection's name. */
export const INSTALL_CONNECT_ALSO_ATTR = 'data-recued-install-connect-also';
/** The collapsed one-line summary of the pick; `data-carried-over` when an update
 *  keeps the connection the pack uses now (D-294). */
export const INSTALL_CONNECT_SUMMARY_ATTR = 'data-recued-install-connect-summary';

const COPY = {
  heading: (vendor: string): string => `${vendor} connection`,
  empty: (vendor: string): string => `No ${vendor} connection is set up yet.`,
  enroll_empty: (vendor: string): string => `Connect ${vendor}`,
  enroll_more: 'Set up a new connection',
  hint: 'You can install it now and set up the connection later.',
  summary_prefix: 'Will connect: ',
  carried_prefix: 'Keeps using: ',
  keep_accounts: (names: string[]): string => `Keep its connections (${names.join(', ')})`,
  choose: 'Choose a connection',
  keyless: (address: string): string =>
    `It asks for no key, so installing sets this up for you, at ${address}.`,
  checking: 'Checking its connection…',
  current_gone: (name: string): string =>
    `This Pack used “${name}”, which is no longer set up. Pick the connection to use.`,
  none_label: 'Not now. Just install it',
  customize: 'Use a different connection',
  none_option: 'Do not connect now, just install it',
  arrow: ' →',
  also_heading: (vendor: string): string => `Also let it use, as your other ${vendor} packs do:`,
};

/** D-194 2b-2 / D-192 — the (single, v1) connection a pack needs, from its own
 *  manifest (`connection_requirements[]`), so a pack that declares one is
 *  recognized with no code edit. An explicit `[]` says it needs none; only a pack
 *  without the field (one not yet migrated, like onedrive) falls back to the
 *  interim compile-time seed. */
export const connectRequirementOf = (
  slug: string,
  declared: readonly ConnectionRequirement[] | undefined,
): ConnectionRequirement | undefined =>
  declared !== undefined ? declared[0] : getSeededConnectionRequirements(slug)[0];

/** D-194 2b-2 — the owner's api connections whose endpoint matches the
 *  requirement, one Recued signs in for itself first, then one a broker does. */
export const connectCandidates = (
  requirement: ConnectionRequirement | undefined,
  connections: ReadonlyArray<ConnectionView>,
): EndpointCandidate[] => {
  const rank = (name: string): number => {
    const type = connections.find((view) => view.name === name)?.auth_type;
    return type === 'oauth2_refresh' || type === 'oauth2_client_credentials' ? 0 : type === 'managed_oauth' ? 1 : 2;
  };
  if (!requirement) return [];
  return findEndpointCandidates(requirement, connections.filter(c => matchesPackService(requirement, c)))
    .sort((a, b) => rank(a.name) - rank(b.name) || a.name.localeCompare(b.name));
};

/** The connection to pre-select when the dialog opens: the first endpoint
 *  candidate (`findEndpointCandidates` returns them name-sorted), or undefined
 *  when none exist (nothing to reuse → the owner enrolls, or installs
 *  unconnected). Pure — the host calls it once on open to seed its pick. */
export const defaultChosenConnection = (
  candidates: readonly EndpointCandidate[],
): string | undefined => (candidates.length > 0 ? candidates[0].name : undefined);

/** On an update the pack may use one account, or ask which of several to
 *  use at run time. In the latter case choosing any name changes that list. */
type UpdateConnection = string | readonly string[];
export const updateConnectionChoice = (pack: PackListEntry | undefined): UpdateConnection | undefined => {
  if (pack?.installed_any_version !== true || pack.installed) return undefined;
  return pack.current_connection ?? pack.current_connections;
};

/** Resolve the connection the install will bind — the value BOTH the render (the
 *  picker's `chosen`) and submit (the rpc's `chosen_connection`) must read, so they
 *  can never disagree. `explicit` is the owner's picker interaction: `touched` when
 *  they used the picker, `pick` their choice (a name, or `undefined` = "don't
 *  connect now").
 *
 *  An explicit choice is honored ONLY while it's still valid: `undefined`
 *  (don't-connect) is always valid; a NAMED pick is valid only while it's still a
 *  candidate. If the async candidate list dropped it after the pick (the connection
 *  was deleted, or the list refreshed), fall back to the pre-selected default — so
 *  the render never shows an unchecked list while submit binds a vanished
 *  connection. Untouched → the default. */
export const resolveChosenConnection = (
  explicit: { touched: boolean; pick: string | undefined },
  candidates: readonly EndpointCandidate[],
  /** ⛔ D-294 — an UPDATE: the connection the pack is bound to now. Untouched, it
   *  wins over the name-sorted first candidate, which silently moved an owner
   *  with two connections of one vendor to the other one. Only while it is still a
   *  candidate: a vanished connection is never bound. */
  current?: UpdateConnection,
): string | undefined => {
  if (
    explicit.touched &&
    (explicit.pick === undefined || candidates.some((c) => c.name === explicit.pick))
  ) {
    return explicit.pick;
  }
  if (current !== undefined) {
    if (typeof current !== 'string') return undefined; // No name keeps all its accounts.
    return candidates.some((c) => c.name === current) ? current : undefined;
  }
  return defaultChosenConnection(candidates);
};

/** What an install does about a pack's connection when the owner has none for its service: sets one
 *  up at that address, since the service asks for no key; or the preview, which says so, is on its
 *  way. Undefined when it is theirs to set up. */
export type ConnectionSetUpByInstall = { readonly address: string } | 'checking';

export const connectionSetUpByInstall = (
  packSlug: string,
  requirement: ConnectionRequirement,
  /** Of `packs.install_preview`. An older server never sends it. */
  keyless: ReadonlyArray<{ readonly pack_slug: string; readonly address: string }> | undefined,
  previewLoading = false,
): ConnectionSetUpByInstall | undefined =>
  previewLoading && requirement.auth.type === 'none' && requirement.per_org !== true
    ? 'checking'
    : keyless?.find((connection) => connection.pack_slug === packSlug);

/** Said of the packs an install brings in: their connections go in with them. */
export const alsoConnectsNote = (addresses: readonly string[]): string =>
  `Also connects to ${addresses.join(', ')}, which ${addresses.length === 1 ? 'asks' : 'ask'} for no key.`;

export interface RenderInstallConnectPickerOptions {
  /** DOM document seam (mirrors the dialog's). */
  document: Document;
  /** The (single, v1) connection this pack needs. */
  requirement: ConnectionRequirement;
  /** D-322 — keep the pack service when several APIs share the same vendor. */
  packSlug?: string;
  /** The pack's name, which often writes the service's ("Fleet - Home Assistant"). */
  packName?: string;
  /** False where a link away would lose what is being installed: the recipe
   *  dialog in Discover offers a new connection once the install is through. */
  linksToSetUp?: boolean;
  /** Existing endpoint-match candidates (empty ⇒ enroll-only). */
  candidates: readonly EndpointCandidate[];
  /** With no candidate: what the install does about it (`connectionSetUpByInstall`). */
  setUpByInstall?: ConnectionSetUpByInstall | undefined;
  /** The currently-picked connection name, or undefined = "don't connect now". */
  chosen: string | undefined;
  /** Whether the "Use a different connection" expander is open. */
  expanded: boolean;
  /** D-294 — the current account, or the list to keep when there is no default. */
  current?: UpdateConnection | undefined;
  /** Disable interaction while an install rpc is in flight. */
  disabled: boolean;
  /** Pick a candidate by name, or undefined to install without connecting. */
  onPick: (name: string | undefined) => void;
  /** Toggle the collapsed/expanded reuse list. */
  onToggleExpanded: () => void;
  /** D-320 slice 2j (ruling 16) — the connections every other installed pack of
   *  this sign-in lists (`packs.install_preview` `shared_connections`). A first
   *  install offers them beside the pick, ticked: ticked, the pack may use the
   *  connection too; unticked, it never does. Its default stays the pick. */
  shared?: ReadonlyArray<{ connection_name: string; display_name: string }>;
  /** The shared connections the owner unticked. */
  alsoUnticked?: ReadonlySet<string>;
  onToggleAlso?: (connection_name: string) => void;
}

/** Build the connection section. Pure DOM construction over the props; all
 *  state lives on the host, reached via `onPick` / `onToggleExpanded`. The enroll
 *  affordance is a plain `<a>` (navigation, no callback). */
export const renderInstallConnectPicker = (
  opts: RenderInstallConnectPickerOptions,
): HTMLElement => {
  const { document: doc, requirement, candidates, chosen, expanded, disabled } = opts;
  const keepAccounts = typeof opts.current === 'object' && opts.current.length > 0
    ? COPY.keep_accounts(opts.current.map(name => candidates.find(c => c.name === name)?.display_name ?? name))
    : undefined;
  const vendor = signInLabel(requirement.vendor, requirement.vendor, opts.packName === undefined ? [] : [opts.packName]);
  const enrollHref = opts.packSlug === undefined
    ? serializeShellRoute('connections', 'others', 'enroll', requirement.vendor)
    : connectionsEnrollAddress(requirement.vendor, { slug: opts.packSlug }).hash;

  /** D-320 slice 2j — the shared connections beside the pick, ticked unless the
   *  owner unticked one. A first install only (an update keeps its list), and
   *  only with a connection picked: they join its list. */
  const appendAlso = (section: HTMLElement): void => {
    const also = (opts.shared ?? []).filter((c) => c.connection_name !== chosen);
    if (opts.current !== undefined || chosen === undefined || also.length === 0) return;
    const block = doc.createElement('div');
    block.className = 'packs-dialog-connect-also';
    const heading = doc.createElement('p');
    heading.className = 'packs-dialog-connect-hint';
    heading.textContent = COPY.also_heading(vendor);
    block.appendChild(heading);
    for (const shared of also) {
      const label = doc.createElement('label');
      label.className = 'packs-dialog-connect-also-row';
      const box = doc.createElement('input');
      box.type = 'checkbox';
      box.setAttribute(INSTALL_CONNECT_ALSO_ATTR, shared.connection_name);
      box.checked = !(opts.alsoUnticked?.has(shared.connection_name) ?? false);
      if (disabled) box.disabled = true;
      else box.addEventListener('change', () => opts.onToggleAlso?.(shared.connection_name));
      const text = doc.createElement('span');
      text.textContent = shared.display_name;
      label.appendChild(box);
      label.appendChild(text);
      block.appendChild(label);
    }
    section.appendChild(block);
  };

  const section = doc.createElement('section');
  section.setAttribute(INSTALL_CONNECT_ATTR, '');
  section.className = 'packs-dialog-connect';

  const heading = doc.createElement('p');
  heading.className = 'packs-dialog-summary packs-dialog-connect-heading';
  heading.textContent = COPY.heading(vendor);
  section.appendChild(heading);

  // Build the enroll deep-link once — reused by both the empty + expanded paths.
  const enrollLink = (label: string): HTMLAnchorElement => {
    const a = doc.createElement('a');
    a.className = 'packs-dialog-connect-enroll rx-link';
    a.setAttribute(INSTALL_CONNECT_ENROLL_ATTR, '');
    a.setAttribute('href', enrollHref);
    a.textContent = `${label}${COPY.arrow}`;
    // While an install is in flight, discourage navigating away mid-rpc.
    if (disabled) a.setAttribute('aria-disabled', 'true');
    return a;
  };

  if (candidates.length === 0 && keepAccounts === undefined) {
    const line = (className: string, text: string): HTMLElement => {
      const p = doc.createElement('p');
      p.className = className;
      p.textContent = text;
      section.appendChild(p);
      return p;
    };
    if (opts.setUpByInstall === 'checking') {
      line('packs-dialog-connect-hint', COPY.checking);
    } else if (opts.setUpByInstall !== undefined) {
      line('packs-dialog-connect-summary', COPY.summary_prefix + vendor).setAttribute(INSTALL_CONNECT_SUMMARY_ATTR, '');
      line('packs-dialog-connect-hint', COPY.keyless(opts.setUpByInstall.address));
    } else {
      // No reusable connection — enroll, or install now and connect later.
      line('packs-dialog-connect-empty', COPY.empty(vendor));
      if (opts.linksToSetUp !== false) section.appendChild(enrollLink(COPY.enroll_empty(vendor)));
      line('packs-dialog-connect-hint', COPY.hint);
    }
    return section;
  }

  if (!expanded) {
    // Collapsed — the pre-selected pick, one line, with a Customize expander.
    const chosenCandidate = candidates.find((c) => c.name === chosen);
    const keepsList = chosen === undefined && keepAccounts !== undefined;
    const keeps = keepsList || (chosenCandidate !== undefined && chosen === opts.current);
    const summary = doc.createElement('p');
    summary.className = 'packs-dialog-connect-summary';
    summary.setAttribute(INSTALL_CONNECT_SUMMARY_ATTR, '');
    if (keeps) summary.setAttribute('data-carried-over', '');
    summary.textContent = keepsList ? keepAccounts
      : chosenCandidate ? (keeps ? COPY.carried_prefix : COPY.summary_prefix) + chosenCandidate.display_name
        : opts.current !== undefined ? COPY.choose : COPY.summary_prefix + COPY.none_label;
    section.appendChild(summary);
    if (candidates.length === 0) return section;
    if (typeof opts.current === 'string' && !candidates.some((c) => c.name === opts.current)) {
      // Say so rather than quietly proposing another connection.
      const gone = doc.createElement('p');
      gone.className = 'packs-dialog-connect-hint';
      gone.textContent = COPY.current_gone(opts.current);
      section.appendChild(gone);
    }

    const customize = doc.createElement('button');
    customize.type = 'button';
    customize.className = 'packs-dialog-connect-customize rx-link';
    customize.setAttribute(INSTALL_CONNECT_CUSTOMIZE_ATTR, '');
    customize.textContent = COPY.customize;
    if (disabled) customize.disabled = true;
    else customize.addEventListener('click', () => opts.onToggleExpanded());
    section.appendChild(customize);
    appendAlso(section);
    return section;
  }

  // Expanded — radio list of candidates + a "don't connect" option + enroll.
  // A shared radio group name makes the options mutually exclusive, within one
  // pack: the recipe dialog can ask for several.
  const groupName = `packs-dialog-connect-choice-${opts.packSlug ?? ''}`;
  const list = doc.createElement('ul');
  list.className = 'packs-dialog-connect-list';

  const radioRow = (
    attr: string,
    connectionName: string | undefined,
    label: string,
    isChosen: boolean,
  ): HTMLElement => {
    const li = doc.createElement('li');
    li.className = 'packs-dialog-connect-row';
    const lbl = doc.createElement('label');
    const radio = doc.createElement('input');
    radio.type = 'radio';
    radio.name = groupName;
    radio.setAttribute(attr, connectionName ?? '');
    radio.checked = isChosen;
    if (disabled) radio.disabled = true;
    else radio.addEventListener('change', () => opts.onPick(connectionName));
    const text = doc.createElement('span');
    text.className = 'packs-dialog-connect-option-label';
    text.textContent = label;
    lbl.appendChild(radio);
    lbl.appendChild(text);
    li.appendChild(lbl);
    return li;
  };

  for (const c of candidates) {
    list.appendChild(
      radioRow(INSTALL_CONNECT_CANDIDATE_ATTR, c.name, c.display_name, c.name === chosen),
    );
  }
  list.appendChild(
    radioRow(INSTALL_CONNECT_NONE_ATTR, undefined, keepAccounts ?? COPY.none_option, chosen === undefined),
  );
  section.appendChild(list);
  appendAlso(section);
  if (opts.linksToSetUp !== false) section.appendChild(enrollLink(COPY.enroll_more));
  return section;
};

/** Self-scoped presentation for the optional connection step. The pack
 *  route joins this beside the Access × Scope picker styles. */
export const INSTALL_CONNECT_PICKER_STYLES = `
[data-recued-install-connect] .packs-dialog-connect-also {
  display: grid;
  gap: 4px;
  min-width: 0;
  margin-top: 6px;
}
[data-recued-install-connect] .packs-dialog-connect-also-row {
  display: inline-flex;
  gap: 6px;
  align-items: baseline;
  min-width: 0;
  overflow-wrap: anywhere;
}
[data-recued-install-connect] {
  display: grid;
  gap: 10px;
  margin: 16px 0 4px;
  padding: 16px;
  border: 1px solid var(--border);
  border-radius: 12px;
  background: var(--surface-sunk);
}
[data-recued-install-connect] .packs-dialog-connect-heading {
  margin: 0;
  font-size: 13px;
  font-weight: 700;
}
[data-recued-install-connect] .packs-dialog-connect-empty,
[data-recued-install-connect] .packs-dialog-connect-hint,
[data-recued-install-connect] .packs-dialog-connect-summary {
  margin: 0;
  font-size: 12px;
  line-height: 1.5;
  color: var(--fg-muted);
}
[data-recued-install-connect] .packs-dialog-connect-summary {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 10px 11px;
  border: 1px solid var(--accent);
  border-radius: 9px;
  background: var(--accent-weak);
  color: var(--fg);
  font-weight: 650;
}
[data-recued-install-connect] .packs-dialog-connect-summary::before {
  content: "✓";
  color: var(--accent);
  font-weight: 750;
}
[data-recued-install-connect] .packs-dialog-connect-list {
  display: grid;
  gap: 7px;
  margin: 0;
  padding: 0;
  list-style: none;
}
[data-recued-install-connect] .packs-dialog-connect-row label {
  display: grid;
  grid-template-columns: 20px minmax(0, 1fr);
  gap: 9px;
  align-items: center;
  min-height: 42px;
  padding: 9px 10px;
  border: 1px solid var(--border);
  border-radius: 9px;
  background: var(--surface);
  cursor: pointer;
  transition: border-color 120ms ease, background-color 120ms ease, box-shadow 120ms ease;
}
[data-recued-install-connect] .packs-dialog-connect-row label:hover {
  border-color: var(--border-strong);
}
[data-recued-install-connect] .packs-dialog-connect-row label:has(input:checked) {
  border-color: var(--accent);
  background: var(--accent-weak);
  box-shadow: inset 3px 0 0 var(--accent);
}
[data-recued-install-connect] input[type="radio"] {
  width: 17px;
  height: 17px;
  margin: 0;
  accent-color: var(--accent);
}
[data-recued-install-connect] .packs-dialog-connect-option-label {
  min-width: 0;
  font-size: 13px;
  font-weight: 600;
}
[data-recued-install-connect] .packs-dialog-connect-customize,
[data-recued-install-connect] .packs-dialog-connect-enroll {
  justify-self: start;
  display: inline-flex;
  align-items: center;
  min-height: 36px;
  padding: 6px 9px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: var(--accent);
  font: inherit;
  font-size: 12px;
  font-weight: 650;
  text-decoration: none;
  cursor: pointer;
}
[data-recued-install-connect] .packs-dialog-connect-customize:hover,
[data-recued-install-connect] .packs-dialog-connect-enroll:hover {
  background: var(--accent-weak);
}
[data-recued-install-connect] :is(
  .packs-dialog-connect-customize,
  .packs-dialog-connect-enroll,
  input
):focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}
@media (max-width: 560px) {
  [data-recued-install-connect] { padding: 13px; }
}
`;
