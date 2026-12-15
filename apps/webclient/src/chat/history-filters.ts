import {
  CHAT_HISTORY_ANY_AUTOMATION, CHAT_HISTORY_SOURCES, CHAT_HISTORY_VENDORS, DEFAULT_CHAT_HISTORY_FILTERS,
  getMessengerVendorDeclaration, getPref, hasChatHistoryFilters, parseChatHistoryFilters,
  type ChatHistoryFilters, type ChatSessionAiAutomation, type ChatSessionListResult, type InstancePrefs,
} from '@recued/contracts';

export const HISTORY_FILTER_ATTR = 'data-chat-history-filter';
export const HISTORY_FILTER_TOGGLE_ATTR = 'data-chat-history-filter-toggle';
export const CHAT_HISTORY_FILTER_STYLES = `
.chat-history-search-tools { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 8px; }
.chat-history-search-tools > input { min-width: 0; box-sizing: border-box; }
.chat-history-filter-state {
  display: flex; align-items: center; justify-content: space-between; gap: 8px;
  font-size: 12px; color: var(--muted); overflow-wrap: anywhere;
}
.chat-history-filter-state[hidden], .chat-history-filter-state [hidden] { display: none; }
.chat-history-filter-state > span { min-width: 0; }
.chat-history-filter-state > button { flex: none; }
.chat-history-filter-panel {
  position: absolute; inset: 54px auto auto calc(var(--chat-rail-width) + 8px);
  inline-size: min(23rem, calc(100% - var(--chat-rail-width) - 8px));
  max-block-size: calc(100% - 62px); box-sizing: border-box; margin: 0; padding: 0;
  border: 1px solid var(--border); border-radius: var(--chat-radius-panel);
  background: var(--surface); color: var(--fg); box-shadow: var(--wc-shadow-panel, 0 8px 28px rgb(15 23 42 / 16%));
  overflow: hidden; z-index: 3;
}
.chat-history-filter-panel[open] { display: flex; flex-direction: column; }
.chat-history-filter-panel::backdrop { background: rgb(15 23 42 / 42%); }
.chat-history-filter-panel > header {
  display: flex; gap: 8px; align-items: center; justify-content: space-between;
  flex: none; padding: 10px 12px; border-bottom: 1px solid var(--border);
}
.chat-history-filter-panel > header h2 { margin: 0; font-size: 15px; }
.chat-history-filters {
  display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px;
  min-height: 0; padding: 12px; overflow: auto; overscroll-behavior: contain;
}
.chat-history-filters label { display: grid; gap: 4px; font-size: 12px; color: var(--muted); min-width: 0; }
.chat-history-filters select {
  box-sizing: border-box; width: 100%; min-width: 0; min-height: var(--wc-control-h, 38px);
  padding: 6px 8px; background: var(--bg); color: var(--fg); border: 1px solid var(--border);
  border-radius: var(--chat-radius-control); font: inherit; font-size: 13px;
}
.chat-history-filters .chat-history-attention { display: flex; align-items: center; color: var(--fg); }
.chat-history-filters label:has([data-chat-history-filter="scope"]),
.chat-history-filters label:has([data-chat-history-filter="automation"]) { grid-column: 1 / -1; }
.chat-history-filters [hidden] { display: none; }
.chat-history-filter-note { grid-column: 1 / -1; margin: 0; font-size: 12px; }
.chat-session-item[hidden], [data-recued-chat-route-history-group][hidden],
[data-recued-chat-route-history-empty][hidden] { display: none; }
@media (max-width: 820px) {
  .chat-history-filter-panel {
    position: fixed; inset: auto 0 var(--wc-connection-banner-h, 0px);
    inline-size: min(100%, 32rem); max-inline-size: 100%; margin-inline: auto;
    max-block-size: min(32rem, calc(100dvh - 36px - var(--wc-connection-banner-h, 0px)));
    border-end-start-radius: 0; border-end-end-radius: 0;
  }
  .chat-history-filters { padding-bottom: max(12px, env(safe-area-inset-bottom)); }
}
@media (max-width: 330px) {
  .chat-history-filters { grid-template-columns: minmax(0, 1fr); }
}
`;

export type ChatHistoryScope = 'all' | 'current';
type HistoryFilterControl = 'source' | 'vendor' | 'attention' | 'automation' | 'handed-over' | 'scope' | 'clear';
/** D-410 slice 4b — the automation filter's own words: every chat, every automation's cases, or one automation's, by
 *  name. The server lists only the automations with cases in Chats, so one the owner picked that it no longer lists
 *  has none now; one it lists with no name was removed, or has no name and its recipe is gone. */
