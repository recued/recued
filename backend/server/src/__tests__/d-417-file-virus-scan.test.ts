/** D-417 — the virus check an automation may ask for before it sends a file (`core.storage.file.scan`): what passes it,
 *  what does not and how the automation takes that, and which installed recipes are scans. The two recipes that ask for
 *  it are run on the composed server in `d-417-file-recipes-live.test.ts`, `d-348-path-1-recipes-live.test.ts` and, with
 *  the ClamAV packs, `d-417-virus-check-live.test.ts`. */

import { describe, expect, it, vi } from 'vitest';
import { classifyAutomationFailure, type IngredientManifest, type RecipeDefinition } from '@recued/contracts';

import type { FileScanStatus } from '../collections/file/inbound-file-collection.js';
import { checkFilesForViruses, NO_VIRUS_SCAN_REASON, virusScansAmong, type VirusScanDeps, type VirusScanOps } from '../file-virus-scan.js';

/** Files by id with what the last scan said of them, and scans that each answer as told. */
const world = (
  files: Record<string, FileScanStatus>,
  scans: Record<string, (file_id: string) => FileScanStatus | string>,
) => {
  const ran: string[] = [];
  const deps: VirusScanDeps = {
    fileOf: (id) => (files[id] === undefined ? null : { filename: `${id}.pdf`, verdict: files[id]! }),
    scans: () => Object.keys(scans),
    run: async (recipe_id, id) => {
      ran.push(`${recipe_id} ${id}`);
      const said = scans[recipe_id]!(id);
      if (said !== 'clean' && said !== 'flagged' && said !== 'pending' && said !== 'unscanned') return said;
      files[id] = said;
      return null;
    },
  };
  return { deps, ran, files };
};

const check = (deps: VirusScanDeps, ...file_ids: string[]) => checkFilesForViruses(deps, { file_ids });
const refusal = (deps: VirusScanDeps, ...file_ids: string[]) => check(deps, ...file_ids).then(() => null, (error: unknown) => error);

describe('core.storage.file.scan — every file clean, or none is used', () => {
  it('passes files a scan found clean, and scans only one no scan has checked', async () => {
    const w = world({ a: 'clean', b: 'unscanned', c: 'pending' }, { clam: () => 'clean' });
    await expect(check(w.deps, 'a', 'b', 'c')).resolves.toEqual({ clean: true, files: 3 });
    expect(w.ran).toEqual(['clam b', 'clam c']);
  });

  it('passes no files at all, with no scan installed: an email with none has nothing to check', async () => {
    const deps: VirusScanDeps = { fileOf: () => null, scans: vi.fn(() => []), run: vi.fn() };
    await expect(check(deps)).resolves.toEqual({ clean: true, files: 0 });
    expect(deps.scans).not.toHaveBeenCalled();
  });

  it('⛔ refuses a flagged file by its name, whether it was flagged before or now', async () => {
    const before = world({ a: 'flagged' }, { clam: () => 'clean' });
    expect(await refusal(before.deps, 'a')).toMatchObject({
      code: 'FILE_UNAVAILABLE', message: 'A virus scan flagged a.pdf, so nothing was done with it.',
    });
    // What a scan already said of it stands: it is not asked again until it says otherwise.
    expect(before.ran).toEqual([]);
    const now = world({ a: 'clean', b: 'unscanned' }, { clam: () => 'flagged' });
    expect(await refusal(now.deps, 'a', 'b')).toMatchObject({
      code: 'FILE_UNAVAILABLE', message: 'A virus scan flagged b.pdf, so nothing was done with it.',
    });
  });

  it('⛔ refuses a file the scan could not check, and says why', async () => {
    const failed = world({ a: 'unscanned' }, { clam: () => 'clamdscan could not reach its daemon.' });
    expect(await refusal(failed.deps, 'a')).toMatchObject({
      code: 'FILE_UNAVAILABLE',
      message: 'The virus scan could not check a.pdf, so nothing was done with it: clamdscan could not reach its daemon.',
    });
    // A scan that finished and gave no verdict checked nothing either.
    for (const said of ['unscanned', 'pending'] as const) {
      expect(await refusal(world({ a: 'unscanned' }, { clam: () => said }).deps, 'a')).toMatchObject({
        code: 'FILE_UNAVAILABLE', message: 'The virus scan could not check a.pdf, so nothing was done with it.',
      });
    }
  });

  it('⛔ refuses a file that is gone, before or while it is scanned', async () => {
    expect(await refusal(world({}, { clam: () => 'clean' }).deps, 'a')).toMatchObject({
      code: 'FILE_UNAVAILABLE', message: 'This file is not among your saved files now, so it could not be checked for viruses.',
    });
    const w = world({ a: 'unscanned' }, { clam: () => 'clean' });
    const vanishing: VirusScanDeps = { ...w.deps, run: async () => { delete w.files.a; return 'the file is gone.'; } };
    expect(await refusal(vanishing, 'a')).toMatchObject({
      code: 'FILE_UNAVAILABLE', message: 'The virus scan could not check a.pdf, so nothing was done with it: the file is gone.',
    });
  });

  it('asks the next scan installed when one gives no answer, and stops at the first that does', async () => {
    const w = world({ a: 'unscanned' }, { clam: () => 'it is not running.', defender: () => 'clean', third: () => 'flagged' });
    await expect(check(w.deps, 'a')).resolves.toEqual({ clean: true, files: 1 });
    expect(w.ran).toEqual(['clam a', 'defender a']);
  });

  it('with no scan installed, says what to install, and the automation stops: no file could pass', async () => {
    expect(await refusal(world({ a: 'unscanned' }, {}).deps, 'a')).toMatchObject({ code: 'NOT_CONFIGURED', message: NO_VIRUS_SCAN_REASON });
    expect(classifyAutomationFailure({ code: 'NOT_CONFIGURED' })).toMatchObject({ kind: 'failure', stop: 'first_failure' });
    // A file that did not pass is that file's: the next one may.
    expect(classifyAutomationFailure({ code: 'FILE_UNAVAILABLE' })).toMatchObject({ kind: 'failure', stop: 'breaker' });
  });
});

