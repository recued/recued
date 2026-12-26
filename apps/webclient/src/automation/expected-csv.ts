import type { ExpectedCsvPreview, ExpectedCsvSource, ExpectedFileInput, ExpectedFileView } from '@recued/contracts';
import { e, counted } from '@recued/ui-shared';
import { humanizeRpcError } from '../shell/rpc-error-copy.js';
import type { FlowCall } from './flow-model.js';

export const csvReview = (w: ExpectedFileView) => {
  const report = w.report;
  if (!report) return '';
  const name = '<p>' + e(report.filename) + '</p>';
  if (!report.changes) return name + '<div>' + e(report.issue ?? 'Check this report.') + '</div>';
  const { added, removed, changed, examples } = report.changes;
  return name + '<strong>' + added + ' added · ' + removed + ' removed · ' + changed + ' changed</strong>'
    + '<p>Examples from the selected columns</p><ul>' + examples.map(row => '<li>' + e(row.key) + ' · ' + e(row.column)
      + ' · ' + e(row.before || '(empty)') + ' → ' + e(row.after || '(empty)') + '</li>').join('') + '</ul>';
};

/** Load only headers until a check is saved. Changing the example also
 * discards the old mapping and any response still on the way. */
export const csvChoices = (doc: Document, call: FlowCall, alive: () => boolean, submit: HTMLButtonElement) => {
  const root = doc.createElement('div');
  root.className = 'expected-csv';
  root.hidden = true;
  const toggle = doc.createElement('input');
  toggle.type = 'checkbox';
  const label = doc.createElement('label');
  label.append(toggle, 'Check CSV contents');
  const fields = doc.createElement('div');
  const status = doc.createElement('p');
  status.setAttribute('role', 'status');
  root.append(label, fields, status);
  let config: ExpectedFileInput['csv'];
  let selected: ExpectedCsvSource | undefined;
  let serial = 0;
  const show = (sample: ExpectedCsvPreview) => {
    const select = (name: string, blank?: string) => {
      const label = doc.createElement('label');
      const node = doc.createElement('select');
      for (const name of [...(blank ? [''] : []), ...sample.columns]) {
        const option = doc.createElement('option');
        option.value = name;
        option.textContent = name || blank!;
        node.append(option);
      }
      label.append(name, node);
      fields.append(label);
      return node;
    };
    const note = doc.createElement('p');
    note.textContent = counted(sample.rows, 'row') + '. Recued saves the selected values encrypted for comparison. Empty reports and missing columns need review.';
    fields.append(note);
    const key = select('Unique identifier');
    const dates = select('Report date (YYYY-MM-DD)', 'Skip date check');
    const period = doc.createElement('p');
    period.textContent = 'The latest date must fall after the previous due day and on or before this one.';
    fields.append(period);
    const group = doc.createElement('fieldset');
    const legend = doc.createElement('legend');
    legend.textContent = 'Compare 1 to 8 columns';
    group.append(legend);
    fields.append(group);
    const checks = sample.columns.map(name => {
      const control = doc.createElement('input');
      control.type = 'checkbox';
      control.value = name;
      const label = doc.createElement('label');
      label.append(control, name);
      group.append(label);
      return control;
    });
    const update = () => {
      period.hidden = !dates.value;
      for (const control of checks) {
        control.parentElement!.hidden = control.value === key.value;
        if (control.value === key.value) control.checked = false;
      }
      const columns = checks.filter(c => c.checked).map(c => c.value);
      submit.disabled = !columns.length || columns.length > 8;
      status.textContent = columns.length > 8 ? 'Choose up to 8 columns.' : '';
      config = { key: key.value, columns, ...(dates.value ? { date_column: dates.value } : {}), hash: sample.hash };
    };
    fields.onchange = update;
    update();
  };
  toggle.onchange = async () => {
    const mine = ++serial;
    config = undefined;
    fields.replaceChildren();
    status.textContent = '';
    submit.disabled = toggle.checked;
    if (!toggle.checked || !selected) return;
    status.textContent = 'Reading the example…';
    try {
      const sample = await call('automation.arrival_offers.csv_columns', selected);
      if (!alive() || serial !== mine) return;
      show(sample);
    } catch (err) {
      if (alive() && serial === mine) status.textContent = humanizeRpcError(err);
    }
  };
  return { root, value: () => config, reset(source?: ExpectedCsvSource) {
    ++serial;
    selected = source;
    config = undefined;
    toggle.checked = false;
    fields.replaceChildren();
    status.textContent = '';
    root.hidden = !source;
  } };
};
