/** A step that gives a work record something it cannot use hears that, never "check your connection" (2026-12-25).
 *
 *  Of 99 wrong inputs played through real runs on a real server, 16 came back as `NETWORK_ERROR`: a promise that came from
 *  "a phone call", a due date of "tomorrow", a task that is not there. The step runner reads an error's `code`, and the work
 *  records' errors had none, or one that no table named. An automation tries a network error again until its breaker opens.
 *
 *  The first half plays refusals through the real kernel adapter, dispatchers and store into the step runner. The second
 *  keeps every error class behind these operations named, so a new one cannot bring it back. */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  AssetValidationError, parseSituationQueryInput, RECUED_BUILTIN_SOURCE_ID, WORK_ENTITY_KINDS, WORK_RECORD_REFUSAL_RECIPE_CODES,
} from '@recued/contracts';
import { adapterErrorCode, executeRecipe, type ExecutionContext } from '@recued/engine';
import { createKernelAdapter } from '@recued/ingredients';

import { KERNEL_MANIFESTS } from '../kernel-manifests.js';
import { SituationAccessError } from '../situations/access.js';
import { SituationScanBoundError } from '../situations/query.js';
import { createWorkEntityStore, ensureWorkEntitySchema } from '../storage/work-entity-store.js';
import { createWorkEntityDispatchers, WorkEntityVendorWriteError } from '../work-entity-ingredients.js';
import { createWorkEntityResolver, WorkEntityResolverError } from '../work-entity-resolver.js';

const GONE = '00000000-0000-4000-8000-000000000000';
const promise = (more: Record<string, unknown>) => ({ direction: 'outbound', derivation: 'user_declared', statement: 'Send the photos', ...more });

describe('what a step hears when a work record refuses', () => {
  let db: Database.Database;
  let step: (slug: string, input: Record<string, unknown>) => Promise<{ code: string; message: string } | null>;

  beforeEach(() => {
    db = new Database(':memory:');
    ensureWorkEntitySchema(db);
    const store = createWorkEntityStore(db);
    let clock = Date.parse('2026-12-25T12:00:00.000Z');
    for (const kind of WORK_ENTITY_KINDS) {
      store.registerSource({
        id: RECUED_BUILTIN_SOURCE_ID(kind), top_tier_kind: kind, source_kind: 'builtin',
        source_label: `Recued built-in (${kind})`, write_capable: true, registered_at: clock++,
      });
    }
    const adapter = createKernelAdapter(createWorkEntityDispatchers({
      store, resolver: createWorkEntityResolver(store), now: () => clock++,
    }));
    const risk = new Map(KERNEL_MANIFESTS.map((manifest) => [manifest.slug, manifest.risk_tier]));
    step = async (slug, input) => {
      const { errors } = await executeRecipe({
        recipe: { recipe_id: 'own-notes', version: 1, ttl: 0, metadata: { name: 'Own notes', description: '', author: 'local', supported_platforms: [] },
          variables: {}, prefetch_steps: [], steps: [{ id: 'keep', ingredient: slug, input }], output: { sidebar: [] } },
        stores: { vault: {}, config: {}, context: {}, meta: {}, step: {} },
        ingredientExecutor: async (called: string, given: Record<string, unknown>) =>
          adapter({ slug: called, risk_tier: risk.get(called) ?? 'write', input: given, output: {} }),
      } as unknown as ExecutionContext);
      return errors[0] === undefined ? null : { code: errors[0].code, message: errors[0].message };
    };
  });
  afterEach(() => db.close());

  it.each([
    ['a word for where a promise came from that is no such word', 'commitment-create', promise({ derivation: 'phone_call' }), 'BAD_INPUT'],
    ['a direction there is not', 'commitment-create', promise({ direction: 'sideways' }), 'BAD_INPUT'],
    ['a promise due "next Friday"', 'commitment-create', promise({ promised_for_at: 'next Friday' }), 'BAD_INPUT'],
    ['a promise that is not there', 'commitment-fulfill', { id: GONE }, 'NOT_FOUND'],
    ['a task due "tomorrow"', 'task-create', { title: 'Call the roofer', due_at: 'tomorrow' }, 'BAD_INPUT'],
    ['a task kept in a place that is not there', 'task-create', { title: 'Call the roofer', source_id: 'src_none' }, 'BAD_INPUT'],
    ['a task that is not there', 'task-mark-done', { id: GONE }, 'NOT_FOUND'],
    ['a note that is not there', 'note-update', { id: GONE, body: 'x' }, 'NOT_FOUND'],
    ['a project that is not there', 'project-archive', { id: GONE }, 'NOT_FOUND'],
    ['a booking at "three"', 'booking-create', { title: 'Haircut', slot_start_at: 'at three' }, 'BAD_INPUT'],
    ['a booking that ends before it starts', 'booking-create', { title: 'Haircut', slot_start_at: '2026-12-28T15:00:00Z', slot_end_at: '2026-12-28T14:00:00Z' }, 'BAD_INPUT'],
    ['a booking with a start and no end', 'booking-create', { title: 'Haircut', slot_start_at: '2026-12-28T15:00:00Z' }, 'BAD_INPUT'],
  ] as const)('%s', async (_what, slug, input, code) => {
    expect((await step(slug, input))?.code).toBe(code);
  });

  it('the words one may use are in the refusal, for whoever cannot guess them', async () => {
    expect((await step('commitment-create', promise({ derivation: 'phone_call' })))?.message)
      .toBe("unknown derivation 'phone_call' (one of user_declared, mail_extracted, meeting_extracted, recipe_emitted, peer_received, evidence_captured, rule_emitted)");
    expect((await step('task-create', { title: 'x', due_at: 'tomorrow' }))?.message)
      .toBe("due_at 'tomorrow' is not a date: send a day (YYYY-MM-DD), epoch ms, or a time with its offset");
  });

  it('⛔ the same steps with a right input go through: the refusals above are about the input', async () => {
    expect(await step('commitment-create', promise({ promised_for_at: '2027-01-08' }))).toBeNull();
    expect(await step('task-create', { title: 'Call the roofer', due_at: '2027-01-08' })).toBeNull();
    expect(await step('booking-create', { title: 'Haircut', slot_start_at: '2026-12-28T14:00:00Z', slot_end_at: '2026-12-28T15:00:00Z' })).toBeNull();
  });
});

