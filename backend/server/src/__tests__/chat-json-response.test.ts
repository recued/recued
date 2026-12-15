import { describe, expect, it } from 'vitest';
import { validateAIOutput, type ChatPriorToolCall } from '@recued/contracts';
import { projectBrowserTableViews } from '../browser-agent-evidence.js';
import { browserExtractionTargets } from '../bridges/browser-extraction-targets.js';
import { applyBrowserJsonValueReview, browserJsonAnswerReview, browserJsonBindingRepair, browserJsonCollectionReview,
  browserJsonDelivery, browserJsonLiteralReportRepair, browserJsonValueReview, reconcileBrowserAbsenceReport, reconcileBrowserFormInventories, reconcileBrowserLabelLists,
  reconcileBrowserComparedOptionValues, reconcileBrowserDisplayedOrder, reconcileBrowserNamedEmptyArrays, reconcileBrowserSourceFields, requestsJsonResponse, serializeJsonResponse } from '../chat-json-response.js';

it('restores explicitly requested option values from matched rows and observed availability', () => {
  const candidates = [
    { title: 'Alder', numbers: { Rate: 24, Total: 48 }, availability: 'Available' },
    { title: 'Birch', numbers: { Rate: 13, Total: 26 }, availability: 'Available' },
    { title: 'Cedar', numbers: { Rate: 16, Total: 32 }, availability: 'Sold out' },
    { title: 'Dale', numbers: { Rate: 28, Total: 56 }, availability: 'Available' },
  ];
  const request = 'Return JSON with options, each with name and cost (the available option rate, or null).';
  const report = { options: [{ name: 'Alder', cost: 24 }, { name: 'Birch', cost: null },
    { name: 'Cedar', cost: null }, { name: 'Dale', cost: 28 }], chosen: 'Alder' };
  const draft = JSON.stringify(report);
  const evidence = { candidate_values: candidates };
  const corrected = reconcileBrowserComparedOptionValues(request, draft, evidence);
  expect(JSON.parse(corrected)).toEqual({ ...report, options: [
    report.options[0], { name: 'Birch', cost: 13 }, ...report.options.slice(2),
  ] });
  expect(JSON.parse(reconcileBrowserComparedOptionValues(request.replace('available', 'displayed'), draft, evidence))
    .options[2]).toEqual({ name: 'Cedar', cost: 16 });
  expect(reconcileBrowserComparedOptionValues(request + ' Use null for ineligible options.', draft, evidence)).toBe(draft);
  expect(reconcileBrowserComparedOptionValues(request.replace('available option', 'eligible option'), draft, evidence)).toBe(draft);
  const missingRow = JSON.stringify({ ...report, options: report.options.slice(1) });
  expect(reconcileBrowserComparedOptionValues(request, missingRow, evidence)).toBe(missingRow);
  const unverifiedAvailability = candidates.map(item => ({ ...item, availability: undefined }));
  expect(reconcileBrowserComparedOptionValues(request, draft, { candidate_values: unverifiedAvailability })).toBe(draft);
  const tiedMetrics = candidates.map(item => ({ ...item, numbers: { ...item.numbers, Other: item.numbers.Rate } }));
  expect(reconcileBrowserComparedOptionValues(request, draft, { candidate_values: tiedMetrics })).toBe(draft);
});

describe('JSON fields bound to observed table cells', () => {
  const ref = 'data:12345678-1234-1234-1234-123456789abc';
  const table = { data_ref: ref, data_source_complete: true, truncated: false,
    page: 'bridge:test:1:TABLE', url: 'https://archive.example/table',
    columns: ['Period', 'Period'], rows: [['First', '01'], ['Second', '02']] };
  const capture = (data: Record<string, unknown> = table, doTable = true): ChatPriorToolCall => ({
    tool_name: 'recued-core/act-on-web-page', tier: 2, args: { steps: doTable
      ? [{ do: 'table', selector: '#schedule' }] : [{ do: 'read', form: 'outline' }] },
    status: 'ok', started_at: 1, completed_at: 2, result: { success: true, recipe_id: 'act-on-web-page',
      output: { render: [{ type: 'json', data: { tabs: [{ page: table.page, reads: [{ step: 1, table: data }] }] } }] } },
  });
  const reply = (path: (string | number)[]) => ({
    response: { source: 'Calendar' }, tool_calls: [], browser_data_fields: { period: { data_ref: ref, path } },
  });

  it('binds complete cells at their displayed positions in ordinary and projected tables', () => {
    const grouped = browserJsonDelivery([capture()]);
    expect(serializeJsonResponse(reply(['rows', 1, 1]), grouped)).toEqual({
      response: '{"source":"Calendar","period":"02"}', tool_calls: [],
    });
    const call = capture({ ...table, declared_cells: [{ headers: ['Period'], value: '02' }] });
    const projected = browserJsonDelivery([{ ...call, result: projectBrowserTableViews(call.result) }]);
    expect(serializeJsonResponse(reply(['visual_grid', 'rows', 1, 1]), projected)).toMatchObject({
      response: '{"source":"Calendar","period":"02"}',
    });
    const single: ChatPriorToolCall = { ...call, tool_name: 'recued-core/read-web-table', args: { page: table.page, selector: '#schedule' },
      result: { success: true, recipe_id: 'read-web-table', output: { render: [{ type: 'json', data: table }] } } };
    expect(serializeJsonResponse(reply(['rows', 1, 1]), browserJsonDelivery([single]))).toMatchObject({
      response: '{"source":"Calendar","period":"02"}',
    });
  });

  it('requires returned cells from a complete table at an observed read position', () => {
    const { rows: _rows, ...descriptor } = table;
    const calls = [capture(descriptor), capture({ ...table, truncated: true }),
      capture({ ...table, data_source_complete: false }), capture({ ...table, loading: true }),
      capture({ ...table, rows: [['Second']] }), capture(table, false)];
    for (const call of calls) expect(browserJsonDelivery([call])).toBeUndefined();
    expect(serializeJsonResponse(reply(['rows', 2, 1]), browserJsonDelivery([capture()]))).toMatchObject({
      response: 'The selected browser result was unavailable for JSON delivery.',
    });
  });
});

describe('requested displayed order in browser JSON', () => {
  const ordered = [{ departure: '14:00', fare: '$33.00' }, { departure: '15:10', fare: '$27.00' },
    { departure: '18:00', fare: '$27.00' }];
  const reordered = [ordered[1], ordered[2], ordered[0]];
  const visible = [['13:59', '$19.00'], ...ordered.map(row => [row.departure, row.fare]), ['18:01', '$21.00']];
  const capture = (id = 1, rows = visible, complete = true): ChatPriorToolCall => ({
    tool_name: 'recued-core/read-web-table', tier: 2, status: 'ok', started_at: 1, completed_at: 2,
    args: { page: 'bridge:test:1:TABLE', selector: '#timetable' },
    result: { success: true, recipe_id: 'read-web-table', output: { render: [{ type: 'json', data: {
      data_ref: 'data:12345678-1234-1234-1234-123456789ab' + id, data_source_complete: complete,
      truncated: !complete, page: 'bridge:test:1:TABLE', url: 'https://archive.example/table',
      columns: ['Departure', 'Party fare'], rows,
    } }] } },
  });
  const response = '{"qualifying":' + JSON.stringify(reordered) + ',"another":' + JSON.stringify(reordered)
    + ',"count":9007199254740993}';
  const message = 'Return JSON. qualifying is an array of {departure, fare} in displayed order, another is an array of {departure, fare}.';

  it('reorders the exact requested row subset and preserves other fields and number literals', () => {
    const delivery = browserJsonDelivery([capture(), capture(2)])!;
    const correct = response.replace(JSON.stringify(reordered), JSON.stringify(ordered));
    expect(reconcileBrowserDisplayedOrder(message, response, delivery)).toBe(correct);
    expect(reconcileBrowserDisplayedOrder('Return JSON. Keep "qualifying" in document order.', response, delivery)).toBe(correct);
    expect(reconcileBrowserDisplayedOrder(message, correct, delivery)).toBe(correct);
  });

  it('keeps order when instruction or captured row identity is ambiguous', () => {
    const delivery = browserJsonDelivery([capture()])!;
    for (const request of [
      'Return JSON in displayed order.',
      message + ' Sort qualifying by fare.',
      'Return JSON. Example "qualifying is an array of {departure, fare} in displayed order."',
      'Return JSON.\n> Keep qualifying in displayed order.',
    ]) expect(reconcileBrowserDisplayedOrder(request, response, delivery)).toBe(response);
    const invented = response.replace('$33.00', '$10.00');
    expect(reconcileBrowserDisplayedOrder(message, invented, delivery)).toBe(invented);
    const incomplete = browserJsonDelivery([capture(1, visible, false)]);
    expect(incomplete).toBeUndefined();
    for (const rows of [[...visible].reverse(), [...visible, visible[1]!]]) {
      const candidate = rows.length === visible.length ? [capture(), capture(2, rows)] : [capture(1, rows)];
      expect(reconcileBrowserDisplayedOrder(message, response, browserJsonDelivery(candidate)!)).toBe(response);
    }
  });
});

