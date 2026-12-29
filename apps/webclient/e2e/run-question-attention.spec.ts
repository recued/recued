/** D-402 slice F3d (and F3, H4a) — the question before a run, as the owner answers it, in a real browser:
 *  the Attention popover the bell opens, and the Approvals page its "Open approvals" leads to. The rows are
 *  the server's own (`handlePendingAsks` over the asks `handleExecute` raised in `d-402-run-question.test.ts`
 *  and `d-402-browser-check.test.ts`, 2026-11-18): an AI app's run, named by the owner's name for its key,
 *  and a chat's run that names its two browsers. Each surface is mounted as the webclient mounts it, with its
 *  own styles: the popover injects its own, the Approvals route injects `APPROVALS_ROUTE_STYLES`. */

import { expect, test, type Page } from '@playwright/test';
import { build, type BuildOptions } from 'esbuild';
import { readFile } from 'node:fs/promises';
import { untilRead } from './helpers/second-click.js';

const esbuild: BuildOptions = { bundle: true, write: false, platform: 'browser', format: 'esm', target: 'es2022',
  resolveExtensions: ['.ts', '.tsx', '.mjs', '.js', '.json'], tsconfig: 'apps/webclient/tsconfig.json', logLevel: 'silent' };
const ANSWERS = [
  { id: 'run_once', label: 'Yes, this time' }, { id: 'run_always', label: 'Always, for this recipe' },
  { id: 'run_each_step', label: 'Ask me at each step' }, { id: 'run_no', label: 'No' },
];
const APP = { ask_id: 'ask-app', title: 'Run “Add a morning note”?',
  text: 'Claude Desktop asks to run it. Without asking, it will: add a note.', options: ANSWERS };
// Ruling 19 (2026-12-22): an AI app's email, as `d-402-run-question-shows.test.ts` has the server ask about it.
const BODY = `Hi Dana,\n\nYour table for six is booked for 7 pm on Friday.\n\n${'We kept the corner by the window for you. '.repeat(24)}\n\nJuniper Kitchens`;
const EMAIL = { ask_id: 'ask-email', title: 'Run “Send a composed email”?',
  text: `Claude asks to run it. Without asking, it will: send an email to dana@example.com.\n\n- Subject: Your table on Friday\n- From: office@juniperkitchens.example (IMAP)\n- To: dana@example.com\n- Body: ${BODY.replace(/\s+/gu, ' ')}`
    + '\n\n“Always, for this recipe” also lets later runs go ahead without asking, even when these details change.',
  details: [{ label: 'subject', value: 'Your table on Friday' }, { label: 'from', value: 'office@juniperkitchens.example (IMAP)' },
    { label: 'to', value: 'dana@example.com' }, { label: 'body', value: BODY }], options: ANSWERS };
const TWO_BROWSERS = { ask_id: 'ask-chat', title: 'Run “Read in two browsers”?',
  text: 'Your chat asks to run it. Without asking, it will: act in Home on b.example. In Work it reads a.example. '
    + 'What it reads in Work is used in Home.', options: ANSWERS };

/** Nine held clicks on a page, as `buildPreflightAsk` writes one, for a list longer than the bell's. */
const MANY = Array.from({ length: 9 }, (_, n) => ({ ask_id: `held-${String(n + 1)}`, title: `Approve: Click on page ${String(n + 1)}`,
  text: `"Click on page ${String(n + 1)}" is waiting for your approval.\nWrite actions change data outside Recued, so Recued held it for you.\n`
    + 'Technical: recipe click-web-element, step click, action dom-click.\n\n“Allow on youtube.com for this session” stops asking about clicks on '
    + 'youtube.com in this conversation, for up to 8 hours. “Always allow on youtube.com” stops asking about them in all your chats, until you '
    + 'end it under Contracts.\n\nApprove?',
  details: [{ label: 'page', value: 'The page the owner opened' }, { label: 'ref', value: 'The button beside it' }],
  options: [{ id: 'approve', label: 'Approve' }, { id: 'allow_site_session', label: 'Allow on youtube.com for this session' },
    { id: 'allow_site_always', label: 'Always allow on youtube.com' }, { id: 'allow_request', label: 'Don’t ask about browser actions in this chat' },
    { id: 'deny', label: 'Deny' }] }));

