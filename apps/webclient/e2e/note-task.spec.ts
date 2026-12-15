import { expect, test, type Page } from '@playwright/test';
import { readNoteChecklist } from '@recued/contracts';
import { HARNESS_URL, installFullAppHooks } from './helpers/full-app.js';
import { installTaskNoteSourceFixture } from './helpers/task-note-source-fixture.js';
import { installTaskReaderFixture } from './helpers/task-reader-fixture.js';
import { serializeShellRoute } from '../src/shell/route.js';

installFullAppHooks();
test.use({ viewport: { width: 390, height: 900 }, timezoneId: 'America/Los_Angeles' });
type Fixture = Awaited<ReturnType<typeof installTaskNoteSourceFixture>>;
const body = '# Launch notes\n\nneedle first\n\n' + 'Saved meeting context.\n\n'.repeat(90) + '## Decisions\n\nneedle last\n\nKeep <script>raw</script> text 二.';
const note = (page: Page) => page.locator('.work-entity-note-reader');
const editor = (page: Page) => page.locator('.work-entity-dialog[data-kind="task"][data-mode="create"]');
const task = (page: Page) => page.locator('.work-entity-task-reader');
const trigger = (page: Page) => note(page).locator('[data-action="create-note-task"]');
const openCreated = (page: Page) => note(page).getByRole('button', { name: 'Open task', exact: true });
const made = (f: Fixture) => f.tasks().filter(row => !['task-one', 'task-two'].includes(row.id));
const route = (page: Page, hash: string) => page.evaluate(hash => window.__app.setHash(hash), hash);
const boot = async (page: Page, prepare?: (f: Fixture) => void, id = 'note-one', hash = serializeShellRoute('data', 'note', id)) => {
  const f = await installTaskNoteSourceFixture(page);
  f.seedNote(id, { title: 'Launch notes <img src=x>', body, related_contact_ids: [f.person.contact_id!], related_project_ids: ['project-one'] });
  f.seedNote('note-other', { title: 'Other saved note', body: 'Separate note text.' }); f.registerSource('other.task', 'task'); prepare?.(f);
  await page.goto(`${HARNESS_URL}?journey=verification&server_profiles=multiple${hash}`);
  await page.waitForFunction(() => window.__app?.ready === true);
  if (hash === '#data/search') await expect(page.getByRole('searchbox', { name: 'Search everything', exact: true })).toBeVisible();
  else await expect(note(page)).toHaveAttribute('data-note-id', id);
  return f;
};
const create = async (page: Page) => {
  await trigger(page).focus(); await trigger(page).press('Enter');
  await expect(editor(page)).toBeVisible(); await expect(editor(page).getByRole('textbox', { name: 'Title', exact: true })).toBeFocused();
};
const cancel = async (page: Page) => {
  await editor(page).getByRole('button', { name: 'Back to note', exact: true }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Discard changes', exact: true }).click(); await expect(note(page)).toBeVisible();
};
const reload = async (page: Page) => {
  const accept = (dialog: import('@playwright/test').Dialog) => { void dialog.accept(); }; page.on('dialog', accept);
  try { await page.reload(); } finally { page.off('dialog', accept); } await page.waitForFunction(() => window.__app?.ready === true);
};

test('the desktop Notes reader shows the checklist beside its task actions and restores their focus', async ({ page }) => {
  const desktop = { width: 1280, height: 620 };
  await page.setViewportSize(desktop);
  const fixture = await installTaskReaderFixture(page, { noteTaskTracking: true, noteVersions: true });
  fixture.seedNote('handover', { title: 'Launch handover', body:
    '# Release checklist\n\n- [ ] Confirm the release date\n- [ ] Send the revised scope\n\n' + body });
  fixture.seedNote('other', { title: 'Support handoff', body: 'Review the support queue.' });
  try {
    await page.goto(`${HARNESS_URL}?journey=verification&server_profiles=multiple#data/note`);
    await page.waitForFunction(() => window.__app?.ready === true);
    await page.locator('.work-entity-list-row-button[data-entity-id="handover"]').press('Enter');
    const pane = page.getByRole('region', { name: 'Launch handover', exact: true });
    await pane.getByRole('button', { name: 'Formatted', exact: true }).click();
    const track = pane.getByRole('button', { name: 'Track as tasks', exact: true });
    await expect(pane.locator('[data-note-body] li').filter({ hasText: 'Confirm the release date' })).toBeInViewport({ ratio: 1 });
    await expect(track).toBeInViewport({ ratio: 1 });
    await expect(trigger(page)).toBeInViewport({ ratio: 1 });

    await track.press('Enter');
    const checklist = page.getByRole('dialog', { name: 'Track checklist items as tasks', exact: true });
    await expect(checklist.getByRole('checkbox', { name: 'Confirm the release date' })).toBeVisible();
    await checklist.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(track).toBeFocused();
    await create(page);
    await cancel(page);
    await expect(trigger(page)).toBeFocused();
    expect(fixture.writes).toEqual([]);

    const actions = pane.getByText('Note actions', { exact: true });
    await actions.press('Enter');
    const copy = note(page).getByRole('button', { name: 'Copy link', exact: true });
    await copy.focus();
    await expect(copy).toBeFocused();
    await page.setViewportSize({ width: 390, height: 780 });
    await expect(page.getByRole('dialog', { name: 'Launch handover', exact: true })).toBeVisible();
    await expect(copy).toBeFocused();
    await page.setViewportSize(desktop);
    await expect(pane).toBeVisible();
    await expect(copy).toBeFocused();

    await actions.press('Enter');
    await page.setViewportSize({ width: 390, height: 780 });
    await expect(page.getByRole('dialog', { name: 'Launch handover', exact: true })).toBeVisible();
    const versions = note(page).getByRole('button', { name: 'Version history', exact: true });
    await versions.press('Enter');
    const history = page.getByRole('dialog', { name: 'Version history', exact: true });
    await expect(history).toBeVisible();
    await page.setViewportSize(desktop);
    await expect(note(page)).toHaveClass(/work-entity-reader--inline/);
    await history.getByRole('button', { name: 'Close', exact: true }).press('Enter');
    await expect(versions).toBeFocused();
  } finally { fixture.dispose(); }
});

test('tracks selected checklist items, retries a lost reply, and follows task progress from the reopened note', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 560 });
  const fixture = await installTaskReaderFixture(page, { noteTaskTracking: true });
  const source = '# Meeting\n\n- [ ] Send revised scope\n- [ ] Confirm launch date\n- [ ] Keep in the note\n- [x] Already discussed\n';
  fixture.seedNote('meeting', { title: 'Meeting', body: source });
  try {
    await page.goto(`${HARNESS_URL}?journey=verification&server_profiles=multiple#data/note/meeting`);
    await page.waitForFunction(() => window.__app?.ready === true);
    const open = note(page).getByRole('button', { name: 'Track as tasks', exact: true });
    await open.press('Enter');
    const dialog = page.getByRole('dialog', { name: 'Track checklist items as tasks' });
    const createTasks = dialog.getByRole('button', { name: 'Create tasks' });
    await expect(dialog.getByRole('checkbox', { name: 'Send revised scope' })).toBeVisible();
    await expect(createTasks).toBeDisabled();
    await expect(dialog.getByRole('checkbox', { name: 'Already discussed' })).toHaveCount(0);
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await expect(open).toBeFocused();
    expect(fixture.note('meeting').body).toBe(source);

    await open.press('Enter');
    await dialog.getByRole('checkbox', { name: 'Send revised scope' }).check();
    await dialog.getByRole('checkbox', { name: 'Confirm launch date' }).check();
    await expect(createTasks).toBeInViewport();
    fixture.loseNoteTrackingReply();
    await createTasks.click();
    await expect(dialog.getByRole('alert')).toContainText('save reply was lost');
    await createTasks.click();
    await expect(dialog).toHaveCount(0);
    await expect(note(page).getByRole('link', { name: 'Task · Open', exact: true })).toHaveCount(2);
    const requests = fixture.writes.filter(write => write.method === 'work_entity.note.task_tracking.apply');
    expect(requests).toHaveLength(2);
    expect(requests[0]!.args).toEqual(requests[1]!.args);
    const linked = fixture.tasks().filter(row => row.id.startsWith('note-item-'));
    expect(linked.map(row => row.title).sort()).toEqual(['Confirm launch date', 'Send revised scope']);

    const scope = linked.find(row => row.title === 'Send revised scope')!;
    await note(page).locator(`a[data-note-tracked-task="${scope.id}"]`).click();
    await expect(task(page).getByRole('heading', { name: 'Send revised scope', exact: true })).toBeVisible();
    expect(fixture.task(scope.id).body).toBe('Note: #data/note/meeting');
    await fixture.rpc('work_entity.task.mark_done', { id: scope.id, done: true });
    await task(page).getByRole('button', { name: 'Back to note', exact: true }).click();
    await expect(note(page).locator(`a[data-note-tracked-task="${scope.id}"]`)).toHaveText('Task · Done');
    await note(page).getByRole('button', { name: 'Formatted', exact: true }).click();
    await expect(note(page).locator('li', { hasText: 'Send revised scope' }).getByRole('checkbox')).toBeChecked();
    await reload(page);
    await expect(note(page).getByRole('link', { name: 'Task · Done', exact: true })).toHaveCount(1);
    expect(fixture.note('meeting').body).toContain('- [ ] Keep in the note');
  } finally { fixture.dispose(); }
});

