import {
  FORM_RESPONSE_LIFECYCLE_STATES, type FormResponse, type FormResponseFormChoice,
  type FormResponseLifecycleState, type FormResponseListQuery,
} from '@recued/contracts';
import { escapeHtml as e, renderActionIcon } from '@recued/ui-shared';
import { humanizeFieldName } from './form-response-values.js';

export interface ResponseListPosition {
  email: string;
  formId: string;
  status: FormResponseLifecycleState | '';
  pages: number;
  scrollTop: number;
}

export const initialResponsePosition = (): ResponseListPosition => ({
  email: '', formId: '', status: '', pages: 1, scrollTop: 0,
});

export const responseListQuery = (filters: ResponseListPosition): FormResponseListQuery => ({
  ...(filters.email.trim() ? { search_email: filters.email.trim() } : {}),
  ...(filters.formId ? { form_definition_id: filters.formId } : {}),
  ...(filters.status ? { lifecycle_states: [filters.status] } : {}),
});

export const formResponseSourceLabel = (response: FormResponse | FormResponseFormChoice): string => {
  const template = 'metadata' in response ? response.metadata.template_ref : response.template_ref;
  const source = typeof template === 'string' && template.length > 0 ? template : response.form_definition_id;
  const shortName = source.split(/[/:]/).filter(Boolean).at(-1);
  return humanizeFieldName(shortName ?? source);
};

export const responseStatus = (status: FormResponseLifecycleState): string =>
  ({ received: 'Received', in_review: 'In review', accepted: 'Accepted', declined: 'Declined', no_show: 'No show' })[status] ?? status;

export const hasResponseFilters = (filters: ResponseListPosition) =>
  Boolean(filters.email.trim() || filters.formId || filters.status);

export const renderResponseFilters = (
  filters: ResponseListPosition,
  choices: readonly FormResponseFormChoice[],
): string => {
  const labels = new Map<string, number>();
  const forms = choices.map(form => {
    const name = formResponseSourceLabel(form);
    labels.set(name, (labels.get(name) ?? 0) + 1);
    return { id: form.form_definition_id, name };
  });
  // A form can disappear between two visits to Responses. Never display
  // "All forms" while the server is still filtering by its ID.
  if (filters.formId && !forms.some(form => form.id === filters.formId)) {
    forms.push({ id: filters.formId, name: filters.formId });
  }
  const option = (value: string, selected: string, label: string) =>
    `<option value="${e(value)}"${selected === value ? ' selected' : ''}>${e(label)}</option>`;
  return `<fieldset class="reception-response-filters" aria-label="Filter form responses">
      <label>${renderActionIcon('search')}<input type="search" data-response-filter="email"
        aria-label="Search respondent email" placeholder="Search email" autocomplete="off" inputmode="email"
        autocapitalize="none" spellcheck="false" value="${e(filters.email)}"></label>
      <select data-response-filter="form" aria-label="Form">
        ${option('', filters.formId, 'All forms')}
        ${forms.sort((a, b) => a.name.localeCompare(b.name)).map(({ id, name }) =>
          option(id, filters.formId, (labels.get(name) ?? 0) > 1 ? `${name} (${id})` : name)).join('')}
      </select>
      <select data-response-filter="status" aria-label="Status">
        ${option('', filters.status, 'All statuses')}
        ${FORM_RESPONSE_LIFECYCLE_STATES.map(state => option(state, filters.status, responseStatus(state))).join('')}
      </select>
    </fieldset>`;
};
