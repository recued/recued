import {
  BRIDGE_NOTE_CLIP_HASH_PREFIX,
  BRIDGE_NOTE_CLIP_TEXT_MAX,
  BRIDGE_NOTE_CLIP_TITLE_MAX,
  ROOT_REDIRECT_TARGET,
  WEBCLIENT_PATH_PREFIX,
  isBridgeNoteClipId,
  normalizeBridgeNoteClip,
} from '@recued/contracts';
import type { BridgeServiceWorkerHandle } from './service-worker-bootstrap.js';

export const SAVE_NOTE_CLIP_MENU_ID = 'recued-save-selection-to-notes';

type SelectionClick = {
  menuItemId: string | number;
  selectionText?: string;
  editable?: boolean;
  pageUrl?: string;
  frameUrl?: string;
};

type BrowserTab = { title?: string; url?: string; windowId?: number };
type ClipBridge = {
  readonly rpcConn: Pick<NonNullable<BridgeServiceWorkerHandle['rpcConn']>, 'call'> | null;
  readonly wsClient: Pick<NonNullable<BridgeServiceWorkerHandle['wsClient']>, 'isConnected' | 'refused'> | null;
  readonly pairSnapshot: { local: { server_url: string | null } };
};

export interface NoteClipMenuApi {
  runtime: {
    lastError?: unknown;
    onInstalled: { addListener(listener: () => void): void };
  };
  contextMenus: {
    create(item: {
      id: string;
      title: string;
      contexts: ['selection'];
      documentUrlPatterns: string[];
    }, done: () => void): void;
    onClicked: { addListener(listener: (info: SelectionClick, tab?: BrowserTab) => void): void };
  };
  tabs: {
    query(query: Record<string, never>): Promise<BrowserTab[]>;
    create(tab: { url: string; windowId?: number }): Promise<unknown>;
  };
}

const connectedBridge = async (bridge: ClipBridge) => {
  const connection = bridge.rpcConn;
  const socket = bridge.wsClient;
  if (!connection || !socket) throw new Error('Pair Recued Bridge before saving a selection.');
  const until = Date.now() + 4_000;
  while (bridge.rpcConn === connection && !socket.isConnected() && !socket.refused() && Date.now() < until) {
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  if (bridge.rpcConn !== connection || !socket.isConnected()) {
    throw new Error('Connect Recued Bridge to your server and try again.');
  }
  return connection;
};

const noteClipBaseUrl = async (tabs: NoteClipMenuApi['tabs'], serverUrl: string): Promise<string> => {
  const server = new URL(serverUrl);
  if (server.protocol === 'ws:') server.protocol = 'http:';
  else if (server.protocol === 'wss:') server.protocol = 'https:';
  const embedded = `${server.origin}${WEBCLIENT_PATH_PREFIX}/`;
  const openTabs = await tabs.query({}).catch(() => []);
  return openTabs.some(tab => tab.url?.startsWith(embedded)) ? embedded : ROOT_REDIRECT_TARGET;
};

export const wireNoteClipMenu = (
  chrome: NoteClipMenuApi,
  boot: Promise<ClipBridge | undefined>,
  showError: (message: string) => void,
): void => {
  chrome.runtime.onInstalled.addListener(() => {
    chrome.contextMenus.create({
      id: SAVE_NOTE_CLIP_MENU_ID,
      title: 'Save selection to Recued Notes',
      contexts: ['selection'],
      documentUrlPatterns: ['http://*/*', 'https://*/*'],
    }, () => { void chrome.runtime.lastError; });
  });
  // Register synchronously so the gesture can wake a stopped MV3 worker.
  chrome.contextMenus.onClicked.addListener((info, tab) => {
    if (info.menuItemId !== SAVE_NOTE_CLIP_MENU_ID) return;
    const text = info.selectionText;
    if (info.editable || !text?.trim()) {
      showError('Highlight text on a web page to save it to Notes.');
      return;
    }
    if (text.length > BRIDGE_NOTE_CLIP_TEXT_MAX) {
      showError(`Select up to ${BRIDGE_NOTE_CLIP_TEXT_MAX.toLocaleString()} characters to save to Notes.`);
      return;
    }
    const clip = normalizeBridgeNoteClip({
      text,
      title: info.frameUrl ? '' : tab?.title?.slice(0, BRIDGE_NOTE_CLIP_TITLE_MAX) ?? '',
      url: info.frameUrl ?? info.pageUrl ?? tab?.url,
    });
    if (!clip) {
      showError('Choose a passage on an HTTP or HTTPS page.');
      return;
    }
    void (async () => {
      const bridge = await boot.catch(() => undefined);
      if (!bridge?.pairSnapshot.local.server_url) {
        showError('Pair Recued Bridge before saving a selection.');
        return;
      }
      let connection;
      try { connection = await connectedBridge(bridge); }
      catch (error) { showError(error instanceof Error ? error.message : 'Connect Recued Bridge and try again.'); return; }
      const base = await noteClipBaseUrl(chrome.tabs, bridge.pairSnapshot.local.server_url);
      if (bridge.rpcConn !== connection) throw new Error('The paired server changed.');
      const reply = await connection.call('bridge.noteClip.stage', clip, { timeout: 8_000 });
      if (bridge.rpcConn !== connection) throw new Error('The paired server changed.');
      if (!isBridgeNoteClipId(reply.id)) throw new Error('Invalid clip handoff.');
      await chrome.tabs.create({
        url: base + BRIDGE_NOTE_CLIP_HASH_PREFIX + reply.id,
        ...(tab?.windowId !== undefined && tab.windowId >= 0 ? { windowId: tab.windowId } : {}),
      });
    })().catch(() => showError('Could not open the selection in Recued. Check that Bridge and the server are connected and up to date, then try again.'));
  });
};
