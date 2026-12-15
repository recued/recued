import { expect, test, type Page } from '@playwright/test';
import { HARNESS_URL, installFullAppHooks, CHAT_INPUT, CHAT_SEND } from './helpers/full-app.js';
import { installTaskNoteSourceFixture } from './helpers/task-note-source-fixture.js';
import { readRecordChatMessage, selectedRecordsOf } from '../src/chat/record-context.js';
import type { CalendarBookingConflictsResult } from '@recued/contracts';
import { serializeShellRoute, serializeSourceRecordAddress } from '../src/shell/route.js';

installFullAppHooks();
test.use({ viewport: { width: 390, height: 900 }, timezoneId: 'America/Los_Angeles' });
type Fixture = Awaited<ReturnType<typeof installTaskNoteSourceFixture>>;
const title = 'Send the revised proposal <team>';
const reader = (page: Page) => page.locator('.work-entity-booking-detail[data-booking-id]');
const input = (page: Page) => page.locator(`[${CHAT_INPUT}]`);
const chips = (page: Page) => page.locator('[data-chat-selected-records]');
const picker = (page: Page) => page.locator('dialog[data-record-link-insert-dialog]');
const hash = (id = 'booking-one') => serializeShellRoute('data', 'booking', id);
const link = (page: Page, id = 'booking-one') => { const url = new URL(page.url()); url.search = ''; url.hash = hash(id); return url.href; };
const visit = async (page: Page, address: string) => { await page.evaluate(address => { location.hash = address; }, address); };
const boot = async (page: Page, address = hash(), prepare?: (f: Fixture) => void, journey = 'verification') => {
  const sends: Array<Record<string, unknown>> = [];
  const session = { id: 'created', title: 'Booking conversation', created_at: 1, last_active_at: 2, archived: false,
    picker_state: { current: 'self' }, model_routing: { current: 'byok', provider: 'openai', model_id: 'fixture' } };
  const f = await installTaskNoteSourceFixture(page, { searchable: true, caller: async (method, args) => {
    if (method === 'chat.sessions.list') return { result: { sessions: sends.length ? [{ ...session, message_count: sends.length }] : [] } };
    if (method === 'chat.session.create') return { result: { session_id: session.id } };
    if (method === 'chat.session.get') return { result: { ...session, id: args.session_id, plans: [], messages: sends.map((row, i) => ({
      id: 'user-' + i, session_id: args.session_id, role: 'user', content: row.message, ts: 3, target_server: 'self',
      picker_at_send: { display_name: 'Self' }, model_used: { provider: 'openai', model_id: 'fixture' } })) } };
    if (method === 'chat.send') { sends.push(structuredClone(args)); return { result: { turn_id: 'turn-' + sends.length, status: 'succeeded' } }; }
    return undefined;
  } });
  f.seedBooking('booking-one', { title: title }); f.seedBooking('booking-two', { title: 'Another booking' });
  f.seedNote('context-note', { title: 'Context note', body: 'Before SELECT after. Keep this draft.' }); prepare?.(f);
  await page.goto(HARNESS_URL + '?journey=' + journey + '&server_profiles=multiple&settle_reads=1' + address);
  await page.waitForFunction(() => window.__app?.ready === true);
  if (address.startsWith('#data/booking/')) {
    await expect(reader(page)).toHaveAttribute('data-booking-id', decodeURIComponent(address.split('/')[2]!));
    await expect(reader(page).locator('[data-booking-customer-state]')).not.toHaveAttribute('data-booking-customer-state', 'loading');
  }
  return { ...f, sends };
};
const clipboard = async (page: Page, deny = false) => page.addInitScript(deny => {
  const state = { values: [] as string[] };
  Object.assign(window, { __bookingCopies: state });
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (value: string) => {
    state.values.push(value); if (deny) throw new Error('Clipboard unavailable');
  } } });
  document.execCommand = () => false;
}, deny);
const copies = (page: Page) => page.evaluate(() => (window as unknown as { __bookingCopies: { values: string[] } }).__bookingCopies.values);
const chooseBooking = async (page: Page) => {
  await page.getByRole('button', { name: 'Add records', exact: true }).click();
  await picker(page).getByRole('combobox', { name: 'Record type', exact: true }).selectOption('booking');
  await picker(page).getByRole('searchbox', { name: 'Search records', exact: true }).fill(title);
  await picker(page).getByRole('searchbox', { name: 'Search records', exact: true }).press('Enter');
};