test('starts two fresh checklists from one saved note and resumes a lost save without copying progress', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 480 });
  const fixture = await installTaskReaderFixture(page, { noteTaskTracking: true });
  const firstStep = 'Open the site';
  const oldTaskId = 'note-item-' + 'a'.repeat(64);
  const source = ['# Past visit', 'Private notes from the previous visit.', '',
    `- [ ] ${firstStep} [Task](#data/task/${oldTaskId})`, '- [x] Record the readings',
    ...Array.from({ length: 12 }, (_, index) => `- [ ] Check station ${index + 1}`)].join('\n');
  fixture.seedNote('inspection', { title: 'Site inspection', body: source });
  fixture.seedTask(oldTaskId, { title: firstStep, done: true });
  try {
    await page.goto(`${HARNESS_URL}?journey=verification#data/note/inspection`);
    await page.waitForFunction(() => window.__app?.ready === true);
    const duplicate = note(page).getByRole('button', { name: 'Duplicate note', exact: true });
    const dialog = page.getByRole('dialog', { name: 'Duplicate note', exact: true });
    await duplicate.press('Enter');
    await dialog.getByRole('button', { name: 'Continue to copy', exact: true }).click();
    const normalCopy = page.getByRole('dialog', { name: 'New Note', exact: true });
    await expect(normalCopy.getByRole('textbox', { name: 'Note text', exact: true })).toHaveValue(source);
    await normalCopy.getByRole('button', { name: 'Back to original note', exact: true }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Discard changes', exact: true }).click();

    const prepare = async (title: string) => {
      await duplicate.press('Enter');
      await dialog.getByRole('radio', { name: 'Start a fresh checklist', exact: true }).check();
      await dialog.getByRole('textbox', { name: 'Checklist title', exact: true }).fill(title);
      await expect(dialog.getByRole('checkbox', { name: 'Record the readings', exact: true })).not.toBeChecked();
      await dialog.getByRole('checkbox', { name: firstStep, exact: true }).check();
    };
    const save = dialog.getByRole('button', { name: 'Create checklist', exact: true });
    await prepare('November site check');
    await expect(save).toBeInViewport();
    expect(fixture.writes).toEqual([]);
    fixture.loseNoteTrackingReply();
    await save.click();
    await expect(dialog.getByRole('alert')).toContainText('The save could not be confirmed.');
    await dialog.getByRole('button', { name: 'Retry save', exact: true }).click();
    await expect(note(page).getByRole('heading', { name: 'November site check', exact: true })).toBeVisible();
    const one = fixture.notes().find(row => row.title === 'November site check')!;
    const firstTask = readNoteChecklist(one.body)[0]!.task_id!;
    expect(firstTask).not.toBe(oldTaskId);
    expect(readNoteChecklist(one.body)[1]).toMatchObject({ text: 'Record the readings', checked: false });
    expect(one.body).not.toContain('Private notes from the previous visit.');
    await expect(note(page).locator('li', { hasText: 'Record the readings' }).getByRole('checkbox')).not.toBeChecked();
    const origin = note(page).getByRole('link', { name: 'Source checklist', exact: true });
    await expect(origin).toHaveAttribute('href', '#data/note/inspection');
    await origin.click();
    await expect(note(page)).toHaveAttribute('data-note-id', 'inspection');

    await prepare('December site check');
    await save.click();
    await expect(note(page).getByRole('heading', { name: 'December site check', exact: true })).toBeVisible();
    const two = fixture.notes().find(row => row.title === 'December site check')!;
    const secondTask = readNoteChecklist(two.body)[0]!.task_id!;
    expect(secondTask).not.toBe(firstTask);
    await fixture.rpc('work_entity.task.mark_done', { id: firstTask, done: true });
    await route(page, serializeShellRoute('data', 'note', one.id));
    await expect(note(page).locator(`a[data-note-tracked-task="${firstTask}"]`)).toHaveText('Task · Done');
    await route(page, serializeShellRoute('data', 'note', two.id));
    await expect(note(page).locator(`a[data-note-tracked-task="${secondTask}"]`)).toHaveText('Task · Open');
    expect(fixture.note('inspection').body).toBe(source);
    const writes = fixture.writes.filter(write => write.method === 'work_entity.note.task_tracking.start');
    expect(writes.map(write => write.args.title)).toEqual(['November site check', 'November site check', 'December site check']);
    expect(writes[0]!.args).toEqual(writes[1]!.args);
    expect(fixture.notes().map(row => row.title).sort()).toEqual(['December site check', 'November site check', 'Site inspection']);
  } finally { fixture.dispose(); }
});