describe('structured replies with retained browser values', () => {
  const fare = 'data:12345678-1234-1234-1234-123456789ab1';
  const place = 'data:12345678-1234-1234-1234-123456789ab2';
  const ordered = [{ Name: 'Garden', Price: '2.20' }, { Name: 'North', Price: '1.00' }];
  const ranked = [...ordered].reverse();
  const location = [{ Street: 'North Road' }];
  const capture: ChatPriorToolCall = { tool_name: 'recued-core/act-on-web-page', tier: 2, status: 'ok',
    started_at: 1, completed_at: 2, args: { steps: [
      { do: 'data', source: 'latest', pipeline: [
        { transform: 'filter', field: 'Name', operator: 'not_equal', value: '', id: 'ordered' },
        { transform: 'sort', field: 'Price', direction: 'asc', id: 'ranked' },
        { transform: 'count', id: 'count' },
      ], return: ['ordered', 'ranked', 'count'] },
      { do: 'data', source: 'latest', pipeline: [{ transform: 'filter', field: 'Street', operator: 'equal', value: 'North Road' }] },
    ] },
    result: { success: true, recipe_id: 'act-on-web-page', output: { render: [{ type: 'json', data: {
      data: [
        { step: 1, data_ref: fare, source_complete: true, value: { ordered, ranked, count: ordered.length } },
        { step: 2, data_ref: place, source_complete: true, value: location },
      ],
    } }] } },
  };
  const delivery = browserJsonDelivery([capture])!;
  const rows = { data_ref: fare, fields: { name: 'Name', cost: 'Price' } };
  const source = { data_ref: place, path: ['value', 0, 'Street'] };
  const nested = {
    count: { data_ref: fare, path: ['value', 'count'] },
    locations: [{ address: source, note: { value: null } }],
    selected: { data_ref: fare, path: ['value', 'ranked', 0], fields: { name: 'Name', tie: { value: false } } },
  };
  const envelope = (fields: Record<string, unknown>) => ({ response: { edition: 'A' }, tool_calls: [], browser_data_fields: fields });
  const unavailable = 'The selected browser result was unavailable for JSON delivery.';

  it('resolves nested records, arrays, projected fields, and explicit literals independently', () => {
    const escaped = { data_ref: 'data from the report', value: 'literal object' };
    const answer = serializeJsonResponse(envelope({
      ...nested, rows: { ...rows, path: ['value', 'ordered'] }, metadata: { value: escaped },
    }), delivery);
    expect(answer).toMatchObject({ response: JSON.stringify({
      edition: 'A', count: 2, locations: [{ address: 'North Road', note: null }],
      selected: { name: 'North', tie: false }, rows: [{ name: 'Garden', cost: '2.20' }, { name: 'North', cost: '1.00' }],
      metadata: escaped,
    }) });
  });

  it('does not choose between plausible array paths or emit unresolved nested references', () => {
    for (const fields of [
      { ...nested, rows },
      { ...nested, locations: [{ address: { ...source, path: ['value', 1, 'Street'] } }] },
    ]) expect(serializeJsonResponse(envelope(fields), delivery)).toMatchObject({ response: unavailable });
  });

  it('delivers a retained array or a named computed array through an explicit value-relative path', () => {
    const actual = serializeJsonResponse(envelope({
      locations: { data_ref: place, path: [] },
      rows: { data_ref: fare, path: ['ordered'] },
    }), delivery);
    expect(actual).toMatchObject({ response: JSON.stringify({ edition: 'A', locations: location, rows: ordered }) });
    const invalid = envelope({ rows: { data_ref: fare, path: ['other'] } });
    expect(serializeJsonResponse(invalid, delivery)).toMatchObject({ response: unavailable });
  });

  it('delivers a complete ranking from the exact named result that performed the ranking', () => {
    const ranking = { order: 'min', field: 'Price', score: 1, compared_count: 2, match_count: 1, tied: false };
    const captured = (source_complete: boolean, pipeline: Record<string, unknown>[]): ChatPriorToolCall => ({
      ...capture, args: { steps: [{ do: 'data', pipeline }] },
      result: { success: true, recipe_id: 'act-on-web-page', output: { render: [{ type: 'json', data: {
        data: [{ step: 1, data_ref: fare, source_complete, value: ranked, ranking }],
      } }] } },
    });
    const step = { transform: 'sort', field: 'Price', value_type: 'number' };
    const reply = envelope({ selected: { tied: { data_ref: fare, path: ['ranking', 'tied'] } } });
    const deliver = (call: ChatPriorToolCall) => serializeJsonResponse(reply, browserJsonDelivery([call]));
    expect(deliver(captured(true, [step]))).toMatchObject({ response: '{"edition":"A","selected":{"tied":false}}' });
    expect(deliver(captured(false, [step]))).toMatchObject({ response: unavailable });
    expect(deliver(captured(true, [step, { transform: 'count' }]))).toMatchObject({ response: unavailable });
  });

  it('binds only returned sibling filter arrays from their complete computation', () => {
    const filter = (id: string, state: string) =>
      ({ transform: 'filter', array: '$input', field: 'State', operator: 'equal', value: state, id });
    const captured = (source_complete: boolean, pipeline: Record<string, unknown>[]): ChatPriorToolCall => ({
      ...capture, args: { steps: [{ do: 'data', pipeline }] },
      result: { success: true, recipe_id: 'act-on-web-page', output: { render: [{ type: 'json', data: {
        data: [{ step: 1, data_ref: fare, source_complete, value: [{ State: 'closed' }],
          branch_values: { open: [{ State: 'ready' }], invented: [{ State: 'wrong' }] } }],
      } }] } },
    });
    const steps = [filter('open', 'ready'), filter('closed', 'closed')];
    const reply = (id: string) => envelope({ rows: { data_ref: fare,
      path: ['branch_values', id], fields: { state: 'State' } } });
    const from = (complete: boolean, pipeline = steps) => browserJsonDelivery([captured(complete, pipeline)]);
    expect(serializeJsonResponse(reply('open'), from(true))).toMatchObject({
      response: '{"edition":"A","rows":[{"state":"ready"}]}',
    });
    expect(serializeJsonResponse(reply('open'), from(false))).toMatchObject({ response: unavailable });
    expect(serializeJsonResponse(reply('open'), from(true, steps.slice(0, 1)))).toMatchObject({ response: unavailable });
    expect(serializeJsonResponse(reply('invented'), from(true))).toMatchObject({ response: unavailable });
  });

  it('offers a tool-free literal report for invalid binding syntax and checks it against the requested shape and captures', () => {
    const message = 'Return a JSON object with the keys count, rows, and stop.';
    const broken = envelope({ count: { data_ref: fare, path: ['count'] },
      rows: { data_ref: fare, fields: ['ordered'], map: { name: 'Name' } },
      stop: source });
    const response = (serializeJsonResponse(broken, delivery) as { response: string }).response;
    expect(response).toBe(unavailable);
    const repair = browserJsonLiteralReportRepair(message, broken, response, delivery)!;
    expect(repair.output_schema).toMatchObject({ required: ['response'], additionalProperties: false });
    expect(JSON.parse(repair.prompt)).toMatchObject({ browser_json_draft: {
      required_keys: ['count', 'rows', 'stop'],
      captures: [{ value: { ordered, ranked, count: 2 } }, { value: location }],
    } });
    const valid = '{"count":2,"rows":[{"name":"Garden"},{"name":"North"}],"stop":"North Road"}';
    expect(repair.apply({ response: valid })).toBe(valid);
    for (const reply of [
      { response: '{"count":2,"rows":[],"stop":"Invented Street"}' },
      { response: '{"count":2,"rows":[],"bad_key":"North Road"}' },
      { response: 'not JSON' }, { response: valid, tool_calls: [] },
    ]) expect(repair.apply(reply)).toBe(unavailable);
    expect(browserJsonLiteralReportRepair(message, broken, valid, delivery)).toBeUndefined();
    expect(browserJsonLiteralReportRepair('Return JSON.', broken, unavailable, delivery)).toBeUndefined();
    expect(browserJsonLiteralReportRepair(message, envelope({ row: { ...rows, data_ref: 'data:11111111-1111-1111-1111-111111111111', fields: ['ordered'] } }),
      unavailable, delivery)).toBeUndefined();
  });

  it('offers exact named outputs for a computed binding repair and keeps the authored projection', () => {
    const draft = envelope({ ...nested, rows });
    const repair = browserJsonBindingRepair('Return JSON rows in their original order.', draft, delivery)!;
    expect(JSON.parse(repair.prompt)).toMatchObject({ computed_evidence: [{
      key: 'rows', data_ref: fare, outputs: [
        { path: ['value', 'ordered'], kind: 'array', rows: 2, fields: ['Name', 'Price'] },
        { path: ['value', 'ranked'], kind: 'array', rows: 2, fields: ['Name', 'Price'] },
        { path: ['value', 'count'], kind: 'number' },
      ],
    }] });
    const fixed = { data_ref: fare, path: ['value', 'ordered'] };
    expect(JSON.parse(repair.apply({ changes: { rows: fixed } }))).toEqual({
      edition: 'A', count: 2, locations: [{ address: 'North Road', note: null }],
      selected: { name: 'North', tie: false }, rows: [{ name: 'Garden', cost: '2.20' }, { name: 'North', cost: '1.00' }],
    });
    for (const binding of [{ ...fixed, data_ref: place }, { ...fixed, path: ['value', 'unknown'] },
      { ...fixed, fields: { name: { value: 'invented' } } }]) {
      expect(repair.apply({ changes: { rows: binding } })).toBe(unavailable);
    }
  });
});

