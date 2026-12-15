import { expect, test, type Dialog, type Page } from '@playwright/test';
import { RECUED_BUILTIN_SOURCE_ID, WORK_ENTITY_KINDS, type WorkEntityUpsertRpcRequest } from '@recued/contracts';
import Database from 'better-sqlite3';
import { createWorkEntityStore, ensureWorkEntitySchema } from '../../../backend/server/src/storage/work-entity-store.js';
import { makeWorkEntityCrudHandlers } from '../../../backend/server/src/work-entity-crud-handler.js';
import { createWorkEntityDispatchers } from '../../../backend/server/src/work-entity-ingredients.js';
import { createWorkEntityResolver } from '../../../backend/server/src/work-entity-resolver.js';
import { webclientCaller } from './helpers/handler-fixtures.js';
import { HARNESS_URL, installFullAppHooks } from './helpers/full-app.js';

installFullAppHooks();

const noteId = 'handover-note';
const noteSource = RECUED_BUILTIN_SOURCE_ID('note');
const noteUrl = `${HARNESS_URL}?data=today&server_profiles=multiple#data/note/${noteId}`;
const reader = (page: Page) => page.locator('.work-entity-note-reader');
const editor = (page: Page) => page.getByRole('dialog', { name: 'Edit Note', exact: true });
const review = (page: Page) => page.getByRole('dialog', { name: 'Resolve note draft', exact: true });
const recovery = (page: Page) => reader(page).getByRole('region', { name: 'Unfinished notes', exact: true });
const edit = (page: Page) => reader(page).getByRole('button', { name: 'Edit', exact: true }).click();
const save = (page: Page) => editor(page).getByRole('button', { name: 'Save', exact: true }).click();

function notesFixture(db: Database.Database, initialBody = 'Original text') {
  // Keep the same timestamp for each edit so the comparison depends on the
  // server's content revision even when two writes share a millisecond.
  const now = () => Date.parse('2026-12-02T10:00:00Z');
  ensureWorkEntitySchema(db);
  const store = createWorkEntityStore(db);
  for (const kind of WORK_ENTITY_KINDS) store.registerSource({
    id: RECUED_BUILTIN_SOURCE_ID(kind), top_tier_kind: kind, source_kind: 'builtin',
    source_label: 'Recued', write_capable: true, registered_at: now(),
  });
  store.writeNote({ id: noteId, source_id: noteSource, title: 'Handover', body: initialBody }, now());
  const resolver = createWorkEntityResolver(store);
  const handlers = makeWorkEntityCrudHandlers({
    store, resolver, dispatchers: createWorkEntityDispatchers({ store, resolver, now }),
  })!.handlers;
  const open = async (page: Page, instance_id: string, loseCopyReply = false) => {
    const owner = webclientCaller(instance_id);
    await page.exposeFunction('__noteConflictRpc', async (method: string, args: never) => {
      const handler = handlers[method as keyof typeof handlers];
      if (!handler) return undefined;
      try {
        const result = await handler(args, owner);
        const request = args as WorkEntityUpsertRpcRequest;
        if (loseCopyReply && method === 'work_entity.upsert' && request.kind === 'note' && 'idempotency_key' in request) {
          loseCopyReply = false;
          return { error: { code: 'timeout', message: 'The save reply was lost.' } };
        }
        return { result };
      } catch (error) {
        return { error: { code: String((error as { code?: string }).code ?? 'unavailable'),
          message: error instanceof Error ? error.message : String(error) } };
      }
    });
    await page.addInitScript(() => Object.assign(window, {
      __connectionsFixture: (method: string, args: unknown) =>
        (window as unknown as { __noteConflictRpc(method: string, args: unknown): Promise<unknown> }).__noteConflictRpc(method, args),
    }));
    await page.goto(noteUrl);
    await expect(reader(page).locator('[data-note-body]')).toHaveText(initialBody);
  };
  return { store, handlers, open };
}

