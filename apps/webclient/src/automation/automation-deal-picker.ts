import type { AutomationTraceDeal } from '@recued/contracts';

/** Shared search and selection for actions scoped to a synced deal. */
export const appendAutomationDealPicker = (parent: HTMLElement, options: {
  query: string;
  results: AutomationTraceDeal[] | null;
  selected: string;
  busy: boolean;
  queryChanged(value: string): void;
  search(query: string): void;
  select(value: string): void;
}): { input: HTMLInputElement; picker: HTMLSelectElement | undefined } => {
  const doc = parent.ownerDocument;
  const form = doc.createElement('form');
  const searchLabel = doc.createElement('label');
  searchLabel.textContent = 'Deal name';
  const input = doc.createElement('input');
  input.type = 'search';
  input.value = options.query;
  input.maxLength = 200;
  input.disabled = options.busy;
  input.addEventListener('input', () => options.queryChanged(input.value));
  searchLabel.append(input);
  const search = doc.createElement('button');
  search.type = 'submit';
  search.className = 'automation-button';
  search.textContent = 'Find deals';
  search.disabled = options.busy;
  form.append(searchLabel, search);
  form.addEventListener('submit', event => {
    event.preventDefault();
    options.search(input.value);
  });
  parent.append(form);
  if (!options.results?.length) {
    if (options.results) {
      const empty = doc.createElement('p');
      empty.textContent = 'No synced deals matched this search.';
      empty.setAttribute('role', 'status');
      parent.append(empty);
    }
    return { input, picker: undefined };
  }
  const label = doc.createElement('label');
  label.textContent = 'Synced deal';
  const picker = doc.createElement('select');
  const placeholder = doc.createElement('option');
  placeholder.textContent = 'Choose a deal';
  placeholder.value = '';
  picker.append(placeholder);
  const names = options.results.map(deal => `${deal.title} · ${deal.source}`);
  options.results.forEach((deal, index) => {
    const option = doc.createElement('option');
    const name = names[index]!;
    option.textContent = names.indexOf(name) === names.lastIndexOf(name) ? name : `${name} · ${deal.id}`;
    option.value = deal.id;
    picker.append(option);
  });
  picker.value = options.selected;
  picker.disabled = options.busy;
  picker.addEventListener('change', () => options.select(picker.value));
  label.append(picker);
  parent.append(label);
  return { input, picker };
};