test('reviews a note follow-up, saves to the chosen task source, and restores Find and reading position with a fresh Open task shortcut', async ({ page }, info) => {
  const f = await boot(page), original = f.note();
  try {
    await note(page).getByRole('button', { name: 'Formatted', exact: true }).click();
    await note(page).getByRole('button', { name: 'Find in note', exact: true }).click();
    const find = note(page).getByRole('searchbox', { name: 'Find in this note', exact: true }); await find.fill('needle'); await find.press('Enter');
    await expect(note(page).locator('[data-note-find-status]')).toHaveText('2 of 2 matches.');
    const scroll = await note(page).locator('.work-entity-note-content').evaluate(node => node.scrollTop); expect(scroll).toBeGreaterThan(500);
    await create(page); await expect(editor(page).getByRole('textbox', { name: 'Title', exact: true })).toHaveValue(original.title!);
    await expect(editor(page).getByLabel('Notes', { exact: true })).toHaveValue(new RegExp('Note: .*#data/note/note-one\\n\\nNote excerpt \\(partial\\):\\n# Launch notes'));
    await expect(editor(page).locator('[data-form-field="due_at"]')).toHaveValue(''); expect(f.writes).toEqual([]);
    await editor(page).getByLabel('Source', { exact: true }).selectOption('other.task');
    await editor(page).getByRole('textbox', { name: 'Title', exact: true }).fill('Send the launch follow-up');
    await editor(page).locator('[data-form-field="due_at"]').fill('2030-11-01T09:45'); await editor(page).getByLabel('Priority', { exact: true }).selectOption('high');
    await page.screenshot({ path: info.outputPath('note-task-draft-phone.png'), fullPage: true });
    await editor(page).getByRole('button', { name: 'Save', exact: true }).click();
    await expect(note(page).locator('[data-note-created-task]')).toContainText('Task created: Send the launch follow-up'); await expect(trigger(page)).toBeFocused();
    await expect(find).toHaveValue('needle'); await expect(note(page).locator('[data-note-find-status]')).toHaveText('2 of 2 matches.');
    await expect(note(page).getByRole('button', { name: 'Formatted', exact: true })).toHaveAttribute('aria-pressed', 'true');
    expect(await note(page).locator('.work-entity-note-content').evaluate(node => node.scrollTop)).toBeCloseTo(scroll, -1);
    expect(f.note()).toEqual(original); expect(made(f)).toHaveLength(1);
    const saved = made(f)[0]!; expect(saved).toMatchObject({ title: 'Send the launch follow-up', source_id: 'other.task', priority: 'high', due_at: Date.parse('2030-11-01T09:45:00-07:00') });
    expect(saved.assigned_contact_id).toBeUndefined(); expect(saved.parent_project_id).toBeUndefined(); expect(f.writes).toHaveLength(1);
    f.updateTask(saved.id, { title: 'Freshly renamed task' }); await openCreated(page).click();
    await expect(task(page).getByRole('heading', { name: 'Freshly renamed task', exact: true })).toBeVisible();
    await task(page).getByRole('button', { name: 'Back to note', exact: true }).click(); await expect(find).toHaveValue('needle');
    await page.emulateMedia({ colorScheme: 'dark' }); await page.screenshot({ path: info.outputPath('note-task-created-phone-dark.png'), fullPage: true });
  } finally { f.dispose(); }
});