describe('which recipes are virus scans', () => {
  const recipe = (recipe_id: string, over: Partial<RecipeDefinition>): RecipeDefinition => ({
    recipe_id, version: 1, ttl: 0,
    metadata: { name: recipe_id, description: '', author: 'acme', supported_platforms: [] },
    variables: {}, steps: [], output: { render: [] }, ...over,
  }) as unknown as RecipeDefinition;
  const on = [{ event: 'data.file.received.*.created' }];
  const file = { target: '{{context.event.payload.record_id}}' };
  const read = { id: 'scan', op: 'acme.scanner.file.scan', args: file };
  const verdict = { id: 'write', op: 'core.storage.file.set-scan-status', args: { record_id: file.target, status: 'clean' } };
  const manifest = (slug: string, operations: Record<string, string>): IngredientManifest => ({
    slug, kind: 'cli', operations: Object.fromEntries(Object.entries(operations).map(([op, risk_tier]) => [op, { operation_id: `acme/${slug}.${op}`, risk_tier }])),
  }) as unknown as IngredientManifest;
  const scanner = manifest('acme-scanner', { 'file.scan': 'read', 'file.quarantine': 'destructive', 'file.report': 'write' });
  const plain = { slug: 'acme-hash-lookup', kind: 'http', risk_tier: 'read' } as unknown as IngredientManifest;
  const ops: VirusScanOps = {
    manifestOf: (slug) => [scanner, plain].find((m) => m.slug === slug),
    packs: new Map([['acme.scanner', { catalog_slug: 'acme-scanner', operations: new Set(Object.keys(scanner.operations!)) }]]),
  };
  const scans = (...recipes: RecipeDefinition[]): string[] => virusScansAmong(recipes, ops);

  it('is one that starts on a received file, reads, and writes a verdict', () => {
    const steps = [read, { id: 'v', transform: 'switch', input: '{{step.scan.exit_code}}', cases: { 0: 'clean' }, default: 'unscanned' }, verdict] as never;
    expect(scans(
      recipe('one-folder', { steps, event_triggers: on }),
      recipe('every-folder', { steps, event_triggers: [{ event: 'data.file.*.file.created' }] }),
      recipe('watched-folder-only', { steps, event_triggers: [{ event: 'data.file.documents.file.created' }] }),
      recipe('on-delete', { steps, event_triggers: [{ event: 'data.file.received.file.deleted' }] }),
      recipe('by-hand', { steps }),
      recipe('on-a-fact', { steps, event_triggers: [{ on: 'mail_fact.bill' }] }),
      recipe('no-verdict', { steps: [read] as never, event_triggers: on }),
      // As an install stores it: its pack's operation as a call on the pack's catalog, a read of a file by its own step.
      recipe('installed', { event_triggers: on, prefetch_steps: [{ id: 'file', ingredient: 'file-describe', input: { file_id: file.target } }] as never,
        steps: [{ id: 'scan', ingredient: 'acme-scanner', input: { operation: 'file.scan', args: file } }, { id: 'look', ingredient: 'acme-hash-lookup', input: {} },
          { id: 'write', ingredient: 'file-set-scan-status', input: verdict.args }] as never }),
    )).toEqual(['one-folder', 'every-folder', 'installed']);
  });

  it('⛔ never one that does more than scan: it runs as the owner, whom nothing is asked', () => {
    for (const more of [
      { id: 'x', op: 'core.mail.send', args: { to: ['a@b.example'] } },
      { id: 'x', op: 'core.storage.file.save-to-folder', args: {} },
      { id: 'x', op: 'core.notification.create', args: {} },
      { id: 'x', op: 'acme.scanner.file.quarantine', args: file },
      { id: 'x', op: 'acme.scanner.file.report', args: file },
      // One nobody can tell: no such operation, no such ingredient, one the run would choose, a kind not known.
      { id: 'x', ingredient: 'acme-scanner', input: { operation: 'file.other' } },
      { id: 'x', ingredient: 'acme-scanner', input: { operation: '{{step.scan.next}}' } },
      { id: 'x', ingredient: 'gone', input: {} },
      { id: 'x', ingredient: '{{step.scan.next}}', input: {} },
      { id: 'x', somethingNew: {} },
    ]) {
      for (const where of ['trigger_steps', 'prefetch_steps', 'steps'] as const) {
        expect([more, where, scans(recipe('r', { event_triggers: on, steps: [read, verdict] as never,
          [where]: where === 'steps' ? [read, more, verdict] : [more] }))]).toEqual([more, where, []]);
      }
    }
    // Nor one whose pack is not installed.
    expect(virusScansAmong([recipe('r', { event_triggers: on, steps: [read, verdict] as never })], { manifestOf: () => null })).toEqual([]);
  });
});
