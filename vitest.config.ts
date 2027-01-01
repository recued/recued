import { defineConfig } from 'vitest/config';
import { parseCLI } from 'vitest/node';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { basename, join, relative, resolve, sep } from 'path';

/** ⛔ A RUN THAT NAMES NO TEST FILE IS REFUSED, unless it says that it means every test (`RECUED_ALL_TESTS=1`, as
 *  `npm test`, `npm run test:ci` and the shared run do).
 *
 *  `npx vitest run $(cat list)` with an empty list is a run of everything: eight times between 2026-12-22 and
 *  2026-12-29, three at once in three of them, up to ten minutes each. A pattern had matched nothing, macOS lacked an
 *  option, a title stood on two lines. The hook that stops a bare run reads the command before the shell fills it in,
 *  so only the runner sees what is left of it (the owner, 2026-12-30: "yes for both").
 *  An empty name (`"$file"`) or this folder itself (`$PWD/`) is everything too, also beside real names: vitest runs
 *  what matches any of them. And it passes over every name after `--` (`vitest run -- a.test.ts`).
 *  ⚠ Not in the public repository: it has no shared run, and there a run of everything is the usual one.
 *  ⚠ `npm test -- $(cat list)` still runs everything: nothing tells it from a plain `npm test`. */
const refuseRunWithoutFiles = (): void => {
  const [program = '', ...args] = process.argv.slice(1);
  if (process.env.RECUED_ALL_TESTS === '1' || !existsSync(resolve(__dirname, 'scripts/suite.mjs'))) return;
  // Not started from the command line (an editor), or no run: `list` only lists, `related` with no file runs nothing.
  if (!/^vitest(?:\.mjs)?$/.test(basename(program)) || args[0] === 'list' || args[0] === 'related') return;
  const { filter, options } = parseCLI(['vitest', ...args]);
  const everything = filter.length === 0 || filter.some((name) => resolve(__dirname, name.trim()) === __dirname);
  if (!everything || options.changed !== undefined) return;
  const refusal = new Error([
    'This would have run every test: it names no test file, or one of the names is empty. Nothing was started.',
    args.includes('--') ? 'vitest passes over every name after `--`: leave it out.'
      : 'Did a list come out empty? Build it in one command, look at it, and run it in the next.',
    'Every test, on purpose: `npm run suite -- wait` (one run that all sessions share), or RECUED_ALL_TESTS=1 before the command.',
  ].join('\n'));
  refusal.stack = refusal.message; // Where it was thrown says nothing here.
  throw refusal;
};
refuseRunWithoutFiles();

/** ⛔ EVERY RUN GETS A TEMP FOLDER OF ITS OWN, AND DELETES IT WHEN IT ENDS.
 *
 *  Tests make folders with `mkdtemp(join(tmpdir(), …))` and many never remove
 *  them: the system temp folder held 128,000 entries and 7.2 GB on 2026-10-19,
 *  27,300 of them `recued-orch-*` from one test file. Rather than chase every
 *  file, a run points TMPDIR (and TMP and TEMP) at a folder of its own before
 *  any worker starts, so the workers and whatever they spawn inherit it, and
 *  deletes that folder when the run exits. A run that is killed leaves one
 *  folder instead of thousands, and the next run deletes it: the folder records
 *  its run's process, and one whose process is gone is removed at startup.
 *
 *  ⚠ The name is short on purpose: macOS caps a Unix socket path at 104 bytes,
 *  and a test that makes a socket makes it under tmpdir().
 *  ⚠ Once per run: this file is evaluated once per project (see below), so the
 *  folder is remembered on the process like the scans further down.
 *  ⛔ A RUN STARTED BY A TEST SHARES ITS PARENT'S FOLDER. The crash tests started a
 *  vitest of their own that wrote a database and died, then read it back; with
 *  a folder of its own that child deleted the database on its way out. Their
 *  writers are tsx processes now (2026-10-23) and no test starts a vitest, but one
 *  that did would lose its files the same way. The parent names its folder in the
 *  environment, and a child that inherits the name uses that folder as it is: the
 *  parent deletes it when the whole run ends. */