describe('a connected app’s half of a write keeps what the app said', () => {
  const failed = (...args: ConstructorParameters<typeof WorkEntityVendorWriteError>) => adapterErrorCode(new WorkEntityVendorWriteError(...args));
  it('⛔ a record that may have been made is unsure, never a network error to try again', () => {
    expect(failed('src', 'task', 'error', 'no answer', false, 'ACTION_DELIVERY_UNCERTAIN')).toBe('ACTION_DELIVERY_UNCERTAIN');
  });
  it('an ended sign-in and a full quota are told as such', () => {
    expect(failed('src', 'task', 'error', '401', false, 'OAUTH_EXPIRED')).toBe('OAUTH_EXPIRED');
    expect(failed('src', 'task', 'error', '429', false, 'API_RATE_LIMITED')).toBe('API_RATE_LIMITED');
  });
  it('without the app’s own word, which half refused', () => {
    expect(failed('src', 'task', 'config', 'no list chosen', false)).toBe('NOT_CONFIGURED');
    expect(failed('src', 'task', 'policy', 'denied', false)).toBe('NOT_AUTHORIZED');
    expect(failed('src', 'task', 'error', '500', true)).toBe('API_SERVER_ERROR');
  });
});

it('a question about the owner’s days that cannot be read is a wrong input too', () => {
  const thrown = (() => { try { parseSituationQueryInput({ time: 'yesterdayish' }); return null; } catch (error) { return error; } })();
  expect(adapterErrorCode(thrown)).toBe('BAD_INPUT');
  expect(adapterErrorCode(new SituationAccessError('This contract does not grant it'))).toBe('NOT_AUTHORIZED');
  expect(adapterErrorCode(new SituationScanBoundError('narrow the time'))).toBe('BAD_INPUT');
});

describe('⛔ every error class behind these operations has a code a step knows', () => {
  /** Handed over whole by the step runner, with the choice or the plan they carry. */
  const CARRIED = ['WorkEntityContainerPickRequiredError', 'WorkEntityCreatePlanRequiredError'];
  const FILES = ['../storage/work-entity-store.ts', '../work-entity-ingredients.ts', '../work-entity-resolver.ts', '../../../../packages/contracts/src/assets.ts'];
  const classes = FILES.flatMap((file) => {
    const text = readFileSync(resolve(import.meta.dirname, file), 'utf8');
    return [...text.matchAll(/class (\w+) extends (\w*Error) \{([\s\S]*?)\n\}/gu)].map(([, name, parent, body]) => ({ file, name: name!, parent: parent!, body: body! }));
  });

  it.each(classes.map((one) => [one.name, one] as const))('%s', (_name, { name, parent, body }) => {
    if (CARRIED.includes(name)) return;
    // A class made from another one has its parent's code.
    if (parent !== 'Error') return;
    const codes = [...(/readonly code(?::|\s*=)([^;]*);/u.exec(body)?.[1] ?? '').matchAll(/'(\w+)'/gu)].map(([, code]) => code!);
    expect(codes.length, `${name} has no code`).toBeGreaterThan(0);
    for (const code of codes) expect(WORK_RECORD_REFUSAL_RECIPE_CODES[code], code).toBeDefined();
  });

  it('it looks at the classes there are', () => {
    expect(classes.map((one) => one.name)).toEqual(expect.arrayContaining([
      'WorkEntityValidationError', 'SourceRegistrationError', 'WorkEntityNotFoundError', 'CommitmentLifecycleError', 'AssetReminderOpenError',
      'WorkEntityWriteConflictError', 'WorkEntityVendorWriteError', 'WorkEntityResolverError', 'AssetValidationError',
    ]));
    expect(adapterErrorCode(new AssetValidationError('status: unknown status', 'status'))).toBe('BAD_INPUT');
    expect(adapterErrorCode(new WorkEntityResolverError('unknown_source', 'no such place'))).toBe('NOT_CONFIGURED');
  });
});
