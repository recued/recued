import { intakeRequestedItemLabels, type FormResponse } from '@recued/contracts';
import { escapeHtml } from '@recued/ui-shared';

interface FormResponseFieldView {
  readonly name: string;
  readonly label: string;
  readonly type?: string;
  readonly value: unknown;
}

export const humanizeFieldName = (name: string): string =>
  name
    .replace(/[_-]+/g, ' ')
    .replace(/\b\w/g, character => character.toUpperCase());

/** Read labels and order from the frozen definition. Include values that
 *  precede or are missing from that snapshot under their own field names. */
export const formResponseFields = (response: FormResponse): readonly FormResponseFieldView[] => {
  const fields = response.definition_snapshot.fields;
  const declared = Array.isArray(fields) ? fields : [];
  const seen = new Set<string>();
  const out: FormResponseFieldView[] = [];
  for (const field of declared) {
    if (field === null || typeof field !== 'object' || Array.isArray(field)) continue;
    const record = field as Record<string, unknown>;
    if (typeof record.name !== 'string' || record.name.trim().length === 0) continue;
    const name = record.name;
    if (seen.has(name)) continue;
    seen.add(name);
    out.push({
      name,
      label: typeof record.label === 'string' && record.label.trim().length > 0
        ? record.label : humanizeFieldName(name),
      ...(typeof record.type === 'string' ? { type: record.type } : {}),
      value: response.values[name],
    });
  }
  for (const [name, value] of Object.entries(response.values)) {
    if (seen.has(name)) continue;
    out.push({ name, label: humanizeFieldName(name), value });
  }
  return out;
};

const noAnswer = '<span aria-label="No answer">—</span>';

export const renderFormResponseValue = ({ type, value }: FormResponseFieldView): string => {
  if (type === 'requested_items') {
    const items = intakeRequestedItemLabels(value);
    return items.length ? `<ol>${items.map(item => `<li>${escapeHtml(item)}</li>`).join('')}</ol>` : noAnswer;
  }
  if (value === undefined || value === null || value === '') return noAnswer;
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (typeof value === 'string' || typeof value === 'number') return escapeHtml(String(value));
  try {
    return `<pre>${escapeHtml(JSON.stringify(value, null, 2))}</pre>`;
  } catch {
    return escapeHtml(String(value));
  }
};

export const renderFormResponseVisitorDetails = (note: FormResponse['visitor_details']): string => {
  if (note === undefined) return '';
  if (note === null) return '<p role="status">The visitor update is unavailable.</p>';
  const received = new Date(note.received_at);
  return `<section aria-label="Visitor update">
    <h3 class="data-section-title">Visitor update</h3>
    <p><time datetime="${received.toISOString()}">${escapeHtml(received.toLocaleString())}</time> ·
      ${note.reviewed_at === null ? 'Needs review in Reception Inbox' : 'Reviewed'}</p>
    <p style="white-space: pre-wrap; overflow-wrap: anywhere;">${escapeHtml(note.text)}</p>
  </section>`;
};
