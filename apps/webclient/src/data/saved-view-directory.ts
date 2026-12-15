import { serializeShellRoute } from '../shell/route.js';
import type { ListScrollPosition } from '../shell/list-preview-continuity.js';

const DIRECTORY_GROUPS = [
  ['all', 'All views'],
  ['own', 'Your views'],
  ['packs', 'From packs'],
] as const;

export type SavedViewDirectoryGroup = (typeof DIRECTORY_GROUPS)[number][0];

export interface SavedViewDirectoryOrigin {
  id: string;
  group: SavedViewDirectoryGroup;
  query: string;
  openActions: string | null;
  scroll: ListScrollPosition;
}

/** A directory link owns one return within this paired shell. */
export const createSavedViewDirectoryNavigation = () => {
  let visit: { origin: SavedViewDirectoryOrigin; href: string; opened: boolean } | undefined;
  return {
    remember(origin: SavedViewDirectoryOrigin, href: string) {
      visit = { origin: { ...origin, scroll: { ...origin.scroll } }, href, opened: false };
    },
    route(hash: string) {
      if (!visit) return;
      if (hash === visit.href) visit.opened = true;
      else if (hash !== serializeShellRoute('views')) visit = undefined;
    },
    redirect(id: string, href: string): boolean {
      if (!visit?.opened || visit.origin.id !== id) return false;
      visit.href = href;
      return true;
    },
    restoreDirectory() {
      const origin = visit?.opened ? visit.origin : undefined;
      visit = undefined;
      return origin;
    },
  };
};

export type SavedViewDirectoryNavigation = ReturnType<typeof createSavedViewDirectoryNavigation>;

export const createSavedViewDirectoryHeader = (doc: Document, tools: HTMLElement, query: string) => {
  const header = doc.createElement('header');
  header.className = 'saved-data-header saved-view-directory-header';
  const title = doc.createElement('h1');
  title.className = 'data-title';
  title.textContent = 'Saved views';
  title.setAttribute('data-recued-data-route-heading', '');
  title.setAttribute('tabindex', '-1');
  const refresh = doc.createElement('button');
  refresh.type = 'button';
  refresh.className = 'wc-button';
  refresh.setAttribute('data-view-action', 'refresh');
  refresh.setAttribute('aria-label', 'Refresh saved views');
  refresh.textContent = 'Refresh';
  header.appendChild(title);
  header.appendChild(refresh);
  tools.appendChild(header);

  const toolbar = doc.createElement('div');
  toolbar.className = 'saved-view-directory-toolbar';
  const groups = doc.createElement('div');
  groups.className = 'saved-view-directory-groups';
  groups.setAttribute('role', 'group');
  groups.setAttribute('aria-label', 'View groups');
  const controls = DIRECTORY_GROUPS.map(([value, label]) => {
    const button = doc.createElement('button');
    button.type = 'button';
    button.textContent = label;
    button.setAttribute('data-view-action', 'directory-group');
    button.setAttribute('data-view-group', value);
    groups.appendChild(button);
    return { value, button };
  });
  const search = doc.createElement('input');
  search.type = 'search';
  search.className = 'saved-view-directory-search';
  search.setAttribute('data-view-directory-search', '');
  search.setAttribute('aria-label', 'Search saved views');
  search.placeholder = 'Search saved views…';
  search.autocomplete = 'off';
  search.value = query;
  toolbar.appendChild(groups);
  toolbar.appendChild(search);
  tools.appendChild(toolbar);

  const panels = doc.createElement('div');
  panels.className = 'saved-data-tools-panels';
  tools.appendChild(panels);
  return {
    title, panels, search,
    setState(group: SavedViewDirectoryGroup, reading: boolean, busy: boolean) {
      for (const { value, button } of controls) button.setAttribute('aria-pressed', String(group === value));
      if (reading || busy) refresh.setAttribute('aria-disabled', 'true');
      else refresh.removeAttribute('aria-disabled');
      if (reading) refresh.setAttribute('aria-busy', 'true');
      else refresh.removeAttribute('aria-busy');
      refresh.textContent = reading ? 'Refreshing…' : 'Refresh';
    },
  };
};