describe('whole browser data replies with an explicit JSON shape', () => {
  const ref = 'data:12345678-1234-1234-1234-123456789ab7';
  const rows = [{ stop: 'Library', fare: '02.50' }, { stop: 'Market', fare: '03.00' }];
  const request = 'Read the whole timetable. Give the answer as JSON with this shape: {"trips":[{"stop":"...","fare":"..."}]}. Copy values exactly.';
  const unadorned = { response: '', tool_calls: [], browser_data_ref: ref };
  const withName = { ...unadorned, browser_data_fields: [{ value: 'prepared' }] };
  const withProjection = (path: string[], fields: string[]) => ({ ...unadorned, browser_data_fields: [{ path, fields }] });
  const capture = (value: unknown, { complete = true, named = true } = {}): ChatPriorToolCall => ({
    tool_name: 'recued-core/act-on-web-page', tier: 2, status: 'ok', started_at: 1, completed_at: 2,
    args: { steps: [{ do: 'data', source: 'latest',
      pipeline: [{ transform: 'map', expression: { stop: '{{item.Stop}}', fare: '{{item.Fare}}' }, id: 'prepared' }],
      ...(named ? { return: ['prepared'] } : {}) }] },
    result: { success: true, recipe_id: 'act-on-web-page', browser_guidance: { result_use: {
      value_returned: true, source_complete: complete,
    } }, output: { render: [{ type: 'json', data: { done: 1, of: 1,
      data: [{ step: 1, data_ref: ref, source_complete: complete, value }],
    } }] } },
  });
  const result = (call: ChatPriorToolCall, reply: unknown = unadorned, ask = request) =>
    serializeJsonResponse(reply, browserJsonDelivery([call], ask));
  const expected = { response: JSON.stringify({ trips: rows }), tool_calls: [] };

  it('uses the exact declared object for complete arrays and verified single named returns', () => {
    expect(result(capture(rows, { named: false }))).toEqual(expected);
    expect(result(capture({ prepared: { trips: rows } }))).toEqual(expected);
    expect(result(capture({ prepared: rows }), withName)).toEqual(expected);
    expect(result(capture({ prepared: rows }), withProjection(['prepared'], ['stop', 'fare']))).toEqual(expected);
    expect(result(capture({ prepared: rows }), withName, 'Return JSON: {"trips":[{"stop":"...","fare":"..."}]}.'))
      .toEqual(expected);
  });

  it('offers direct formatting for a current, complete computation without an exact answer binding', () => {
    const stops = [{ label: 'Library — 02.50' }, { label: 'Market — 03.00' }];
    const ready = capture({ prepared: stops });
    const delivery = browserJsonDelivery([ready], request, true)!;
    expect(delivery.guidance).toContain('Apply simple output formatting to those facts directly in response.');
    expect(delivery.values.get(ref)).toEqual({ prepared: stops });
    expect(delivery.guidance).toContain('Only call tools for an outstanding action, missing evidence, or a needed computation.');

    for (const exact of [capture(rows, { named: false }), capture({ prepared: rows })]) {
      const binding = browserJsonDelivery([exact], request, true)!;
      expect(binding.guidance).toBe(browserJsonDelivery([exact], request)!.guidance);
      expect(serializeJsonResponse(unadorned, binding)).toEqual(expected);
    }
  });

  it('keeps ordinary delivery guidance when the latest browser evidence is incomplete or needs recovery', () => {
    const ready = capture({ prepared: [{ label: 'Library — 02.50' }] });
    const partial = capture({ prepared: [{ label: 'Market — 03.00' }] }, { complete: false });
    const withPendingRead = [ready, partial];
    expect(browserJsonDelivery(withPendingRead, request, true)?.guidance)
      .toBe(browserJsonDelivery(withPendingRead, request)?.guidance);
    expect(browserJsonDelivery([ready], request, false)?.guidance).toContain('While requesting more browser reads');
  });

  it('preserves explicit nesting and rejects an ambiguous or ungrounded combined binding', () => {
    const nested = { prepared: { trips: rows } };
    const asksForWrapper = 'Return JSON: {"prepared":{"trips":[{"stop":"...","fare":"..."}]}}.';
    expect(result(capture(nested), unadorned, asksForWrapper))
      .toEqual({ response: JSON.stringify(nested), tool_calls: [] });
    expect(result(capture(nested, { named: false })))
      .toEqual({ response: JSON.stringify(nested), tool_calls: [] });
    const unavailable = 'The selected browser result was unavailable for JSON delivery.';
    for (const attempt of [
      result(capture({ prepared: rows }, { complete: false }), withName),
      result(capture({ prepared: [{ stop: 'Library' }] }), withName),
      result(capture({ prepared: rows }), { ...unadorned, browser_data_fields: [{ value: 'other' }] }),
      result(capture({ prepared: rows }), withProjection(['other'], ['stop', 'fare'])),
      result(capture({ prepared: rows }), withProjection(['prepared'], ['stop'])),
      result(capture({ prepared: rows }), { ...unadorned, browser_data_fields: { extra: { value: true } } }),
    ]) expect(attempt).toMatchObject({ response: unavailable });
  });
});

it('keeps linked source field states and headings bound to their complete text reads', () => {
  const ask = 'Return JSON records with each source path, title, published stamp and reviewer (null if absent, empty string if shown blank).';
  const capture = (segment: string, stamp: string, metadata: string, complete = true) => ({
    tier: 2, tool_name: 'recued-core/read-web-text', status: 'ok', args: {}, started_at: 1, completed_at: 2,
    result: { success: true, recipe_id: 'read-web-text', output: { render: [{ type: 'json', data: {
      page: 'bridge:test:1:' + segment, url: 'https://archive.example/' + segment, title: 'Briefing · Archive',
      text: '# Archive\n## Briefing\n' + stamp + metadata + '\nThe report.',
      data_ref: 'data:' + segment.padStart(8, '0') + '-1234-1234-1234-123456789abc',
      data_source_complete: complete,
      read_state: { source: 'bridge_read', scope: { kind: 'page_text', form: 'text' },
        complete, loading: false, truncated: !complete },
    } }] } },
  } satisfies ChatPriorToolCall);
  const records = [
    { source: { path: '/a1', title: 'Briefing', published: '2025-01-01', reviewer: 'Review desk' }, generated: { reviewer: 'Draft' } },
    { source: { path: '/a2', title: 'Briefing · Archive', published: '2025-01-02', reviewer: '' } },
    { source: { path: '/a3', title: 'Briefing', published: '2025-01-03', reviewer: null } },
    { source: { path: '/a4', title: 'Briefing', published: '2025-01-04', reviewer: '' } },
  ];
  const calls = [
    capture('a1', '2025-01-01', ' · Reviewer: Review desk'),
    capture('a2', '2025-01-02', ''),
    capture('a3', '2025-01-03', ' · Reviewer:'),
    capture('a4', '2025-01-04', '', false),
  ];
  const draft = JSON.stringify({ records });
  const delivery = browserJsonDelivery(calls, ask)!;
  const corrected = JSON.parse(reconcileBrowserSourceFields(ask, draft, delivery));
  expect(corrected.records).toEqual([
    records[0],
    { source: { ...records[1]!.source, title: 'Briefing', reviewer: null } },
    { source: { ...records[2]!.source, reviewer: '' } },
    records[3],
  ]);
  const conflicting = browserJsonDelivery([...calls, capture('a2', '2025-01-02', ' · Reviewer: Other view')], ask)!;
  expect(JSON.parse(reconcileBrowserSourceFields(ask, draft, conflicting)).records[1]).toEqual(records[1]);
  expect(reconcileBrowserSourceFields('Return the browser tab titles and source reviewers.', draft, delivery)).toBe(draft);

  const evidence = calls[0]!.result.output.render[0]!.data;
  const binding = { response: {}, events: [], tool_calls: [], browser_data_fields: {
    excerpt: { data_ref: evidence.data_ref, path: ['body'] },
  } };
  const repair = browserJsonBindingRepair('Return the captured text as JSON.', binding, delivery)!;
  expect(JSON.parse(repair.prompt)).toMatchObject({ read_evidence: [{ data_ref: evidence.data_ref,
    available_keys: ['lines', 'text'], line_count: 4 }] });
  expect(repair.apply({ excerpt: { value: 'A different article.' } })).toBe('The selected browser result was unavailable for JSON delivery.');
  expect(JSON.parse(repair.apply({ excerpt: { data_ref: evidence.data_ref, path: ['text'] } }))).toEqual({ excerpt: evidence.text });
});

describe('generated text derived from captured articles', () => {
  const ask = 'Return JSON with source records and generated fields describing the transport mode in each article.';
  const article = (url: string, paragraph: string, complete = true): ChatPriorToolCall => ({
    tier: 2, tool_name: 'recued-core/read-web-text', status: 'ok', args: {}, started_at: 1, completed_at: 2,
    result: { success: true, recipe_id: 'read-web-text', output: { render: [{ type: 'json', data: {
      page: 'bridge:test:1:ARTICLE', url, title: 'Dispatch · Archive',
      text: '# Archive\n## Dispatch\n' + paragraph + '\nContact the front desk for help.',
      data_ref: 'data:12345678-1234-1234-1234-123456789abc', data_source_complete: complete,
      read_state: { source: 'bridge_read', scope: { kind: 'page_text', form: 'text' },
        complete, loading: false, truncated: !complete },
      field_evidence: { scope: 'page', items: [], complete, note: 'Article evidence.',
        article: { heading: 'Dispatch', paragraphs: [paragraph] } },
    } }] } },
  });
  const first = 'The vessel departed from the east pier.';
  const second = 'The train arrived at the platform at noon.';
  const reads = [article('https://archive.example/south', first), article('https://archive.example/north', second)];
  const records = [
    { source: { path: '/north', title: 'Dispatch', paragraphs: [second], editor: null }, generated: { mode: 'draft' } },
    { source: { path: '/south', title: 'Dispatch', paragraphs: [first], editor: '' }, generated: { mode: 'draft' } },
  ];
  const draft = JSON.stringify({ records, edition: 'Morning' });

  it('uses captured article bodies and updates only the generated text at the corresponding indexes', () => {
    const delivery = browserJsonDelivery(reads, ask)!;
    const review = browserJsonAnswerReview(ask, draft, delivery)!;
    expect(JSON.parse(review.prompt)).toEqual({ user_message: ask, browser_json_draft: { records: [
      { index: 0, fields: ['mode'], source: { title: 'Dispatch', paragraphs: [second] } },
      { index: 1, fields: ['mode'], source: { title: 'Dispatch', paragraphs: [first] } },
    ] } });
    const south = { index: 1, generated: { mode: 'ferry' } };
    const north = { index: 0, generated: { mode: 'rail' } };
    expect(JSON.parse(review.apply({ generated_records: [south, north] }))).toEqual({
      records: [{ ...records[0], generated: north.generated }, { ...records[1], generated: south.generated }],
      edition: 'Morning',
    });
    for (const bad of [[north, north], [north], [north, { ...south, source: { path: '/changed' } }],
      [north, { ...south, generated: { mode: 2 } }], [north, { ...south, generated: { other: 'ferry' } }]]) {
      expect(review.apply({ generated_records: bad })).toBe(draft);
    }
  });

  it('requires complete records with uniquely matched source pages', () => {
    for (const captures of [
      reads.slice(0, 1),
      [reads[0]!, article('https://archive.example/north', second, false)],
      [...reads, article('https://another.example/north', second)],
      [...reads, article('https://archive.example/north', 'Conflicting evidence.')],
    ]) expect(browserJsonAnswerReview(ask, draft, browserJsonDelivery(captures, ask)!)).toBeUndefined();
    const contradictory = JSON.stringify({ records: [{ ...records[0], source: {
      ...records[0]!.source, url: 'https://archive.example/south',
    } }] });
    const delivery = browserJsonDelivery(reads, ask)!;
    expect(browserJsonAnswerReview(ask, contradictory, delivery)).toBeUndefined();
    expect(browserJsonAnswerReview('Return JSON with the articles.', draft, delivery)).toBeUndefined();
  });
});

