import type { SharedFileActions } from './save-shared-file.js';
import { SHARED_FILE_MAX_MIB, type SharedFileDraft, type SharedFileLaunch, type SharedFileProblem } from './shared-file-draft.js';

const problems: Record<SharedFileProblem, string> = {
  invalid: 'Share one photo or PDF at a time.',
  'too-large': `Share a file up to ${SHARED_FILE_MAX_MIB} MiB.`,
  storage: 'This browser could not keep the shared file. Free up space or try sharing again.',
};

export const SHARED_FILE_REVIEW_STYLES = `
  [data-shared-file-review]:empty { display:none; }
  [data-shared-file-dialog] {
    box-sizing:border-box; width:min(440px,calc(100% - 24px)); max-height:calc(100dvh - 24px);
    padding:16px; background:var(--surface); color:var(--fg); border:1px solid var(--border);
    border-radius:12px; overflow:hidden;
  }
  [data-shared-file-dialog][open] { display:flex; flex-direction:column; gap:12px; }
  [data-shared-file-dialog]::backdrop { background:rgb(15 23 42 / 40%); }
  [data-shared-file-dialog] h2 { margin:0; font-size:1.2rem; }
  [data-shared-file-dialog] .shared-file-body { min-height:0; overflow:auto; overflow-wrap:anywhere; }
  [data-shared-file-dialog] p { margin:0 0 8px; }
  [data-shared-file-dialog] footer { flex:none; display:flex; flex-wrap:wrap; gap:8px; justify-content:flex-end; }
  [data-shared-file-dialog] button {
    min-height:44px; padding:6px 12px; font:inherit; border:1px solid var(--border);
    border-radius:8px; background:var(--surface); color:var(--fg); cursor:pointer;
  }
  [data-shared-file-dialog] [data-shared-file-save] {
    border-color:var(--accent); background:var(--accent); color:var(--on-accent);
  }
  [data-shared-file-dialog] button:disabled { opacity:.55; cursor:default; }
  [data-shared-file-dialog] button[hidden] { display:none; }
  [data-shared-file-dialog] button:focus-visible { outline:2px solid var(--accent); outline-offset:2px; }
`;

export const createSharedFileReview = (opts: {
  document: Document;
  actions: SharedFileActions;
  launch?: SharedFileLaunch;
  onSaved: () => void;
}) => {
  const { document: doc, actions } = opts;
  const trigger = doc.createElement('button');
  trigger.type = 'button';
  trigger.className = 'data-button';
  trigger.textContent = 'Review shared file';
  let host: Element | null = null;
  let draft: SharedFileDraft | undefined;
  let dialog: HTMLDialogElement | undefined;
  let launch = opts.launch;
  let disposed = false;
  let busy = false;

  const showTrigger = (): void => {
    if (draft && host) {
      if (trigger.parentNode !== host) host.append(trigger);
    } else {
      trigger.remove();
    }
  };
  const close = (): void => {
    if (!dialog) return;
    dialog.close();
    dialog.remove();
    dialog = undefined;
  };

  const open = (file: SharedFileDraft | undefined, message: string): void => {
    if (!host?.isConnected || disposed || dialog) return;
    const node = doc.createElement('dialog');
    node.setAttribute('data-shared-file-dialog', '');
    node.setAttribute('aria-labelledby', 'shared-file-title');
    node.innerHTML = `
      <h2 id="shared-file-title" tabindex="-1">Review shared file</h2>
      <div class="shared-file-body">
        <p data-shared-file-name></p>
        <p data-shared-file-server></p>
        <p data-shared-file-status role="status"></p>
      </div>
      <footer>
        <button type="button" data-shared-file-discard>Discard</button>
        <button type="button" data-shared-file-close>Close</button>
        <button type="button" data-shared-file-save>Save to Files</button>
      </footer>`;
    const name = node.querySelector<HTMLElement>('[data-shared-file-name]')!;
    const server = node.querySelector<HTMLElement>('[data-shared-file-server]')!;
    const status = node.querySelector<HTMLElement>('[data-shared-file-status]')!;
    const save = node.querySelector<HTMLButtonElement>('[data-shared-file-save]')!;
    const discard = node.querySelector<HTMLButtonElement>('[data-shared-file-discard]')!;
    const dismiss = node.querySelector<HTMLButtonElement>('[data-shared-file-close]')!;
    const destination = file?.destination ?? actions.destination();
    const wrongServer = file?.destination !== undefined && destination.scope !== actions.destination().scope;
    name.textContent = file?.file.name ?? '';
    server.textContent = file ? `Save to ${destination.label}` : '';
    status.textContent = wrongServer ? `Switch to ${destination.label} to retry this save.` : message;
    save.hidden = !file || wrongServer;
    discard.hidden = !file;
    if (file?.destination) save.textContent = 'Retry';

    const finish = (text: string): void => {
      draft = undefined;
      showTrigger();
      if (dialog !== node) return;
      save.hidden = true;
      discard.hidden = true;
      server.textContent = '';
      status.textContent = text;
      dismiss.focus();
    };
    const run = async (action: 'save' | 'discard'): Promise<void> => {
      if (!file || busy) return;
      busy = true;
      save.disabled = discard.disabled = true;
      dismiss.focus();
      try {
        if (action === 'save') {
          status.textContent = 'Starting save…';
          await actions.save(file.id, progress => {
            status.textContent = progress.phase === 'finalizing' ? 'Finishing save…'
              : `Uploading… ${Math.floor(100 * progress.sent / progress.total)}%`;
          });
          finish(`Saved to Files on ${destination.label}.`);
          if (!disposed) opts.onSaved();
        } else {
          await actions.discard(file.id);
          finish('Removed from this browser.');
        }
      } catch (error) {
        const reason = error instanceof Error ? error.message : 'The action could not be completed.';
        status.textContent = `${reason} You can retry or discard the shared file here.`;
        save.textContent = 'Retry';
      } finally {
        busy = false;
        save.disabled = discard.disabled = false;
      }
    };

    save.addEventListener('click', () => { void run('save'); });
    discard.addEventListener('click', () => { void run('discard'); });
    dismiss.addEventListener('click', close);
    node.addEventListener('cancel', event => { event.preventDefault(); close(); });
    dialog = node;
    doc.body.append(node);
    node.showModal();
    node.querySelector<HTMLElement>('h2')?.focus({ preventScroll: true });
  };

  const refresh = async (initial?: SharedFileLaunch, requested = false): Promise<void> => {
    try {
      draft = await actions.store.read();
    } catch {
      if (initial || requested) open(undefined, problems.storage);
      return;
    }
    if (disposed) return;
    showTrigger();
    if (!initial && !requested) return;
    if (initial && 'problem' in initial) {
      open(undefined, problems[initial.problem]);
    } else if (!draft || (initial && draft.id !== initial.id)) {
      open(undefined, 'There is no shared file waiting for this request.');
    } else {
      open(draft, initial?.occupied ? 'Finish or discard the file already waiting before sharing another.' : '');
    }
  };

  trigger.addEventListener('click', () => { if (!busy) void refresh(undefined, true); });
  return {
    attach(next: Element | null): void {
      const enteringFiles = next !== null && host === null;
      host = next;
      showTrigger();
      if (!host) close();
      if (enteringFiles) {
        const arrival = launch;
        launch = undefined;
        void refresh(arrival);
      }
    },
    dispose(): void {
      disposed = true;
      trigger.remove();
      close();
    },
  };
};