for (const desktop of [false, true]) test(desktop
  ? 'shows appointment time, customer and intake together in the short desktop booking reader'
  : 'opens the intake response for the selected booking on demand', async ({ page }) => {
  if (desktop) await page.setViewportSize({ width: 1280, height: 620 });
  const opened: unknown[] = [];
  const f: Fixture = await installTaskNoteSourceFixture(page, { caller: (method, args) => {
    if (method === 'work_entity.get' && args.kind === 'booking' && args.id === 'booking-one') {
      return { result: { entity: { ...f.booking(), _kind: 'booking' }, booking_intake: {
        form_name: 'Service visit details', state: 'received', response_id: 'response-for-this-booking',
      } } };
    }
    if (method === 'reception.record.open') {
      opened.push(args.record_id);
      return { result: { record: { record_id: args.record_id }, answers: [{ label: 'Equipment model', value: 'Model Q <east>' }] } };
    }
    return undefined;
  } });
  try {
    f.seedBooking('booking-one', { title: 'Service visit' });
    await page.goto(HARNESS_URL + '?journey=verification&settle_reads=1' + (desktop ? '#data/booking' : hash()));
    if (desktop) await page.locator('[data-action="open-work-entity-detail"][data-entity-id="booking-one"]').click();
    const pane = reader(page);
    const open = pane.getByRole('button', { name: 'Open intake response', exact: true });
    await expect(pane.getByText('Service visit details · Response received')).toBeVisible();
    if (desktop) {
      for (const item of [pane.getByRole('heading', { name: 'Service visit', exact: true }),
        pane.getByLabel('Appointment time', { exact: true }),
        pane.getByRole('button', { name: 'Edit / reschedule', exact: true }),
        pane.getByRole('button', { name: 'Draft email', exact: true }),
        pane.getByRole('button', { name: 'Open contact', exact: true }), open]) {
        await expect(item).toBeInViewport({ ratio: 1 });
      }
    }
    expect(opened).toEqual([]);
    await open.press('Enter');
    const response = page.getByRole('dialog', { name: 'Service visit details' });
    await expect(response.getByText('Model Q <east>', { exact: true })).toBeVisible();
    expect(opened).toEqual(['response-for-this-booking']);
    if (desktop) {
      await page.setViewportSize({ width: 390, height: 780 });
      await expect(pane).not.toHaveClass(/work-entity-booking-detail--inline/);
    }
    await response.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(open).toBeFocused();
    if (desktop) {
      await page.setViewportSize({ width: 1280, height: 620 });
      await expect(pane).toHaveClass(/work-entity-booking-detail--inline/);
      await expect(open).toBeFocused();
    }
    expect(f.writes).toEqual([]);
  } finally { f.dispose(); }
});

test('desktop booking tools copy the saved facts and link with a stable keyboard return', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 620 });
  await clipboard(page); const f = await boot(page, '#data/booking');
  try {
    await page.locator('[data-action="open-work-entity-detail"][data-entity-id="booking-one"]').click();
    const saved = f.booking(); const pane = reader(page);
    const tools = pane.getByText('Booking tools', { exact: true });
    await expect(pane).toContainText(f.person.name!);
    await tools.press('Enter');
    await pane.getByRole('button', { name: 'Copy summary', exact: true }).press('Enter');
    await expect(reader(page).locator('[data-work-copy-notice]')).toHaveText('Booking summary copied.');
    const summary = (await copies(page))[0]!; expect(summary).toContain(title); expect(summary).toContain('Customer: ' + f.person.name);
    expect(summary).toContain('Saved status: confirmed'); expect(summary).toContain('Starts:'); expect(summary).toContain('Ends:');
    expect(summary).not.toContain(f.person.contact_id!); await expect(reader(page).getByRole('button', { name: 'Copy summary', exact: true })).toBeFocused();
    const copyLink = pane.getByRole('button', { name: 'Copy link', exact: true });
    await copyLink.press('Enter');
    await expect(pane.locator('[data-work-copy-notice]')).toHaveText('Link copied.');
    await expect(copyLink).toBeFocused();
    await page.setViewportSize({ width: 390, height: 780 });
    await expect(pane).not.toHaveClass(/work-entity-booking-detail--inline/);
    await expect(copyLink).toBeFocused();
    await page.setViewportSize({ width: 1280, height: 620 });
    await expect(pane).toHaveClass(/work-entity-booking-detail--inline/);
    await expect(copyLink).toBeFocused();
    await copyLink.press('Escape');
    await expect(tools).toBeFocused();
    await expect(copyLink).toBeHidden();
    await expect(pane).toHaveAttribute('data-booking-id', saved.id);
    expect((await copies(page))[1]).toBe(link(page)); expect(f.booking()).toEqual(saved); expect(f.writes).toEqual([]);
  } finally { f.dispose(); }
});

