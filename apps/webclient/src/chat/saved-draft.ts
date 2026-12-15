import type {
  ChatSavedDraft, ChatSavedDraftChange, ChatSavedDraftContent, ChatSavedDraftDiscard,
  ChatSavedDraftSave, ChatSavedDraftSnapshot, ChatSavedDraftTarget,
} from '@recued/contracts';
import { classifyRpcError } from '../shell/rpc-error-copy.js';

export interface ChatSavedDraftClient {
  (method: 'chat.draft.get', payload: ChatSavedDraftTarget): Promise<ChatSavedDraftSnapshot>;
  (method: 'chat.draft.save', payload: ChatSavedDraftSave): Promise<ChatSavedDraftChange>;
  (method: 'chat.draft.discard', payload: ChatSavedDraftDiscard): Promise<ChatSavedDraftChange>;
}

interface DraftView {
  sessionId: string;
  draft: ChatSavedDraft | null | undefined;
  read: number;
  reading: boolean;
  working: boolean;
  refreshPending: boolean;
  conflict: boolean;
  error: string | null;
}

export const CHAT_SAVED_DRAFT_ACTION = 'data-chat-saved-draft-action';

export const createChatSavedDraft = (deps: {
  conn: ChatSavedDraftClient;
  document: Document;
  current: () => { owner: object; occupied: boolean; blocked: boolean; };
  capture: () => ChatSavedDraftContent;
  recordTitles: (draft: ChatSavedDraft) => readonly string[];
  /** Recheck composer ownership and contents before applying after a quote read. */
  restore: (draft: ChatSavedDraft, isCurrent: () => boolean) => Promise<void>;
  paint: () => void;
}) => {
  let view: DraftView | null = null;
  const bindings = new WeakMap<object, string>();
  const matches = (draft: ChatSavedDraft, content: ChatSavedDraftContent) =>
    draft.text === content.text && draft.record_context === content.record_context
    && draft.reply_to_message_id === content.reply_to_message_id
    && draft.revision_of_plan_id === content.revision_of_plan_id
    && (draft.read_only === true) === (content.read_only === true);

  const refresh = async (sessionId: string): Promise<void> => {
    const scope = view;
    if (scope?.sessionId !== sessionId) return;
    if (scope.working) { scope.refreshPending = true; return; }
    const read = ++scope.read;
    scope.reading = true;
    try {
      const result = await deps.conn('chat.draft.get', { session_id: sessionId });
      if (view !== scope || read !== scope.read || !result || !('draft' in result)) return;
      if (result.draft !== null && result.draft.session_id !== sessionId) return;
      const changed = scope.draft?.revision !== result.draft?.revision || scope.draft === undefined;
      scope.draft = result.draft;
      if (changed) deps.paint();
    } catch (error) {
      if (view !== scope || read !== scope.read || scope.draft === undefined) return;
      const issue = classifyRpcError(error);
      if (issue.code === 'unknown_method' || issue.code === 'not_configured') {
        scope.draft = undefined;
        deps.paint();
      }
    } finally {
      if (read === scope.read) scope.reading = false;
    }
  };

  const work = async (scope: DraftView, action: () => Promise<void>): Promise<void> => {
    if (scope.working || deps.current().blocked) return;
    scope.working = true;
    scope.error = null;
    scope.refreshPending ||= scope.reading;
    scope.reading = false;
    scope.read++;
    deps.paint();
    try {
      await action();
    } catch (error) {
      scope.error = classifyRpcError(error).copy;
    } finally {
      scope.working = false;
      if (view === scope) {
        deps.paint();
        if (scope.refreshPending) {
          scope.refreshPending = false;
          void refresh(scope.sessionId);
        }
      }
    }
  };

  const save = (scope: DraftView, replace: boolean): void => {
    void work(scope, async () => {
      const { owner } = deps.current();
      const content = deps.capture();
      const expected = scope.draft?.revision ?? null;
      const bound = bindings.get(owner) ?? null;
      if (scope.draft && matches(scope.draft, content)) {
        bindings.set(owner, scope.draft.revision);
        scope.conflict = false;
        return;
      }
      if (!replace && expected !== bound) {
        scope.conflict = true;
        return;
      }
      const result = await deps.conn('chat.draft.save', {
        session_id: scope.sessionId, expected_revision: expected, content,
      });
      scope.draft = result.draft;
      const saved = result.draft;
      if (saved && (result.status === 'applied' || matches(saved, content))) {
        bindings.set(owner, saved.revision);
        scope.conflict = false;
      } else {
        scope.conflict = true;
      }
    });
  };

  const resume = (scope: DraftView, draft: ChatSavedDraft, replace: boolean): void => {
    void work(scope, async () => {
      if (!replace && deps.current().occupied) {
        scope.conflict = true;
        return;
      }
      const { owner } = deps.current();
      await deps.restore(draft, () => view === scope && deps.current().owner === owner);
      if (view !== scope || deps.current().owner !== owner) return;
      bindings.set(owner, draft.revision);
      scope.conflict = false;
    });
  };

  const discard = (scope: DraftView, draft: ChatSavedDraft): void => {
    void work(scope, async () => {
      const { owner } = deps.current();
      const result = await deps.conn('chat.draft.discard', {
        session_id: scope.sessionId, expected_revision: draft.revision,
      });
      scope.draft = result.draft;
      if (result.status === 'applied') {
        if (bindings.get(owner) === draft.revision) bindings.delete(owner);
        scope.conflict = false;
      } else {
        scope.error = 'The saved draft changed on another device. Review it before discarding.';
      }
    });
  };

  return {
    open(sessionId: string | null) {
      if (view?.sessionId === sessionId || (view === null && sessionId === null)) return;
      view = sessionId === null ? null : {
        sessionId, draft: undefined, read: 0, reading: false, working: false, refreshPending: false, conflict: false, error: null,
      };
      if (view) void refresh(view.sessionId);
    },
    refresh,
    canSave: () => view !== null && view.draft !== undefined,
    working: () => view?.working === true,
    save: () => { if (view && view.draft !== undefined) save(view, false); },
    revision: (owner: object) => bindings.get(owner),
    consumed(owner: object, sessionId: string, revision: string) {
      if (bindings.get(owner) === revision) bindings.delete(owner);
      if (view?.sessionId !== sessionId) return;
      if (view.draft?.revision === revision) {
        view.draft = null;
        view.error = null;
        view.conflict = false;
      }
      void refresh(sessionId);
    },
    reviewChanged(sessionId: string) {
      if (view?.sessionId !== sessionId) return;
      view.conflict = true;
      void refresh(sessionId);
    },
    render(): HTMLElement | null {
      const scope = view;
      if (!scope || (!scope.draft && !scope.conflict && !scope.error && !scope.working)) return null;
      const { document } = deps;
      const { owner, blocked } = deps.current();
      const draft = scope.draft;
      const panel = document.createElement('section');
      panel.className = 'chat-saved-draft';
      panel.setAttribute('aria-label', 'Saved Chat draft');
      panel.setAttribute('aria-busy', String(scope.working));
      const status = document.createElement('p');
      status.setAttribute('role', 'status');
      status.textContent = scope.conflict
        ? (draft ? 'Choose which draft to keep. Your version is in the composer.' : 'The saved draft is no longer on the server.')
        : scope.working ? 'Working with your draft…' : draft ? 'Draft saved on this server.' : '';
      panel.appendChild(status);
      if (scope.error) {
        const error = document.createElement('p');
        error.setAttribute('role', 'alert');
        error.textContent = scope.error;
        panel.appendChild(error);
      }
      if (scope.conflict && draft) {
        const saved = document.createElement('details');
        const summary = document.createElement('summary');
        summary.textContent = 'View the saved version';
        const text = document.createElement('pre');
        text.textContent = draft.text || 'This draft has selected records or a reply target.';
        saved.append(summary, text);
        const titles = deps.recordTitles(draft);
        if (titles.length || draft.reply_to_message_id || draft.read_only === true) {
          const context = document.createElement('p');
          context.textContent = [
            ...(draft.read_only === true ? ['Read only'] : []),
            ...titles,
            ...(draft.reply_to_message_id ? ['Reply to a message'] : []),
          ].join(' · ');
          saved.appendChild(context);
        }
        panel.appendChild(saved);
      }
      const actions = document.createElement('div');
      actions.className = 'chat-saved-draft-actions';
      const button = (id: string, label: string, run: () => void) => {
        const control = document.createElement('button');
        control.type = 'button';
        control.className = 'chat-composer-action';
        control.textContent = label;
        control.disabled = blocked;
        if (scope.working) control.setAttribute('aria-disabled', 'true');
        control.setAttribute(CHAT_SAVED_DRAFT_ACTION, id);
        control.addEventListener('click', () => {
          if (view !== scope || scope.working) return;
          control.focus({ preventScroll: true });
          run();
        });
        actions.appendChild(control);
      };
      if (scope.conflict) {
        if (draft) button('resume', 'Use saved draft', () => resume(scope, draft, true));
        button('keep', draft ? 'Keep this version' : 'Save this version', () => save(scope, true));
        button('cancel', 'Cancel', () => { scope.conflict = false; deps.paint(); });
      } else if (draft) {
        if (bindings.get(owner) !== draft.revision) button('resume', 'Resume draft', () => resume(scope, draft, false));
        button('discard', 'Discard saved draft', () => discard(scope, draft));
      }
      if (actions.childElementCount) panel.appendChild(actions);
      return panel;
    },
  };
};
