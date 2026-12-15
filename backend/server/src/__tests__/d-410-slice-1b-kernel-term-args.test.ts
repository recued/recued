/** D-410 slice 1b — every argument a kernel op's derived terms name is one of that op's own inputs.
 *
 *  A piece points at a role; a name that is not an input points at nothing, and the check a later slice writes for the
 *  piece would read nothing and pass (§3.4, 10). Contracts cannot see the kernel manifests, so this server test holds
 *  `kernel-op-terms.ts` to them. */
import { describe, expect, it } from 'vitest';
import { KERNEL_OP_REGISTRY, kernelOpTermArgs } from '@recued/contracts';

import { KERNEL_MANIFESTS } from '../kernel-manifests.js';

const inputsBySlug = new Map(KERNEL_MANIFESTS.map((manifest) => [
  manifest.slug, new Set(Object.keys((manifest as { input?: Record<string, unknown> }).input ?? {})),
]));

describe('D-410 slice 1b — a kernel op\'s terms name only its own inputs', () => {
  it('reads the manifests and finds named arguments (a guard over nothing guards nothing)', () => {
    expect(inputsBySlug.size).toBeGreaterThan(150);
    const named = KERNEL_OP_REGISTRY.flatMap((entry) => kernelOpTermArgs(entry.op));
    expect(named.length).toBeGreaterThan(40);
  });

  it('every named argument is an input of the op\'s backing ingredient', () => {
    const unknown = KERNEL_OP_REGISTRY.flatMap((entry) => {
      const names = kernelOpTermArgs(entry.op);
      if (names.length === 0) return [];
      const inputs = entry.backing_slug === undefined ? undefined : inputsBySlug.get(entry.backing_slug);
      if (inputs === undefined) return [`${entry.op}: no manifest to check ${names.join(', ')} against`];
      return names.filter((name) => !inputs.has(name)).map((name) => `${entry.op}: '${name}' is not an input`);
    });
    expect(unknown).toEqual([]);
  });

  it('would catch a name that is not an input (the check can fail)', () => {
    const inputs = inputsBySlug.get('mail-send');
    expect(inputs?.has('to')).toBe(true);
    expect(inputs?.has('recipient')).toBe(false);
  });
});