test('clipboard refusal offers escaped, selected text for manual copying on a phone', async ({ page }, info) => {
  await clipboard(page, true); const f = await boot(page, hash(), f => f.updateBooking('booking-one', { title: 'Keep </textarea><script>raw</script> 二' }));
  try {
    await reader(page).getByRole('button', { name: 'Copy summary', exact: true }).click();
    const fallback = reader(page).getByRole('textbox', { name: 'Booking summary to copy', exact: true });
    await expect(fallback).toBeFocused(); await expect(fallback).toHaveValue((await copies(page))[0]!);
    expect(await fallback.evaluate((node: HTMLTextAreaElement) => [node.selectionStart, node.selectionEnd])).toEqual([0, (await fallback.inputValue()).length]);
    await expect(reader(page).locator('img,script')).toHaveCount(0); await page.screenshot({ path: info.outputPath('booking-copy-manual-phone.png'), fullPage: true });
    expect(f.writes).toEqual([]);
  } finally { f.dispose(); }
});

test('Chat about this opens an editable question with the exact booking attached and sends only on request', async ({ page }, info) => {
  const f = await boot(page);
  try {
    const saved = f.booking(); await reader(page).getByRole('button', { name: 'Chat about this', exact: true }).click();
    await expect(page).toHaveURL(/#chat\/new$/); await expect(input(page)).toHaveValue('What should I know about this booking?');
    await expect(chips(page).getByRole('link', { name: title, exact: true })).toBeVisible(); expect(f.sends).toEqual([]);
    await input(page).fill('What is blocking this booking?'); await page.screenshot({ path: info.outputPath('booking-chat-phone.png'), fullPage: true });
    await page.locator(`[${CHAT_SEND}]`).click(); await expect.poll(() => f.sends.length).toBe(1);
    const context = readRecordChatMessage(String(f.sends[0]!.message))!; expect(context.question).toBe('What is blocking this booking?');
    const records = selectedRecordsOf(context.context); expect(records).toHaveLength(1);
    expect(records[0]!.reference.identity).toBe(JSON.stringify(['booking', saved.id, saved.source_id, saved.source_record_id ?? null, saved.created_at]));
    expect(f.booking()).toEqual(saved); expect(f.writes).toEqual([]);
  } finally { f.dispose(); }
});

test('an open follow-up email stays protected when Chat about this is requested', async ({ page }) => {
  const f = await boot(page);
  try {
    await reader(page).getByRole('button', { name: 'Draft email', exact: true }).click();
    const body = page.getByRole('dialog', { name: 'New mail', exact: true }).locator('[data-form-field="body"]');
    await body.fill('Keep this unfinished email.');
    await expect(body).toBeFocused();
    const before = f.reads.length;
    await reader(page).getByRole('button', { name: 'Chat about this', exact: true }).evaluate(node => (node as HTMLButtonElement).click());
    await expect(body).toBeFocused();
    await expect(body).toHaveValue('Keep this unfinished email.');
    expect(f.reads).toHaveLength(before);
    await expect(page).toHaveURL(/#data\/booking\/booking-one$/); expect(f.sends).toEqual([]); expect(f.writes).toEqual([]);
  } finally { f.dispose(); }
});

test('a slow Chat check is retired when another booking is opened', async ({ page }) => {
  const f = await boot(page);
  try {
    f.hold('work_entity.get', 'booking-one'); await reader(page).getByRole('button', { name: 'Chat about this', exact: true }).click(); await expect.poll(f.waiting).toBe(true);
    await visit(page, hash('booking-two')); await expect(reader(page)).toHaveAttribute('data-booking-id', 'booking-two'); f.release();
    await expect(reader(page)).toContainText('Another booking'); await expect(reader(page).getByRole('button', { name: 'Chat about this', exact: true })).toBeEnabled();
    await expect(page).toHaveURL(/#data\/booking\/booking-two$/); expect(f.sends).toEqual([]);
  } finally { f.dispose(); }
});

test('a replaced booking is refused by the chat action without changing the reader', async ({ page }) => {
  const f = await boot(page);
  try {
    f.removeBooking('booking-one'); f.seedBooking('booking-one', { title: 'Replacement booking' }, Date.parse('2026-11-10T00:00:00Z'));
    await reader(page).getByRole('button', { name: 'Chat about this', exact: true }).click();
    await expect(reader(page).locator('[data-booking-chat-error]')).toContainText('removed or replaced');
    await expect(reader(page)).toContainText(title); await expect(page).toHaveURL(/#data\/booking\/booking-one$/); expect(f.sends).toEqual([]);
  } finally { f.dispose(); }
});

test('Add records finds and previews a booking and preserves its reference through connection recovery', async ({ page }) => {
  const f = await boot(page, '#chat/new', undefined, 'reauth');
  try {
    await input(page).fill('Keep this question.'); await chooseBooking(page);
    await picker(page).getByRole('button', { name: 'Preview ' + title, exact: true }).click();
    const preview = picker(page).getByRole('region', { name: 'Record preview', exact: true }); await expect(preview).toContainText('Saved status:');
    await preview.getByRole('button', { name: 'Add to selection', exact: true }).click();
    await picker(page).getByRole('button', { name: 'Use 1 record', exact: true }).click(); await expect(input(page)).toHaveValue('Keep this question.');
    await expect(chips(page)).toContainText(title);
    await page.evaluate(() => window.__app.forceReauth());
    const reconnect = page.getByRole('form', { name: 'Reconnect this browser', exact: true }); await expect(reconnect).toBeVisible();
    await reconnect.locator('#webclient-pair-code-input-code').fill('PAIR5678');
    await reconnect.locator('#webclient-pair-code-input-recovery-0').fill(`${Array(23).fill('abandon').join(' ')} art`);
    await reconnect.getByRole('button', { name: /^Reconnect (?:this browser|in this tab)$/ }).click();
    await expect(input(page)).toHaveValue('Keep this question.'); await expect(chips(page)).toContainText(title);
    await page.locator(`[${CHAT_SEND}]`).click(); await expect.poll(() => f.sends.length).toBe(1);
    expect(selectedRecordsOf(readRecordChatMessage(String(f.sends[0]!.message))!.context)[0]!.reference.target).toMatchObject({ tab: 'booking', id: 'booking-one' });
    expect(f.writes).toEqual([]);
  } finally { f.dispose(); }
});

test('pasted booking links can be previewed, attached and rechecked before Send refuses a replacement', async ({ page }) => {
  const f = await boot(page, '#chat/new');
  try {
    const question = 'Check this booking: ' + link(page); await input(page).fill(question);
    const suggestion = page.locator('[data-chat-record-link-suggestion]');
    await expect(suggestion).toContainText('Attach the booking');
    await suggestion.locator('[data-record-link-suggestion-attach]').click(); await expect(chips(page)).toContainText(title);
    await chips(page).getByRole('button', { name: 'Preview ' + title, exact: true }).click();
    const preview = page.locator('dialog[data-chat-record-preview-dialog]'); await expect(preview).toContainText('Saved status:');
    await preview.getByRole('button', { name: 'Close preview', exact: true }).click();
    f.removeBooking('booking-one'); f.seedBooking('booking-one', { title: 'Replacement booking' }, Date.parse('2026-11-10T00:00:00Z'));
    await page.locator(`[${CHAT_SEND}]`).click(); await expect(chips(page).locator('[data-chat-record-check-summary]')).toContainText('needs attention');
    await expect(input(page)).toHaveValue(question); expect(f.sends).toEqual([]); expect(f.writes).toEqual([]);
  } finally { f.dispose(); }
});

test('universal search resolves a pasted booking link, previews it and returns to the exact search', async ({ page }) => {
  const f = await boot(page, '#data/search');
  try {
    const query = page.getByRole('searchbox', { name: 'Search everything', exact: true }), href = link(page); await query.fill(href);
    const result = page.locator('[data-exact-record-link]'); await expect(result).toContainText(title);
    await result.getByRole('button', { name: 'Preview ' + title, exact: true }).click();
    const preview = page.locator('dialog[data-record-result-preview-dialog]'); await expect(preview).toContainText('Saved status:');
    await preview.getByRole('button', { name: 'Open booking', exact: true }).click(); await expect(reader(page)).toContainText(title);
    await page.goBack(); await expect(query).toHaveValue(href); await expect(result.getByRole('link', { name: 'Open booking ' + title, exact: true })).toBeFocused();
    expect(f.writes).toEqual([]);
  } finally { f.dispose(); }
});

test('a booking link inserted into a note preserves the unfinished text and opens with a return to that note', async ({ page }) => {
  const f = await boot(page, '#data/note/context-note');
  try {
    await page.locator('.work-entity-note-reader').getByRole('button', { name: 'Edit', exact: true }).click();
    const body = page.locator('.work-entity-dialog-form [data-form-field="body"]');
    await body.evaluate((node: HTMLTextAreaElement) => { node.focus(); const at = node.value.indexOf('SELECT'); node.setSelectionRange(at, at + 6); });
    await page.getByRole('button', { name: 'Insert record link', exact: true }).click();
    await picker(page).getByRole('searchbox', { name: 'Search records', exact: true }).fill(link(page));
    await picker(page).getByRole('searchbox', { name: 'Search records', exact: true }).press('Enter');
    await picker(page).getByRole('button', { name: 'Insert link to ' + title, exact: true }).click();
    await expect(body).toHaveValue('Before ' + link(page) + ' after. Keep this draft.'); await expect(body).toBeFocused(); expect(f.writes).toEqual([]);
    await page.locator('.work-entity-dialog-form').getByRole('button', { name: 'Save', exact: true }).click();
    await page.locator('.work-entity-note-reader').getByRole('button', { name: 'Formatted', exact: true }).click();
    await page.locator('.work-entity-note-reader').getByRole('link', { name: link(page), exact: true }).click();
    await expect(reader(page)).toContainText(title); await reader(page).getByRole('button', { name: 'Back to note', exact: true }).click();
    await expect(page.locator('.work-entity-note-reader')).toContainText('Keep this draft.'); expect(f.writes).toHaveLength(1);
  } finally { f.dispose(); }
});

test('a saved read-only booking can be copied and discussed without write authority', async ({ page }) => {
  await clipboard(page); const f = await boot(page, hash(), f => { f.registerSource('other.booking', 'booking', false); f.updateBooking('booking-one', { source_id: 'other.booking' }); });
  try {
    await reader(page).getByRole('button', { name: 'Copy summary', exact: true }).click(); expect((await copies(page))[0]).toContain('Customer: ' + f.person.name);
    await reader(page).getByRole('button', { name: 'Chat about this', exact: true }).click(); await expect(chips(page)).toContainText(title);
    expect(f.sends).toEqual([]); expect(f.writes).toEqual([]);
  } finally { f.dispose(); }
});

test('universal booking search previews and opens the reader and returns to the same query, type and control', async ({ page }, info) => {
  const f = await boot(page, '#data/search');
  try {
    const query = page.getByRole('searchbox', { name: 'Search everything', exact: true }); await query.fill('revised');
    const group = page.locator('[data-work-search-group="booking"]'); await expect(group).toContainText(title);
    await page.getByRole('combobox', { name: 'Result type', exact: true }).selectOption('booking');
    await expect(page.locator('[data-work-search-group="note"]')).toHaveCount(0);
    await group.getByRole('button', { name: 'Preview ' + title, exact: true }).click();
    const preview = page.locator('dialog[data-record-result-preview-dialog]'); await expect(preview).toContainText('Saved status: confirmed');
    await page.screenshot({ path: info.outputPath('booking-search-preview-phone.png'), fullPage: true });
    await preview.getByRole('button', { name: 'Open booking', exact: true }).click(); await expect(reader(page)).toHaveAttribute('data-booking-id', 'booking-one');
    await reader(page).getByRole('button', { name: 'Back to search', exact: true }).click();
    await expect(query).toHaveValue('revised'); await expect(page.getByRole('combobox', { name: 'Result type', exact: true })).toHaveValue('booking');
    await expect(group.locator('[data-recued-data-action="universal-search-open-work"][data-search-work-id="booking-one"]')).toBeFocused(); expect(f.writes).toEqual([]);
  } finally { f.dispose(); }
});

test('booking search pages beyond the first five results', async ({ page }) => {
  const f = await boot(page, '#data/search', f => { for (let i = 0; i < 8; i++) f.seedBooking('page-' + i, { title: 'Paged consultation ' + i }); });
  try {
    const query = page.getByRole('searchbox', { name: 'Search everything', exact: true }); await query.fill('Paged');
    const group = page.locator('[data-work-search-group="booking"]'), rows = group.locator('[data-recued-data-action="universal-search-open-work"]'); await expect(rows).toHaveCount(5);
    await group.getByRole('button', { name: 'More bookings', exact: true }).click(); await expect(rows).toHaveCount(8); expect(f.writes).toEqual([]);
  } finally { f.dispose(); }
});

for (const destination of ['search', 'booking'] as const) test(`a delayed booking preview cannot repaint a newer ${destination} selection`, async ({ page }) => {
  const f = await boot(page, '#data/search');
  try {
    const query = page.getByRole('searchbox', { name: 'Search everything', exact: true }); await query.fill('revised');
    const group = page.locator('[data-work-search-group="booking"]'); await expect(group).toContainText(title);
    f.hold('work_entity.get', 'booking-one'); await group.getByRole('button', { name: 'Preview ' + title, exact: true }).click(); await expect.poll(f.waiting).toBe(true);
    const preview = page.locator('dialog[data-record-result-preview-dialog]'); await preview.getByRole('button', { name: 'Close preview', exact: true }).click();
    if (destination === 'search') await query.fill('Another'); else await visit(page, hash('booking-two'));
    f.release(); await expect(preview).toHaveCount(0);
    if (destination === 'search') { await expect(query).toHaveValue('Another'); await expect(page.locator('[data-work-search-group="booking"]')).toContainText('Another booking'); }
    else { await expect(reader(page)).toHaveAttribute('data-booking-id', 'booking-two'); await expect(reader(page)).toContainText('Another booking'); }
    expect(f.writes).toEqual([]);
  } finally { f.dispose(); }
});

test('browser Back protects an email drafted from a search booking and restores the search after acceptance', async ({ page }) => {
  const f = await boot(page, '#data/search');
  try {
    const query = page.getByRole('searchbox', { name: 'Search everything', exact: true }); await query.fill('revised');
    await page.locator('[data-work-search-group="booking"] [data-recued-data-action="universal-search-open-work"][data-search-work-id="booking-one"]').click();
    await expect(reader(page)).toHaveAttribute('data-booking-id', 'booking-one'); await reader(page).getByRole('button', { name: 'Draft email', exact: true }).click();
    const body = page.getByRole('dialog', { name: 'New mail', exact: true }).locator('[data-form-field="body"]'); await body.fill('Keep this unfinished email.');
    const prompts: string[] = [], current = await page.evaluate(() => location.hash);
    page.once('dialog', dialog => { prompts.push(dialog.message()); void dialog.dismiss(); }); await page.goBack();
    await expect.poll(() => prompts.length).toBe(1); await expect(body).toHaveValue('Keep this unfinished email.'); expect(await page.evaluate(() => location.hash)).toBe(current);
    page.once('dialog', dialog => { prompts.push(dialog.message()); void dialog.accept(); }); await page.goBack(); await expect.poll(() => prompts.length).toBe(2); await expect(query).toHaveValue('revised');
    await expect(page.getByRole('dialog', { name: 'New mail', exact: true })).toHaveCount(0); expect(f.sends).toEqual([]); expect(f.writes).toEqual([]);
  } finally { f.dispose(); }
});

test('an older server reports booking search as unavailable while keeping the other result kinds usable', async ({ page }) => {
  const f = await boot(page, '#data/search', f => f.fixtureCaller((method) => method === 'work_entity.search' ? { result: { groups: ['task', 'note', 'project', 'commitment'].map(kind => ({ kind, matches: kind === 'task' ? [{ id: 'task-one', title: 'Consultation task', excerpt: '', source_id: 'recued.task', source_label: 'Recued', updated_at: 100, stale: false, pending_write: false }] : [], more: false, offset: 0 })) } } : undefined));
  try {
    await page.getByRole('searchbox', { name: 'Search everything', exact: true }).fill('consultation');
    const type = page.getByRole('combobox', { name: 'Result type', exact: true });
    await expect(type.locator('option[value="booking"]')).toContainText('Unavailable');
    const task = page.locator('[data-work-search-group="task"]').getByRole('button', { name: /^Consultation task/ });
    await expect(task).toBeVisible();
    await type.selectOption('booking');
    const group = page.locator('[data-work-search-group="booking"]');
    await expect(group.getByRole('alert')).toContainText('Update your Recued server');
    await type.selectOption('all');
    await expect(task).toBeVisible();
    expect(f.writes).toEqual([]);
  } finally { f.dispose(); }
});


test('reviews calendar conflicts, opens each exact record, and refreshes after the event moves', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 620 });
  const start = Date.parse('2026-11-01T09:30:12.345Z'), end = start + 3_600_000;
  const checked = Date.parse('2026-10-31T18:00:00Z');
  const reviews: unknown[] = [];
  let snapshot: CalendarBookingConflictsResult;
  const f = await installTaskNoteSourceFixture(page, { bookingCalendarConflicts: true, caller(method, args) {
    if (method !== 'collection.calendar.booking.conflicts') return undefined;
    reviews.push(args);
    return { result: snapshot };
  } });
  const booking = f.seedBooking('conflicting-booking', { title: 'Customer consultation', slot_start_at: start, slot_end_at: end });
  const event = f.source('calendar', 'work');
  snapshot = { checked_at: checked, timezone: 'America/Los_Angeles', bookings_checked: 1, truncated: false,
    sources: [
      { slug: 'work', name: 'Work calendar', status: 'synced', last_synced_at: checked },
      { slug: 'home', name: 'Home calendar', status: 'unavailable', last_synced_at: null },
    ],
    conflicts: [{
      booking: { id: booking.id, title: booking.title, start_at: start, end_at: end },
      events: [{ slug: event.collectionSlug, record_id: event.recordId, summary: 'Exact work occurrence',
        start_at: start, end_at: end, is_all_day: false }],
    }],
  };
  const listUrl = HARNESS_URL + '?journey=verification&server_profiles=multiple&settle_reads=1#data/booking';
  const check = async () => {
    await page.getByRole('button', { name: 'Check calendar conflicts', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Calendar conflicts', exact: true });
    await expect(dialog.getByRole('status', { name: 'Calendar check status' })).toHaveText('1 booking has calendar overlaps.');
    return dialog;
  };
  try {
    await page.goto(listUrl);
    const dialog = await check();
    await expect(dialog.getByRole('region', { name: 'Calendar source warnings', exact: true })).toContainText('Home calendar · Could not be checked');
    await expect(dialog.getByRole('button', { name: /^Customer consultation/ })).toBeInViewport();
    await expect(dialog.getByRole('link', { name: 'Exact work occurrence', exact: true })).toBeInViewport();
    await dialog.getByRole('link', { name: 'Open booking', exact: true }).click();
    await expect(reader(page)).toHaveAttribute('data-booking-id', booking.id);

    await visit(page, '#data/booking');
    const again = await check();
    await again.getByRole('link', { name: 'Exact work occurrence', exact: true }).click();
    await expect.poll(() => new URL(page.url()).hash).toBe(serializeSourceRecordAddress(event));
    await expect(page.locator('.calendar-event')).toContainText('Exact work occurrence');

    await visit(page, '#data/booking');
    const final = await check();
    snapshot = { ...snapshot, conflicts: [] };
    await final.getByRole('button', { name: 'Check again', exact: true }).click();
    await expect(final.getByRole('status', { name: 'Calendar check status' })).toHaveText('No overlaps found in the calendar data checked.');
    await expect(final.getByRole('link', { name: 'Exact work occurrence', exact: true })).toHaveCount(0);
    const trigger = page.getByRole('button', { name: 'Check calendar conflicts', exact: true });
    await final.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(trigger).toBeFocused();
    expect(reviews).toEqual(Array(4).fill({ timezone: 'America/Los_Angeles' }));
    expect(f.booking(booking.id)).toEqual(booking);
  } finally { f.dispose(); }
});

test.describe('calendar conflicts on touch', () => {
  test.use({ viewport: { width: 390, height: 620 }, hasTouch: true, isMobile: true });

  test('keeps the selected booking and last successful check through a failed refresh', async ({ page }) => {
    const checkedAt = Date.parse('2026-12-08T15:00:00Z');
    const hour = 3_600_000;
    let requests = 0;
    let release!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; });
    let snapshot: CalendarBookingConflictsResult;
    const f = await installTaskNoteSourceFixture(page, { bookingCalendarConflicts: true, async caller(method) {
      if (method !== 'collection.calendar.booking.conflicts') return undefined;
      requests++;
      if (requests === 2) {
        await held;
        return { error: { code: 'unavailable', message: 'The calendar check did not finish.' } };
      }
      return { result: snapshot };
    } });
    try {
      snapshot = {
        checked_at: checkedAt, timezone: 'America/Los_Angeles', bookings_checked: 18, truncated: false,
        sources: [
          { slug: 'work', name: 'Work calendar', status: 'synced', last_synced_at: checkedAt },
          { slug: 'home', name: 'Home calendar', status: 'unavailable', last_synced_at: null },
        ],
        conflicts: Array.from({ length: 18 }, (_, i) => {
          const start = checkedAt + (i + 1) * 8 * hour;
          const title = `Customer consultation ${i + 1}`;
          const booking = f.seedBooking(`conflict-${i + 1}`, { title, slot_start_at: start, slot_end_at: start + hour });
          return { booking: { id: booking.id, title, start_at: start, end_at: start + hour }, events: [
            { slug: 'work', record_id: `event-${i + 1}`, summary: `Work appointment ${i + 1}`, start_at: start, end_at: start + hour, is_all_day: false },
          ] };
        }),
      };
      await page.goto(`${HARNESS_URL}?journey=verification&server_profiles=multiple&settle_reads=1#data/booking`);
      const trigger = page.getByRole('button', { name: 'Check calendar conflicts', exact: true });
      await trigger.click();
      const dialog = page.getByRole('dialog', { name: 'Calendar conflicts', exact: true });
      const coverage = dialog.getByRole('region', { name: 'Calendar source warnings', exact: true });
      await expect(coverage.getByText('Home calendar · Could not be checked', { exact: true })).toBeInViewport();
      const time = dialog.locator('time');
      await expect(time).toHaveAttribute('datetime', new Date(checkedAt).toISOString());
      const list = dialog.getByRole('list', { name: 'Conflicting bookings', exact: true });
      const booking = list.getByRole('button', { name: /^Customer consultation 12\b/ });
      await booking.scrollIntoViewIfNeeded();
      const position = () => list.evaluate(el => el.parentElement!.scrollTop);
      const initialTop = await position();
      expect(initialTop).toBeGreaterThan(0);
      await booking.click();
      const selected = dialog.getByRole('heading', { name: 'Customer consultation 12', exact: true });
      const event = dialog.getByRole('link', { name: 'Work appointment 12', exact: true });
      await expect(selected).toBeFocused();
      await expect(list).toBeHidden();
      const refresh = dialog.getByRole('button', { name: 'Check again', exact: true });
      await refresh.click();
      await expect(refresh).toHaveAttribute('aria-busy', 'true');
      await expect.poll(() => requests).toBe(2);
      await expect(event).toBeVisible();
      await expect(time).toHaveAttribute('datetime', new Date(checkedAt).toISOString());
      await expect(coverage).toBeInViewport();
      release();
      const error = dialog.getByRole('alert');
      await expect(error).toContainText('The calendar check did not finish.');
      await expect(error).toBeInViewport();
      await expect(refresh).toBeFocused();
      await expect(event).toBeVisible();
      await expect(time).toHaveAttribute('datetime', new Date(checkedAt).toISOString());

      const later = checkedAt + hour;
      snapshot = { ...snapshot, checked_at: later,
        conflicts: snapshot.conflicts.map((entry, i) => i === 11
          ? { ...entry, events: entry.events.map(item => ({ ...item, summary: 'Updated work appointment' })) } : entry) };
      await refresh.click();
      await expect(dialog.getByRole('link', { name: 'Updated work appointment', exact: true })).toBeVisible();
      await expect(selected).toBeVisible();
      await expect(time).toHaveAttribute('datetime', new Date(later).toISOString());
      await expect(error).toBeHidden();
      await dialog.getByRole('button', { name: 'Back to conflicts', exact: true }).click();
      await expect(booking).toBeFocused();
      await expect.poll(position).toBe(initialTop);
      await dialog.getByRole('button', { name: 'Close', exact: true }).click();
      await expect(trigger).toBeFocused();
      expect(requests).toBe(3);
    } finally {
      release();
      f.dispose();
    }
  });
});