test('requires explicit discard for the prefilled task and returns to the same note without writing', async ({ page }) => {
  const f = await boot(page), original = f.note();
  try {
    await create(page); await editor(page).getByRole('button', { name: 'Back to note', exact: true }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Keep editing', exact: true }).click(); await expect(editor(page)).toBeVisible();
    await cancel(page); await expect(trigger(page)).toBeFocused(); await expect(openCreated(page)).toHaveCount(0);
    expect(f.note()).toEqual(original); expect(f.writes).toEqual([]); expect(made(f)).toEqual([]);
    await route(page, '#data/task'); await expect(page.getByRole('region', { name: 'Unfinished tasks', exact: true })).toHaveCount(0);
  } finally { f.dispose(); }
});

test('keeps the exact source-note link for opaque IDs and copies text as plain saved content', async ({ page }) => {
  const id = "shared/note?二.)!'*", f = await boot(page, undefined, id);
  try {
    await create(page); const values = await editor(page).getByLabel('Notes', { exact: true }).inputValue();
    const url = values.split('\n')[0]!.slice(6); expect(new URL(url).hash).toBe(serializeShellRoute('data', 'note', id)); expect(new URL(url).search).toBe('');
    await editor(page).getByRole('button', { name: 'Save', exact: true }).click(); await openCreated(page).click();
    await expect(task(page).locator('a[data-task-note-link]')).toHaveAttribute('href', url); await expect(task(page).locator('script,img')).toHaveCount(0); expect(f.note(id).body).toBe(body);
  } finally { f.dispose(); }
});

for (const state of ['read-only', 'stale'] as const) test(`creates a separate task from a ${state} note while leaving the source note intact`, async ({ page }) => {
  const f = await boot(page, f => {
    if (state === 'read-only') { f.registerSource('imported.note', 'note', false); f.updateNote('note-one', { source_id: 'imported.note' }); }
    else f.updateNote('note-one', { sync_state: 'stale_unreachable' });
  }), original = f.note();
  try {
    await expect(note(page).getByRole('button', { name: 'Edit', exact: true })).toHaveCount(0); await create(page);
    if (state === 'stale') await expect(editor(page).getByLabel('Notes', { exact: true })).toHaveValue(/source is unconfirmed/);
    await editor(page).getByRole('button', { name: 'Save', exact: true }).click(); await expect(openCreated(page)).toBeVisible();
    expect(f.note()).toEqual(original); expect(made(f)).toHaveLength(1); expect(f.writes.map(write => write.args.kind)).toEqual(['task']);
  } finally { f.dispose(); }
});

for (const failure of ['read', 'destinations'] as const) test(`keeps the note readable when task preparation fails at ${failure}, then retries`, async ({ page }) => {
  const f = await boot(page);
  try {
    if (failure === 'read') f.fail('work_entity.source.list', ''); else { f.writable(false); f.registerSource('other.task', 'task', false); }
    await trigger(page).click(); await expect(note(page).locator('[data-note-notice]')).toContainText(failure === 'read' ? 'interrupted' : 'No writable task Source');
    await expect(editor(page)).toHaveCount(0); await expect(note(page)).toBeVisible();
    f.fail('work_entity.source.list', '', false); f.writable(true); await create(page); expect(f.writes).toEqual([]); expect(made(f)).toEqual([]);
  } finally { f.dispose(); }
});

for (const destination of ['other-note', 'editor', 'chat'] as const) test(`late preparation cannot replace ${destination} after leaving the original note`, async ({ page }) => {
  const f = await boot(page);
  try {
    f.hold('work_entity.source.list', ''); await trigger(page).click(); await expect.poll(() => f.waiting()).toBe(true);
    await trigger(page).evaluate((node: HTMLButtonElement) => node.click());
    if (destination === 'other-note') { await route(page, '#data/note/note-other'); await expect(note(page)).toHaveAttribute('data-note-id', 'note-other'); }
    if (destination === 'editor') { await note(page).getByRole('button', { name: 'Edit', exact: true }).click(); await expect(page.locator('.work-entity-dialog[data-kind="note"][data-mode="edit"]')).toBeVisible(); }
    if (destination === 'chat') { await route(page, '#chat'); await expect(page.getByRole('heading', { name: 'Chat', exact: true })).toBeVisible(); }
    const before = await page.evaluate(() => (window as unknown as { __taskReaderSettled: string[] }).__taskReaderSettled.filter(value => value === 'work_entity.source.list:').length);
    f.release(); await page.waitForFunction(before => (window as unknown as { __taskReaderSettled: string[] }).__taskReaderSettled.filter(value => value === 'work_entity.source.list:').length > before, before);
    await expect(editor(page)).toHaveCount(0); expect(f.writes).toEqual([]); expect(made(f)).toEqual([]);
    if (destination === 'other-note') await expect(note(page)).toHaveAttribute('data-note-id', 'note-other');
    if (destination === 'editor') await expect(page.locator('.work-entity-dialog[data-kind="note"][data-mode="edit"]')).toBeVisible();
    if (destination === 'chat') await expect(page.getByRole('heading', { name: 'Chat', exact: true })).toBeVisible();
  } finally { f.dispose(); }
});

test('recovers an unfinished follow-up after reload with its chosen destination, due date and exact note link', async ({ page }) => {
  const f = await boot(page);
  try {
    await create(page); await editor(page).getByLabel('Source', { exact: true }).selectOption('other.task');
    await editor(page).getByRole('textbox', { name: 'Title', exact: true }).fill('Recovered note follow-up'); await editor(page).locator('[data-form-field="due_at"]').fill('2030-11-01T09:45');
    const notes = await editor(page).getByLabel('Notes', { exact: true }).inputValue(); await reload(page);
    await page.getByRole('region', { name: 'Unfinished tasks', exact: true }).getByRole('button', { name: 'Resume draft', exact: true }).click();
    await expect(editor(page).getByRole('textbox', { name: 'Title', exact: true })).toHaveValue('Recovered note follow-up'); await expect(editor(page).getByLabel('Notes', { exact: true })).toHaveValue(notes);
    await expect(editor(page).getByLabel('Source', { exact: true })).toHaveValue('other.task'); await expect(editor(page).locator('[data-form-field="due_at"]')).toHaveValue('2030-11-01T09:45');
    await editor(page).getByRole('button', { name: 'Save', exact: true }).click(); await expect(editor(page)).toHaveCount(0);
    await expect(page.locator('.work-entity-list-row-button[data-kind="task"]').filter({ hasText: 'Recovered note follow-up' })).toBeVisible();
    expect(made(f)).toHaveLength(1); expect(made(f)[0]!.body).toBe(notes);
  } finally { f.dispose(); }
});

test('browser Back returns to the retained note and keeps the unfinished task recoverable', async ({ page }) => {
  const f = await boot(page);
  try {
    await create(page); await editor(page).getByRole('textbox', { name: 'Title', exact: true }).fill('Still reviewing the follow-up');
    page.once('dialog', dialog => { void dialog.accept(); }); await page.goBack();
    await expect(note(page)).toHaveAttribute('data-note-id', 'note-one'); await expect(trigger(page)).toBeFocused(); expect(f.writes).toEqual([]);
    await route(page, '#data/task'); await expect(page.getByRole('region', { name: 'Unfinished tasks', exact: true })).toContainText('Still reviewing the follow-up');
  } finally { f.dispose(); }
});

for (const reply of ['lost', 'pending'] as const) test(`a ${reply} task save stays recoverable and cannot create a second task`, async ({ page }) => {
  const f = await boot(page);
  try {
    await create(page); f.reply(reply); await editor(page).getByRole('button', { name: 'Save', exact: true }).click();
    await expect(editor(page).getByRole('alert')).toContainText(reply === 'lost' ? 'save reply was lost' : 'did not confirm'); await expect(note(page).locator('[data-note-created-task]')).toHaveCount(0);
    f.reply('confirmed'); await editor(page).getByRole('button', { name: 'Save', exact: true }).click();
    await expect(editor(page).getByRole('alert')).toContainText('previous save was not confirmed'); expect(f.writes).toHaveLength(1); expect(made(f)).toHaveLength(1);
    await reload(page); const recovery = page.getByRole('region', { name: 'Unfinished tasks', exact: true }); await expect(recovery).toContainText('Save was not confirmed');
    await expect(recovery.getByRole('button', { name: 'Resume draft', exact: true })).toBeDisabled();
  } finally { f.dispose(); }
});

test('a held save accepts one activation and returns only after source confirmation', async ({ page }) => {
  const f = await boot(page);
  try {
    await create(page); f.hold('work_entity.upsert', ''); await editor(page).getByRole('button', { name: 'Save', exact: true }).click(); await expect.poll(() => f.waiting()).toBe(true);
    const saving = editor(page).locator('button.work-entity-dialog-submit'); await expect(saving).toHaveCount(1); await expect(saving).toBeDisabled();
    await saving.evaluate(node => node.dispatchEvent(new MouseEvent('click', { bubbles: true })));
    await expect(note(page)).toHaveCount(0); f.release(); await expect(openCreated(page)).toBeVisible(); expect(f.writes).toHaveLength(1); expect(made(f)).toHaveLength(1);
  } finally { f.dispose(); }
});

test('Open task refuses a removed created task and retains the note for a retry', async ({ page }) => {
  const f = await boot(page);
  try {
    await create(page); await editor(page).getByRole('button', { name: 'Save', exact: true }).click(); await expect(openCreated(page)).toBeVisible();
    f.removeTask(made(f)[0]!.id); await openCreated(page).click(); await expect(note(page).locator('[data-note-notice]')).toContainText('no longer available'); await expect(task(page)).toHaveCount(0);
    await expect(note(page)).toHaveAttribute('data-note-id', 'note-one'); expect(f.writes).toHaveLength(1);
  } finally { f.dispose(); }
});

test('creating from a search result preserves the search query and its return path', async ({ page }) => {
  const f = await boot(page, undefined, 'note-one', '#data/search');
  try {
    const search = page.getByRole('searchbox', { name: 'Search everything', exact: true }); await search.fill('Launch notes');
    const hit = page.locator('[data-work-search-group="note"] [data-search-work-id="note-one"]'); await hit.click(); await create(page);
    await editor(page).getByRole('button', { name: 'Save', exact: true }).click(); await expect(openCreated(page)).toBeVisible();
    await note(page).getByRole('button', { name: 'Back to search', exact: true }).click(); await expect(search).toHaveValue('Launch notes'); await expect(hit).toBeFocused(); expect(made(f)).toHaveLength(1);
  } finally { f.dispose(); }
});