export const chatHistoryAutomationWords = (value: string, automations: readonly ChatSessionAiAutomation[]): string => {
  if (value === 'all') return 'All chats';
  if (value === CHAT_HISTORY_ANY_AUTOMATION) return 'Every automation\'s cases';
  const listed = automations.find(automation => automation.automation_id === value);
  return listed === undefined ? 'An AI automation with no cases now' : listed.name ?? 'An AI automation with no name';
};
/** Per-pair preferences remember only the controls. Serial writes keep a slow
 * acknowledgement from overwriting the owner's latest selection. */
export const createHistoryFilters = (options: {
  document: Document;
  save(patch: Partial<InstancePrefs>): Promise<{ prefs: InstancePrefs }>;
  changed(): void;
}) => {
  let filters: ChatHistoryFilters = { ...DEFAULT_CHAT_HISTORY_FILTERS };
  let scope: ChatHistoryScope = 'all';
  let touched = false;
  let revision = 0;
  let savedRevision = 0;
  let saving = false;
  let retrying = false;
  let disposed = false;
  let error = '';
  let lastChangedControl: HistoryFilterControl = 'source';
  let syncControls: (() => void) | undefined;
  /** D-410 slice 4b — whether this server keeps the case filters (not known until a list answers), and its automations. */
  let caseFilters: { available: boolean | undefined; automations: readonly ChatSessionAiAutomation[] } = { available: undefined, automations: [] };
  /** A link's automation, picked before a list said whether this server keeps it: saved once one says it does. */
  let caseKeysUnsaved = false;
  const patch = (): Partial<InstancePrefs> => ({
    'ui.chat.history.source': filters.source,
    'ui.chat.history.vendor': filters.vendor,
    'ui.chat.history.needs_attention': filters.needs_attention,
    'ui.chat.history.scope': scope,
    // D-410 slice 4b — only to a server that keeps them: an older one drops a key it does not know, and the save would
    // then read as lost.
    ...(caseFilters.available === true ? {
      'ui.chat.history.automation': filters.automation !== undefined ? [filters.automation] : [],
      'ui.chat.history.handed_over': filters.handed_over === true,
    } : {}),
  });
  const save = async (): Promise<void> => {
    if (saving || disposed || savedRevision === revision) return;
    saving = true;
    retrying = error.length > 0;
    error = '';
    syncControls?.();
    while (!disposed && savedRevision !== revision) {
      const ownRevision = revision;
      const wanted = patch();
      try {
        const reply = await options.save(wanted);
        if (disposed) break;
        // By value: the automation filter is kept as a list.
        if (Object.entries(wanted).some(([key, value]) => JSON.stringify(reply.prefs?.[key as keyof InstancePrefs]) !== JSON.stringify(value))) {
          throw new Error('Recued could not save what you picked');
        }
        savedRevision = ownRevision;
        error = '';
      } catch {
        if (disposed) break;
        if (ownRevision !== revision) continue;
        error = 'These work now, but Recued will forget them.';
        break;
      }
    }
    saving = false;
    retrying = false;
    if (!disposed) { syncControls?.(); options.changed(); }
  };
  const change = (control: HistoryFilterControl): void => {
    if (disposed) return;
    lastChangedControl = control;
    touched = true; revision++; error = '';
    syncControls?.(); options.changed(); void save();
  };
  return {
    filters: () => filters,
    scope: () => scope,
    summary: (): string => {
      const active = [
        ...(filters.vendor !== 'all' ? [getMessengerVendorDeclaration(filters.vendor)?.display_name ?? filters.vendor]
          : filters.source !== 'all' ? [filters.source === 'webclient' ? 'Webclient' : 'Messenger'] : []),
        ...(filters.needs_attention ? ['Needs attention'] : []),
        ...(filters.automation === CHAT_HISTORY_ANY_AUTOMATION ? ['AI automation cases'] : filters.automation !== undefined
          ? [((name) => name !== undefined ? `Cases of ${name}` : 'One AI automation\'s cases')(
            caseFilters.automations.find(automation => automation.automation_id === filters.automation)?.name)]
          : []),
        ...(filters.handed_over ? ['Handed over to you'] : []),
        ...(scope === 'current' ? ['Current conversation'] : []),
      ];
      if (error) active.push('Not saved');
      return active.join(' · ');
    },
    clear(): void { filters = { ...DEFAULT_CHAT_HISTORY_FILTERS }; scope = 'all'; change('clear'); },
    /** D-410 slice 4b — what a list answered of the case filters: kept here or not, and the automations to pick from. */
    offer(reply: Pick<ChatSessionListResult, 'ai_case_filters_available' | 'ai_automations'>): void {
      if (disposed) return;
      const next = { available: reply.ai_case_filters_available === true, automations: reply.ai_automations ?? [] };
      if (next.available === caseFilters.available && JSON.stringify(next.automations) === JSON.stringify(caseFilters.automations)) return;
      caseFilters = next;
      if (caseKeysUnsaved) {
        caseKeysUnsaved = false;
        if (next.available) { revision++; void save(); }
      }
      syncControls?.(); options.changed();
    },
    /** D-410 slice 4b — a link to an AI automation's cases (`#chat/cases/<id>`): its cases alone, every other filter
     *  cleared, as the owner picking it here would, and saved as theirs are; before a list has said this server keeps
     *  it, once one does. Prefs read after it do not undo it. */
    showCases(automation_id: string): void {
      if (disposed) return;
      filters = { ...DEFAULT_CHAT_HISTORY_FILTERS, automation: automation_id };
      scope = 'all';
      caseKeysUnsaved = caseFilters.available !== true;
      change('automation');
    },
    /** D-410 slice 4b — undefined until a list answers. */
    caseFiltersAvailable: (): boolean | undefined => caseFilters.available,
    adopt(prefs: Partial<InstancePrefs>): void {
      if (touched || disposed) return;
      filters = parseChatHistoryFilters({
        source: getPref(prefs, 'ui.chat.history.source'),
        vendor: getPref(prefs, 'ui.chat.history.vendor'),
        needs_attention: getPref(prefs, 'ui.chat.history.needs_attention'),
        automation: getPref(prefs, 'ui.chat.history.automation')[0] ?? 'all',
        handed_over: getPref(prefs, 'ui.chat.history.handed_over'),
      }) ?? { ...DEFAULT_CHAT_HISTORY_FILTERS };
      scope = getPref(prefs, 'ui.chat.history.scope') === 'current' ? 'current' : 'all';
      syncControls?.(); options.changed();
    },
    mount(host: HTMLElement): void {
      const doc = options.document;
      host.className = 'chat-history-filters';
      const select = (id: HistoryFilterControl, title: string, values: readonly string[], label: (value: string) => string, changeValue: (value: string) => void) => {
        const wrapper = doc.createElement('label'); wrapper.textContent = title;
        const control = doc.createElement('select'); control.setAttribute(HISTORY_FILTER_ATTR, id);
        for (const value of values) {
          const option = doc.createElement('option'); option.value = value; option.textContent = label(value); control.appendChild(option);
        }
        control.addEventListener('change', () => { changeValue(control.value); change(id); });
        wrapper.appendChild(control); host.appendChild(wrapper); return control;
      };
      const source = select('source', 'Chats from', CHAT_HISTORY_SOURCES,
        value => value === 'all' ? 'All sources' : value === 'webclient' ? 'Webclient' : 'Messenger', value => {
          filters = parseChatHistoryFilters({ ...filters, source: value, ...(value === 'webclient' ? { vendor: 'all', needs_attention: false } : {}) })!;
        });
      const vendor = select('vendor', 'Messenger', CHAT_HISTORY_VENDORS,
        value => value === 'all' ? 'All messengers' : getMessengerVendorDeclaration(value)?.display_name ?? value, value => {
          filters = parseChatHistoryFilters({ ...filters, vendor: value, ...(value !== 'all' ? { source: 'messenger' } : {}) })!;
        });
      // D-410 slice 4b — an AI automation's cases, once the server keeps them: a third "which chats" list, across the
      // panel as an automation's name runs long; "Handed over to you" sits by "Needs attention", as both ask what needs
      // the owner. The automations change as cases come, so the list's options are drawn again as they do.
      const automationLabel = doc.createElement('label'); automationLabel.textContent = 'AI automation';
      const automation = doc.createElement('select'); automation.setAttribute(HISTORY_FILTER_ATTR, 'automation');
      automation.addEventListener('change', () => {
        filters = parseChatHistoryFilters({ ...filters, automation: automation.value }) ?? filters; change('automation');
      });
      automationLabel.appendChild(automation); host.appendChild(automationLabel);
      let automationValues = '';
      const attentionLabel = doc.createElement('label'); attentionLabel.className = 'chat-history-attention';
      const attention = doc.createElement('input'); attention.type = 'checkbox'; attention.setAttribute(HISTORY_FILTER_ATTR, 'attention');
      attention.addEventListener('change', () => {
        filters = { ...filters, needs_attention: attention.checked, ...(attention.checked && filters.source === 'webclient' ? { source: 'messenger' as const } : {}) }; change('attention');
      });
      const attentionText = doc.createElement('span'); attentionText.textContent = 'Needs attention';
      attentionLabel.appendChild(attention); attentionLabel.appendChild(attentionText); host.appendChild(attentionLabel);
      const handedOverLabel = doc.createElement('label'); handedOverLabel.className = 'chat-history-attention';
      const handedOver = doc.createElement('input'); handedOver.type = 'checkbox'; handedOver.setAttribute(HISTORY_FILTER_ATTR, 'handed-over');
      handedOver.addEventListener('change', () => {
        filters = parseChatHistoryFilters({ ...filters, handed_over: handedOver.checked }) ?? filters; change('handed-over');
      });
      const handedOverText = doc.createElement('span'); handedOverText.textContent = 'Handed over to you';
      handedOverLabel.appendChild(handedOver); handedOverLabel.appendChild(handedOverText); host.appendChild(handedOverLabel);
      const searchScope = select('scope', 'Search messages in', ['all', 'current'],
        value => value === 'all' ? 'All matching chats' : 'Current conversation', value => { scope = value === 'current' ? 'current' : 'all'; });
      const clear = doc.createElement('button'); clear.type = 'button'; clear.className = 'chat-session-action';
      clear.setAttribute(HISTORY_FILTER_ATTR, 'clear'); clear.textContent = 'Clear filters';
      clear.addEventListener('click', () => { filters = { ...DEFAULT_CHAT_HISTORY_FILTERS }; scope = 'all'; change('clear'); }); host.appendChild(clear);
      const note = doc.createElement('p'); note.className = 'chat-history-filter-note'; note.setAttribute('role', 'status'); note.setAttribute('aria-atomic', 'true'); host.appendChild(note);
      const retry = doc.createElement('button'); retry.type = 'button'; retry.className = 'chat-session-action';
      retry.setAttribute(HISTORY_FILTER_ATTR, 'retry'); retry.textContent = 'Try saving again';
      retry.addEventListener('click', () => { void save(); }); host.appendChild(retry);
      const controls: Record<HistoryFilterControl, HTMLElement> = {
        source, vendor, attention, automation, 'handed-over': handedOver, scope: searchScope, clear,
      };
      syncControls = () => {
        source.value = filters.source; vendor.value = filters.vendor; attention.checked = filters.needs_attention; searchScope.value = scope;
        // An automation the list no longer names (its cases gone, or not read yet) stays picked, and is shown so.
        const named = caseFilters.automations.map(entry => entry.automation_id);
        const picked = filters.automation !== undefined && filters.automation !== CHAT_HISTORY_ANY_AUTOMATION && !named.includes(filters.automation)
          ? [filters.automation] : [];
        const values = ['all', CHAT_HISTORY_ANY_AUTOMATION, ...named, ...picked];
        const words = values.map(value => chatHistoryAutomationWords(value, caseFilters.automations));
        if (JSON.stringify([values, words]) !== automationValues) {
          automationValues = JSON.stringify([values, words]);
          while (automation.firstChild) automation.removeChild(automation.firstChild);
          values.forEach((value, i) => {
            const option = doc.createElement('option'); option.value = value; option.textContent = words[i]!; automation.appendChild(option);
          });
        }
        automation.value = filters.automation ?? 'all';
        handedOver.checked = filters.handed_over === true;
        automationLabel.hidden = caseFilters.available !== true;
        handedOverLabel.hidden = caseFilters.available !== true;
        const message = saving ? 'Saving chat filters…' : error || (touched && savedRevision === revision ? 'Chat filters saved.' : '');
        note.textContent = message; note.hidden = !message;
        const showRetry = retrying || error.length > 0;
        // Keep the retry connected and focusable during its request. Move only
        // its current keyboard owner before hiding it after confirmation.
        if (!showRetry && doc.activeElement === retry && host.isConnected) controls[lastChangedControl].focus({ preventScroll: true });
        retry.hidden = !showRetry;
        retry.textContent = saving ? 'Saving…' : 'Try saving again';
        retry.setAttribute('aria-disabled', String(saving));
      };
      syncControls();
    },
    dispose(): void { disposed = true; syncControls = undefined; },
  };
};

