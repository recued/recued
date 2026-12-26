import type { AssetReading } from '@recued/contracts';
import { assetFieldName, readingValueWords } from './reading-words.js';

interface Entry {
  field: string;
  reading: AssetReading;
  item: HTMLElement;
  changedUnit: boolean;
  review: boolean;
  stale: boolean;
  goals: number;
}

const status = (row: Entry) => row.changedUnit ? 'Unit changed' : row.goals > 1 ? 'Review goals'
  : row.review ? 'Review range' : row.stale ? 'Check reading' : row.goals ? 'Goal' : '';
const priority = (row: Entry) => row.changedUnit || row.goals > 1 ? 0 : row.review ? 1 : row.stale ? 2
  : row.goals ? 3 : row.field === 'weight' ? 4 : 5;

/** The controls and selection work across layouts. Selection is
 * local to this Body. Moving between readings never refreshes the asset. */
export const mountBodyOverview = (parent: HTMLElement, entries: Entry[], requested: string | undefined, select: (field: string) => void) => {
  if (!entries.length) return;
  const doc = parent.ownerDocument;
  const space = doc.createElement('div');
  space.className = 'yours-body-overview';
  const list = doc.createElement('div');
  list.className = 'yours-body-list';
  list.setAttribute('role', 'group');
  list.setAttribute('aria-label', 'Select a reading');
  const panel = doc.createElement('div');
  panel.className = 'yours-body-detail';
  panel.setAttribute('role', 'region');
  space.append(list, panel);
  parent.append(space);
  const ordered = [...entries].sort((a, b) => priority(a) - priority(b));
  const controls = new Map<Entry, HTMLButtonElement>();
  const choose = (active: Entry) => {
    select(active.field);
    for (const [entry, control] of controls) {
      entry.item.hidden = entry !== active;
      control.setAttribute('aria-pressed', String(entry === active));
    }
    panel.setAttribute('aria-label', assetFieldName(active.field));
    // Reveal the active reading in the horizontal list without scrolling the page.
    const button = controls.get(active)!;
    const bounds = list.getBoundingClientRect();
    const box = button.getBoundingClientRect();
    if (box.left < bounds.left || box.right > bounds.right) list.scrollLeft += box.left - bounds.left;
    if (box.top < bounds.top || box.bottom > bounds.bottom) list.scrollTop += box.top - bounds.top;
  };
  for (const entry of ordered) {
    const { field, reading, item } = entry;
    const button = doc.createElement('button');
    button.type = 'button';
    button.dataset.yoursFocus = `select-reading-${field}`;
    button.dataset.yoursSelectReading = field;
    const name = doc.createElement('span');
    name.textContent = assetFieldName(field);
    const value = doc.createElement('strong');
    value.textContent = readingValueWords(reading.value, reading.unit);
    button.append(name, value);
    if (status(entry)) {
      const note = doc.createElement('small');
      note.textContent = status(entry);
      button.append(note);
    }
    button.addEventListener('click', () => choose(entry));
    list.append(button);
    panel.append(item);
    controls.set(entry, button);
  }
  list.hidden = entries.length === 1;
  choose(ordered.find(row => row.field === requested) ?? ordered[0]!);
};
