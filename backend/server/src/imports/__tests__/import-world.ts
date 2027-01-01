/** A server's imports over a made-up pack in the real records store, with a vendor and a clock a test turns. */
import Database from 'better-sqlite3';
import { RpcError, type ExecutionSource, type ImportView, type RecipeDefinition, type RecordsExecutionBinding } from '@recued/contracts';

import type { ApprovalResumeAuthorityDenyReason } from '../../approval-resume-authority.js';
import { listPositions } from '../../list-positions.js';
import { createRecordsStore, type RecordsStore } from '../../records/store.js';
import type { ExecuteRequest, ExecuteResponse, InternalExecuteOverrides } from '../../types.js';
import type { ImportSource } from '../import-part.js';
import { createImports, type ImportNews } from '../import-service.js';
import type { ImportRow } from '../import-store.js';

export const DESK = { publisher: 'd437', pack_slug: 'desk' } as const;
const STAMP = { storage_schema_hash: 'a'.repeat(64), declaration_hash: 'b'.repeat(64) };
const field = (key: string, slot: string, required = false) => ({ key, slot, kind: slot === 'pk' ? 'id' as const : slot.startsWith('n') ? 'number' as const : 'string' as const, required });
const SCHEMA = { decimal_scale: 4, entities: {
  person: { kind: 'person', fields: [field('id', 'pk', true), field('name', 's1', true), field('email', 's2'), field('age', 'n1')] },
  note: { kind: 'note', fields: [field('id', 'pk', true), field('text', 's1', true)] },
} } as never;
const bind = (action: string, entity: string, extra: object = {}): RecordsExecutionBinding => ({
  kind: 'core.records', action, entity, owner: DESK, pack_version: 1, ...STAMP, operation_digest: `${action}:${entity}`, ...extra,
}) as RecordsExecutionBinding;
export const BATCH = bind('batch', 'person', { allow: [
  { entity: 'person', action: 'create' }, { entity: 'person', action: 'update' }, { entity: 'note', action: 'create' }] });
const [CREATE, UPDATE, GET, DELETE] = ['create', 'update', 'get', 'delete'].map((action) => bind(action, 'person')) as [RecordsExecutionBinding, RecordsExecutionBinding, RecordsExecutionBinding, RecordsExecutionBinding];

export const OWNER: ImportSource = { execution_source: { channel: 'user', actor: 'user_self', user_id: 'local', client_token_id: 'browser' }, tool_names: ['recipe.run'] };
export const appNamed = (id: string): ImportSource => ({ execution_source: { channel: 'mcp', actor: 'contracted_user', mcp_token_id: id, contract_id: id } as unknown as ExecutionSource, tool_names: ['d437/people'] });
export const RECIPE = { recipe_id: 'people', version: 1, ttl: 0, metadata: { name: 'People from the shop', description: 'Reads them.', author: 'd437', supported_platforms: ['server'] },
  variables: {}, prefetch_steps: [], steps: [], output: { render: [], import: { rows: '{{step.people}}', next: '{{step.page.next_position}}', save: 'd437.desk.person.batch' } } } as unknown as RecipeDefinition;

/** The same people, handed in by an app, a part with each run. */
export const HANDED_IN = { ...RECIPE, output: { render: [], import: { rows: '{{config.rows}}', list: '{{config.list}}', last: '{{config.last}}', save: 'd437.desk.person.batch' } } } as unknown as RecipeDefinition;

export type Person = { id: string; values: Record<string, unknown>; entity?: string };
export const person = (n: number, over: Record<string, unknown> = {}): Person => ({ id: `shop-${n}`, entity: 'person', values: { name: `Person ${n}`, email: `p${n}@example.com`, ...over } });
/** What the vendor answers when it is asked from the `from`-th record on: a part, or why not. */
type Answer = { rows: unknown; next: string | null; total?: number; account?: string }
  | { code: string; message: string; details?: Record<string, unknown> } | { throws: Error } | { stopped_by_hand: true };