/** The desktop panel stays beside the history list. The same controls open
 * as a modal sheet when history occupies the phone workspace. */
export const createHistoryFilterTools = (options: {
  document: Document;
  id: string;
  modal: boolean;
  filters: ReturnType<typeof createHistoryFilters>;
  changeOpen(open: boolean): void;
}) => {
  const { document: doc, id, modal, filters } = options;
  const trigger = doc.createElement('button');
  trigger.type = 'button';
  trigger.className = 'wc-button';
  trigger.textContent = 'Filters';
  trigger.setAttribute(HISTORY_FILTER_TOGGLE_ATTR, '');
  trigger.setAttribute('aria-controls', id);
  trigger.setAttribute('aria-expanded', 'false');
  trigger.setAttribute('aria-haspopup', 'dialog');

  const state = doc.createElement('div');
  state.className = 'chat-history-filter-state';
  const summary = doc.createElement('span');
  summary.id = `${id}-selection`;
  summary.setAttribute('data-chat-history-active-summary', '');
  trigger.setAttribute('aria-describedby', summary.id);
  const clear = doc.createElement('button');
  clear.type = 'button';
  clear.className = 'chat-session-action';
  clear.textContent = 'Clear active filters';
  clear.setAttribute('data-chat-history-filter-clear', '');
  clear.addEventListener('click', () => {
    filters.clear();
    trigger.focus({ preventScroll: true });
  });
  state.appendChild(summary);
  state.appendChild(clear);

  const panel = doc.createElement('dialog');
  panel.id = id;
  panel.className = 'chat-history-filter-panel';
  const header = doc.createElement('header');
  const title = doc.createElement('h2');
  title.id = `${id}-title`;
  title.textContent = 'Chat filters';
  panel.setAttribute('aria-labelledby', title.id);
  const close = doc.createElement('button');
  close.type = 'button';
  close.className = 'wc-button';
  close.textContent = 'Close';
  close.setAttribute(HISTORY_FILTER_ATTR, 'close');
  header.appendChild(title);
  header.appendChild(close);
  panel.appendChild(header);
  const controls = doc.createElement('div');
  filters.mount(controls);
  panel.appendChild(controls);

  const setOpen = (open: boolean): void => {
    trigger.setAttribute('aria-expanded', String(open));
    if (open) {
      if (modal && panel.isConnected && typeof panel.showModal === 'function') panel.showModal();
      else panel.setAttribute('open', '');
    } else if (typeof panel.close === 'function') panel.close();
    else panel.removeAttribute('open');
  };
  const changeOpen = (open: boolean): void => {
    options.changeOpen(open);
    setOpen(open);
    if (open) controls.querySelector<HTMLElement>(`[${HISTORY_FILTER_ATTR}="source"]`)?.focus({ preventScroll: true });
    else trigger.focus({ preventScroll: true });
  };
  trigger.addEventListener('click', () => changeOpen(!panel.hasAttribute('open')));
  trigger.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || !panel.hasAttribute('open')) return;
    event.preventDefault();
    event.stopPropagation();
    changeOpen(false);
  });
  close.addEventListener('click', () => changeOpen(false));
  panel.addEventListener('cancel', event => {
    event.preventDefault();
    changeOpen(false);
  });
  panel.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || event.defaultPrevented) return;
    event.preventDefault();
    event.stopPropagation();
    changeOpen(false);
  });
  panel.addEventListener('click', event => {
    if (!modal || event.target !== panel) return;
    const box = panel.getBoundingClientRect();
    const { clientX, clientY } = event as MouseEvent;
    if (clientX < box.left || clientX > box.right || clientY < box.top || clientY > box.bottom) changeOpen(false);
  });
  return {
    trigger, state, panel, setOpen,
    refresh() {
      const text = filters.summary();
      if (summary.textContent !== text) summary.textContent = text;
      state.hidden = text.length === 0;
      clear.hidden = !hasChatHistoryFilters(filters.filters()) && filters.scope() !== 'current';
    },
  };
};
