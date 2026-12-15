#!/usr/bin/env node
/**
 * D-148 § A.4 — webclient PWA bundle build script.
 *
 * Bundles `apps/webclient/src/webclient-main.ts` into a single ESM
 * `webclient-main.js` and copies the static `public/` shell
 * (`index.html`, `manifest.webmanifest`, `sw.js`) into `build/` so the
 * directory can be served wholesale at `app.recued.com`.
 *
 * Why `build/` (not `dist/`):
 *   `dist/` is the package's TypeScript compile output (`tsc --build`
 *   emits per-file `.js` + `.d.ts` for downstream library consumers,
 *   including a NON-bundled `dist/webclient-main.js` whose imports
 *   don't resolve in a browser). The deployable PWA artefact has to
 *   live somewhere distinct — `build/` matches the React / Vite
 *   convention for "the folder you serve at the public URL".
 *
 * The bundle is `format: 'esm'` so the HTML's
 * `<script type="module" src="./webclient-main.js">` loads it cleanly.
 * No imports get externalised — every dependency the webclient touches
 * lives in the monorepo (the role-boundary lint enforces it), so the
 * bundle is self-contained.
 *
 * Outputs (under `apps/webclient/build/`):
 *   index.html                      — copied from public/
 *   manifest.webmanifest            — copied from public/
 *   sw.js                           — copied from public/
 *   webclient-main.js               — bundled entrypoint (ESM)
 *   webclient-main.js.map           — linked sourcemap (development builds only)
 *   webclient-bundle-manifest.json  — D-152 integrity manifest (sha256 per served file)
 *
 * The integrity manifest (last) lists every OTHER file in build/ with its
 * SHA-256, so the server's disk loader can verify the dropped-in bundle
 * against a shipped manifest at boot (`WebclientBundleManifest` shape;
 * `backend/server/src/webclient-bundle-loader.ts`). It never lists itself —
 * it is bundle metadata, not a served asset.
 *
 * Flags:
 *   --minify   Minify the bundle and emit no source map (production builds).
 */

import { build } from 'esbuild';
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { copyFilePreviewAssets } from './file-preview-assets.mjs';

/** D-152 § A.16 — must match `WEBCLIENT_BUNDLE_MANIFEST_FILENAME` in
 *  `packages/contracts/src/webclient-bundle.ts`. Hardcoded because this
 *  script runs as standalone node ESM and can't import the contracts
 *  package; the contract carries the canonical comment. */
const BUNDLE_MANIFEST_FILENAME = 'webclient-bundle-manifest.json';

const __dirname = dirname(fileURLToPath(import.meta.url));
const PKG_ROOT = resolve(__dirname, '..');
const SRC = join(PKG_ROOT, 'src');
const PUBLIC_DIR = join(PKG_ROOT, 'public');
const OUT = join(PKG_ROOT, 'build');
const REPO_ROOT = resolve(PKG_ROOT, '..', '..');

const minify = process.argv.includes('--minify');
// ⛔ NO SOURCE MAP IN A PRODUCTION BUILD (2026-10-21). Only a browser's developer
// tools read one, and it was two thirds of the web app: 27.9 MB of 41.4 MB in
// 26.10.21, about 37 MB of each self-hosted update once encoded into the
// release's bundle file. The hosted app had already shipped without it. A
// development build keeps its maps.
const sourcemap = minify ? false : 'linked';

console.log('[build-webclient] cleaning build/');
if (existsSync(OUT)) rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });

console.log('[build-webclient] copying public/ → build/');
cpSync(PUBLIC_DIR, OUT, { recursive: true });
copyFilePreviewAssets(OUT);

// D-174 — copy the canonical design tokens (single source of truth in
// @recued/ui-shared) into build/ so index.html can <link> them. Not committed
// as a per-app copy → no drift; refreshed from source on every build.
console.log('[build-webclient] copying shared design tokens → build/tokens.css');
cpSync(resolve(PKG_ROOT, '../../packages/ui-shared/src/theme/tokens.css'), join(OUT, 'tokens.css'));

console.log('[build-webclient] bundling webclient-main.ts');
// ⛔ THE CLOUD APEX IS BUILD CONFIGURATION, NOT A SOURCE CONSTANT. The webclient
// used to sniff its own `location.hostname` against a hardcoded mirror domain to
// pick sibling services. That shipped an internal environment name to every
// reader of the public source, for a branch none of them can take. A mirror build
// passes `--cloud-apex <apex>`; everything else gets the real product domain.
const cloudApexArg = process.argv.indexOf('--cloud-apex');
const CLOUD_APEX =
  (cloudApexArg >= 0 ? process.argv[cloudApexArg + 1] : process.env.RECUED_CLOUD_APEX)?.trim()
  || 'recued.com';
