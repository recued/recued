import { expect, it, vi } from 'vitest';
import { SAVE_NOTE_CLIP_MENU_ID, wireNoteClipMenu, type NoteClipMenuApi } from '../boot/note-clip-menu.js';
import { createBridgeRpcConn } from '../realtime/rpc-conn.js';

const handoffId = 'aedfba9cf590421eb8b3879ae4c51662';
const selection = {
  menuItemId: SAVE_NOTE_CLIP_MENU_ID,
  selectionText: 'Products include a two-year warranty.',
  pageUrl: 'https://supplier.example/terms?session=private',
};

const setup = (openTabs: { url?: string }[] = []) => {
  let installed!: () => void;
  let click!: Parameters<NoteClipMenuApi['contextMenus']['onClicked']['addListener']>[0];
  const create = vi.fn();
  const open = vi.fn(async () => undefined);
  const error = vi.fn();
  const sent = vi.fn();
  const conn = createBridgeRpcConn({
    send: request => {
      sent(request.method, request.args);
      conn.dispatchInbound({ type: 'rpc_result', request_id: request.request_id, result: { id: handoffId } });
    },
  });
  wireNoteClipMenu({
    runtime: { onInstalled: { addListener: listener => { installed = listener; } } },
    contextMenus: { create, onClicked: { addListener: listener => { click = listener; } } },
    tabs: { query: async () => openTabs, create: open },
  }, Promise.resolve({ rpcConn: conn, wsClient: { isConnected: () => true, refused: () => false },
    pairSnapshot: { local: { server_url: 'ws://127.0.0.1:9321/ws' } },
  }), error);
  return { installed, click, create, open, error, sent };
};

it('sends only the selected passage and opens the paired embedded webclient with an opaque reference', async () => {
  const bridge = setup([{ url: 'http://127.0.0.1:9321/webclient/#data/task' }]);
  bridge.installed();
  expect(bridge.create).toHaveBeenCalledWith(expect.objectContaining({ contexts: ['selection'] }), expect.any(Function));
  bridge.click(selection, { windowId: 5, title: 'Supplier terms' });
  await vi.waitFor(() => expect(bridge.open).toHaveBeenCalledWith({
    url: `http://127.0.0.1:9321/webclient/#data/note/clip/${handoffId}`, windowId: 5,
  }));
  expect(bridge.sent).toHaveBeenCalledExactlyOnceWith('bridge.noteClip.stage', {
    text: selection.selectionText,
    title: 'Supplier terms',
    url: 'https://supplier.example/terms',
  });
  expect(bridge.error).not.toHaveBeenCalled();
});

it('leaves selected text in editable fields on the page', () => {
  const bridge = setup();
  bridge.click({ ...selection, editable: true });
  expect(bridge.error).toHaveBeenCalledOnce();
  expect(bridge.sent).not.toHaveBeenCalled();
  expect(bridge.open).not.toHaveBeenCalled();
});
