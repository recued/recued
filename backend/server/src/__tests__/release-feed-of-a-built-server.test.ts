/** A built server asks the live release feed. ⛔ If this fails, a released server never hears of an update.
 *
 *  A server that runs from source has no feed (`SERVER_IS_BUILT` in `server-version.ts`), and the unit tests run
 *  from source, so only a server that really was built can show that its build is noticed. */
import { spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { serverEntry } from './helpers/server-bundle.js';

/** Writes down what the server asks for, and lets nothing out. */
const NO_NETWORK = 'data:text/javascript,' + encodeURIComponent(
  "globalThis.fetch = async (url) => { console.error('ASKED ' + url); throw new Error('no network in tests'); };");

it.skipIf(process.env.RECUED_TEST_SERVER_FROM_SOURCE === '1')('a built server asks the live release feed', async () => {
  const { RECUED_RELEASE_MANIFEST_URL: _none, ...env } = process.env; // `vitest.config.ts` gives every test server none.
  const db = join(mkdtempSync(join(tmpdir(), 'recued-feed-')), 'recued.db');
  const { stdout, stderr } = spawnSync(process.execPath, ['--import', NO_NETWORK, ...await serverEntry(), 'update', '--db', db],
    { encoding: 'utf8', timeout: 60_000, env });
  expect(stderr.match(/(?<=^ASKED ).+/gm)?.sort(), stdout + stderr).toEqual([
    'https://releases.recued.com/stable/manifest.json',
    'https://releases.recued.com/stable/manifest.json.minisig',
  ]);
});