const RUN_TEMP_PREFIX = 'rvt-';
const RUN_TEMP_OWNER = '.run-pid';
const RUN_TEMP_ENV = 'RECUED_TEST_RUN_TEMP';
const createRunTemp = (): string => {
  const inherited = process.env[RUN_TEMP_ENV];
  if (inherited !== undefined && existsSync(inherited)) return inherited;
  const base = tmpdir();
  for (const name of readdirSync(base)) {
    if (!name.startsWith(RUN_TEMP_PREFIX)) continue;
    let owner = Number.NaN;
    try { owner = Number(readFileSync(join(base, name, RUN_TEMP_OWNER), 'utf8')); } catch { /* not stamped yet */ }
    // No stamp yet is a run still starting; a live (or not ours to signal) process is a run still going.
    if (!Number.isSafeInteger(owner) || owner <= 0) continue;
    try {
      process.kill(owner, 0);
      continue;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EPERM') continue;
    }
    rmSync(join(base, name), { recursive: true, force: true });
  }
  const dir = mkdtempSync(join(base, RUN_TEMP_PREFIX));
  writeFileSync(join(dir, RUN_TEMP_OWNER), String(process.pid));
  process.env[RUN_TEMP_ENV] = dir;
  process.env.TMPDIR = dir;
  process.env.TMP = dir;
  process.env.TEMP = dir;
  process.once('exit', () => {
    try { rmSync(dir, { recursive: true, force: true }); } catch { /* best effort at exit */ }
  });
  return dir;
};
(globalThis as { __recuedRunTemp?: string }).__recuedRunTemp ??= createRunTemp();

/** What makes a `packages/` test file unsafe to share a worker process with the files
 *  after it: a module mock, a stubbed global or env var, fake timers, a module-registry
 *  reset, or a direct write to `process.env`, a global, the cwd or the umask. Without
 *  isolation, whatever one file leaves behind is what the next file in that worker sees. */
