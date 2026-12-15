import { calendarDayMs } from '@recued/contracts';
import type { BrowserDataValue } from './browser-data-store.js';
import { LIST_POSITION_NOTE } from './browser-data-entries.js';
import type { BrowserReadRange } from './browser-entry-view.js';

/** Small, data-shaped affordances. No task prompt, domain interpretation or
 * provider call participates in choosing them. Examples remain unevaluated. */
export const browserDataHint = (saved: BrowserDataValue, requestedSection?: string,
  visibleRanges?: readonly BrowserReadRange[]): Record<string, unknown> => {
  const rows = Array.isArray(saved.value) ? saved.value : [];
  const objects = rows.filter((row): row is Record<string, unknown> => !!row && typeof row === 'object' && !Array.isArray(row));
  const hint: Record<string, unknown> = { row_count: saved.descriptor.row_count ?? null,
    source_selection: 'The step queries this exact retained capture in a data-only call. After a fresh read/table/collect in the same call, use source:"latest" instead.',
    operations: ['filter', 'count', 'map', 'sort', 'group_by', 'pluck'],
    step: { do: 'data', source: saved.descriptor.data_ref,
      pipeline: [{ transform: 'slice', start: 0, end: rows.length, id: 'rows' }, { transform: 'count', id: 'count' }], return: ['rows', 'count'] },
    note: 'For exact filtering/counts, keep the matching rows and their count in one pipeline: name the filter result, then count it and return both IDs. The example returns every captured row and its count; scope first when needed. A later source:"latest" after count selects that number, not the rows. map reshapes rows; project takes one object. Format sufficient returned values yourself; coverage still bounds the claim.' };
  const source = saved.descriptor.sources.length === 1 ? saved.descriptor.sources[0] : undefined;
  const coverage = source?.coverage;
  if (!saved.descriptor.derived_from?.length && source?.kind === 'table' && coverage && typeof coverage === 'object'
    && 'grid_cells' in coverage) {
    const representation = 'grid_cells';
    const basis = coverage.grid_cells;
    if (basis === 'text') return { representation,
      note: 'Each row is one visible grid cell. Use its text. This window has no unambiguous position data.' };
    if (basis === 'aria' || basis === 'scroll_offsets') {
      const keys = basis === 'aria' ? ['row', 'column'] : ['top', 'left'];
      const horizontal = 'grid_scroll' in coverage && Array.isArray(coverage.grid_scroll)
        ? coverage.grid_scroll.filter(direction => direction === 'left' || direction === 'right') : [];
      const windowNote = horizontal.length
        ? `The current row band extends to the ${horizontal.join(' and ')}. Capture any unread horizontal windows here before moving to a different row band or returning the whole grid. ` : '';
      return { representation, coordinate_basis: basis,
        note: windowNote + (basis === 'aria' ? 'Each record uses the cell’s declared row and column.'
          : 'Each record has a top and left offset in the grid’s scroll content, in CSS pixels.')
          + ' For row-major text, prepend one table.concat per other window from this grid to the pipeline below, with other:{data_ref}. Each operation automatically receives the previous result. Use the sorted text values to format the requested answer.',
        step: { do: 'data', source: saved.descriptor.data_ref, pipeline: [
          { transform: 'table.deduplicate', keys, empty_keys: 'error' },
          { transform: 'table.sort', by: keys.map(column => ({ column, comparison: 'decimal' })) },
          { transform: 'pluck', field: 'text' },
        ] } };
    }
  }
  // Only an original semantic-entry capture has this meaning. Derived empty
  // arrays can legitimately need counting even when their source was entries.
  if (!saved.descriptor.derived_from?.length && source?.kind === 'read' && coverage && typeof coverage === 'object'
    && !Array.isArray(coverage) && 'representation' in coverage && coverage.representation === 'entries') {
    hint.representation = 'semantic_entries';
    const sections = [...new Set(objects.map(row => row.section).filter((section): section is string => typeof section === 'string' && section.length > 0))];
    hint.sections = sections.filter(section => section.length <= 100).slice(0, 32);
    hint.sections_complete_for_capture = (hint.sections as string[]).length === sections.length;
    if (saved.descriptor.fields.some(field => ['set_position', 'set_size', 'ordinal'].includes(field.field))) {
      hint.note = `${LIST_POSITION_NOTE} position indexes the capture. ${String(hint.note)}`;
    }
    if (Array.isArray(saved.value) && saved.value.length === 0) {
      delete hint.step;
      delete hint.operations;
      hint.note = 'No semantic list items or definition terms were extracted in this capture scope. Zero semantic entries does not mean no prose, no page content or no CSS matches. Keep the original scope and source completeness. Use returned outline/text when sufficient; otherwise read prose or collect observed repeated-record fields.';
    }
  }
  if (saved.descriptor.sources.some(source => source.kind === 'read')
    && saved.descriptor.fields.some(field => field.field === 'line') && saved.descriptor.fields.some(field => field.field === 'level')) {
    hint.representation = 'page_lines';
    delete hint.step;
    delete hint.operations;
    if (source?.kind === 'read' && !saved.descriptor.derived_from?.length && saved.descriptor.source_complete && visibleRanges?.length) {
      const dates = rows.flatMap((row, index) => typeof row?.calendar_date === 'string' && typeof row.line === 'number'
        ? [{ value: row.calendar_date, line: row.line, index }] : []);
      const anchor = dates.length === 1 ? dates[0] : undefined;
      if (anchor && visibleRanges.some(range => range.from <= anchor.line && anchor.line <= range.to)) {
        hint.calendar_date = anchor;
      }
    }
    hint.note = 'Captured text lines, not table rows or list entries. Read values directly when sufficient. For a visible table use Read a table or Act table; avoid splitting flattened text into cells. For list/definition counts use entry_data.data_ref or read with data_format:"entries", then scope by section/kind. form remains outline or text. Source completeness still applies.';
  }
  if (saved.descriptor.sources.some(source => source.kind === 'table')) {
    hint.representation = 'table_rows';
    hint.note = (saved.tableColumns
      ? 'Displayed cells follow the column order. data_ref stores named rows. Use exact data_columns field names, or a zero-based map index when the numeric key is absent. '
      : 'Use exact data_columns field names. ')
      + 'Header rows are already excluded. Cells preserve displayed strings. Return rows directly when sufficient. Use data for filtering, sorting and calculation. Check source completeness before combining table reads.';
    const fields = saved.descriptor.fields.map(field => field.field).filter(field => field.length > 0).slice(0, 12);
    if (fields.length) hint.select_step = { do: 'data', source: saved.descriptor.data_ref,
      pipeline: [{ transform: 'slice', start: 0, end: 20 }], select: fields };
  }
  if (objects.some(row => row.kind === 'definition_term')) {
    hint.kinds = [...new Set(objects.map(row => row.kind).filter(kind => typeof kind === 'string'))];
    if (hint.sections === undefined) hint.sections = [...new Set(objects.map(row => row.section).filter(section => typeof section === 'string' && section))].slice(0, 8);
    const sections = [...new Set(objects.map(row => row.section).filter((section): section is string => typeof section === 'string'))];
    const exact = typeof requestedSection === 'string' ? sections.filter(section => section.toLocaleLowerCase() === requestedSection.trim().toLocaleLowerCase()) : [];
    const selected = exact.length === 1 ? exact[0] : undefined;
    if (selected !== undefined) hint.requested_section = selected;
    hint.step = { do: 'data', source: saved.descriptor.data_ref, pipeline: [
      ...(selected !== undefined ? [{ transform: 'filter', field: 'section', operator: 'equal', value: selected }] : []),
      { transform: 'filter', field: 'kind', operator: 'equal', value: 'definition_term' },
      { transform: 'group_by', field: 'group', aggregate: { count: { operator: 'count' }, last: { operator: 'last', field: 'text' } } }] };
    hint.note = 'Observed definition/list entries, one per row; text excludes nested lists and form values. Filter section/kind to the requested scope. group encodes heading_path, keeping repeated headings separate. Use existing headings to group instead of parsing a code from text. Example counts all captured definition terms and returns their last listed text per group. first/last preserve input order, not numeric extrema; omit field to return the whole entry. source_complete still bounds the claim.';
    if (selected !== undefined) hint.note = 'This example filters the exact observed requested section before grouping captured definition terms. It uses retained entries beyond the displayed excerpt when source_complete permits. first/last preserve input order; last is the displayed entry text. Other sections are excluded; source_complete still bounds every claim.';
  }
  if (source?.kind === 'table' && !saved.descriptor.derived_from?.length && objects.length >= 2 && objects.length === rows.length) {
    const date = saved.descriptor.fields.find(({ field }) => objects.every(row =>
      typeof row[field] === 'string' && calendarDayMs(row[field]) !== null));
    if (date) {
      let output = 'weekday';
      while (objects.some(row => Object.hasOwn(row, output))) output += '_';
      hint.calendar = {
        weekday_operation: { transform: 'map', apply: 'date_format', field: date.field, format: 'dddd', output_field: output },
        note: 'Use the weekday operation when the requested selection depends on day of week. Filter 24-hour clock columns with time strings such as "09:00". Sort zero-padded date and time columns in order with sort.fields. Exact ties retain row order.',
      };
    }
  }
  // Offer currency normalization only for a uniform, unambiguous observed
  // prefix+decimal format. Locale/thousands separators are never guessed.
  if (objects.length >= 2 && objects.length === rows.length) for (const { field } of saved.descriptor.fields) {
    const values = objects.map(row => row[field]);
    if (!values.every(value => typeof value === 'string' && /^[£$€]\d+(?:\.\d{1,2})?$/.test(value))) continue;
    const prefix = (values[0] as string)[0]!;
    if (!values.every(value => (value as string)[0] === prefix)) continue;
    let output = 'numeric_value'; while (objects.some(row => Object.hasOwn(row, output))) output += '_';
    hint.numeric_field = { field, format: 'observed currency prefix and decimal point', prefix };
    hint.numeric_note = 'Apply the requested filters before a numeric sort, min_by or max_by. The ranking result includes tied and match_count for the best score.';
    hint.numeric_step = { do: 'data', source: saved.descriptor.data_ref, pipeline: [
      { transform: 'map', apply: 'to_number', field, output_field: output, format: { style: 'currency', unit: prefix, decimal: '.' } },
      { transform: 'min_by', field: output, value_type: 'number' }] };
    break;
  }
  return hint;
};