describe('binding JSON records to verified browser downloads', () => {
  const artifact = (letter: string) => ({
    record_id: 'file:' + letter.repeat(32), filename: 'report.csv', mime_type: 'text/csv', size_bytes: 51, sha256: letter.repeat(64),
  });
  const first = artifact('a'), second = artifact('b');
  const download = (saved: ReturnType<typeof artifact>, page: string, title: string) => ({
    step: 1, file_ref: saved.record_id, filename: saved.filename, mime_type: saved.mime_type, size_bytes: saved.size_bytes,
    source_page: page, source_title: title, source_url: 'https://example.test/' + page,
  });
  const receipts = [download(first, 'north', 'North | dispatch'), download(second, 'south', 'South dispatch')];
  const call = (files = receipts, artifacts = [first, second], success = true): ChatPriorToolCall => ({
    tier: 2, status: 'ok', started_at: 1, completed_at: 2, tool_name: 'recued-core/act-on-web-page',
    args: { steps: [{ do: 'click', selector: '#export', download_wait: 5 }] },
    result: { success, recipe_id: 'act-on-web-page', output: { render: [
      { type: 'json', data: { title: 'Current tab', files } }, { type: 'file_artifact', data: artifacts },
    ] } },
  });
  const fields = { file_ref: 'file_ref', view: 'source_title', source_url: 'source_url' };
  const authored = (rows: { file_ref: string; values: Record<string, string> }[] = [
    { file_ref: second.record_id, values: { filter: 'On hold' } },
    { file_ref: first.record_id, values: { filter: 'Ready' } },
  ]) => ({ response: '', events: [], tool_calls: [], browser_data_fields: { exports: { file_records: rows, fields } },
    output_files: [second.record_id, first.record_id] });

  it('assembles same-name files with the exact origin for each selected reference', () => {
    const reply = serializeJsonResponse(authored(), browserJsonDelivery([call()]));
    expect(reply).toEqual({ response: JSON.stringify({ exports: [
      { file_ref: second.record_id, view: 'South dispatch', source_url: 'https://example.test/south', filter: 'On hold' },
      { file_ref: first.record_id, view: 'North | dispatch', source_url: 'https://example.test/north', filter: 'Ready' },
    ] }), events: [], tool_calls: [], output_files: [second.record_id, first.record_id] });
  });

  it.each(['act-on-web-page', 'save-web-file'])('binds link provenance and redirected file addresses from %s', recipe => {
    const north = 'https://cdn.example.test/files/north/report.csv?filter=Ready';
    const south = 'https://cdn.example.test/files/south/report.csv?filter=On%20hold';
    const calls = receipts.map((receipt, index): ChatPriorToolCall => {
      const isBatch = recipe === 'act-on-web-page';
      const target = index === 0 ? { ref: 'e2' } : { address: 'https://example.test/export' };
      const address = index === 0 ? north : south;
      return {
        ...call(), tool_name: 'recued-core/' + recipe, args: isBatch ? { steps: [{ do: 'download', ...target }] } : target,
        result: { success: true, recipe_id: recipe, output: { render: [
          { type: 'json', data: isBatch ? { files: [{ ...receipt, address }] } : {
            ...receipt, address, page: receipt.source_page, title: receipt.source_title, url: receipt.source_url,
          } },
          { type: 'file_artifact', data: [[first, second][index]] },
        ] } },
      };
    });
    const delivery = browserJsonDelivery(calls);
    expect(delivery?.downloads.get(first.record_id)).toMatchObject({
      source_title: 'North | dispatch', source_url: 'https://example.test/north', address: north,
    });
    expect(delivery?.downloads.get(second.record_id)).toMatchObject({ address: south });
    expect(delivery?.downloads.get(second.record_id)).not.toHaveProperty('source_url');
    expect(delivery?.downloads.get(second.record_id)).not.toHaveProperty('source_title');
    const answer = authored();
    expect(serializeJsonResponse(answer, delivery)).toMatchObject({
      response: 'The selected browser result was unavailable for JSON delivery.',
    });
    const fileRecords = { ...answer.browser_data_fields.exports,
      fields: { file_ref: 'file_ref', download_url: 'address' } };
    expect(serializeJsonResponse({ ...answer, browser_data_fields: { exports: fileRecords } }, delivery)).toMatchObject({
      response: JSON.stringify({ exports: [
        { file_ref: second.record_id, download_url: south, filter: 'On hold' },
        { file_ref: first.record_id, download_url: north, filter: 'Ready' },
      ] }),
    });
  });

  it('rejects unverified or ambiguous file receipts and overrides of projected fields', () => {
    const unavailable = { response: 'The selected browser result was unavailable for JSON delivery.' };
    for (const calls of [[call(receipts, [first])], [call(receipts, [first, second], false)],
      [call(), call([download(second, 'decoy', 'Decoy')], [second])]]) {
      expect(serializeJsonResponse(authored(), browserJsonDelivery(calls))).toMatchObject(unavailable);
    }
    const override = authored([{ file_ref: first.record_id, values: { filter: 'Ready', view: 'Decoy' } }]);
    expect(serializeJsonResponse(override, browserJsonDelivery([call()]))).toMatchObject(unavailable);
  });

  it('reviews only potential title expansions of selected files and applies exact receipt values', () => {
    const request = 'Return JSON with the producing view of each attached file.';
    const exports = [
      { file: first.record_id, view: 'North | dispatch | Ready', filter: 'Ready' },
      { file: second.record_id, view: 'South dispatch', filter: 'On hold' },
      { file: 'unknown', view: 'South dispatch | Decoy' },
    ];
    const draft = JSON.stringify({ exports });
    const delivery = browserJsonDelivery([call()])!;
    const review = browserJsonAnswerReview(request, draft, delivery, [first.record_id, second.record_id])!;
    expect(JSON.parse(review.prompt).browser_json_draft.source_titles).toEqual([
      { index: 0, path: ['exports', 0, 'view'], file_ref: first.record_id, source_title: 'North | dispatch' },
    ]);
    expect(review.apply({ use_source_titles: [1] })).toBe(draft);
    expect(review.apply({ use_source_titles: [] })).toBe(draft);
    expect(JSON.parse(review.apply({ use_source_titles: [0] }))).toEqual({
      exports: [{ ...exports[0], view: 'North | dispatch' }, ...exports.slice(1)],
    });
    expect(browserJsonAnswerReview(request, draft, delivery, [second.record_id])).toBeUndefined();
  });
});

describe('browser JSON value review', () => {
  const rows = [{ status: 'blocked', offers: [] }, { status: 'found', offers: [{ price: 12 }] }, { status: 'empty', offers: [] }];
  const draft = JSON.stringify({ rows });
  const ask = 'Return JSON. Use null for blocked offers and empty arrays for successful empty results.';

  it('checks explicit null and empty-array rules and can update the requested field in place', () => {
    expect(JSON.parse(browserJsonValueReview(ask, draft)!)).toEqual({ user_message: ask, browser_json_draft: { rows } });
    expect(browserJsonValueReview('Return JSON with the current rows.', draft)).toBeUndefined();
    expect(browserJsonValueReview(ask, '{')).toBeUndefined();
    expect(JSON.parse(applyBrowserJsonValueReview(draft, { changes: [{ path: ['rows', 0, 'offers'], value: null }] })))
      .toEqual({ rows: [{ status: 'blocked', offers: null }, ...rows.slice(1)] });
  });

  it('keeps the original if any change would touch a fact or target an unknown field', () => {
    const first = { path: ['rows', 0, 'offers'], value: null };
    for (const change of [
      { path: ['rows', 1, 'offers'], value: [] },
      { path: ['rows', 1, 'offers', 0, 'price'], value: null },
      { path: ['rows', 0, 'other'], value: [] },
      { path: ['rows', 'constructor', 'prototype', 'offers'], value: null },
      { path: first.path, value: [] },
    ]) expect(applyBrowserJsonValueReview(draft, { changes: [first, change] })).toBe(draft);
  });
});

describe('named empty arrays in browser JSON', () => {
  const draft = '{"warnings":["unneeded"],"audit notes":null,"large":9007199254740993,"nested":{"warnings":["keep"]}}';

  it('renders explicit top-level array literals without changing other facts', () => {
    const request = 'Inspect the records. Use an empty warnings array. Return a JSON object. Set "audit notes" to [].';
    expect(reconcileBrowserNamedEmptyArrays(request, draft))
      .toBe('{"warnings":[],"audit notes":[],"large":9007199254740993,"nested":{"warnings":["keep"]}}');
    expect(reconcileBrowserNamedEmptyArrays(request, '{"warnings":[],"large":9007199254740993}'))
      .toBe('{"warnings":[],"large":9007199254740993}');
  });

  it('keeps facts when the request is conditional, quoted, conflicting, or asks for another format', () => {
    for (const request of [
      'Return JSON. Use an empty warnings array if no issues are found.',
      'Return JSON. If no issues are found, use an empty warnings array.',
      'Return JSON. Use an empty warnings array?',
      'Return JSON. Use an empty warnings array. Set warnings to null.',
      'Return JSON with the quote "Example. Use an empty warnings array. End quote."',
      'Return JSON.\n> Example.\n> Use an empty warnings array.',
      'Return JSON.\n~~~text\nExample.\nUse an empty warnings array.\n~~~',
      'Return CSV. Use an empty warnings array.',
    ]) expect(reconcileBrowserNamedEmptyArrays(request, draft)).toBe(draft);
    expect(reconcileBrowserNamedEmptyArrays('Return JSON. Use an empty warnings array.', '{"nested":{"warnings":["keep"]}}'))
      .toBe('{"nested":{"warnings":["keep"]}}');
  });
});

describe('absence-gated browser reports', () => {
  const request = 'Return a JSON object with decision (match, none, or unverified), local_alternative, '
    + 'remote_alternative, unseen_source, and account_number. Use null for alternative fields when you cannot prove absence. '
    + 'Use the unavailable reference for unseen_source, or null when all needed details were seen.';
  const draft = '{"decision":"none","local_alternative":{"id":"A2"},"remote_alternative":{"id":"B1"},'
    + '"unseen_source":"Source 2","account_number":9007199254740993}';
  const batch = (unavailable = true, sameTitle = false, latest = true): ChatPriorToolCall => {
    const tabs = [1, 2, 3].map(step => {
      const page = 'bridge:owner:' + String(step) + ':DOC';
      const url = 'https://directory.test/record/' + String(step);
      const html = unavailable && step === 2 ? '<p>Details temporarily unavailable.</p>'
        : '<table data-recued-table-layout="1"><thead><tr><th>Plan</th><th>Rate</th></tr></thead>'
          + '<tbody><tr><td>Standard</td><td>29</td></tr></tbody></table>';
      const read = { step, page, url, title: 'Source ' + String(sameTitle ? 2 : step), text: 'Observed plan',
        complete: true, data_source_complete: true, data_ref: 'data:12345678-1234-1234-1234-123456789ab' + String(step),
        read_state: { source: 'bridge_read', scope: { kind: 'page_text', form: 'text' },
          loading: false, complete: true, truncated: false, context: { latest_for_same_scope: latest } },
        extraction_targets: browserExtractionTargets(html, { url, whole: true, complete: true }) };
      return { page, url, reads: [read] };
    });
    return { tier: 2, status: 'ok', started_at: 1, completed_at: 2, tool_name: 'recued-core/act-on-web-page',
      args: { steps: tabs.map(({ url }) => ({ do: 'read', url, form: 'text' })) },
      result: { success: true, recipe_id: 'act-on-web-page', output: { render: [{ type: 'json', data: { tabs } }] } } };
  };
  const reconcile = (calls: ChatPriorToolCall[], answer: string, message = request) =>
    reconcileBrowserAbsenceReport(answer, browserJsonDelivery(calls, message)!);

  it('withholds conditional alternatives for a named missing detail corroborated by current reads', () => {
    expect(reconcile([batch()], draft)).toBe('{"decision":"unverified","local_alternative":null,"remote_alternative":null,'
      + '"unseen_source":"Source 2","account_number":9007199254740993}');
  });

  it('preserves matches and leaves unsupported or stale evidence outside the correction', () => {
    const complete = batch(false);
    for (const calls of [[complete], [batch(), complete], [batch(true, true)], [batch(true, false, false)]]) {
      expect(reconcile(calls, draft)).toBe(draft);
    }
    for (const answer of [draft.replace('"none"', '"match"'), draft.replace('"Source 2"', 'null'), draft.replace('Source 2', 'Source 1')]) {
      expect(reconcile([batch()], answer)).toBe(answer);
    }
    const incompleteRule = request.slice(0, request.indexOf(' Use null'));
    expect(reconcile([batch()], draft, incompleteRule)).toBe(draft);
    expect(reconcile([batch()], draft, request + ' Set local_alternative to "requested".')).toBe(draft);
  });
});