console.log(`[build-webclient] cloud apex: ${CLOUD_APEX}`);
const APEX_DEFINE = { __RECUED_CLOUD_APEX__: JSON.stringify(CLOUD_APEX) };

await build({
  define: APEX_DEFINE,
  entryPoints: [join(SRC, 'webclient-main.ts')],
  outfile: join(OUT, 'webclient-main.js'),
  bundle: true,
  format: 'esm',
  platform: 'browser',
  target: ['es2022', 'chrome120', 'firefox120', 'safari17'],
  // Resolve TS source over the prebuilt dist/ so we always bundle the
  // current source tree (same pattern as backend/server's build).
  resolveExtensions: ['.ts', '.tsx', '.mjs', '.js', '.json'],
  tsconfig: join(PKG_ROOT, 'tsconfig.json'),
  sourcemap,
  minify,
  logLevel: 'info',
});

// R26.2 Option B — bundle the self-serve OAuth opener-relay entry (loaded by
// the static public/oauth-callback.html copied above as a same-origin
// `script-src 'self'` asset; IIFE so a plain <script> loads it). Built BEFORE
// the manifest emission below so it (and, in a development build, its map) get
// hashed + listed.
console.log('[build-webclient] bundling oauth-callback-relay.ts');
await build({
  entryPoints: [join(SRC, 'connections/oauth-callback-relay.ts')],
  outfile: join(OUT, 'oauth-callback-relay.js'),
  bundle: true,
  format: 'iife',
  platform: 'browser',
  target: ['es2022', 'chrome120', 'firefox120', 'safari17'],
  resolveExtensions: ['.ts', '.tsx', '.mjs', '.js', '.json'],
  tsconfig: join(PKG_ROOT, 'tsconfig.json'),
  sourcemap,
  minify,
  logLevel: 'info',
});

// The classic service worker imports the same IndexedDB draft adapter as the page.
await build({
  entryPoints: [join(SRC, 'runtime/share-target-receiver.ts')],
  outfile: join(OUT, 'share-target-receiver.js'),
  bundle: true,
  format: 'iife',
  globalName: 'RecuedShareTarget',
  platform: 'browser',
  target: 'chrome120',
  // Read the note title limit without pulling the contracts index into the worker.
  alias: { '@recued/contracts': join(REPO_ROOT, 'packages/contracts/src/work-entities.ts') },
  tsconfig: join(PKG_ROOT, 'tsconfig.json'),
  sourcemap,
  minify,
  logLevel: 'info',
});

// Each paired server has scoped notification workers and subscriptions for the alerts it enables.
await build({
  entryPoints: [join(SRC, 'runtime/browser-reminder-worker.ts')],
  outfile: join(OUT, 'browser-reminder-worker.js'),
  bundle: true, format: 'iife', platform: 'browser', target: 'chrome120',
  alias: { '@recued/contracts': join(REPO_ROOT, 'packages/contracts/src/browser-reminders.ts') },
  tsconfig: join(PKG_ROOT, 'tsconfig.json'), sourcemap, minify, logLevel: 'info',
});

// D-152 § A.16 — emit the integrity manifest. Walk every file now in
// build/ (recursive; the tree is flat today but a future asset folder
// stays covered), hash it, and write the sorted manifest LAST so it
// never hashes itself. Forward-slash relative paths match the server
// loader's match keys + the contract path regex.
console.log('[build-webclient] writing', BUNDLE_MANIFEST_FILENAME);
const walk = (dir) => {
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const abs = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(abs));
    else if (entry.isFile()) out.push(abs);
  }
  return out;
};
const manifestFiles = walk(OUT)
  .map((abs) => relative(OUT, abs).split(sep).join('/'))
  .filter((rel) => rel !== BUNDLE_MANIFEST_FILENAME)
  .sort()
  .map((rel) => ({
    path: rel,
    sha256: createHash('sha256').update(readFileSync(join(OUT, rel))).digest('hex'),
  }));
let sourceRevision = null;
let sourceDirty = true;
try {
  sourceRevision = execFileSync('git', ['rev-parse', 'HEAD'], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
  }).trim();
  sourceDirty = execFileSync(
    'git',
    ['status', '--porcelain', '--untracked-files=normal'],
    { cwd: REPO_ROOT, encoding: 'utf8' },
  ).trim().length > 0;
} catch {
  // A developer build remains usable, but custody will refuse to sign an
  // unprovable source tree. Keep the failure explicit in the emitted receipt.
}
writeFileSync(
  join(OUT, BUNDLE_MANIFEST_FILENAME),
  JSON.stringify({
    build: {
      schema: 1,
      source_revision: sourceRevision,
      source_dirty: sourceDirty,
      cloud_apex: CLOUD_APEX,
      minified: minify,
    },
    files: manifestFiles,
  }, null, 2) + '\n',
);
console.log(`[build-webclient] manifest lists ${manifestFiles.length} file(s)`);

console.log('[build-webclient] done →', OUT);
