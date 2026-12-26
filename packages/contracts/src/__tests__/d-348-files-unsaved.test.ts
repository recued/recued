/** D-348 §8.7, ruled 2026-12-20 — an automation that saved some of its files and not others tells the owner.
 *  The owner, of an armed "Save an email's files" that kept some of an email's files: *"go all as recommended"*
 *  (tell them, and keep it running), and of its reach, the files a run was to save, not every loop.
 *
 *  Which ops save a file is a closed list, so its door is here: every op on a file that writes is placed in one
 *  list or the other. The count a run's steps carry is read as `deriveRunYield` reads its tally: a malformed one
 *  counts nothing. */
import { describe, expect, it } from 'vitest';
import {
  FILE_SAVING_KERNEL_OPS,
  KERNEL_OP_REGISTRY,
  NOT_FILE_SAVING_KERNEL_OPS,
  kernelIngredientSavesFile,
  kernelOpBackingSlug,
} from '../kernel-op-registry.js';
import { runFilesUnsaved } from '../execution-rpc.js';

describe('D-348 §8.7 — which kernel ops save a file', () => {
  it('places every op on a file that writes in exactly one list', () => {
    const writing = KERNEL_OP_REGISTRY
      .filter((entry) => entry.entity === 'file' && (entry.risk === 'write' || entry.risk === 'destructive'))
      .map((entry) => entry.op);
    expect(writing.length).toBeGreaterThan(0);
    const unplaced = writing.filter((op) => FILE_SAVING_KERNEL_OPS.has(op) === NOT_FILE_SAVING_KERNEL_OPS.has(op));
    expect(unplaced, 'place each in FILE_SAVING_KERNEL_OPS or NOT_FILE_SAVING_KERNEL_OPS').toEqual([]);
    const registered = new Set(KERNEL_OP_REGISTRY.map((entry) => entry.op));
    expect([...FILE_SAVING_KERNEL_OPS, ...NOT_FILE_SAVING_KERNEL_OPS].filter((op) => !registered.has(op))).toEqual([]);
  });

  it('knows a file save by the kernel ingredient its step reaches the engine as', () => {
    for (const op of FILE_SAVING_KERNEL_OPS) expect(kernelIngredientSavesFile(kernelOpBackingSlug(op)!)).toBe(true);
    expect(kernelIngredientSavesFile('file-save-to-folder')).toBe(true);
    for (const slug of ['file-move', 'file-delete', 'file-persist', 'csv-filter', 'mail-send', 'no-such-ingredient']) {
      expect(kernelIngredientSavesFile(slug)).toBe(false);
    }
  });
});

describe('D-348 §8.7 — runFilesUnsaved', () => {
  it('adds the unsaved files of each file-saving loop', () => {
    expect(runFilesUnsaved([
      { foreach: { items: 3, failed: 1, files_unsaved: 1 } },
      { foreach: { items: 4, failed: 2 } },
      {},
      { foreach: { items: 2, failed: 2, files_unsaved: 2 } },
    ])).toBe(3);
  });

  it('counts nothing for a run with no file save, or a tally it cannot trust', () => {
    expect(runFilesUnsaved([])).toBe(0);
    expect(runFilesUnsaved([{ foreach: { items: 3, failed: 3 } }])).toBe(0);
    for (const foreach of [
      { items: 3, failed: 1, files_unsaved: 2 },
      { items: 3, failed: 2, files_unsaved: 1.5 },
      { items: 3, failed: 2, files_unsaved: -1 },
      { items: Number.NaN, failed: 2, files_unsaved: 1 },
      { items: 3, failed: Number.POSITIVE_INFINITY, files_unsaved: 1 },
    ]) {
      expect(runFilesUnsaved([{ foreach }])).toBe(0);
    }
  });
});