/** The two rows, waiting 1 and 4 minutes, or the email's alone; each answer kept, and its row gone once answered. */
const STATE = `
  const now = Date.now();
  let open = location.hash === '#email' ? [{ ...${JSON.stringify(EMAIL)}, created_at: now - 60_000 }] : [{ ...${JSON.stringify(APP)}, created_at: now - 60_000 }, { ...${JSON.stringify(TWO_BROWSERS)}, created_at: now - 240_000 }];
  if (location.hash === '#many') open = ${JSON.stringify(MANY)}.map((ask, n) => ({ ...ask, created_at: now - n * 60_000 })).slice(1);
  window.__arrives = () => { open = [{ ...${JSON.stringify(MANY[0])}, created_at: now }, ...open]; };
  window.__answers = [];
  const list = async () => ({ asks: open });
  const answer = async (args) => { window.__answers.push(args); open = open.filter((ask) => ask.ask_id !== args.ask_id); return { ok: true }; };
`;
const bundles: Record<'popover' | 'approvals', string> = { popover: '', approvals: '' };
let tokens: string;
test.beforeAll(async () => {
  bundles.popover = (await build({ ...esbuild, stdin: { resolveDir: process.cwd(), contents: `
    import { mountApprovalAttentionPopover } from './apps/webclient/src/attention/approval-attention-popover.ts';
    ${STATE}
    const handle = mountApprovalAttentionPopover({ host: document.getElementById('app'), document,
      runApprovalList: async () => ({ approvals: [] }),
      runApprovalResolve: async (args) => ({ approval_id: args.approval_id, accepted: true }),
      runApprovalSubscribe: async () => ({ approvals: [], seq: 1 }),
      runPendingAsksList: list, runPendingAskSubmitAnswer: answer });
    await handle.refreshAsks();
    handle.open();
    window.__refresh = () => handle.refreshAsks();
    document.body.dataset.ready = 'true';
  ` } })).outputFiles![0]!.text;
  bundles.approvals = (await build({ ...esbuild, stdin: { resolveDir: process.cwd(), contents: `
    import { mountAsksPanel } from './apps/webclient/src/approvals/asks-panel.ts';
    import { APPROVALS_ROUTE_STYLES } from './apps/webclient/src/approvals/bootstrap-approvals-route.ts';
    ${STATE}
    const style = document.createElement('style');
    style.textContent = APPROVALS_ROUTE_STYLES;
    document.head.appendChild(style);
    const panel = mountAsksPanel({ host: document.getElementById('app'), document, runList: list, runSubmitAnswer: answer });
    await panel.whenLoaded();
    document.body.dataset.ready = 'true';
  ` } })).outputFiles![0]!.text;
  tokens = await readFile('packages/ui-shared/src/theme/tokens.css', 'utf8');
});

const open = async (page: Page, surface: keyof typeof bundles, hash = '') => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.route(`**/run-question-${surface}.js`, (route) => route.fulfill({ contentType: 'text/javascript', body: bundles[surface] }));
  await page.route(`**/run-question-${surface}.html`, (route) => route.fulfill({ contentType: 'text/html', body: `<!doctype html><html><head>
    <meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${tokens}
    body{margin:0;font-family:system-ui,sans-serif;color:var(--fg);background:var(--bg)} #app{padding:8px 16px}</style></head>
    <body><main id="app"></main><script type="module" src="/run-question-${surface}.js"></script></body></html>` }));
  await page.goto(`/run-question-${surface}.html${hash}`);
  await expect(page.locator('body')).toHaveAttribute('data-ready', 'true');
  return errors;
};

const SURFACES = [
  { surface: 'popover' as const, row: '[data-recued-attention-gateway-ask]', answer: (id: string) => `[data-option-id="${id}"]` },
  { surface: 'approvals' as const, row: '[data-recued-ask-card]', answer: (id: string) => `[data-recued-ask-option="${id}"]` },
];

