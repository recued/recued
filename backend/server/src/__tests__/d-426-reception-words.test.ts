/** D-426 § 2 rule 1 — an update cannot take over a path the owner has set. */
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { expect, it } from 'vitest';
import { RECEPTION_OWN_WORDS } from '@recued/contracts';
import { stripSourceComments } from './helpers/source-guards.js';

const repo = resolve(import.meta.dirname, '../../../..');

// The router uses both inline paths and constants from other modules,
// including contracts. Ignore comments, relative imports and test URLs.
const receptionPaths = function* () {
  for (const root of ['backend/server/src', 'packages/contracts/src', 'packages/server-tls/src']) {
    for (const name of readdirSync(join(repo, root), { recursive: true, encoding: 'utf8' })) {
      if (!name.endsWith('.ts') || name.includes('__tests__') || /\.(test|spec|generated)\.ts$/.test(name)) continue;
      const file = join(root, name);
      const source = readFileSync(join(repo, file), 'utf8');
      if (!source.includes('/reception')) continue;
      const paths = stripSourceComments(source).replaceAll('\\/', '/');
      for (const match of paths.matchAll(/['"`^]\/reception\/([\w-]+)/g)) {
        yield { file, word: match[1]! };
      }
    }
  }
};

it('keeps new Reception pages out of the words available to owners', () => {
  const own = new Set<string>(RECEPTION_OWN_WORDS);
  const paths = [...receptionPaths()];
  const conflicts = paths.filter(({ word }) => !word.startsWith('_') && !own.has(word));
  expect(conflicts, 'Start a new Reception path with _ (for example /reception/_news). '
    + 'Do not add it to RECEPTION_OWN_WORDS. An owner may already use that word for a program.').toEqual([]);
  // Catch a scan that stopped finding the router or its imported constants.
  expect(paths.map(({ word }) => word)).toEqual(expect.arrayContaining(['approve', 'booking-intake', 'poll']));
});
