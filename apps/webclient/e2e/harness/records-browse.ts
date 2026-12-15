/** Browser fixture for server-side filtering and pages. The real Records store
 * and saved-view persistence are covered by the server integration tests. */
import type {
  RecordsChange, RecordsChangeFeed, RecordsChangeQuery,
  RecordsFriendlyRecord, RecordsGroupCounts, RecordsGroupKey, RecordsOwnerGetRequest, RecordsOwnerGetResponse,
  RecordsOwnerSearchRequest, RecordsOwnerSearchResult,
} from '@recued/contracts';
import { readReviewedEventIds, readSavedViewFixtures } from './saved-data-views.js';

export const recordsBrowseChangesReply = (request: RecordsChangeQuery): RecordsChangeFeed => {
  const view = readSavedViewFixtures().find(entry => entry.id === request.review_view_id);
  const reviewed = new Set(view ? readReviewedEventIds(view.id) : []);
  const withRuns = new URLSearchParams(location.search).has('records_triggered_runs');
  const changes: RecordsChange[] = [10, 11, 12].map(index => ({
    event_id: `event-${index}`, type: 'record.updated', owner: request.owner, entity: 'job', id: `job-0${index}`,
    revision: 2, changed_fields: ['status'], activation_generation: 1, subscriber_digest: 'fixture',
    cause: 'recipe', created_at: 1_800_000_000_000 + index,
    ...(withRuns && index === 10 ? { triggered_runs: [
      { recipe_id: 'calendar/schedule-review', status: 'delivered', last_attempt: { outcome: 'succeeded', run_id: 'run-verify' } },
      { recipe_id: 'notify-job-owner', status: 'delivered', last_attempt: { outcome: 'skipped' } },
    ] } : {}),
  }));
  const pending = changes.filter(change => !reviewed.has(change.event_id));
  const last = pending.at(-1);
  return {
    changes: pending, has_more: false,
    next: last && { at: last.created_at, event_id: last.event_id },
    ...(view ? { review_view: { id: view.id, revision: view.revision } } : {}),
  };
};

const recordsBrowseRows = (request: Pick<RecordsOwnerGetRequest, 'owner' | 'entity'>): RecordsFriendlyRecord[] =>
  Array.from({ length: 240 }, (_, index) => ({
    id: `${request.entity}-${String(index).padStart(3, '0')}`,
    title: `${index % 2 === 0 ? 'Open' : 'Closed'} ${index}`,
    amount: `${index}.0000`,
    status: index % 2 === 0 ? 'open' : 'closed',
    total: `${index}.0000`,
    parent: request.entity === 'job' && index === 12 ? 'job/job-058' : null,
    customer: { email: `${request.owner.publisher}@example.test` },
    _record: { entity: request.entity, version: 3, revision: 1, created_at: index, updated_at: index },
  }));

export const recordsBrowseGetReply = (request: RecordsOwnerGetRequest): RecordsOwnerGetResponse => ({
  record: recordsBrowseRows(request).find(row => row.id === request.id) ?? null,
  diagnostics: null,
});

export const recordsBrowseReply = (request: RecordsOwnerSearchRequest): RecordsOwnerSearchResult => {
  const key = 'recued-test-records-searches';
  const requests = JSON.parse(sessionStorage.getItem(key) ?? '[]');
  requests.push(request);
  sessionStorage.setItem(key, JSON.stringify(requests));
  const rows = recordsBrowseRows(request);
  const get = (row: RecordsFriendlyRecord, key: string): unknown => key.split('.').reduce<unknown>((value, part) =>
    value && typeof value === 'object' ? (value as Record<string, unknown>)[part] : undefined, row);
  let matching = rows.filter(row => Object.entries(request.filters ?? {}).every(([field, raw]) => {
    const { op, value } = raw as { op: string; value: unknown };
    const actual = get(row, field);
    if (op !== 'is_null' && (actual === null || actual === undefined)) return false;
    switch (op) {
      case 'prefix': return String(actual).startsWith(String(value));
      case 'eq': return actual === value;
      case 'ne': return actual !== value;
      case 'gte': return Number(actual) >= Number(value);
      case 'gt': return Number(actual) > Number(value);
      case 'lte': return Number(actual) <= Number(value);
      case 'lt': return Number(actual) < Number(value);
      case 'is_null': return (actual === null || actual === undefined) === value;
      case 'in': return Array.isArray(value) && value.includes(actual);
      default: throw new Error(`Unsupported fixture predicate ${op}`);
    }
  }));
  let groupCounts: RecordsGroupCounts | undefined;
  if (request.group_by !== undefined) {
    const groupBy = request.group_by;
    const keyOf = (row: RecordsFriendlyRecord): RecordsGroupKey => {
      const value = get(row, groupBy);
      return typeof value === 'boolean' || typeof value === 'string' && value !== '' ? value : null;
    };
    const counts = new Map<RecordsGroupKey, number>();
    for (const row of matching) {
      const key = keyOf(row);
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    groupCounts = { group_by: groupBy, groups: [...counts].map(([key, count]) => ({ key, count })), complete: true };
    if (request.group_key !== undefined) matching = matching.filter(row => keyOf(row) === request.group_key);
  }
  const sort = request.sort ?? 'id';
  const field = sort.startsWith('-') ? sort.slice(1) : sort;
  matching = matching.sort((left, right) => (sort.startsWith('-') ? -1 : 1) * (field === 'id'
    ? left.id.localeCompare(right.id) : Number(get(left, field)) - Number(get(right, field))));
  const queryKey = JSON.stringify([request.owner, request.entity, request.filters ?? {}, sort,
    request.group_key === undefined ? [] : [request.group_by, request.group_key]]);
  const handles: Record<string, { queryKey: string; offset: number }> = JSON.parse(sessionStorage.getItem('recued-test-records-cursors') ?? '{}');
  const handle = request.cursor ? handles[request.cursor] : undefined;
  if (request.cursor && (!handle || handle.queryKey !== queryKey)) throw new Error('Records cursor belongs to another query');
  const offset = handle?.offset ?? 0;
  const limit = request.limit ?? 50;
  const cursor = (offset: number): string => {
    const id = `page-${crypto.randomUUID()}`;
    handles[id] = { queryKey, offset };
    return id;
  };
  const response = { records: matching.slice(offset, offset + limit),
    ...(groupCounts ? { group_counts: groupCounts } : {}),
    ...(offset + limit < matching.length ? { next_cursor: cursor(offset + limit) } : {}),
    ...(offset > 0 ? { prev_cursor: cursor(Math.max(0, offset - limit)) } : {}),
  };
  sessionStorage.setItem('recued-test-records-cursors', JSON.stringify(handles));
  return response;
};