for (const { surface, row, answer } of SURFACES) {
  for (const width of [390, 1280]) {
    test(`${surface}: an AI app's run asked by the app's name, and a run in two browsers, each with its four answers, at ${width}px`,
      async ({ page }, info) => {
        await page.setViewportSize({ width, height: 844 });
        await page.emulateMedia({ colorScheme: width === 390 ? 'dark' : 'light' });
        const errors = await open(page, surface);
        const app = page.locator(row, { hasText: 'Claude Desktop asks to run it' });
        const chat = page.locator(row, { hasText: 'Your chat asks to run it' });
        await expect(app).toContainText(APP.title);
        await expect(app).toContainText(APP.text);
        await expect(chat).toContainText(TWO_BROWSERS.text);
        for (const card of [app, chat]) {
          for (const { id, label } of ANSWERS) {
            const button = card.locator(answer(id));
            await expect(button).toHaveText(label);
            await expect(button).toBeVisible();
            const box = (await button.boundingBox())!;
            // Every answer whole and inside the page; a finger's height on a phone.
            expect(box.x).toBeGreaterThanOrEqual(0);
            expect(box.x + box.width).toBeLessThanOrEqual(width);
            if (width === 390) expect(box.height).toBeGreaterThanOrEqual(44);
            expect(await button.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
          }
        }
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
        await page.screenshot({ path: info.outputPath(`run-question-${surface}-${width}.png`), fullPage: true });
        // "Always" allows more than this one time, so it asks for a second click, whole on its own button; the owner
        // can still take another answer.
        const always = app.locator(answer('run_always'));
        await always.click();
        await expect(always).toHaveText('Confirm: Always, for this recipe');
        await expect(always).toBeFocused();
        await expect(app).toContainText('This allows more than this one time. Confirm only if you mean it.');
        const asked = (await always.boundingBox())!;
        expect([asked.x >= 0, asked.x + asked.width <= width]).toEqual([true, true]);
        await page.screenshot({ path: info.outputPath(`run-question-${surface}-${width}-confirm.png`), fullPage: true });
        // "Yes, this time" on the app's question answers that question alone, and its row goes.
        await app.locator(answer('run_once')).click();
        await expect.poll(() => page.evaluate(() => (window as unknown as { __answers: unknown[] }).__answers))
          .toEqual([{ ask_id: 'ask-app', option_id: 'run_once' }]);
        await expect(app).toHaveCount(0);
        await expect(chat).toHaveCount(1);
        expect(errors).toEqual([]);
      });
  
    test(`${surface}: an AI app's email is read whole before the button that sends it, at ${width}px`, async ({ page }, info) => {
      await page.setViewportSize({ width, height: 844 });
      await page.emulateMedia({ colorScheme: width === 390 ? 'dark' : 'light' });
      const errors = await open(page, surface, '#email');
      const card = page.locator(row);
      const said = card.getByText('it will: send an email to dana@example.com.');
      const body = card.locator('dd', { hasText: 'Your table for six is booked' });
      const always = card.getByText('even when these details change.');
      const yes = card.locator(answer('run_once'));
      // Whole, with its line breaks, once.
      expect(await body.evaluate((el) => el.textContent)).toBe(BODY);
      expect(await body.evaluate((el) => (el as HTMLElement).innerText.split('\n').length)).toBeGreaterThan(4);
      await expect(card).not.toContainText('- Subject:');
      await expect(card.locator('dt')).toHaveText(['Subject', 'From', 'To', 'Body']);
      // In reading order, the button last; nothing cut, nothing past the page's edge.
      const tops = await Promise.all([said, body, always, yes].map(async (part) => (await part.boundingBox())!.y));
      expect([...tops].sort((a, b) => a - b)).toEqual(tops);
      expect(await body.evaluate((el) => el.scrollHeight <= el.clientHeight + 1 && el.scrollWidth <= el.clientWidth + 1)).toBe(true);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      await yes.scrollIntoViewIfNeeded();
      await page.screenshot({ path: info.outputPath(`email-${surface}-${width}.png`), fullPage: true });
      await yes.click();
      await expect.poll(() => page.evaluate(() => (window as unknown as { __answers: unknown[] }).__answers))
        .toEqual([{ ask_id: 'ask-email', option_id: 'run_once' }]);
      expect(errors).toEqual([]);
    });
  }
}

// 2026-12-26 — one click gives a plain yes, so whatever the first click changes, no other answer may come to stand under the
// pointer: the second click, given where the first was, is the answer it asks about.
for (const { surface, row, answer } of SURFACES) {
  for (const width of [390, 1280]) {
    test(`${surface}: the button that asks again stays under the pointer, far down the list, at ${width}px`, async ({ page }, info) => {
      await page.setViewportSize({ width, height: 844 });
      const errors = await open(page, surface, '#many');
      const card = page.locator(row, { hasText: 'Approve: Click on page 6' });
      // With something unfolded in it, as an owner reads it.
      if (surface === 'popover') await card.locator('summary').first().click();
      let at = { x: 0, y: 0 };
      const under = () => page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.closest('button')?.textContent?.trim(), at);
      for (const { id, label } of [MANY[0]!.options[1]!, MANY[0]!.options[3]!, MANY[0]!.options[2]!]) {
        const button = card.locator(answer(id));
        await button.scrollIntoViewIfNeeded();
        const box = (await button.boundingBox())!;
        // Near its far end: a button that moved, or wrapped onto another line, is not there any more.
        at = { x: box.x + box.width - 12, y: box.y + box.height / 2 };
        await page.mouse.click(at.x, at.y);
        await expect(button).toHaveText(`Confirm: ${label}`);
        expect(await under(), label).toBe(`Confirm: ${label}`);
        await untilRead(page);
      }
      await page.screenshot({ path: info.outputPath(`asks-again-${surface}-${width}.png`) });
      if (surface === 'popover') {
        await page.evaluate(async () => {
          const w = window as unknown as { __arrives: () => void; __refresh: () => Promise<void> };
          w.__arrives(); await w.__refresh();
        });
        await expect(page.locator(row, { hasText: 'Approve: Click on page 1' })).toHaveCount(1);
        expect(await under()).toBe('Confirm: Always allow on youtube.com');
      }
      await page.mouse.click(at.x, at.y);
      await expect.poll(() => page.evaluate(() => (window as unknown as { __answers: unknown[] }).__answers))
        .toEqual([{ ask_id: 'held-6', option_id: 'allow_site_always' }]);
      expect(errors).toEqual([]);
    });
  }
}