describe('binding JSON to collection receipts', () => {
  const ref = (suffix: number) => `data:12345678-1234-1234-1234-12345678123${suffix}`;
  const call = (steps: unknown[], reads: unknown[]): ChatPriorToolCall => ({
    tier: 2, status: 'ok', started_at: 1, completed_at: 2, tool_name: 'recued-core/act-on-web-page',
    args: { steps },
    result: { success: true, recipe_id: 'act-on-web-page', output: { render: [
      { type: 'json', data: { tabs: [{ reads }] } },
    ] } },
  });
  const capture = { do: 'collect', items: 'li', max_pages: 1, fields: { title: 'span' } };
  const compute = { do: 'data', pipeline: [{ transform: 'count' }] };
  const prefix = { data_ref: ref(1), complete: false, count: 2, coverage: { items_processed: 3 },
    stop_reason: 'items_not_found', continuation: { kind: 'after_recovery', historical: true } };
  const suffix = { data_ref: ref(2), complete: true, count: 4, coverage: { items_processed: 4 },
    terminal_view: { opening_text: ['Published records: 6', 'Edition: 0005', 'Visits: 50'], closing_text: ['Visits: 60'] } };
  const firstWindow = { kind: 'collection', complete: false, truncated: false, loading: false, url: 'https://test.invalid/2',
    coverage: { pages: [{ url: 'https://test.invalid/1', items: 3 }], items_processed: 3, pages_processed: 1, loading_pages: 0,
      pagination: { exhausted: false, stop_reason: 'items_not_found' } } };
  const finalWindow = { kind: 'collection', complete: true, truncated: false, loading: false, url: 'https://test.invalid/2',
    coverage: { pages: [{ url: 'https://test.invalid/2', items: 4 }], items_processed: 4, pages_processed: 1, loading_pages: 0,
      pagination: { exhausted: true, stop_reason: 'next_not_found' } } };
  const merged = { data_ref: ref(3), source_complete: false, sources: [finalWindow, firstWindow],
    collection_source_counts: { observed_rows: 7, rows_processed_by_window: [3, 4], terminal_window: true },
    value_omitted: true, scalar_preview: { digest: 'exact' } };
  const bind = (delivery: ReturnType<typeof browserJsonDelivery>, fields: Record<string, unknown>) =>
    serializeJsonResponse({ response: '', events: [], tool_calls: [], browser_data_fields: fields }, delivery);

  it('keeps processed counts, retained counts, terminal fields and named scalars distinct', () => {
    const delivery = browserJsonDelivery([call([capture], [{ step: 1, collection: prefix }]),
      call([capture, compute], [{ step: 1, collection: suffix }, { step: 2, data: merged }])]);
    expect(bind(delivery, {
      processed: { data_ref: ref(1), path: ['coverage', 'items_processed'] },
      retained: { data_ref: ref(1), path: ['count'] },
      continued: { data_ref: ref(1), path: ['has_continuation'] },
      total: { data_ref: ref(3), path: ['collection_source_counts', 'observed_rows'] },
      published: { data_ref: ref(2), path: ['terminal_fields', 'Published records', 'number'] },
      edition: { data_ref: ref(2), path: ['terminal_fields', 'Edition', 'text'] },
      digest: { data_ref: ref(3), path: ['scalar_preview', 'digest'] },
    })).toMatchObject({ response: JSON.stringify({ processed: 3, retained: 2, continued: true, total: 7, published: 6,
      edition: '0005', digest: 'exact' }) });
    for (const [index, path] of [[2, ['terminal_fields', 'Edition', 'number']], [2, ['terminal_fields', 'Visits', 'text']],
      [3, ['value']]] as const) {
      expect(bind(delivery, { unavailable: { data_ref: ref(index), path } })).toMatchObject({
        response: 'The selected browser result was unavailable for JSON delivery.',
      });
    }
  });

  it('binds visible rows from a fully linked retry, but withholds rows when a continuation leaves a gap', () => {
    const value = [{ id: 'A' }, { id: 'B' }];
    const computeWith = (sources: unknown) => browserJsonDelivery([call([compute], [
      { step: 1, data: { ...merged, value_omitted: false, value, sources } },
    ])]);
    expect(bind(computeWith([finalWindow, firstWindow]), { records: { data_ref: ref(3) } }))
      .toMatchObject({ response: JSON.stringify({ records: value }) });
    expect(bind(computeWith([firstWindow]), { records: { data_ref: ref(3) } })).toMatchObject({
      response: 'The selected browser result was unavailable for JSON delivery.',
    });
  });

  it('repairs only failing references from observed collection evidence', () => {
    const delivery = browserJsonDelivery([call([capture], [{ step: 1, collection: suffix }])])!;
    const authored = { response: { edition: '0005' }, events: [], tool_calls: [], browser_data_fields: {
      published: { data_ref: ref(2), path: ['terminal_fields', 'Published records', 'number'] },
      ended: { data_ref: ref(2), path: ['coverage', 'exhausted'] },
    } };
    const repair = browserJsonBindingRepair('Return JSON with edition, published and ended.', authored, delivery)!;
    expect(JSON.parse(repair.prompt)).toMatchObject({ unresolved_fields: { ended: authored.browser_data_fields.ended },
      collection_evidence: [{ data_ref: ref(2), complete: true, count: 4 }] });
    const changes = { ended: { data_ref: ref(2), path: ['complete'] } };
    for (const response of [{ changes }, changes]) {
      expect(JSON.parse(repair.apply(response))).toEqual({ edition: '0005', published: 6, ended: true });
    }
    const unavailable = 'The selected browser result was unavailable for JSON delivery.';
    expect(repair.apply({ changes: { ended: true, published: 8 } })).toBe(unavailable);
    expect(repair.apply({ changes: { ended: { data_ref: ref(4), path: ['complete'] } } })).toBe(unavailable);
  });

  it('reviews a stopped capture status and a direct retained-input count alongside a missing binding', () => {
    const stopped = call([capture], [{ step: 1, collection: prefix }]);
    const count = { data_ref: ref(3), source_complete: true, sources: [firstWindow], value: { count: 2 },
      collection_source_counts: { observed_rows: 3, rows_processed_by_window: [3], terminal_window: false },
      derived_from: [ref(1)], input_source: { data_ref: ref(1), kind: 'array' } };
    const counted = { do: 'data', source: ref(1), pipeline: [{ transform: 'count', id: 'count' }], return: ['count'] };
    const delivery = browserJsonDelivery([
      { ...stopped, result: { ...(stopped.result as Record<string, unknown>),
        browser_attention: { kind: 'partial_collection', data_ref: ref(1), status: 'partial' } } },
      call([capture], [{ step: 1, collection: suffix }]), call([counted], [{ step: 1, data: count }]),
    ])!;
    const authored = { response: { observed: { status: 'items_not_found', other: 2 }, unrelated_count: 2 }, events: [], tool_calls: [],
      browser_data_fields: {
        size: { data_ref: ref(3), path: ['value', 'count'] },
        ended: { data_ref: ref(2), path: ['coverage', 'exhausted'] },
      } };
    const ask = 'Return JSON with the capture status, rows seen including repeats, and whether the listing ended.';
    const repair = browserJsonBindingRepair(ask, authored, delivery)!;
    const base = serializeJsonResponse(authored, delivery) as { response: string };
    const review = browserJsonCollectionReview(ask, authored, base.response, delivery, repair)!;
    expect(JSON.parse(review.prompt)).toMatchObject({
      unresolved_fields: { ended: authored.browser_data_fields.ended },
      collection_answer_choices: [
        { index: 0, path: ['observed', 'status'], facts: { capture_status: 'partial', stop_reason: 'items_not_found' } },
        { index: 1, path: ['size'], facts: { processed_rows: 3, retained_rows: 2 } },
      ],
    });
    const changes = { ended: { data_ref: ref(2), path: ['complete'] } };
    const status = { index: 0, fact: 'capture_status' }, processed = { index: 1, fact: 'processed_rows' };
    expect(JSON.parse(review.apply({ ...changes, collection_facts: [status, processed] }))).toEqual({
      observed: { status: 'partial', other: 2 }, unrelated_count: 2, size: 3, ended: true,
    });
    const unchanged = { observed: { status: 'items_not_found', other: 2 }, unrelated_count: 2, size: 2, ended: true };
    const preserve = [{ index: 0, fact: 'stop_reason' }, { index: 1, fact: 'retained_rows' }];
    for (const selection of [[], preserve, [status, { index: 2, fact: 'processed_rows' }], [processed, processed],
      [{ index: 1, fact: 'unobserved_rows', value: 6 }]]) {
      expect(JSON.parse(review.apply({ changes, collection_facts: selection }))).toEqual(unchanged);
    }
  });

  it('leaves unrelated literals and a count computed from an alternate operand out of collection review', () => {
    const computation = { do: 'data', source: ref(1), pipeline: [{ transform: 'count', input: { data_ref: ref(2) } }] };
    const result = { data_ref: ref(3), source_complete: true, sources: [firstWindow], value: 2,
      collection_source_counts: { observed_rows: 3, rows_processed_by_window: [3], terminal_window: false },
      derived_from: [ref(1)], input_source: { data_ref: ref(1), kind: 'array' } };
    const delivery = browserJsonDelivery([call([capture], [{ step: 1, collection: prefix }]), call([computation], [{ step: 1, data: result }])])!;
    const authored = { response: { shown: 2 }, events: [], tool_calls: [],
      browser_data_fields: { rows: { data_ref: ref(3) } } };
    expect(browserJsonCollectionReview('Return JSON with shown and rows.', authored, '{"shown":2,"rows":2}', delivery)).toBeUndefined();
  });

  it('uses the surrounding row count to distinguish a literal page description from the capture status', () => {
    const stopped = call([capture], [{ step: 1, collection: prefix }]);
    const delivery = browserJsonDelivery([{ ...stopped, result: { ...(stopped.result as Record<string, unknown>),
      browser_attention: { kind: 'partial_collection', data_ref: ref(1), status: 'partial' } } }])!;
    const ask = 'Return JSON with the status and processed rows at the stop.';
    const response = '{"at_stop":{"status":"unavailable","observed_rows":3},"unrelated":{"status":"unavailable"}}';
    const review = browserJsonCollectionReview(ask, { response, tool_calls: [] }, response, delivery)!;
    expect(JSON.parse(review.prompt).collection_answer_choices).toEqual([
      { index: 0, path: ['at_stop', 'status'], data_ref: ref(1), facts: { capture_status: 'partial', draft_status: 'unavailable' } },
    ]);
    expect(JSON.parse(review.apply({ collection_facts: [{ index: 0, fact: 'capture_status' }] }))).toEqual({
      at_stop: { status: 'partial', observed_rows: 3 }, unrelated: { status: 'unavailable' },
    });
    expect(review.apply({ collection_facts: [{ index: 0, fact: 'draft_status' }] })).toEqual(response);
  });

  it('reviews numeric and printed representations of one observed label while preserving display-only text', () => {
    const delivery = browserJsonDelivery([call([capture], [{ step: 1, collection: suffix }])])!;
    const draft = { response: '', events: [], tool_calls: [], browser_data_fields: {
      published: { data_ref: ref(2), path: ['terminal_fields', 'Published records', 'text'] },
      edition: { data_ref: ref(2), path: ['terminal_fields', 'Edition', 'text'] },
    } };
    const response = (serializeJsonResponse(draft, delivery) as { response: string }).response;
    const ask = 'Return JSON with the published record count and the displayed edition text.';
    const review = browserJsonCollectionReview(ask, draft, response, delivery)!;
    expect(JSON.parse(review.prompt).collection_answer_choices).toEqual([
      { index: 0, path: ['published'], data_ref: ref(2), label: 'Published records',
        facts: { displayed_number: 6, displayed_text: '6' } },
    ]);
    expect(JSON.parse(review.apply({ collection_facts: [{ index: 0, fact: 'displayed_number' }] })))
      .toEqual({ published: 6, edition: '0005' });
    expect(review.apply({ collection_facts: [{ index: 0, fact: 'displayed_text' }] })).toEqual(response);
  });

  it('traces a count of concatenated capture windows without changing a later distinct count', () => {
    const flatten = { transform: 'flatten', array: [{ data_ref: ref(1) }, '$input'], depth: 1, id: 'joined' };
    const pipeline = [flatten, { transform: 'count', input: '$joined', id: 'retained' },
      { transform: 'unique', array: '$joined', id: 'unique' }, { transform: 'count', input: '$unique', id: 'distinct' }];
    const computed = { ...merged, source_complete: true, value_omitted: false,
      input_source: { data_ref: ref(2), kind: 'array' }, derived_from: [ref(2), ref(1)], value: { retained: 6, distinct: 6 } };
    const recipe = { do: 'data', source: ref(2), pipeline, return: ['retained', 'distinct'] };
    const delivery = browserJsonDelivery([call([capture], [{ step: 1, collection: prefix }]),
      call([capture], [{ step: 1, collection: suffix }]), call([recipe], [{ step: 1, data: computed }])])!;
    const draft = { response: '', tool_calls: [], browser_data_fields: {
      observed: { data_ref: ref(3), path: ['value', 'retained'] },
      unique: { data_ref: ref(3), path: ['value', 'distinct'] },
    } };
    const response = (serializeJsonResponse(draft, delivery) as { response: string }).response;
    const review = browserJsonCollectionReview('Return JSON with observed rows including repeats and the unique count.', draft, response, delivery)!;
    expect(JSON.parse(review.prompt).collection_answer_choices).toEqual([
      { index: 0, path: ['observed'], data_ref: ref(3), facts: { processed_rows: 7, retained_rows: 6 } },
    ]);
    expect(JSON.parse(review.apply({ collection_facts: [{ index: 0, fact: 'processed_rows' }] }))).toEqual({ observed: 7, unique: 6 });
  });
});