test('resolves a recovered phone draft and reviews a second desktop edit before saving', async ({ browser, page: phone }) => {
  const db = new Database(':memory:');
  const desktopContext = await browser.newContext();
  try {
    const fixture = notesFixture(db);
    const desktop = await desktopContext.newPage();
    await phone.setViewportSize({ width: 390, height: 570 });
    await fixture.open(phone, 'phone');
    await fixture.open(desktop, 'desktop');
    await edit(phone);
    await editor(phone).getByLabel('Note text').fill('Keep the phone checklist.');
    await edit(desktop);
    await editor(desktop).getByLabel('Title', { exact: true }).fill('Desktop handover');
    await editor(desktop).getByLabel('Note text').fill('Desktop update.');
    await save(desktop);
    await expect(reader(desktop).locator('[data-note-body]')).toHaveText('Desktop update.');
    const leave = (dialog: Dialog) => { void dialog.accept(); };
    phone.on('dialog', leave);
    try { await phone.reload(); } finally { phone.off('dialog', leave); }

    const resume = recovery(phone).getByRole('button', { name: 'Resume draft', exact: true });
    const modal = review(phone);
    await resume.click();
    await expect(modal.locator('[data-saved-text]')).toHaveText('Desktop update.');
    await expect(modal.locator('[data-draft-text]')).toHaveText('Keep the phone checklist.');
    await expect(modal.getByLabel('Resolved title', { exact: true })).toHaveValue('Desktop handover');
    await modal.getByLabel('Resolved title', { exact: true }).press('Escape');
    await expect(modal).toHaveCount(0);
    await expect(resume).toBeFocused();
    await resume.click();

    const text = modal.getByLabel('Resolved text', { exact: true });
    const resolve = modal.getByRole('button', { name: 'Save resolved note', exact: true });
    const combined = 'Keep the phone checklist.\n\nDesktop update.';
    await text.fill(combined);
    await expect(resolve).toBeInViewport();
    await expect(modal.getByRole('button', { name: 'Cancel', exact: true })).toBeInViewport();
    await edit(desktop);
    await editor(desktop).getByLabel('Note text').fill('Desk deadline moved to Monday.');
    await save(desktop);
    await expect(reader(desktop).locator('[data-note-body]')).toHaveText('Desk deadline moved to Monday.');
    await resolve.click();
    await expect(modal.getByRole('status')).toContainText('The saved note changed again.');
    await expect(modal.locator('[data-saved-text]')).toHaveText('Desk deadline moved to Monday.');
    await expect(text).toHaveValue(combined);
    expect(fixture.store.readNote(noteId)?.body).toBe('Desk deadline moved to Monday.');

    const resolved = 'Keep the phone checklist.\n\nDesk deadline moved to Monday.';
    await text.fill(resolved);
    await resolve.click();
    await expect(modal).toHaveCount(0);
    await expect(reader(phone).locator('[data-note-notice]')).toHaveText('Resolved note saved.');
    await expect(recovery(phone)).toHaveCount(0);
    expect(fixture.store.readNote(noteId)).toMatchObject({ title: 'Desktop handover', body: resolved });
  } finally {
    await desktopContext.close();
    db.close();
  }
});

test('a live saving conflict opens review and retrying a copy after a lost reply creates one note', async ({ page }) => {
  const db = new Database(':memory:');
  try {
    const fixture = notesFixture(db, 'Original text.\r\n\r\nOriginal context.');
    await fixture.open(page, 'editor', true);
    await edit(page);
    await editor(page).getByLabel('Title', { exact: true }).fill('Working title');
    const savedBody = 'Saved elsewhere.\r\n\r\nCurrent context.';
    await fixture.handlers['work_entity.upsert'](
      { kind: 'note', id: noteId, body: savedBody },
      webclientCaller('other-device'),
    );
    await save(page);
    const modal = review(page);
    await expect(modal.locator('[data-saved-text]')).toHaveText(savedBody);
    await expect(modal.getByLabel('Resolved title', { exact: true })).toHaveValue('Working title');
    await expect(modal.getByLabel('Resolved text', { exact: true })).toHaveValue('Saved elsewhere.\n\nCurrent context.');
    await modal.getByLabel('Resolved title', { exact: true }).fill('Handover copy');
    const copy = modal.getByRole('button', { name: 'Save draft as new note', exact: true });
    await copy.click();
    await expect(modal.getByRole('status')).toContainText("isn't responding");
    await expect(copy).toBeEnabled();
    await copy.click();
    await expect(modal).toHaveCount(0);
    await expect(reader(page).locator('[data-note-notice]')).toHaveText('Draft saved as a new note.');
    await expect(reader(page).locator('[data-note-body]')).toHaveText(savedBody);
    expect(fixture.store.readNote(noteId)).toMatchObject({ title: 'Handover', body: savedBody });
    const notes = await fixture.handlers['work_entity.list']({ kind: 'note' },
      webclientCaller('other-device'));
    expect(notes.entities).toHaveLength(2);
    expect(notes.entities.find(note => note.id !== noteId)).toMatchObject({ title: 'Handover copy', body: savedBody });
    await page.goto(noteUrl);
    await expect(reader(page).getByRole('heading', { name: 'Handover', exact: true })).toBeVisible();
    await expect(recovery(page)).toHaveCount(0);
  } finally {
    db.close();
  }
});
