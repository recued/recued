import { EMAIL_AUTOMATION_RECIPE_ID, emailAutomationForInbox, isAiAutomationBookingApp } from '@recued/contracts';
import { classifyRpcError, humanizeRpcError } from '../shell/rpc-error-copy.js';
import { availableTypes, dishPage, emailSetupChoices, resolve,
  type Choices, type EmailSetupOptions, type Guide, type NoteAttempt, type Plan, type Selection } from './email-automation-choices.js';
import { EMAIL_JOBS, type EmailJob } from './email-automation-examples.js';
import { EMAIL_SETUP_STYLES } from './email-automation-styles.js';
import { guideHtml } from './email-automation-view.js';

export { boxLabel, emailSetupChoices, type EmailSetupOptions } from './email-automation-choices.js';

export const mountEmailAutomationSetup = (opts: EmailSetupOptions) => {
  const doc = opts.root.ownerDocument;
  const host = doc.createElement('div');
  host.className = 'email-guide';
  const style = doc.createElement('style');
  style.textContent = EMAIL_SETUP_STYLES;
  opts.root.replaceChildren(style,host);
  const selected: Selection = { box: opts.mailbox ?? '', incarnation: '', model: '', note: '', event: '' };
  const s: Guide = { selected, job: opts.job, editing: false, scenario: 0, sample: 0, error: '', message: '' };
  // Only the inbox and model carry between jobs. Keep source IDs in this visit, never in the URL.
  const sources = new Map<EmailJob, Pick<Selection,'note'|'event'|'app'>>();
  let disposed = false;
  let busy = false;
  const status = doc.createElement('p');
  status.className = 'eg-progress';
  status.setAttribute('role','status');
  const field = (key: string) => host.querySelector<HTMLElement>('#eg-' + key);
  const reveal = (key: string) => {
    const el = field(key);
    if (!el) return;
    el.focus({preventScroll:true});
    const anchor = ['panel','pending','error','receipt'].includes(key);
    el.scrollIntoView({block: anchor ? 'start' : key === 'event' ? 'center' : 'nearest'});
  };
  const paint = (target?: string) => {
    if (disposed) return;
    host.innerHTML = guideHtml(s,!!opts.mailbox);
    if (target) reveal(target);
  };
  const clear = () => { s.error = s.message = ''; s.receipt = undefined; };
  const work = async (label: string, run: () => Promise<string | void>) => {
    if (busy || disposed) return;
    busy = true;
    s.error = '';
    status.textContent = label;
    host.setAttribute('aria-busy','true');
    host.inert = true;
    host.before(status);
    let focus: string | void = undefined;
    try { focus = await run(); }
    catch (err) { s.error = humanizeRpcError(err); }
    finally {
      status.remove();
      busy = false;
      host.inert = false;
      host.removeAttribute('aria-busy');
      const problem = s.pending ? 'pending' : s.receipt ? 'receipt' : 'error';
      paint(s.error ? problem : focus || 'panel');
    }
  };

  const read = async (id: string) => {
    const row = await opts.readNote(id);
    const text = row.body ?? row.summary;
    if (row.memory_id !== id || typeof text !== 'string' || !text.trim()) return;
    return { id, text };
  };
  const preview = async () => {
    s.preview = undefined;
    if (!selected.note) return;
    s.preview = await read(selected.note);
    if (!s.preview) s.error = 'This note could not be read. Choose another note or refresh.';
  };

  // Never silently bind a previously selected name to a new mailbox connection.
  const reconcile = (data: Choices) => {
    s.data = data;
    const changes: string[] = [];
    if (selected.box) {
      const box = data.inboxes.find(row => row.name === selected.box);
      if (!box?.receive_incarnation || (selected.incarnation && box.receive_incarnation !== selected.incarnation)) {
        changes.push(`The connection for “${selected.box}” changed or is unavailable. Choose the inbox again.`);
        selected.box = selected.incarnation = '';
      } else selected.incarnation = box.receive_incarnation;
    }
    if (selected.model && !data.models.some(row => row.id === selected.model)) {
      selected.model = '';
      changes.push('The model is unavailable. Choose where AI should run.');
    }
    if (selected.note && !data.notes.some(row => row.memory_id === selected.note)) {
      selected.note = '';
      s.preview = undefined;
      changes.push('The selected note is missing from the recent choices. Check Memory or choose another note.');
    }
    if (selected.event && !availableTypes(data,selected).some(t => t.id === selected.event)) {
      selected.event = '';
      changes.push('The previous appointment type is unavailable. Choose another one.');
    }
    if (changes.length) s.error = changes.join(' ');
  };

  const inventory = () => emailSetupChoices(opts,s.job,selected.app);
  const refresh = async () => {
    const data = await inventory();
    if (disposed) return;
    reconcile(data);
    await preview();
  };
  const begin = () => {
    if (s.editing) { reveal(s.pending ? 'pending' : 'panel'); return; }
    s.editing = true;
    void work('Checking your choices…',refresh);
  };
  const changeJob = (job: EmailJob) => {
    if (s.writing || s.reviewed || s.checkingStart || s.job === job) return;
    clear();
    sources.set(s.job,{ note:selected.note, event:selected.event, ...(selected.app && { app:selected.app }) });
    s.job = job;
    opts.syncJob?.(job);
    s.sample = s.scenario = 0;
    const prior = sources.get(job);
    selected.note = prior?.note ?? '';
    selected.event = prior?.event ?? '';
    if (prior?.app) selected.app = prior.app;
    else delete selected.app;
    s.preview = s.data = undefined;
    if (s.editing) void work('Checking your choices…',refresh);
    else paint(job);
  };

  const finishNote = async (id: string, title: string, created: boolean) => {
    selected.note = id;
    s.writing = s.pending = s.candidate = s.preview = undefined;
    s.inspected = false;
    if (created) {
      s.receipt = {id,title};
      status.textContent = 'Saved in Memory. Refreshing your choices…';
    } else s.message = `Selected “${title}” from Memory.`;
    // This write was acknowledged. A later read failure must never offer another save.
    s.data = undefined;
    try { await refresh(); }
    catch (err) { s.error = 'Could not refresh the choices. ' + humanizeRpcError(err); }
    return 'receipt';
  };

  const save = async (attempt: NoteAttempt) => {
    let id: string;
    try {
      const result = await opts.saveNote(attempt.summary,attempt.body,attempt.requestId);
      if (!result?.memory_id) throw new Error('The server did not identify the saved note.');
      id = result.memory_id;
    } catch (err) {
      const {code} = classifyRpcError(err);
      if (s.pending || !['bad_request','forbidden','unauthorized','not_configured'].includes(code ?? '')) {
        // A retry is safe only with the original immutable request and a supporting server.
        s.pending = code === 'conflict' ? {summary:attempt.summary,body:attempt.body} : attempt;
        s.inspected = false;
        s.candidate = undefined;
      }
      throw err;
    }
    if (!disposed) return finishNote(id,attempt.summary,true);
  };

  const inspect = async () => {
    s.candidate = undefined;
    s.inspected = false;
    const notes = await opts.notes();
    if (!s.data || !s.pending || disposed) return;
    s.data = {...s.data, notes:notes.others, recentOnly:!!notes.recent_notes_only, canRetry:!!notes.note_create_request_ids};
    s.inspected = true;
    return 'pending';
  };

  const review = async (earlier?: Plan) => {
    const data = await inventory();
    if (disposed) return;
    reconcile(data);
    if (s.error) return;
    const plan = resolve(s.job,selected,data);
    if (!plan) {
      s.error = 'Check the connections and complete your choices before reviewing again.';
      return;
    }
    if (selected.note) await preview();
    if (disposed || s.error) return;
    const current: Plan = {...plan,note:s.preview?.text ?? ''};
    if (!earlier) { s.reviewed = current; return; }
    if (JSON.stringify(earlier) !== JSON.stringify(current)) {
      s.error = earlier.note !== current.note || earlier.source !== current.source
        ? s.job === 'booking' ? 'The appointment changed. Check its details and review again.'
          : 'The shared note changed. Check its text and review again.'
        : 'Your inbox or model details changed. Review the new details before starting.';
      return;
    }
    return current;
  };
  const start = async (earlier: Plan) => {
    s.reviewed = undefined;
    let verified: Plan | undefined;
    try { verified = await review(earlier); }
    catch (err) {
      s.error = 'Nothing started. Could not recheck your choices. ' + humanizeRpcError(err);
      return;
    }
    if (!verified || disposed) return;
    try {
      const {dish} = await opts.create({ recipe_id: EMAIL_AUTOMATION_RECIPE_ID,
        name: `${EMAIL_JOBS[s.job].title} · ${selected.box}`, ai_automation: { ...verified.settings } });
      if (!disposed) opts.navigate(dishPage(dish.dish_id));
    } catch (err) {
      s.checkingStart = verified;
      throw err;
    }
  };
  const checkStart = async () => {
    const inbox = s.checkingStart?.settings.inbox;
    if (!inbox || !s.data) return;
    const {dishes} = await opts.dishes();
    if (disposed) return;
    s.data = {...s.data,dishes};
    s.checkingStart = undefined;
    if (!emailAutomationForInbox(dishes,inbox)) {
      s.message = 'No automation was found for this inbox. Review your choices before trying again.';
      return 'receipt';
    }
    return 'existing';
  };

  host.addEventListener('input', event => {
    if (!s.writing || s.pending || busy) return;
    const input = event.target as HTMLInputElement;
    if (input.id === 'eg-title') s.writing.title = input.value;
    if (input.id === 'eg-body') s.writing.body = input.value;
  });
  host.addEventListener('change', event => {
    if (busy || s.reviewed || s.checkingStart) return;
    const input = event.target as HTMLSelectElement;
    const key = input.id.slice(3);
    if (key === 'value') { s.sample = input.selectedIndex; paint('value'); return; }
    const value = input.value;
    if (key === 'candidate' && s.pending && s.inspected) {
      s.candidate = undefined;
      if (!value) { paint('candidate'); return; }
      void work('Reading the saved note…',async () => {
        s.candidate = await read(value);
        if (!s.candidate) s.error = 'Could not read that note. Check saved notes again.';
        return 'candidate';
      });
      return;
    }
    if (!s.data || !s.editing) return;
    if (key === 'app') {
      clear();
      selected.event = '';
      if (isAiAutomationBookingApp(value)) selected.app = value;
      else delete selected.app;
      // Keep the form mounted while reading types. On failure discard the old app's choices.
      s.data = {...s.data,events:undefined};
      void work('Reading appointment types…',async () => {
        await refresh();
        return s.data && availableTypes(s.data,selected).length ? 'event' : 'app';
      });
    } else if (key === 'note') {
      clear();
      selected.note = value;
      void work('Reading your note…',async () => { await preview(); return 'note'; });
    } else if (key === 'box' || key === 'model' || key === 'event') {
      clear();
      selected[key] = value;
      if (key === 'box') selected.incarnation = s.data.inboxes.find(row => row.name === value)?.receive_incarnation ?? '';
      paint(key);
    }
  });

  const unsaved = () => !!(s.writing && (s.writing.title.trim() || s.writing.body.trim()));
  const discard = () => s.pending ? 'Leave this note without checking the save? It may already be in Memory.'
    : 'Discard the note you started writing?';
  host.addEventListener('click', event => {
    const button = (event.target as HTMLElement).closest('button');
    if (!button || button.disabled || busy || disposed) return;
    const { example, job, jump } = button.dataset;
    if (jump) { reveal(jump); return; }
    if (example !== undefined) { s.scenario = Number(example); paint('tab-' + example); return; }
    if (job === 'support' || job === 'sales' || job === 'booking') { changeJob(job); return; }
    switch (button.id) {
      case 'eg-try':
        if (!s.writing && s.editing) { s.editing = false; clear(); paint('try'); }
        break;
      case 'eg-edit': case 'eg-begin': begin(); break;
      case 'eg-refresh':
        void work('Refreshing your choices…',refresh);
        break;
      case 'eg-preview':
        void work('Reading your note…',async () => { await preview(); return 'note'; });
        break;
      case 'eg-write':
        clear();
        s.writing = { title:'',body:'' };
        paint('title');
        break;
      case 'eg-cancel':
        if (unsaved() && !doc.defaultView?.confirm(discard())) return;
        clear();
        s.writing = s.pending = s.candidate = undefined;
        s.inspected = false;
        paint('write');
        break;
      case 'eg-save': {
        if (!s.writing || s.pending) return;
        const summary = s.writing.title.trim(), body = s.writing.body.trim();
        if (!summary || !body) {
          s.error = 'Enter both a title and the details to share.';
          paint(summary ? 'body' : 'title');
          return;
        }
        const attempt = {summary,body,...(s.data?.canRetry && typeof crypto.randomUUID === 'function' && {requestId:crypto.randomUUID()})};
        void work('Saving in Memory…',() => save(attempt));
        break;
      }
      case 'eg-retry': {
        const pending = s.pending;
        if (pending?.requestId) void work('Checking the previous save…',async () => {
          if (!(await opts.notes()).note_create_request_ids) {
            s.pending = {summary:pending.summary,body:pending.body};
            return 'pending';
          }
          if (!disposed) return save(pending);
        });
        break;
      }
      case 'eg-inspect':
        void work('Checking saved notes…',inspect);
        break;
      case 'eg-adopt': {
        const candidate = s.candidate, pending = s.pending;
        if (!candidate || !pending) return;
        if (candidate.text !== pending.body && !doc.defaultView?.confirm('The saved text differs. Discard what you wrote and use this note?')) return;
        void work('Checking the saved note…',async () => {
          const fresh = await read(candidate.id);
          if (fresh?.text !== candidate.text) {
            s.candidate = fresh;
            s.error = 'The note changed. Check it before choosing.';
            return;
          }
          return finishNote(candidate.id,pending.summary,false);
        });
        break;
      }
      case 'eg-resume':
        if (!s.pending || !s.inspected || !doc.defaultView?.confirm('Saving again may make another copy. Edit as a new note?')) return;
        clear();
        s.pending = s.candidate = undefined;
        s.inspected = false;
        paint('title');
        break;
      case 'eg-back':
        s.reviewed = undefined;
        clear();
        paint('panel');
        break;
      case 'eg-review':
        if (!s.data || s.writing || s.checkingStart) return;
        clear();
        void work('Checking your choices…',async () => { await review(); });
        break;
      case 'eg-start': {
        const plan = s.reviewed;
        if (plan) void work('Checking and starting your automation…',() => start(plan));
        break;
      }
      case 'eg-check-start':
        void work('Checking Automation…',checkStart);
        break;
    }
  });
  paint();
  opts.root.scrollTop = 0;
  return {
    dispose: () => { disposed = true; host.remove(); style.remove(); },
    hasInFlightWork: () => busy,
    hasUnsavedChanges: unsaved,
    unsavedChangesPrompt: discard,
  };
};