export const importWorld = (options: { people?: number; page?: number; recipe?: RecipeDefinition } = {}) => {
  const db = new Database(':memory:');
  db.pragma('foreign_keys = ON');
  const world = {
    now: Date.UTC(2026, 11, 29, 9), page: options.page ?? 10, people: Array.from({ length: options.people ?? 45 }, (_, i) => person(i + 1)),
    recipe: (options.recipe ?? RECIPE) as RecipeDefinition | null, connection: 'shop', account: 'account-1' as string | undefined, signedIn: 'a', given: undefined as number | undefined,
    denied: undefined as ApprovalResumeAuthorityDenyReason | undefined, customers: [] as string[],
    ready: true, installed: true, may: undefined as { said: string; for_now: boolean } | undefined,
  };
  const clock = (): number => world.now;
  const records: RecordsStore = createRecordsStore(db, { now: clock });
  records.installNamespace({ owner: DESK, version: 1, ...STAMP, artifact_digest: 'one', schema: SCHEMA, bindings: { create: CREATE, update: UPDATE, get: GET, delete: DELETE, batch: BATCH } });
  const places = listPositions(db, clock), of = { slug: 'shop', operation: 'people.list', connection_name: 'shop' };
  /** Every request the vendor got: when, and from which record on. */
  const asked: Array<{ at: number; from: number; connections?: Record<string, string>; config?: Record<string, unknown>; revisions?: Record<string, string> }> = [];
  let answer: ((from: number, usual: () => Answer) => Answer | Promise<Answer>) | undefined;
  const usual = (from: number) => (): Answer => ({ rows: world.people.slice(from, from + world.page), next: from + world.page < world.people.length ? String(from + world.page) : null,
    ...(world.given !== undefined ? { total: world.given } : {}), ...(world.account !== undefined ? { account: world.account } : {}) });
  const execute = async (request: ExecuteRequest, internal: InternalExecuteOverrides): Promise<ExecuteResponse> => {
    internal.beforeRunStart?.('run');
    const part = internal.import_part!;
    part.settled({ connections: [{ slot: 'shop', connection_name: request.connections?.shop ?? world.connection }], config: { shape: 'full', ...request.config } });
    if (request.connection_revisions && Object.values(request.connection_revisions).some((was) => was !== world.signedIn)) throw new RpcError('connection_changed', 'It changed.', 409);
    const failed = (error: object) => ({ success: false, errors: [error], steps: [], output: { render: [] } }) as unknown as ExecuteResponse;
    if (world.recipe?.output.import?.list !== undefined) {
      const { rows, list, last, total, account, fails } = request.config as Record<string, unknown>;
      if (fails !== undefined) return failed(fails as object);
      part.sink({ rows, list, last, total, account });
      return { success: true, errors: [], steps: [], output: { render: [] } } as unknown as ExecuteResponse;
    }
    let from = 0;
    try { if (part.position !== undefined) from = Number(places.open(part.position, of as never)); } catch (error) { return failed({ code: 'BAD_INPUT', message: (error as Error).message }); }
    asked.push({ at: world.now, from, ...(request.connections ? { connections: request.connections } : {}), config: request.config!, revisions: request.connection_revisions! });
    const got = answer === undefined ? usual(from)() : await answer(from, usual(from));
    if ('throws' in got) throw got.throws;
    if ('stopped_by_hand' in got) return { success: false, errors: [], steps: [], output: { render: [] }, run_terminated: { kind: 'user_cancel' } } as unknown as ExecuteResponse;
    if ('code' in got) return failed(got);
    part.sink({ ...got, next: typeof got.next === 'string' ? places.keep(got.next, of as never) : got.next });
    return { success: true, errors: [], steps: [], output: { render: [] } } as unknown as ExecuteResponse;
  };
  const news: ImportNews[] = [], recorded: Array<{ row: ImportRow; view: ImportView }> = [];
  let changed = 0, steps = Infinity;
  const build = () => createImports({
    db, execute, records, now: clock, recipes: { get: () => world.recipe },
    authority: { resolve: ({ execution_source }) => (world.denied === undefined ? { admitted: true, execution_source }
      : { admitted: false, reason: world.denied, detail: `inbound bearer 'key-1' says ${world.denied}` }) },
    isOwnApp: (source) => !world.customers.includes((source as { contract_id?: string }).contract_id ?? ''),
    appName: (source) => (source as { contract_id?: string }).contract_id ?? 'an AI app',
    canRun: () => world.ready && steps-- > 0,
    onlyReads: async (recipe) => recipe.steps.length === 0,
    targetOf: () => (world.installed ? { owner: DESK, name: 'Front desk', catalog: 'desk', operation: 'person.batch', binding: BATCH, kinds: ['person', 'note'], changes: new Set(['person']) } : { refused: 'The pack that saves these records is not installed.' }),
    refusalOf: () => world.may, accountOf: () => world.signedIn, connectionName: (name) => (name === 'shop' ? 'The Shop' : name),
    changed: () => { changed += 1; }, tell: (one) => { news.push(one); }, record: async (row, view) => { recorded.push({ row, view }); },
  });
  let imports = build();
  const self = {
    db, world, records, asked, news, recorded, places,
    get imports() { return imports; },
    changed: () => changed,
    answers(next: typeof answer): void { answer = next; },
    start: async (source = OWNER, request: object = {}): Promise<ImportView> => {
      const begun = await imports.start({ recipe_id: 'people', ...request }, source);
      if ('answer' in begun) throw new Error((begun.answer.errors[0] as { message: string }).message);
      return begun.import;
    },
    /** An app hands in one part of its list. */
    hand: (list: unknown, rows: unknown, last: unknown = false, source = appNamed('Front counter'), more: object = {}): Promise<ImportView> => self.start(source, { config: { rows, list, last, ...more } }),
    see: (import_id: string, source = OWNER): ImportView => imports.list({}, source).find((one) => one.import_id === import_id)!,
    act: (import_id: string, what: string, more: object = {}, source = OWNER): ImportView => imports.act({ import_id, do: what, ...more } as never, source),
    /** Let it work until there is nothing to do right now, or until it has asked so many times whether it may. */
    async work(most = Infinity): Promise<void> { steps = most; try { await imports.tick(); } finally { steps = Infinity; } },
    /** Turn the clock, and let it work. */
    async after(minutes: number): Promise<void> { world.now += minutes * 60_000; await self.work(); },
    /** The server ends without a word, and starts again on the same database. */
    restart(): void { imports = build(); },
    /** The yes through the pack's own operation. */
    yes: (seen: ImportView, source = appNamed('Front counter'), on_changed: 'keep' | 'take' = 'keep', binding = BATCH): ImportView =>
      imports.yes({ import_id: seen.import_id, review_id: seen.review!.review_id, on_changed }, binding, source.execution_source),
    save: (seen: ImportView, on_changed: 'keep' | 'take' = 'keep') => self.act(seen.import_id, 'save', { review_id: seen.review!.review_id, on_changed }),
    put: (id: string, values: Record<string, unknown>) => records.execute({ binding: CREATE, args: { id, values }, principal: 'user_self' }),
    edit: (id: string, set: Record<string, unknown>) => { const { version, revision } = (self.record(id) as { _record: { version: number; revision: number } })._record;
      records.execute({ binding: UPDATE, args: { id, expected_version: version, expected_revision: revision, set }, principal: 'user_self' }); },
    remove: (id: string) => { const { version, revision } = (self.record(id) as { _record: { version: number; revision: number } })._record;
      records.execute({ binding: DELETE, args: { id, expected_version: version, expected_revision: revision }, principal: 'user_self' }); },
    record: (id: string): Record<string, unknown> | null => { try { return (records.execute({ binding: GET, args: { id }, principal: 'user_self' }) as { record?: Record<string, unknown> }).record ?? null; } catch { return null; } },
    count: (sql: string): number => (db.prepare(`SELECT count(*) AS n FROM ${sql}`).get() as { n: number }).n,
    close: () => db.close(),
  };
  return self;
};
export type ImportWorld = ReturnType<typeof importWorld>;
