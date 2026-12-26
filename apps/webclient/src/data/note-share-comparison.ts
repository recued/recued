import type { NoteShareComparison, NoteShareReview } from '@recued/contracts';
import { compareProcedureText } from './note-procedure-comparison.js';

/** Only the owner sees the saved side. Unpublished attachments belong in the
 * new copy's picker, never in the list of files the guest can download. */
export function renderNoteShareComparison(host: HTMLElement, saved: NoteShareReview, copy: NoteShareComparison,
  compareFile?: (record_id: string, version_key: string, trigger: HTMLButtonElement) => void) {
  const doc = host.ownerDocument;
  const element = <K extends keyof HTMLElementTagNameMap>(tag: K, text = '') => {
    const node = doc.createElement(tag);
    node.textContent = text;
    return node;
  };
  const date = (at: number) => new Date(at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
  const titleChanged = copy.link.title !== saved.title;
  const changed = titleChanged || copy.body !== saved.body;
  const heading = element('p', 'Shared ' + date(copy.link.created_at) + ' · Expires ' + date(copy.link.expires_at));
  const summary = element('div');
  summary.className = 'note-share-summary';
  summary.append(element('strong', changed ? 'Changes are highlighted.' : 'The note title and text match.'));
  const pair = element('div');
  pair.className = 'note-share-pair';
  const blocks = compareProcedureText(copy.body, saved.body);
  for (const [side, label, name] of [
    ['approved', 'Guest copy', copy.link.title], ['working', 'Saved note', saved.title],
  ] as const) {
    const panel = element('section');
    panel.setAttribute('aria-label', label);
    const title = element('h4');
    title.append(titleChanged ? element('mark', name) : name);
    const text = element('div');
    text.style.whiteSpace = 'pre-wrap';
    for (const part of blocks) {
      if (part[side]) text.append(part.changed ? element('mark', part[side]) : part[side]);
    }
    panel.append(element('h3', label), title, text);
    pair.append(panel);
  }
  const files = element('section');
  files.setAttribute('aria-label', 'Guest attachments');
  files.append(element('h3', 'Guest attachments'));
  const jump = element('button', 'Review guest attachments (' + copy.files.length + ')');
  jump.type = 'button';
  jump.hidden = !copy.files.length;
  jump.addEventListener('click', () => {
    files.tabIndex = -1;
    files.focus({ preventScroll: true });
    files.scrollIntoView({ block: 'start' });
  });
  if (!copy.files.length) files.append(element('p', 'No files were shared.'));
  for (const file of copy.files) {
    const section = element('div');
    section.className = 'note-share-file';
    const attachment = {
      detached: 'No longer attached to the note',
      replaced: 'The note now has a different version',
      same: 'Still attached to the note',
      unverified: 'Could not confirm whether this file is still attached',
    }[file.attachment];
    const status = file.version_status === 'older' ? 'Older file version'
      : file.version_status === 'current' ? 'Current file version' : 'Shared version unavailable';
    section.append(element('strong', file.filename), element('div', status + ' · Saved ' + date(file.version_saved_at)),
      element('div', attachment));
    if (file.library_filename && (file.version_status !== 'current' || file.filename !== file.library_filename)) {
      section.append(element('div', 'In Files · ' + file.library_filename
        + (file.library_saved_at === undefined ? '' : ' · Saved ' + date(file.library_saved_at))));
    }
    const version = file.older_version;
    if (version && compareFile) {
      const compare = element('button', 'Compare versions');
      compare.type = 'button';
      compare.setAttribute('aria-label', 'Compare versions of ' + file.filename);
      compare.addEventListener('click', () => compareFile(version.record_id, version.version_key, compare));
      section.append(compare);
    }
    files.append(section);
  }
  summary.append(jump);
  host.replaceChildren(element('style', STYLES), heading, summary, pair, files,
    element('p', 'A replacement gets a new link. The original stays available until you revoke it or it expires.'));
}

const STYLES = `
dialog[data-chat-file-picker][data-comparing-note] { width:min(54rem,94vw); max-height:90dvh; padding:16px; }
[data-comparing-note] [data-comparison] > p:first-of-type { margin:0 0 8px; color:var(--muted); }
[data-comparing-note] .note-share-summary { display:flex; align-items:center; justify-content:space-between; gap:6px; flex-wrap:wrap; }
[data-comparing-note] .note-share-summary button { margin:0; }
[data-comparing-note] .file-picker-actions [data-prepare], [data-note-replacement] .file-picker-actions [data-create] {
  background:var(--accent); color:var(--accent-fg); border-color:transparent;
}
[data-comparing-note] .file-picker-actions [data-revoke], [data-note-replacement] [data-revoke] { color:var(--danger); }
[data-note-replacement] [data-preview] > label { display:grid; margin-block:12px; }
[data-note-replacement] [data-preview] fieldset { margin:12px 0; min-width:0; border:1px solid var(--border); border-radius:8px; }
[data-note-replacement] [data-existing] ul { list-style:none; margin:0; padding:0; }
[data-note-replacement] [data-existing] li { border-top:1px solid var(--border); padding-bottom:8px; }
[data-comparing-note] .note-share-pair { display:grid; grid-template-columns:repeat(auto-fit,minmax(min(100%,18rem),1fr)); gap:12px; margin:12px 0; }
[data-comparing-note] .note-share-pair section, [data-comparing-note] .note-share-file {
  border:1px solid var(--border); border-radius:8px; padding:12px; margin-bottom:6px; min-width:0;
}
[data-comparing-note] .note-share-pair h3 { color:var(--muted); font-size:.9rem; margin:0; }
[data-comparing-note] .note-share-pair h4 { margin:8px 0; }
[data-comparing-note] .note-share-pair mark { color:inherit; background:color-mix(in srgb, var(--accent) 22%, var(--surface)); }
[data-comparing-note] .note-share-file div { font-size:.9rem; margin-top:3px; }
`;