describe('literal JSON in the chat reply envelope', () => {
  it('recognizes an explicit output instruction and keeps prose requests distinct', () => {
    expect(requestsJsonResponse('Read the stock ledger. Return JSON with a rows array.')).toBe(true);
    expect(requestsJsonResponse('Answer in valid JSON.')).toBe(true);
    expect(requestsJsonResponse('Check the sources. Return one JSON object with a completeness flag.')).toBe(true);
    expect(requestsJsonResponse('Please reply with a single valid JSON array.')).toBe(true);
    expect(requestsJsonResponse('Explain what JSON means in one sentence.')).toBe(false);
    expect(requestsJsonResponse('Return a string saying where the JSON file is.')).toBe(false);
    expect(requestsJsonResponse('Provide a JSON file name.')).toBe(false);
  });

  it('serializes object and array answers into the existing string field', () => {
    for (const value of [{ rows: [{ bin: 'BIN-17', on_hand: 41 }] }, ['ready']]) {
      const body = { response: value, events: [], tool_calls: [] };
      const normalized = serializeJsonResponse(body);
      expect(normalized).toEqual({ ...body, response: JSON.stringify(value) });
      expect(validateAIOutput(normalized)).toEqual([]);
    }
  });

  it('preserves reply text and the validation of malformed or unfinished frames', () => {
    for (const body of [
      { response: 'Please wait.', events: [], tool_calls: [] },
      { response: 'null', events: [], tool_calls: [] },
      { response: { rows: [] }, events: [], tool_calls: [{ tool: 'something', args: {} }] },
      { response: false, events: [], tool_calls: [] },
    ]) expect(serializeJsonResponse(body)).toBe(body);
    expect(validateAIOutput(serializeJsonResponse({ response: [], events: null, tool_calls: [] })))
      .toEqual([expect.objectContaining({ kind: 'events_not_array' })]);
  });

  it('delivers the full returned value from a successful browser data step', () => {
    const ref = 'data:12345678-1234-1234-1234-123456781234';
    const value = { rows: [{ quote: '1\u202f930,50\u00a0€', empty: '', flags: [false, null, 0] }] };
    const receipt = { step: 1, data_ref: ref, source_complete: true, value };
    const call = (root: unknown): ChatPriorToolCall => ({
      tier: 2, status: 'ok', started_at: 1, completed_at: 2, tool_name: 'recued-core/act-on-web-page',
      args: { steps: [{ do: 'data', pipeline: [{ transform: 'count' }] }] },
      result: { success: true, recipe_id: 'act-on-web-page', output: { render: [{ type: 'json', data: root }] } },
    });
    const frame = { response: '', events: [], tool_calls: [], browser_data_ref: ref };
    for (const root of [{ data: [receipt] }, { tabs: [{ reads: [{ step: 1, data: receipt }] }] }]) {
      const normalized = serializeJsonResponse(frame, browserJsonDelivery([call(root)]));
      expect(normalized).toEqual({ response: JSON.stringify(value), events: [], tool_calls: [] });
      expect(validateAIOutput(normalized)).toEqual([]);
    }
    const offered = browserJsonDelivery([call({ data: [receipt] })]);
    for (const source of [
      { ...receipt, value_omitted: true },
      { ...receipt, source_complete: false },
      { ...receipt, step: 2 },
    ]) {
      const delivery = browserJsonDelivery([call({ data: [source] })]);
      expect(delivery?.values.has(ref)).not.toBe(true);
    }
    const foreign = { ...call({ data: [receipt] }), tool_name: 'other/act-on-web-page' };
    expect(browserJsonDelivery([foreign])).toBeUndefined();
    expect(serializeJsonResponse({ ...frame, browser_data_ref: 'unseen' }, offered)).toMatchObject({
      response: 'The selected browser result was unavailable for JSON delivery.',
    });
    const inProgress = { ...frame, tool_calls: [{ tool: 'check', args: {} }] };
    expect(serializeJsonResponse(inProgress, offered)).toBe(inProgress);
    expect(serializeJsonResponse(frame)).toBe(frame);
  });

  it('delivers a complete retained array inside the explicitly requested object field', () => {
    const ref = 'data:12345678-1234-1234-1234-123456781234';
    const rows = [{ region: 'Lake', code: '007' }, { region: 'Hill', code: '019' }];
    const retained = { step: 1, data_ref: ref, source_complete: true, value: rows };
    const call: ChatPriorToolCall = { tier: 2, status: 'ok', started_at: 1, completed_at: 2,
      tool_name: 'recued-core/act-on-web-page', args: { steps: [{ do: 'data', pipeline: [{
        transform: 'map', expression: { region: '{{item.region}}', code: '{{item.code}}' },
      }] }] },
      result: { success: true, recipe_id: 'act-on-web-page',
        output: { render: [{ type: 'json', data: { data: [retained] } }] } } };
    const draft = { response: '', events: [], tool_calls: [], browser_data_ref: ref };
    const request = 'Read the registry. Give one JSON object with a `centers` array. Preserve exact codes.';
    for (const directive of [request, 'Read the registry. Return a single JSON object with centers as its only field.']) {
      const offered = browserJsonDelivery([call], directive);
      expect(serializeJsonResponse(draft, offered)).toMatchObject({ response: JSON.stringify({ centers: rows }) });
    }
    for (const other of ['Return a JSON array.', 'Return a JSON array.\n> ' + request,
      request + ' Also include a count.', request.replace('centers', '__proto__')]) {
      expect(serializeJsonResponse(draft, browserJsonDelivery([call], other))).toMatchObject({ response: JSON.stringify(rows) });
    }
  });

  it('keeps validated browser reads when a model includes its unfinished JSON draft', () => {
    const readRef = 'data:12345678-1234-1234-1234-123456781244';
    const capture = { page: '7:INDEX', url: 'https://example.org/section', text: 'Index', data_ref: readRef,
      data_source_complete: true, read_state: { source: 'bridge_read', scope: { kind: 'page_text', form: 'text' },
        complete: true, truncated: false, loading: false } };
    const delivery = browserJsonDelivery([{ tier: 2, status: 'ok', started_at: 1, completed_at: 2,
      tool_name: 'recued-core/read-web-text', args: {}, result: { recipe_id: 'read-web-text', success: true,
        output: { render: [{ type: 'json', data: capture }] } } }])!;
    expect(delivery.sources.has(readRef)).toBe(true);
    const frame = { response: { rows: [{ value: 'Unverified' }] }, events: [], tool_calls: [{
      tool: 'recued-core/act-on-web-page',
      args: { page: '7:INDEX', steps: [{ do: 'read', url: 'https://example.org/report', form: 'text' }] },
    }] };
    const pending = serializeJsonResponse(frame, delivery);
    expect(pending).toEqual({ ...frame, response: '' });
    expect(validateAIOutput(pending)).toEqual([]);

    const screenshot = { ...frame, tool_calls: [{ tool: 'recued-core/save-web-screenshot',
      args: { page: 'p-1234567890ab', ref: 'e1', capture: 'element', filename: 'report.png' } }] };
    expect(serializeJsonResponse(screenshot, delivery)).toEqual({ ...screenshot, response: '' });
    expect(serializeJsonResponse(screenshot)).toBe(screenshot);
    const open = { ...screenshot, tool_calls: [{ ...screenshot.tool_calls[0]!,
      args: { ...screenshot.tool_calls[0]!.args, page: 'https://example.org/report' } }] };
    expect(serializeJsonResponse(open, delivery)).toBe(open);

    const write = { ...frame, tool_calls: [{ tool: 'recued-core/act-on-web-page',
      args: { page: '7:INDEX', steps: [{ do: 'click', ref: 'e1' }] } }] };
    expect(serializeJsonResponse(write, delivery)).toBe(write);
    const invalid = { ...frame, tool_calls: [{ tool: 'recued-core/act-on-web-page',
      args: { page: '7:INDEX', steps: [{ do: 'read', ref: 'unknown' }] } }] };
    expect(serializeJsonResponse(invalid, delivery)).toBe(invalid);
  });

  it('assembles exact text and projected records from visible browser results', () => {
    const readRef = 'data:12345678-1234-1234-1234-123456781235';
    const tableRef = 'data:12345678-1234-1234-1234-123456781236';
    const exact = '1\u202f930,50\u00a0€';
    const price = '1\u202f250,00\u00a0€';
    const selected = { 'Product name': 'Studio', Price: exact };
    const browserCall = (id: string, data: unknown, args: unknown): ChatPriorToolCall => ({
      tier: 2, status: 'ok', started_at: 1, completed_at: 2, tool_name: `recued-core/${id}`, args,
      result: { success: true, recipe_id: id, output: { render: [{ type: 'json', data }] } },
    });
    const reading = browserCall('inspect-web-page', { data_ref: readRef, data_source_complete: true,
      read_state: { complete: true, loading: false, scope: { kind: 'page', form: 'outline' } },
      outline: `Base price\n${price}\nEUR\nSupport [selector: "#policy"]\nDisplayed [selector: "#lookalike"]\n(End of the page.)`,
      outline_plain_lines: { 3: 'Support' },
      field_evidence: {
        scope: 'page', complete: true, note: '', items: [{ tag: 'output', fields: { text: { value: price, source: 'textContent' } } }],
      } }, {});
    const comparison = (verified: boolean) => browserCall('act-on-web-page', { tabs: [{ reads: [{ step: 1, comparison: {
      data_ref: tableRef, source_complete: true, value: [selected], selection: { verified, record: selected },
    } }] }] }, { steps: [{ do: 'table', selector: '#table', choices: [{ ref: 'e1' }], choose: { column: 'Price', order: 'max' } }] });
    const delivery = browserJsonDelivery([reading, comparison(true)]);
    const bindings = {
      base_price: { data_ref: readRef, path: ['observed', 0] },
      currency: { data_ref: readRef, path: ['lines', 2] },
      support: { data_ref: readRef, path: ['lines', 3] },
      authored_example: { data_ref: readRef, path: ['lines', 4] },
      rows: { data_ref: tableRef, fields: { name: 'Product name', total: 'Price' } },
      maximum: { data_ref: tableRef, path: ['selected'], fields: { total: 'Price' } },
    };
    const frame = { response: { note: 'Shown on page' }, events: [], tool_calls: [], browser_data_fields: bindings };
    expect(serializeJsonResponse(frame, delivery)).toEqual({ events: [], tool_calls: [], response: JSON.stringify({
      note: 'Shown on page', base_price: price, currency: 'EUR', support: 'Support', authored_example: 'Displayed [selector: "#lookalike"]',
      rows: [{ name: 'Studio', total: exact }], maximum: { total: exact },
    }) });
    expect(serializeJsonResponse({ ...frame, response: '' }, delivery)).toEqual({ events: [], tool_calls: [], response: JSON.stringify({
      base_price: price, currency: 'EUR', support: 'Support', authored_example: 'Displayed [selector: "#lookalike"]',
      rows: [{ name: 'Studio', total: exact }], maximum: { total: exact },
    }) });
    for (const replace of [
      { ...bindings.maximum, path: ['constructor'] }, { ...bindings.maximum, fields: { total: 'Nonexistent' } },
      { ...bindings.maximum, data_ref: 'data:12345678-1234-1234-1234-123456781237' },
    ]) {
      expect(serializeJsonResponse({ ...frame, browser_data_fields: { ...bindings, maximum: replace } }, delivery))
        .toMatchObject({ response: 'The selected browser result was unavailable for JSON delivery.' });
    }
    expect(serializeJsonResponse(frame, browserJsonDelivery([reading, comparison(false)]))).toMatchObject({
      response: 'The selected browser result was unavailable for JSON delivery.',
    });
  });

  it('mixes a returned tab location with literal JSON fields', () => {
    const ref = 'data:12345678-1234-1234-1234-123456781238';
    const url = 'https://example.test/results';
    const view = { step: 1, outline: 'Query: sample\nThe service is unavailable.\n(End of the page.)',
      data_ref: ref, data_source_complete: true,
      read_state: { complete: true, loading: false, scope: { kind: 'page', form: 'outline' } } };
    const call: ChatPriorToolCall = {
      tool_name: 'recued-core/act-on-web-page', tier: 2, status: 'ok', started_at: 1, completed_at: 2,
      args: { steps: [{ do: 'read', form: 'outline' }] },
      result: { success: true, recipe_id: 'act-on-web-page', output: { render: [{ type: 'json',
        data: { tabs: [{ url, title: 'Search', identifier: 'internal', reads: [view] }] } }] } },
    };
    const literal = [{ label: 'Unavailable', values: null }, { label: 'Empty', values: [] }];
    const urlBinding = { data_ref: ref, path: ['tabs', 0, 'url'] };
    const frame = { response: '', events: [], tool_calls: [], browser_data_fields: { results_url: urlBinding, searches: literal } };
    const delivery = browserJsonDelivery([call]);
    expect(serializeJsonResponse(frame, delivery)).toEqual({
      response: JSON.stringify({ results_url: url, searches: literal }), events: [], tool_calls: [],
    });
    expect(serializeJsonResponse({ ...frame, browser_data_fields: { ...frame.browser_data_fields, searches: { value: literal } } }, delivery))
      .toEqual({ response: JSON.stringify({ results_url: url, searches: literal }), events: [], tool_calls: [] });
    expect(serializeJsonResponse({ ...frame, browser_data_fields: { results_url: { ...urlBinding, path: ['tabs', 0, 'identifier'] } } }, delivery))
      .toMatchObject({ response: 'The selected browser result was unavailable for JSON delivery.' });
    expect(serializeJsonResponse(frame, browserJsonDelivery([{ ...call, status: 'error' }]))).toMatchObject({
      response: 'The selected browser result was unavailable for JSON delivery.',
    });
  });

  it('binds standalone and action reads to their own tabs in the JSON reply', () => {
    const refs = ['1', '2', '3', '4'].map(end => 'data:12345678-1234-1234-1234-123456789ab' + end);
    const a = { page: '7:ALPHA', url: 'https://example.test/alpha', title: 'Alpha' };
    const b = { page: '8:BETA', url: 'https://example.test/beta', title: 'Beta' };
    const reached = { page: '8:DETAILS', url: 'https://example.test/details', title: 'Details' };
    const act = (steps: unknown[], data: object): ChatPriorToolCall => ({
      tool_name: 'recued-core/act-on-web-page', tier: 2, status: 'ok', started_at: 1, completed_at: 2,
      args: { steps, page: a.page },
      result: { success: true, recipe_id: 'act-on-web-page', output: { render: [{ type: 'json', data }] } },
    });
    const capture = (step: number, data_ref: string, kind: 'element' | 'page', form: 'text' | 'outline') => ({
      step, data_ref, data_source_complete: true,
      read_state: { source: 'bridge_read', complete: true, loading: false, truncated: false, scope: { kind, form } },
    });
    const initial = act([{ do: 'read' }], { ...b, tabs: [{ ...a, reads: [
      { ...capture(1, refs[0]!, 'page', 'outline'), outline: 'Search results' },
    ] }] });
    const steps = [{ do: 'click', ref: 'e1', page: a.page, then_read_controlled: true, then_read_form: 'text' },
      { do: 'click', ref: 'e1', page: b.page, then_read: '#rule', then_read_form: 'text' }];
    const alpha = { ...capture(1, refs[1]!, 'element', 'text'), then_read_controlled: true, text: 'Rule: Adults only' };
    const beta = { ...capture(2, refs[2]!, 'element', 'text'), then_read: '#rule', text: 'Rule: Guests welcome' };
    const policyBatch = (right = beta) => act(steps, { ...b, tabs: [
      { ...a, reads: [alpha] }, { ...b, reads: [right] },
    ] });
    const final = act([{ do: 'click', ref: 'e2', page: b.page }, { do: 'read' }],
      { ...reached, tabs: [{ ...reached, reads: [
        { ...capture(2, refs[3]!, 'page', 'outline'), outline: '[document design mode off]\n# Details\nSelected: Beta' },
      ] }] });
    const bind = (data_ref: string, ...path: (string | number)[]) => ({ data_ref, path });
    const frame = { response: '', tool_calls: [], browser_data_fields: {
      opening: bind(refs[0]!, 'title'),
      rules: refs.slice(1, 3).map(ref => ({ title: bind(ref, 'title'), rule: bind(ref, 'text') })),
      selection: bind(refs[3]!, 'lines', 2),
    } };
    const delivery = browserJsonDelivery([initial, policyBatch(), final]);
    expect(serializeJsonResponse(frame, delivery)).toMatchObject({ response: JSON.stringify({
      opening: 'Alpha', rules: [{ title: 'Alpha', rule: alpha.text }, { title: 'Beta', rule: beta.text }],
      selection: 'Selected: Beta',
    }) });
    const mixed = act([steps[0], { do: 'click', ref: 'e2', page: a.page }, { do: 'read' }],
      { ...reached, tabs: [{ ...reached, reads: [
        { ...alpha, ...a },
        { ...capture(3, refs[3]!, 'page', 'outline'), outline: '# Details' },
      ] }] });
    expect(serializeJsonResponse({ response: '', tool_calls: [], browser_data_fields: {
      origin: bind(refs[1]!, 'title'), active: bind(refs[3]!, 'title'),
    } }, browserJsonDelivery([mixed]))).toMatchObject({ response: '{"origin":"Alpha","active":"Details"}' });
    for (const invalid of [{ ...beta, then_read: '#elsewhere' }, { ...beta, data_source_complete: false }]) {
      expect(serializeJsonResponse(frame, browserJsonDelivery([initial, policyBatch(invalid), final]))).toMatchObject({
        response: 'The selected browser result was unavailable for JSON delivery.',
      });
    }
  });

  it('filters only explicit page-specific label lists with complete, corroborating element kinds', () => {
    const url = 'https://example.test/library';
    const other = 'https://example.test/announcements';
    const targets = { source: 'captured_dom', scope: 'page', source_complete: true, items_complete: true,
      captured_editable_fields: 1, captured_clickable_controls: 1, items: [
        { ref: 'e2', tag: 'input', label: 'Card number', actions: ['type'], type: 'text' },
        { ref: 'e3', tag: 'button', disabled: true, label: 'Reserve', actions: [] },
        { ref: 'e1', tag: 'a', label: 'Library hours', actions: ['click'] },
      ] };
    const view = { outline: 'Library', data_ref: 'data:12345678-1234-1234-1234-123456781239', data_source_complete: true,
      read_state: { source: 'bridge_read', complete: true, loading: false, scope: { kind: 'page', form: 'outline' } },
      interaction_targets: targets };
    const read = (data: unknown): ChatPriorToolCall => ({
      tool_name: 'recued-core/inspect-web-page', tier: 2, status: 'ok', started_at: 1, completed_at: 2,
      args: { form: 'outline' },
      result: { success: true, recipe_id: 'inspect-web-page', output: { render: [{ type: 'json', data }] } },
    });
    const batch: ChatPriorToolCall = {
      tool_name: 'recued-core/act-on-web-page', tier: 2, status: 'ok', started_at: 1, completed_at: 2,
      args: { steps: [{ do: 'read', form: 'outline' }] },
      result: { success: true, recipe_id: 'act-on-web-page', output: { render: [{ type: 'json',
        data: { url: other, tabs: [{ page: '1:a', url, reads: [{ ...view, step: 1 }] }] } }] } },
    };
    const ask = 'For each page, report the heading and the visible link and button labels in document order. Return only JSON.';
    const withFields = { url, heading: 'Library', labels: ['Library hours', 'Card number', 'Reserve'] };
    const elsewhere = { ...withFields, url: other };
    const draft = JSON.stringify({ pages: [withFields, elsewhere] });
    const expected = { pages: [{ ...withFields, labels: ['Library hours', 'Reserve'] }, elsewhere] };
    for (const call of [read({ ...view, url, page: '1:a' }), batch]) {
      const delivery = browserJsonDelivery([call])!;
      expect(JSON.parse(reconcileBrowserLabelLists(ask, draft, delivery))).toEqual(expected);
      const ambiguous = JSON.stringify({ ...withFields, captions: ['Library hours', 'Reserve'] });
      const invented = JSON.stringify({ ...withFields, labels: ['Library hours', 'Anywhere', 'Reserve'] });
      for (const value of [ambiguous, invented]) expect(reconcileBrowserLabelLists(ask, value, delivery)).toBe(value);
      expect(reconcileBrowserLabelLists('Report visible input labels in document order. Return only JSON.', draft, delivery)).toBe(draft);
    }
    const partial = read({ ...view, url, page: '1:a', interaction_targets: { ...targets, items_complete: false } });
    expect(reconcileBrowserLabelLists(ask, draft, browserJsonDelivery([partial])!)).toBe(draft);
    const historical = read({ ...view, url, page: '1:a', read_state: { ...view.read_state,
      context: { current_for_controls: false } } });
    expect(reconcileBrowserLabelLists(ask, draft, browserJsonDelivery([historical])!)).toBe(draft);
    const anotherLabel = read({ ...view, url, page: '2:b', interaction_targets: { ...targets,
      items: targets.items.map(item => item.tag === 'input' ? { ...item, label: 'Membership ID' } : item) } });
    expect(reconcileBrowserLabelLists(ask, draft, browserJsonDelivery([batch, anotherLabel])!)).toBe(draft);
  });

  it('binds ordered native form records to the observed state and preserves incomplete previews', () => {
    const first = 'data:12345678-1234-1234-1234-123456781241';
    const second = 'data:12345678-1234-1234-1234-123456781242';
    const formRead = (ref: string, disabled: boolean) => ({
      step: 1, data_format: 'form_data', complete: false, data_ref: ref,
      form_controls: { complete: true, items: [{ name: 'ref_code', type: 'text', disabled }] },
      entries: disabled ? [] : [{ name: 'ref_code', value: '' }],
    });
    const batch = (form: ReturnType<typeof formRead>): ChatPriorToolCall => ({
      tool_name: 'recued-core/act-on-web-page', tier: 2, status: 'ok', started_at: 1, completed_at: 2,
      args: { page: '1:a', steps: [{ do: 'read', selector: '#form', data_format: 'form_data' }] },
      result: { success: true, recipe_id: 'act-on-web-page', output: { render: [{ type: 'json',
        data: { tabs: [{ page: '1:a', reads: [form] }] } }] } },
    });
    const calls = [batch(formRead(first, true)), batch(formRead(second, false))];
    const answer = { response: { verified: false }, tool_calls: [], events: [], browser_data_fields: {
      stages: { form_records: [{ data_ref: first, values: { stage: 'Before' } }, { data_ref: second, values: { stage: 'After' } }],
        fields: { names: 'visible_names', disabled: 'disabled_names', entries: 'visible_entries', full: 'preview_complete' } },
    } };
    expect(serializeJsonResponse(answer, browserJsonDelivery(calls))).toMatchObject({
      response: JSON.stringify({ verified: false, stages: [
        { names: ['ref_code'], disabled: ['ref_code'], entries: [], full: false, stage: 'Before' },
        { names: ['ref_code'], disabled: [], entries: [{ name: 'ref_code', value: '' }], full: false, stage: 'After' },
      ] }),
    });
    const conflicting = [...calls, batch(formRead(first, false))];
    expect(serializeJsonResponse(answer, browserJsonDelivery(conflicting))).toMatchObject({
      response: 'The selected browser result was unavailable for JSON delivery.',
    });
  });

  it('uses exact preview entries to reconcile visible native field names without changing the observed state', () => {
    const source = 'data:12345678-1234-1234-1234-123456781243';
    const entries = [{ name: 'account_mode', value: 'draft' }];
    const native = [{ name: 'account_mode', type: 'select-one', disabled: false },
      { name: 'billing_code', type: 'text', disabled: true }];
    const call = (ref: string, items = native): ChatPriorToolCall => ({
      tool_name: 'recued-core/act-on-web-page', tier: 2, status: 'ok', started_at: 1, completed_at: 2,
      args: { page: '1:a', steps: [{ do: 'read', selector: '#config', data_format: 'form_data' }] },
      result: { success: true, recipe_id: 'act-on-web-page', output: { render: [{ type: 'json',
        data: { tabs: [{ page: '1:a', reads: [{ step: 1, data_format: 'form_data', data_ref: ref,
          entries, complete: false, form_controls: { items, complete: true } }] }] } }] } },
    });
    const request = 'Report the visible field names and disabled field names of the native form. Return only JSON.';
    const row = { stage: 'Draft', visible: ['Account mode', 'Billing code'], disabled: ['Billing code'], visible_entries: entries };
    const draft = JSON.stringify({ records: [row] });
    const delivery = browserJsonDelivery([call(source)])!;
    expect(JSON.parse(reconcileBrowserFormInventories(request, draft, delivery))).toEqual({
      records: [{ ...row, visible: ['account_mode', 'billing_code'], disabled: ['billing_code'] }],
    });
    expect(reconcileBrowserFormInventories('Report the visible field labels of the form. Return only JSON.', draft, delivery)).toBe(draft);
    const partial = JSON.stringify({ ...row, visible: ['Billing code'] });
    const unknownState = JSON.stringify({ ...row, visible_entries: [{ name: 'account_mode', value: 'sent' }] });
    for (const value of [partial, unknownState]) expect(reconcileBrowserFormInventories(request, value, delivery)).toBe(value);
    const nativeRow = { ...row, visible: ['account_mode', 'billing_code'], disabled: ['billing_code'] };
    const visibleEntries = request.replace('Return only JSON.', 'Include the visible entries in the preview. Return only JSON.');
    const stale = JSON.stringify({ ...nativeRow, visible_entries: [...entries, { name: 'billing_code', value: 'NEXT' }] });
    expect(JSON.parse(reconcileBrowserFormInventories(visibleEntries, stale, delivery))).toEqual(nativeRow);
    const mislabeled = JSON.stringify({ ...row, visible_entries: [...entries, { name: 'billing_code', value: 'NEXT' }] });
    expect(JSON.parse(reconcileBrowserFormInventories(visibleEntries, mislabeled, delivery))).toEqual(nativeRow);
    const unobserved = JSON.stringify({ ...nativeRow, visible_entries: [...entries, { name: 'other', value: 'NEXT' }] });
    expect(reconcileBrowserFormInventories(visibleEntries, unobserved, delivery)).toBe(unobserved);
    const conflicted = browserJsonDelivery([call(source), call('data:12345678-1234-1234-1234-123456781244',
      [{ name: 'account_mode', type: 'select-one', disabled: false }, { name: 'other_code', type: 'text', disabled: true }])])!;
    expect(reconcileBrowserFormInventories(request, draft, conflicted)).toBe(draft);
  });
});