const SHARES_PROCESS_STATE = [
  /\bvi\s*\.\s*(?:mock|doMock|unmock|doUnmock|stubGlobal|stubEnv|resetModules|useFakeTimers)\s*\(/,
  // The runtime role (`@recued/contracts` `setRole`) cannot be unset once set, and the
  // engine reads it: a file that runs as the server would leave the next file running
  // as the server too (D-335 slice G). A call, not a quoted mention (`indexOf("setRole(…")`).
  /(?<!['"`])\bsetRole\s*\(/,
  /\bprocess\.env\b(?:\.[\w$]+|\[[^\]]+\])?\s*=(?!=)|\bdelete\s+process\.env\b|Object\.assign\(\s*process\.env\b/,
  /\b(?:globalThis|global)\.[\w$]+\s*=(?!=)/,
  /\bprocess\.(?:chdir|umask)\s*\(/,
  // vitest never forgets a spy or the object it was put on, not even once it is restored, and a
  // whole server's database leads to the rest of that server: 600 MB a file, until the process ends.
  /\bvi\s*\.\s*spyOn\(\s*storage\.db\s*,/,
];

const testFilesUnder = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    if (entry.name === 'node_modules' || entry.name === 'dist' || entry.name === '.cache') return [];
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return testFilesUnder(path);
    return entry.name.endsWith('.test.ts') ? [path] : [];
  });

/** A path as a glob that matches only itself. */
const literalGlob = (path: string): string => path.split(sep).join('/').replace(/[*?[\]{}()!+@]/g, '\\$&');

/** ⛔⛔ A TEST FILE THAT STARTS CHROME RUNS AFTER EVERY OTHER FILE, IN A GROUP OF ITS OWN
 *  (`real-chrome`, in `projects` below, with a higher `sequence.groupOrder`).
 *
 *  Each such file launches Chrome with the Bridge extension (`createReviewedBrowserFixture`, in
 *  `d-261-browser-fixture.ts`), and Chrome starts the extension's service worker only when it gets
 *  the CPU. Beside the rest of the suite, that start has taken up to 415 s (D-269 REV 31). The
 *  fixture waits for it once per launch, for at most 180 s, so a starved start fails under its own
 *  name. In the sweeps of 2026-11-18, the toolkit's file took 203–386 s and the two-browser file
 *  10–141 s, so the start was often close to that bound. The sweep of `282cc1f6c` passed it: both
 *  files failed at launch, with none of their 116 tests run, while every test that ran passed.
 *
 *  The suite's own load is one cause, so this removes it: a group with a higher `groupOrder` starts
 *  only once every file of the lower groups has finished (vitest 4), and Chrome starts on a machine
 *  the rest of the suite has left. Within the group the files still run side by side, up to the run's
 *  workers. Alone on an idle machine, five of them together took 127 s.
 *  ⚠ Load from outside the suite (the sweep Mac's own desktop) is still the machine's. It counted for
 *  far more than it was because Chrome ran the extension at background priority, on the two slow cores
 *  only: a backup there cost nine files on 2026-12-24, with seven cores idle. The fixture prevents that
 *  now (`NORMAL_PRIORITY`). ⇒ Out of time on a Mac that is not busy: look at the priorities first
 *  (`ps -axo pri,command`; 4 is the background). */
const LAUNCHES_CHROME = /\bcreateReviewedBrowserFixture\s*\(/;

interface ScannedRoot {
  /** Files that touch process-wide state (`SHARES_PROCESS_STATE`): never in a shared worker. */
  readonly isolated: string[];
  /** Files that start Chrome (`LAUNCHES_CHROME`): run last, in `real-chrome`. */
  readonly realChrome: string[];
}

/** Read at config load, not kept as a list: a test that starts mocking (or starts Chrome)
 *  tomorrow is placed for it tomorrow, and there is no list for anyone to forget to update.
 *  ⚠ `extends: true` (in `projects`) evaluates this file once per project — six times per
 *  vitest start — so each root's scan (~75 ms for `packages/`) is remembered on the process
 *  instead of repeated. Each file is read once, for both questions. */
const scanTestFilesUnder = (root: string): ScannedRoot => {
  const isolated: string[] = [];
  const realChrome: string[] = [];
  for (const file of testFilesUnder(resolve(__dirname, root))) {
    const source = readFileSync(file, 'utf8');
    const glob = literalGlob(relative(__dirname, file));
    if (SHARES_PROCESS_STATE.some((pattern) => pattern.test(source))) isolated.push(glob);
    if (LAUNCHES_CHROME.test(source)) realChrome.push(glob);
  }
  return { isolated, realChrome };
};
const memo = globalThis as { __recuedTestFileScans?: Record<string, ScannedRoot> };
const scanned = (root: string): ScannedRoot => (memo.__recuedTestFileScans ??= {})[root] ??= scanTestFilesUnder(root);
const PACKAGES_KEPT_ISOLATED = scanned('packages').isolated;
const BACKEND_KEPT_ISOLATED = scanned('backend').isolated;
const APPS_KEPT_ISOLATED = scanned('apps').isolated;
const REAL_CHROME = ['packages', 'backend', 'apps'].flatMap((root) => scanned(root).realChrome);

/** ⛔ THE LIVE DRIVES RUN ONLY WHEN ASKED FOR: `npm run test:live-drives`.
 *
 *  Each drives REAL installed programs through a pack, so what it tests is this machine's copy
 *  of them as much as the commit. Out of the full suite (the sweeps, `npm test`, and so the
 *  release, which runs `npm test`), into a command of their own:
 *    - THE CODING-AGENT DRIVES (opencode, pi, claude, codex), owner decision 2026-10-09. The
 *      opencode upgrade 1.15 → 1.18 turned them red on 2026-10-08 with no commit at all, and
 *      they were the heaviest tests per case in the suite, ~209 s of a sweep's 2,117 s of test
 *      time. Each skips itself when its CLI is not installed.
 *    - THE LOCAL-TOOL DRIVES (pdfgrep, poppler, exiftool, vips, tesseract, ImageMagick,
 *      minisign, ripgrep, officecli, face_recognition), owner decision 2026-11-04. Cheap (~11 s),
 *      so they first stayed in, until the first sweep on the owner's M1 Max ran a commit green
 *      here and got 6 failures and 27 skips from the programs that Mac had (and where). The
 *      suite's verdict should be the commit's, not the machine's. `local-cli-pack-live-drive`
 *      FAILS for a missing program; the other three skip.
 *  ⇒ Run them after changing one of their packs or `cli-invocation-executor.ts`, or after
 *  upgrading their programs; the commit hook names the drives a commit touches
 *  (`scripts/live-drive-reminder.mjs`). One file: `RECUED_LIVE_DRIVES=1 npx vitest run <file>`;
 *  all of them: `RECUED_LIVE_DRIVES=1 npx vitest run live-drive` (the script is not in the
 *  public tree's package.json, which is generated).
 *
 *    - THE PUBLIC-SITE DRIVES (D-402, 2026-11-17 to 2026-11-22): the benchmark's runs replayed
 *      against the live public sites they name and made into recipes. Both are in
 *      `STANDALONE_DRIVES` now, below, and `PUBLIC_SITE_LIVE_DRIVES` is gone.
 *
 *  ⚠ NAMED LISTS: a new drive of any kind runs in the full suite until it is added to one,
 *  which is the safe way round. */
const AGENT_CLI_LIVE_DRIVES = [
  'backend/server/src/__tests__/opencode-pack-live-drive.test.ts',
  'backend/server/src/__tests__/issue-pipeline-agents-live-drive.test.ts',
  'backend/server/src/__tests__/claude-code-pack-live-drive.test.ts',
  'backend/server/src/__tests__/codex-pack-live-drive.test.ts',
  'backend/server/src/__tests__/pi-agent-pack-live-drive.test.ts',
];
const LOCAL_TOOL_LIVE_DRIVES = [
  'backend/server/src/__tests__/local-cli-pack-live-drive.test.ts',
  'backend/server/src/__tests__/ripgrep-find-live-drive.test.ts',
  'backend/server/src/__tests__/officecli-template-live-drive.test.ts',
  'backend/server/src/__tests__/photo-attribution-live-drive.test.ts',
];
const LIVE_DRIVES_ASKED_FOR = process.env.RECUED_LIVE_DRIVES === '1';

/** ⛔ STANDALONE DRIVES: out of every run, the live drives' collection included (`npm run test:live-drives`
 *  never runs them: none has `live-drive` in its name), and never named by the commit hook
 *  (`scripts/live-drive-reminder.mjs` reads the two lists above). Each runs alone, by its own command and
 *  its own variable. D-402's prompt-to-recipe drives, the owner, 2026-11-22: "the prompt->recipe is more of a
 *  snapshot thing that we use to prove of work, those recipes aren't meant to be reused alone for later bench
 *  or release gated live drive", then, for the second, "yes do move". Their calls name the elements of the
 *  pages they were recorded on, so they prove the work on the day they run and gate nothing; a site that
 *  redeploys turns them red with no commit (practice.expandtesting.com, 2026-11-22: J and M).
 *    - The replay of the benchmark's tasks made into recipes (slice B4): `npm run test:d402-replay`.
 *    - The conversion rate, a measurement, not a test: `npm run measure:d402-conversion`.
 *  And D-413's IMAP first read that fails partway after a restart, on the dev fixture, kept out of the sweep by the
 *  owner, 2026-12-11: "outside of the suite so that it won't be used on the full-sweep":
 *  `npm run test:d413-imap-restart`.
 *  And D-410 slice 11, the AI automation driven live on the owner's real model (dev.env's Qwen), its outside world
 *  scripted (the owner, 2026-12-11: "isnt mock is enough for the live drive after all we are testing the procedures?"):
 *  what a model does with a message changes with no commit, so it proves the day it runs. `npm run test:d410-live`.
 *  And its slice 12a, the follow-ups on the owner's watched emails driven live the same way (§12 slice 12a, step 3):
 *  `npm run test:d410-outreach-live`. And its slice 12b, getting paid driven live the same way, the test's clock moved to
 *  each reminder's time (§12 slice 12b, its fifth part): `npm run test:d410-getting-paid-live`. And its slice 12c, errands
 *  on a renewal driven live the same way (§12 slice 12c, its fifth part): `npm run test:d410-errands-live`. And its
 *  slice 12e, a tenant's request driven live the same way (its fifth part): `npm run test:d410-tenants-live`. And its
 *  slice 12g, a comment's case's turn on the owner's YouTube channel driven live the same way (its second part, its third
 *  step): `npm run test:d410-comments-live`. */
const STANDALONE_DRIVES: Readonly<Record<string, string>> = {
  'backend/server/src/__tests__/d-402-benchmark-replay-standalone.test.ts': 'RECUED_D402_REPLAY',
  'backend/server/src/__tests__/d-402-conversion-rate-standalone.test.ts': 'D402_MEASURE',
  'backend/server/src/collections/mail/__tests__/d-413-imap-restart-read-fails-standalone.test.ts': 'RECUED_D413_IMAP_RESTART',
  'backend/server/src/__tests__/d-410-slice-11-live-standalone.test.ts': 'RECUED_D410_LIVE',
  'backend/server/src/__tests__/d-410-slice-12a-live-standalone.test.ts': 'RECUED_D410_OUTREACH_LIVE',
  'backend/server/src/__tests__/d-410-slice-12b-live-standalone.test.ts': 'RECUED_D410_GETTING_PAID_LIVE',
  'backend/server/src/__tests__/d-410-slice-12c-live-standalone.test.ts': 'RECUED_D410_ERRANDS_LIVE',
  'backend/server/src/__tests__/d-410-slice-12e-live-standalone.test.ts': 'RECUED_D410_TENANTS_LIVE',
  'backend/server/src/__tests__/d-410-slice-12f-live-standalone.test.ts': 'RECUED_D410_HIRING_LIVE',
  'backend/server/src/__tests__/d-410-slice-12g-live-standalone.test.ts': 'RECUED_D410_COMMENTS_LIVE',
};
const STANDALONE_LEFT_OUT = Object.entries(STANDALONE_DRIVES)
  .filter(([, variable]) => process.env[variable] !== '1').map(([file]) => file);

/** Test files this run leaves out, by path, comma-separated. The shared run sets it for its two longest Chrome
 *  files while nothing they cover has changed since they passed, for at most a day (the owner, 2026-12-22:
 *  `scripts/lib/suite-long-chrome.mjs`). Unset, as in any run by hand, it leaves nothing out.
 *  ⚠ `--exclude` on the command line cannot do this: with `projects` it leaves out nothing, and says nothing
 *  (vitest 4.1.4). */
const LEFT_OUT = (process.env.RECUED_TESTS_LEFT_OUT ?? '').split(',').filter((file) => file !== '').map(literalGlob);

export default defineConfig({
  resolve: {
    // Prefer .ts over .js when extensions are omitted.
    extensions: ['.ts', '.tsx', '.mts', '.mjs', '.js', '.jsx', '.json'],
    alias: [
      // Strip `.js` suffix from relative imports so the TS ESM convention
      // (`import '../cache.js'` → resolves to `cache.ts`) works even when
      // stale compiled `.js` artifacts sit alongside the source. Without
      // this, vitest would pick the stale `.js` and shadow `.ts` edits.
      { find: /^(\.{1,2}\/.+)\.js$/, replacement: '$1' },
      { find: '@recued/contracts', replacement: resolve(__dirname, 'packages/contracts/src') },
      { find: '@recued/transforms', replacement: resolve(__dirname, 'packages/transforms/src') },
      { find: '@recued/engine', replacement: resolve(__dirname, 'packages/engine/src') },
      { find: '@recued/gateway', replacement: resolve(__dirname, 'packages/gateway/src') },
      // `@recued/middleware-recued` MUST precede `@recued/middleware` —
      // Vite alias resolution is prefix-based and the longer match must
      // win, else `@recued/middleware-recued` mis-resolves under
      // `packages/middleware/src-recued`.
      { find: '@recued/middleware-recued', replacement: resolve(__dirname, 'packages/middleware-recued/src') },
      { find: '@recued/middleware', replacement: resolve(__dirname, 'packages/middleware/src') },
      { find: '@recued/provenance', replacement: resolve(__dirname, 'packages/provenance/src') },
      { find: '@recued/social-graph', replacement: resolve(__dirname, 'packages/social-graph/src') },
      { find: '@recued/cache', replacement: resolve(__dirname, 'packages/cache/src') },
      { find: '@recued/config', replacement: resolve(__dirname, 'packages/config/src') },
      { find: '@recued/crypto', replacement: resolve(__dirname, 'packages/crypto/src') },
      // Prefix alias — `@recued/ui-shared/template`, `.../primitives`,
      // `.../action-dispatcher` all resolve under `packages/ui-shared/src/*`.
      { find: '@recued/ui-shared', replacement: resolve(__dirname, 'packages/ui-shared/src') },
      // No prefix collision with `@recued/ingredients` (both share the
      // `@recued/ingredient` stem but diverge at `-`/`s`); order is incidental.
      { find: '@recued/ingredient-authoring', replacement: resolve(__dirname, 'packages/ingredient-authoring/src') },
      { find: '@recued/ingredients', replacement: resolve(__dirname, 'packages/ingredients/src') },
      { find: '@recued/storage', replacement: resolve(__dirname, 'packages/storage/src') },
      { find: '@recued/storage-gate', replacement: resolve(__dirname, 'packages/storage-gate/src') },
      { find: '@recued/fts', replacement: resolve(__dirname, 'packages/fts/src') },
      { find: '@recued/warehouse-events', replacement: resolve(__dirname, 'packages/warehouse-events/src') },
      { find: '@recued/approvals', replacement: resolve(__dirname, 'packages/approvals/src') },
      { find: '@recued/llm', replacement: resolve(__dirname, 'packages/llm/src') },
      { find: '@recued/logger', replacement: resolve(__dirname, 'packages/logger/src') },
      { find: '@recued/recipes', replacement: resolve(__dirname, 'packages/recipes/src') },
      { find: '@recued/marketplace', replacement: resolve(__dirname, 'packages/marketplace/src') },
      { find: '@recued/notification', replacement: resolve(__dirname, 'packages/notification/src') },
      { find: '@recued/transport', replacement: resolve(__dirname, 'packages/transport/src') },
      { find: '@recued/renderer', replacement: resolve(__dirname, 'packages/renderer/src') },
      // The `@recued/server-network` rule MUST appear before
      // `@recued/server` — Vite alias resolution is prefix-based
      // and the longer match needs to win. Moving this entry below
      // would silently mis-resolve to `backend/server/src-network`.
      { find: '@recued/server-network', replacement: resolve(__dirname, 'packages/server-network/src') },
      { find: '@recued/server-tls', replacement: resolve(__dirname, 'packages/server-tls/src') },
      { find: '@recued/server', replacement: resolve(__dirname, 'backend/server/src') },
    ],
  },
  test: {
    /** ⛔ NOT vitest's 5s default. This suite boots real servers, opens real
     *  SQLite files, does real key work and drives real WebSocket closes — and
     *  the release's step-5 run does it in a freshly `npm ci`'d tree at full
     *  parallelism across 45,846 tests.
     *
     *  Under that load the 5s default produced THREE failures per run, and a
     *  DIFFERENT three each time: 5.3s / 7.6s / 10.1s on one pass, 5.8s / 5.8s
     *  on the previous. Every one of them passes standalone. Failures that move
     *  between runs are a ceiling, not a defect, and patching them one at a time
     *  is how each release rediscovers the same hour.
     *
     *  ⚠ 30s is still a CEILING — a genuinely hung test fails, it just fails
     *  honestly. Tests that do real work also carry explicit per-test timeouts;
     *  those stay, because they document WHICH tests those are. */
    testTimeout: 30_000,
    hookTimeout: 30_000,
    /** ⛔ NO SERVER THAT A TEST STARTS ASKS THE LIVE RELEASE FEED. The feed's request count is the only
     *  count of servers there is (internal design notes § 2a), and a test server is not one of them.
     *  One that runs from source has no feed anyway (`SERVER_IS_BUILT`); this is for the built ones,
     *  which inherit it (`helpers/server-bundle.ts`). A test about the feed passes its own `env`. */
    env: { RECUED_RELEASE_MANIFEST_URL: '' },
    /** A line that a test printed was still on its way to the report when the test's process ended. vitest counts that as an
     *  error of the whole run: the release rehearsal of 2027-01-01 failed on one, with all of its 95,333 tests passed, and the
     *  release's step 5 would have. ⛔ Only this message. Any other error outside the tests still fails the run. */
    onUnhandledError: (error) => !(error.name === 'EnvironmentTeardownError'
      && error.message === '[vitest-worker]: Closing rpc while "onUserConsoleLog" was pending'),
    // The five test roots are named in `projects` below.
    exclude: [
      '**/node_modules/**',
      '**/dist/**',
      /* ⛔⛔ THE VENDORED CORPUS UNDER `.cache/` IS NOT OURS AND MUST NOT BE COLLECTED.
       *  `scripts/breadth/.cache/` holds four cloned repos (codex, hermes, openclaw,
       *  openfang, 1.6 GB) and `scripts/**` (in `projects` below) globs straight into
       *  them: of the 19,867 files vitest collected before this line, 16,148 —
       *  EIGHTY-ONE PERCENT — were theirs. They fail in bulk, because they are being run
       *  outside their own repo with our config, our pool and none of their fixtures.
       *
       *  ⚠ THE COST IS NOT THE WASTED TIME, IT IS THAT "THE SUITE IS RED" STOPS MEANING
       *  ANYTHING. `vitest run test` and `vitest run scripts` are SUBSTRING filters, so
       *  both sweep the cache and report thousands of failures that belong to nobody
       *  here — 4,629 in one run on 2026-09-14. A reader cannot tell that from a real
       *  regression without reading the paths, and the honest reading ("797 files
       *  failing") is the wrong one. This burned three separate runs before it was fixed.
       *
       *  ⚠ `.cache/` IS ALREADY IN `.gitignore` (line 125) AND THAT DOES NOTHING HERE —
       *  vitest globs the filesystem and never consults git. An ignore rule and a
       *  collection rule are different mechanisms; the first one existing is exactly why
       *  nobody expected to need the second.
       *
       *  Matched on `.cache` rather than on `breadth`, so a cache dir added anywhere else
       *  is covered on the day it appears rather than after it has cost someone a run. */
      '**/.cache/**',
      // Unless asked for — see `AGENT_CLI_LIVE_DRIVES`.
      ...(LIVE_DRIVES_ASKED_FOR ? [] : [...AGENT_CLI_LIVE_DRIVES, ...LOCAL_TOOL_LIVE_DRIVES]),
      // Unless asked for by its own variable — see `STANDALONE_DRIVES`.
      ...STANDALONE_LEFT_OUT,
      ...LEFT_OUT,
    ],
    // ⛔⛔⛔ FORKS, AND THIS IS NOT A PREFERENCE. The threads pool DIES on the
    // backend suite: SIGSEGV (exit 139) with zero test failures, reproducible
    // 6/6 at maxWorkers 10, 4, 2 AND 1 — so it is not contention — and
    // identically on Node 24 LTS and Node 25, so it is not the Node major
    // either. Every crash stack bottoms out in `node::worker::Worker::Run` /
    // `MessagePort::OnMessage`; forks spawns child PROCESSES and never
    // constructs a worker thread, so that code path is absent rather than
    // merely rarer. Measured 2026-08-19: forks 10/10 clean runs (incl. three
    // full five-root sweeps, 75,903 tests), threads 0/6.
    //
    // ⚠ THE PRIOR COMMENT HERE SAID "threads is safe" AND WAS WRONG BY THREE
    // MONTHS. `feedback_vitest_pool_forks` recorded the hang on 2026-05-23 and
    // `reference_session_env_backend_suite` re-derived it on 2026-08-08
    // ("the death is the WORKER pool, not a file … prefer forks by default"),
    // while this file kept asserting the opposite — so every fresh `npx vitest
    // run` walked into it. That is why the fix belongs HERE and not only in
    // `scripts/vitest.sh`, which has forced `--pool forks` since May: a remedy
    // that lives only in a wrapper protects only the people who know about it.
    //
    // The cost is real and accepted: ~2x wall-clock (≈340s → ≈640s on the full
    // sweep) because each worker pays its own import graph. A suite that
    // finishes slowly beats one that segfaults.
    pool: 'forks',
    // ⛔⛔ NO `maxWorkers` IN THIS FILE. Each project below `extends: true`, so it would inherit
    // the value — and vitest reads a project's own `maxWorkers` BEFORE the command line's
    // (`resolveMaxWorkers`). With `maxWorkers: 10` here, `--maxWorkers 2` ran 10 workers
    // (measured 2026-10-08): the sweep's cap of 6 and `test:ci`'s 4 were silently ignored.
    // Unset, a run takes `--maxWorkers` when given and vitest's default (CPUs − 1) when not.
    // (`minWorkers` went with it: vitest 4 has no such option.)
    // ⚠ vitest copies only some command-line options into projects (`testTimeout`, `pool`,
    // `isolate`, `sequence`, `bail`, `retry`, …; `resolveProjects`). `--hookTimeout` is not
    // one and has no fallback, so `hookTimeout` above wins over the flag.
    /** ⛔ FOUR PROJECTS: most of `packages/`, `backend/` and `apps/` share worker processes; the
     *  rest is isolated. A fifth, `real-chrome`, runs the files that start Chrome after all four
     *  (`LAUNCHES_CHROME`, above).
     *
     *  Isolation (vitest's default) starts every test file in a fresh process that reloads its
     *  whole module graph. Measured 2026-10-08: loading `@recued/contracts` alone costs ~0.5 s
     *  per file (334 modules — 59% of import time in a sample of the backend tests), and the full
     *  suite spent 40% of its worker time importing. With `isolate: false` a worker keeps its
     *  loaded modules for the next file: `packages/` (1,510 files, 6 workers) went 194 s → 95 s,
     *  import 713 s → 121 s, all 31,074 tests green in default AND shuffled file order.
     *
     *  ⚠ THE PRICE IS SHARED STATE. Between files in one worker, vitest restores spies and its
     *  own config, and nothing else. So a `packages/` file that touches process-wide state at all
     *  (`SHARES_PROCESS_STATE`, above) stays isolated. That check reads the TEST FILE only:
     *  module-level state in the code under test, or a helper that stubs on a test's behalf,
     *  is not caught. A failure in a `|no-isolate|` file that passes when run alone is the
     *  first thing to suspect of it.
     *
     *  ⚠ Peak worker memory rose 2.7 → 4.0 GB in that measurement — vitest sets no memory cap
     *  on reused `forks` workers.
     *
     *  🏁 `backend/` SHARES TOO, SINCE 2026-10-09 (`backend-shared`), behind one reset. Tried on
     *  2026-10-08, 60-61 files failed: the composed server installs a process-wide vendor-alias
     *  resolver (`compose-app-context.ts`, into `packages/contracts/src/vendor-alias-registry.ts`)
     *  that reads ITS database and is never removed, so the next file in that worker read a closed
     *  one. That was the whole of it. With the resolver put back after every file
     *  (`backend/server/src/__tests__/helpers/shared-worker-reset.ts`), all 2,102 backend files
     *  passed in default AND shuffled order, in 259 s and 331 s against 477 s isolated (6 workers,
     *  nice 19): import 1,278 s → 241-352 s, test time level at ~1,230 s. (The 10-08 run's test time
     *  had RISEN to 2,310 s — the failures' own cost, which is why that run looked like no gain.)
     *  Worker memory peaked at 1.6 GB, 4.6 GB for all six.
     *  ⛔ 2026-12-22 — with 4 workers on the 24 GB Mac (740 backend files each) two of three full runs
     *  ended unfinished: a worker reached its own 4.2 GB heap limit, the same however busy the Mac is,
     *  and `real-chrome` never started. Every composed server that a test had closed stayed in memory,
     *  22 MB each: its chat queue and its messenger bridge kept a timer that looked at the closed
     *  database, did nothing, and held the server. A worker held 2.8 GB after 67 files. Both timers now
     *  end with their database. Three files that spy on a whole server's database added 600 MB each,
     *  for good, and have a process of their own (`SHARES_PROCESS_STATE`, last line). Since then, over
     *  all 2,952 files with 4 workers: at most 1.8 GB in use, in a worker that ran 1,090 of them.
     *  ⚠ A timer that a new part of the server starts by itself must end with its database too.
     *  🏁 `apps/` SHARES TOO (`apps-shared`, 2026-10-09), and needed no reset: its 448 files ran in
     *  Node with no DOM environment, and all 9,453 tests passed in default AND shuffled order, in
     *  31 s and 30 s against 61 s isolated (6 workers, nice 19; import 245 s → 112 s).
     *  ⚠ A new process-wide setter in server composition needs a line in that reset. Its symptom is
     *  a `|backend-shared|` file failing on what an earlier file left (a closed database, another
     *  test's registry) while passing alone. */
    projects: [
      {
        extends: true,
        test: {
          name: 'isolated',
          include: [
            ...PACKAGES_KEPT_ISOLATED,
            ...BACKEND_KEPT_ISOLATED,
            ...APPS_KEPT_ISOLATED,
            'test/**/*.test.ts',
            'scripts/**/*.test.ts',
          ],
          // A file that starts Chrome runs last, in `real-chrome` (`LAUNCHES_CHROME`), in every project.
          exclude: REAL_CHROME,
          // Each of these files loads what it tests anew, up to the whole server, and its first test waits for that: 6 and 7
          // seconds alone in d-329-chat-check-composition and d-320-connections-argument-composition, past 30 in four busy
          // runs (2026-12-22 and 23). Twelve more files here load it the same way. A hung test still fails.
          testTimeout: 90_000,
          hookTimeout: 90_000,
        },
      },
      {
        extends: true,
        test: {
          name: 'no-isolate',
          include: ['packages/**/*.test.ts'],
          exclude: [...PACKAGES_KEPT_ISOLATED, ...REAL_CHROME],
          isolate: false,
        },
      },
      {
        extends: true,
        test: {
          name: 'backend-shared',
          include: ['backend/**/*.test.ts'],
          exclude: [...BACKEND_KEPT_ISOLATED, ...REAL_CHROME],
          isolate: false,
          setupFiles: ['backend/server/src/__tests__/helpers/shared-worker-reset.ts'],
        },
      },
      {
        extends: true,
        test: {
          name: 'apps-shared',
          include: ['apps/**/*.test.ts'],
          exclude: [...APPS_KEPT_ISOLATED, ...REAL_CHROME],
          isolate: false,
        },
      },
      // After every file above has finished (`LAUNCHES_CHROME`). Isolated, as a file that launches a
      // browser is. ⚠ Only when there is one: an empty `include` would fall back to vitest's default
      // and collect everything a second time.
      ...(REAL_CHROME.length === 0 ? [] : [{
        extends: true as const,
        test: {
          name: 'real-chrome',
          include: REAL_CHROME,
          sequence: { groupOrder: 1 },
        },
      }]),
    ],
  },
});