export const SAVED_VIEW_DIRECTORY_STYLES = `
  [data-saved-view-directory] .saved-view-directory-header { margin-block-end:10px; }
  .saved-view-directory-toolbar {
    display:grid; grid-template-columns:auto minmax(0, 1fr); gap:8px 12px; align-items:center; margin-block-end:10px;
  }
  .saved-view-directory-groups {
    display:inline-flex; justify-self:start; flex-wrap:wrap; gap:2px; min-width:0;
    border:1px solid var(--border); border-radius:var(--wc-radius, 9px); padding:2px; background:var(--surface-subtle);
  }
  .saved-data-tools .saved-view-directory-groups button[data-view-action] {
    min-height:34px; padding:4px 10px; border:1px solid transparent; border-radius:6px;
    color:var(--fg-muted); background:transparent; white-space:normal;
  }
  .saved-data-tools .saved-view-directory-groups button[data-view-action][aria-pressed=true] {
    border-color:var(--border); color:var(--fg); background:var(--surface); font-weight:650;
  }
  .saved-view-directory-search {
    box-sizing:border-box; width:100%; min-width:0; min-height:40px; padding:8px 11px;
    border:1px solid var(--border-strong, var(--border)); border-radius:var(--wc-radius, 9px);
    background:var(--surface); color:var(--fg); font:inherit; font-size:13px;
  }
  .saved-view-directory-list { min-width:0; }
  .saved-view-directory-list > p { margin:8px 0; }
  .saved-view-directory-list .saved-data-library-groups {
    display:grid; grid-template-columns:minmax(0, 1fr); gap:14px; align-items:start;
  }
  .saved-view-directory-list .saved-data-library-group {
    display:block; min-width:0; border:1px solid var(--border);
    border-radius:var(--wc-radius, 9px); background:var(--surface);
  }
  .saved-view-directory-list h2 {
    margin:0; padding:10px 12px 7px; font-size:14px; line-height:1.25; font-weight:650;
  }
  .saved-view-directory-list[data-view-directory-group]:not([data-view-directory-group="all"]) h2 {
    position:absolute; width:1px; height:1px; padding:0; overflow:hidden; clip-path:inset(50%); white-space:nowrap;
  }
  .saved-view-directory-list .saved-data-library-group > ul { margin:0; padding:0; list-style:none; }
  .saved-view-directory-list .saved-data-library-group > ul > li {
    display:grid; grid-template-columns:minmax(0, 1fr) auto auto; align-items:center; gap:2px 8px;
    min-width:0; padding:7px 12px; border-block-start:1px solid var(--border); margin:0; opacity:1;
  }
  .saved-view-directory-list .saved-view-directory-identity { min-width:0; font-size:14px; overflow-wrap:anywhere; }
  .saved-view-directory-list .saved-view-directory-identity > a {
    display:flex; flex-direction:column; justify-content:center; min-height:44px;
    color:var(--fg); font-weight:650; text-decoration:none; line-height:1.35;
  }
  .saved-view-directory-list .saved-view-directory-identity > a:hover { color:var(--accent); text-decoration:underline; }
  .saved-view-directory-list .saved-view-directory-identity > span { color:var(--fg-muted); }
  .saved-view-directory-list .saved-view-directory-identity small {
    display:block; color:var(--fg-muted); font-size:12px; line-height:1.3; font-weight:400;
  }
  .saved-view-directory-list .saved-view-directory-meta { min-width:0; max-width:8rem; font-size:12px; color:var(--fg-muted); }
  .saved-view-directory-list [data-view-action="row-actions"][aria-expanded="true"] {
    border-color:var(--border-strong, var(--border)); background:var(--surface-subtle);
  }
  .saved-view-directory-actions {
    grid-column:1 / -1; display:flex; align-items:center; flex-wrap:wrap; gap:5px 8px;
    margin-block-start:6px; padding-block-start:8px; border-block-start:1px solid var(--border);
  }
  .saved-view-directory-actions[hidden] { display:none; }
  .saved-view-directory-actions .saved-data-alert { display:contents; }
  .saved-view-directory-actions :is(.saved-data-alert-detail,.saved-data-alert-help) { flex-basis:100%; margin:0; }
  [data-saved-view-directory] :is([data-view-notice],[data-view-error]) { margin:8px 0; }
  @media (min-width:1040px) and (pointer:fine) {
    .saved-view-directory-list[data-view-directory-group="all"] .saved-data-library-groups {
      grid-template-columns:repeat(auto-fit,minmax(min(100%, 25rem),1fr)); gap:16px;
    }
  }
  @media (max-width:660px) {
    .saved-view-directory-toolbar { grid-template-columns:minmax(0, 1fr); }
    .saved-view-directory-search { min-height:44px; }
  }
  @media (max-width:380px) {
    .saved-view-directory-list .saved-data-library-group > ul > li { padding-inline:8px; gap:2px 5px; }
  }
  @media (max-width:310px) {
    .saved-view-directory-list .saved-view-directory-identity { grid-column:1 / -1; }
    .saved-view-directory-list .saved-view-directory-meta { grid-column:1 / 3; }
  }
`;
