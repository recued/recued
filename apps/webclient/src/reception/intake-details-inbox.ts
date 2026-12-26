import { formatClientDateTime } from '@recued/ui-shared';
import type {
  Conn,
  IntakeDetailsCursor,
  IntakeDetailsNote,
  IntakeDetailsRpcMethod,
  IntakeDetailsSummary,
  ReceptionRecordOpenResult,
  ServerRpcRegistry,
} from '@recued/contracts';
import { serializeShellRoute } from '../shell/route.js';

export type IntakeDetailsInboxMethod = IntakeDetailsRpcMethod | 'reception.record.open';

export const mountIntakeDetailsInbox = (
  doc: Document,
  conn: Conn<Pick<ServerRpcRegistry, IntakeDetailsInboxMethod>>,
  headingTag: 'h3' | 'h4',
) => {
  const root = doc.createElement('section');
  root.className = 'reception-inbox-visitor-updates';
  root.setAttribute('aria-label', 'Visitor updates');
  root.hidden = true;
  let notes: ReadonlyArray<IntakeDetailsSummary> = [];
  let cursor: IntakeDetailsCursor | undefined;
  let selected: IntakeDetailsNote | null = null;
  let original: ReceptionRecordOpenResult | null = null;
  let busy: 'list' | 'open' | 'original' | 'review' | null = null;
  let disposed = false;
  let supported = true;
  let error = '';
  let notice = '';
  let retry: (() => Promise<void>) | null = null;
  const focusTargets = new Map<string, HTMLElement>();

  const render = (focus?: string): void => {
    if (disposed) return;
    const active = doc.activeElement as HTMLElement | null;
    const focused = [...focusTargets].find(([, element]) => element === active)?.[0];
    focusTargets.clear();
    while (root.firstChild) root.removeChild(root.firstChild);
    root.hidden = notes.length === 0 && !cursor && !error && !notice && !selected;
    if (root.hidden) return;
    const append = (parent: HTMLElement, tag: string, text?: string): HTMLElement => {
      const element = doc.createElement(tag);
      if (text !== undefined) element.textContent = text;
      parent.appendChild(element);
      return element;
    };
    const button = (parent: HTMLElement, key: string, label: string, action: () => void): HTMLButtonElement => {
      const control = append(parent, 'button', label) as HTMLButtonElement;
      control.type = 'button';
      control.className = 'reception-inbox-btn';
      if (busy) control.setAttribute('aria-disabled', 'true');
      control.addEventListener('click', () => { if (!busy) action(); });
      focusTargets.set(key, control);
      return control;
    };
    const heading = append(root, headingTag, 'Visitor updates');
    heading.tabIndex = -1;
    focusTargets.set('heading', heading);
    if (error) {
      append(root, 'p', error).setAttribute('role', 'alert');
      button(root, 'retry', 'Try again', () => void retry?.());
    }
    if (notice) append(root, 'p', notice).setAttribute('role', 'status');
    if (!selected && notes.length) {
      const list = append(root, 'ul');
      for (const note of notes) {
        const row = append(list, 'li');
        button(row, note.submission_id, note.form_name, () => void open(note.submission_id))
          .setAttribute('aria-label', `Open update for ${note.form_name} received ${formatClientDateTime(note.received_at)}`);
        append(row, 'time', formatClientDateTime(note.received_at))
          .setAttribute('datetime', new Date(note.received_at).toISOString());
      }
    }
    if (!selected && cursor) button(root, 'more', 'More visitor updates', () => void refresh(cursor));
    if (selected) {
      const note = selected;
      const article = append(root, 'article');
      const detailTitle = append(article, headingTag === 'h3' ? 'h4' : 'h5', `Update for ${note.form_name}`);
      detailTitle.tabIndex = -1;
      focusTargets.set('note', detailTitle);
      const meta = append(article, 'p', `Received ${formatClientDateTime(note.received_at)} · Reference ${note.submission_id}`);
      meta.className = 'reception-inbox-muted';
      append(article, 'p', note.text).className = 'reception-inbox-visitor-text';
      const actions = append(article, 'div');
      actions.className = 'reception-inbox-detail-actions';
      if (note.has_form_response) {
        const link = append(actions, 'a', 'Open original response') as HTMLAnchorElement;
        link.href = serializeShellRoute('data', 'form_response', note.submission_id);
        focusTargets.set('original', link);
      } else {
        const showOriginal = button(actions, 'original', original ? 'Hide original submission' : 'Show original submission', () => {
          if (original) { original = null; render(); return; }
          void perform('original', async () => {
            original = await conn('reception.record.open', { record_id: note.submission_id });
          }, 'The original submission could not be opened.');
        });
        showOriginal.setAttribute('aria-expanded', String(original !== null));
      }
      if (note.reviewed_at === null) {
        button(actions, 'review', busy === 'review' ? 'Marking reviewed…' : 'Mark reviewed', () => void review(note));
      }
      button(actions, 'close', 'Close update', () => {
        selected = null;
        original = null;
        error = '';
        retry = null;
        render(note.submission_id);
      });
      if (original) {
        append(article, headingTag === 'h3' ? 'h4' : 'h5', 'Original submission');
        const answers = append(article, 'dl');
        if (original.visitor_email) {
          append(answers, 'dt', 'Email');
          append(answers, 'dd', original.visitor_email);
        }
        for (const answer of original.answers) {
          append(answers, 'dt', answer.label);
          append(answers, 'dd', answer.value);
        }
      }
    }
    if (focused) (focusTargets.get(focus ?? focused) ?? heading).focus({ preventScroll: focus === undefined });
  };

  const perform = async (
    action: NonNullable<typeof busy>, work: () => Promise<void>, failure: string, focus?: string,
  ): Promise<void> => {
    if (disposed || busy) return;
    busy = action;
    error = '';
    retry = null;
    notice = '';
    render();
    try {
      await work();
    } catch {
      error = failure;
      retry = () => perform(action, work, failure, focus);
    } finally {
      busy = null;
      render(error ? 'retry' : focus);
    }
  };
  const refresh = (before?: IntakeDetailsCursor): Promise<void> => supported
    ? perform('list', async () => {
        try {
          const page = await conn('reception.intake_details.list', before ? { before } : {});
          notes = before ? [...notes, ...page.notes] : page.notes;
          cursor = page.next_cursor;
        } catch (err) {
          const code = (err as { code?: string } | null)?.code;
          if (code !== 'unknown_method' && code !== 'not_configured') throw err;
          supported = false;
        }
      }, 'Visitor updates could not be loaded.')
    : Promise.resolve();
  const open = (id: string): Promise<void> => perform('open', async () => {
    const { note } = await conn('reception.intake_details.get', { submission_id: id });
    if (!note) throw new Error('Update unavailable.');
    original = null;
    if (note.reviewed_at !== null) notes = notes.filter(row => row.submission_id !== id);
    selected = note;
  }, 'This visitor update could not be opened.', 'note');
  const review = ({ submission_id, received_at }: IntakeDetailsNote): Promise<void> => perform('review', async () => {
    const result = await conn('reception.intake_details.review', { submission_id, received_at });
    if (!result.reviewed) throw new Error('Update unavailable.');
    notes = notes.filter(note => note.submission_id !== submission_id);
    selected = null;
    original = null;
    notice = 'Marked reviewed.';
  }, 'This update could not be marked reviewed.', 'heading');

  return {
    root,
    refresh,
    hasInFlightWork: () => busy === 'review',
    dispose: () => { disposed = true; root.remove(); },
  };
};
