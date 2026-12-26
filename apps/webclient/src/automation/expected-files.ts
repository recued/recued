import type { ExpectedFileExample, ExpectedFilePage, ExpectedFilesView, ExpectedFileView } from '@recued/contracts';
import { e, formatClientDateTime } from '@recued/ui-shared';
import { csvChoices, csvReview } from './expected-csv.js';
import { createFilePickerDialog } from '../chat/existing-file-picker.js';
import { classifyRpcError, humanizeRpcError } from '../shell/rpc-error-copy.js';
import type { FlowCall } from './flow-model.js';

const weekdays = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const attention = (watch: ExpectedFileView) => watch.status === 'missing' || watch.status === 'checking' || watch.status === 'review';
const when = (watch: ExpectedFileView, at: number) =>
  formatClientDateTime(at, { timeZone: watch.time_zone, includeSeconds: false, includeWeekday: true });
const repeat = (watch: ExpectedFileView) => {
  const days = watch.frequency === 'weekly' ? 'Every ' + weekdays[watch.day!]
    : watch.frequency === 'monthly' ? 'Monthly on day ' + watch.day : 'Every day';
  return days + ' at ' + watch.time + ' · ' + watch.time_zone;
};
const styles = `
[data-expected-files] { min-width:0; margin:12px 0; color:var(--fg); font-size:14px; line-height:1.45; overflow-wrap:anywhere }
[data-expected-files] section { border:1px solid var(--border); border-radius:12px; background:var(--surface); padding:14px 16px }
[data-expected-files] header,[data-expected-files] article {display:flex; flex-wrap:wrap; align-items:center; gap:8px 16px}
[data-expected-files] article {margin-top:12px;padding-top:12px;border-top:1px solid var(--border)}
[data-expected-files] article>div,[data-expected-files] header>div {flex:1 1 230px;min-width:0}
[data-expected-files] h2 {font:inherit;font-size:15px;font-weight:650;margin:0}
[data-expected-files] p {margin:2px 0;font-size:13px;color:var(--muted,var(--fg))}
[data-expected-files] button {padding:7px 12px;font:inherit;color:inherit;background:var(--surface);border:1px solid var(--border);border-radius:8px;cursor:pointer}
[data-expected-files] button:hover {border-color:var(--accent)}
[data-expected-files] strong {font-weight:600}
[data-expected-files] .expected-late {border-inline-start:3px solid var(--accent);padding-inline-start:12px}
[data-chat-file-picker] .expected-form {display:grid;gap:14px;min-width:0}
[data-chat-file-picker] .expected-form label {display:grid;gap:5px;min-width:0;font-weight:550}
[data-chat-file-picker] .expected-form :is(select,input) {font:inherit;font-weight:400;min-width:0;max-width:100%;width:100%;box-sizing:border-box;padding:8px;border:1px solid var(--border);border-radius:6px;color:var(--fg);background:var(--surface)}
[data-chat-file-picker] .expected-form p {margin:0}
[data-chat-file-picker] .expected-csv {padding:10px;border-radius:8px;background:var(--surface)}
[data-chat-file-picker] .expected-csv div {display:grid;gap:10px;min-width:0}
[data-chat-file-picker] .expected-csv fieldset {min-width:0;overflow:auto;max-height:155px;border:1px solid var(--border);border-radius:8px}
[data-chat-file-picker] .expected-csv label:has(input) {display:flex;align-items:center;gap:8px;min-height:30px;overflow-wrap:anywhere}
[data-chat-file-picker] .expected-csv input[type=checkbox] {width:16px;height:16px;flex:none}
[data-chat-file-picker] .expected-form [hidden] {display:none}
[data-expected-files] ul {margin:6px 0;padding-inline-start:20px}
[data-expected-files] button[data-accept] {background:var(--accent);color:var(--on-accent,#fff)}
[data-chat-file-picker] .expected-form .expected-sample {padding:10px 12px;background:color-mix(in srgb,var(--accent) 8%,var(--surface));border-radius:8px}
[data-chat-file-picker] .expected-form button {margin:0;justify-self:start}
[data-chat-file-picker] .expected-form>* {min-width:0}
[data-chat-file-picker] button.expected-save {background:var(--accent);color:var(--on-accent,#fff)}
`;

export const createExpectedFilePanel = (
  doc: Document, call: FlowCall, place: 'today' | 'automation', beginWork: () => () => void, changed?: () => void,
) => {
  const today = place === 'today';
  const life = new AbortController();
  let host: HTMLElement | null = null;
  let snapshot: ExpectedFilesView | undefined;
  let error = '';
  let busy = false;
  let generation = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const rows = () => snapshot?.watches.filter(watch => !today || attention(watch)) ?? [];

  const draw = () => {
    if (!host || life.signal.aborted) return;
    const shown = rows();
    host.hidden = today ? !shown.length : !error && (!snapshot || (!shown.length && !snapshot.sources.length));
    if (host.hidden) { host.replaceChildren(); return; }
    const add = !today && snapshot?.sources.length ? '<button type="button" data-expect>Add a file check</button>' : '';
    host.innerHTML = '<style>' + styles + '</style><section aria-label="Expected files"><header><div><h2>Expected files</h2>'
      + (today ? '' : '<p>Get a reminder if a regular report or statement is late.</p>') + '</div>'
      + (today ? '<a href="#automation">Manage in Automation</a>' : add) + '</header>'
      + (error ? '<p role="status">' + e(error) + ' <button type="button" data-retry>Retry</button></p>' : '')
      + shown.map(w => {
        const due = e(when(w, w.due_at));
        const state = w.status === 'review' ? 'Report needs review · Due ' + due + csvReview(w)
          : w.status === 'missing' ? 'Missing · Due ' + due
          : w.status === 'checking' ? 'Waiting for a complete sync · Due ' + due
          : (w.last_arrival_at ? 'Received ' + e(when(w, w.last_arrival_at)) + ' · ' : '') + 'Next check ' + due;
        return '<article' + (w.status === 'missing' || w.status === 'review' ? ' class="expected-late"' : '') + '><div><strong>'
          + e(w.pattern) + '</strong> · ' + e(w.source) + '<p>Like ' + e(w.filename) + '</p>'
          + (today ? '' : '<p>' + e(repeat(w)) + '</p>') + '<div>' + state + '</div>'
          + (w.csv && !today ? '<p>Compare ' + e(w.csv.columns.join(', ')) + ' by ' + e(w.csv.key)
            + (w.csv.date_column ? ' · Check dates in ' + e(w.csv.date_column) : '') + '</p>' : '')
          + (w.status === 'checking' ? '<p>Check the source in <a href="#connections">Connections</a>. Recued will try again.</p>' : '')
          + '</div>' + (w.report?.changes ? '<button type="button" data-accept="' + e(w.id) + '">Review changes</button>' : '')
          + (today ? '' : '<button type="button" data-stop="' + e(w.id) + '">Stop checking</button>') + '</article>';
      }).join('') + '</section>';
    const addButton = host.querySelector<HTMLButtonElement>('[data-expect]');
    if (addButton) addButton.onclick = () => open();
    const retry = host.querySelector<HTMLButtonElement>('[data-retry]');
    if (retry) retry.onclick = () => { void load(); };
    for (const button of host.querySelectorAll<HTMLButtonElement>('[data-accept]')) {
      button.onclick = () => {
        const w = shown.find(item => item.id === button.dataset.accept);
        if (w?.report?.changes) open(w, true);
      };
    }
    for (const stop of host.querySelectorAll<HTMLButtonElement>('[data-stop]')) {
      stop.onclick = () => {
        const w = shown.find(item => item.id === stop.dataset.stop);
        if (w) open(w);
      };
    }
  };

  const load = async () => {
    if (life.signal.aborted) return;
    clearTimeout(timer);
    const mine = ++generation;
    const before = JSON.stringify(rows());
    try {
      const state = await call('automation.arrival_offers.expected_files', {});
      if (mine !== generation || life.signal.aborted) return;
      if (!Array.isArray(state?.watches) || !Array.isArray(state.sources)) return;
      const same = !error && JSON.stringify(state) === JSON.stringify(snapshot);
      snapshot = state;
      error = '';
      if (!same) draw();
    } catch (err) {
      if (mine !== generation || life.signal.aborted) return;
      const code = classifyRpcError(err).code;
      if (code === 'unknown_method' || code === 'not_configured') return;
      error = humanizeRpcError(err);
      draw();
    }
    if (snapshot?.watches.length) timer = setTimeout(() => { void load(); }, 60_000);
    if (today && JSON.stringify(rows()) !== before) changed?.();
  };

  const open = (remove?: ExpectedFileView, review = false) => {
    if (!snapshot || busy) return;
    const state = snapshot;
    const ui = createFilePickerDialog<void>(doc, review ? 'Review report changes' : remove ? 'Stop checking this file?' : 'Expect a file', life.signal);
    const form = doc.createElement('form');
    form.className = 'expected-form';
    form.id = 'expected-file-settings';
    const feedback = doc.createElement('p');
    feedback.setAttribute('role', 'status');
    const submit = doc.createElement('button');
    submit.type = 'submit';
    submit.setAttribute('form', form.id);
    submit.className = 'expected-save';
    submit.textContent = review ? 'Use as new baseline' : remove ? 'Stop checking' : 'Start checking';
    ui.body.append(form, feedback);
    ui.actions.append(ui.cancel, submit);
    const select = (label: string) => {
      const text = doc.createElement('label');
      text.append(label);
      const field = doc.createElement('select');
      text.append(field);
      form.append(text);
      return field;
    };
    const option = (field: HTMLSelectElement, text: string, value: string) => {
      const node = doc.createElement('option');
      node.value = value;
      node.textContent = text;
      field.append(node);
    };
    let commit: () => Promise<unknown>;
    if (review && remove?.report?.changes) {
      const token = remove.report.changes.token;
      form.innerHTML = csvReview(remove) + '<p>Use all changes in this report for future comparisons? The original file stays as it is.</p>';
      commit = () => call('automation.arrival_offers.accept_file', { id: remove.id, token }, { replay: false });
    } else if (remove) {
      form.textContent = 'Stop reminders for files like ' + remove.filename + ' from ' + remove.source + '? Your files will stay where they are.';
      commit = () => call('automation.arrival_offers.stop_expecting_file', { id: remove.id }, { replay: false });
    } else {
      const source = select('Source');
      for (const s of state.sources) option(source, s.label, s.slug);
      const files = select('Example file');
      files.required = true;
      const more = doc.createElement('button');
      more.type = 'button';
      more.textContent = 'Show older files';
      const preview = doc.createElement('p');
      preview.className = 'expected-sample';
      preview.setAttribute('aria-live', 'polite');
      const csv = csvChoices(doc, call, ui.alive, submit);
      form.append(more, preview, csv.root);
      const frequency = select('Repeat');
      for (const f of ['Weekly', 'Monthly', 'Daily']) option(frequency, f, f.toLowerCase());
      const day = select('Day');
      const days = () => {
        day.replaceChildren();
        day.parentElement!.hidden = frequency.value === 'daily';
        if (frequency.value === 'weekly') {
          weekdays.forEach((name, i) => option(day, name, String(i)));
          day.value = '5';
        } else if (frequency.value === 'monthly') {
          for (let n = 1; n <= 31; n++) option(day, String(n) + (n > 28 ? ' or last day' : ''), String(n));
        }
      };
      frequency.onchange = days;
      days();
      const label = doc.createElement('label');
      const time = doc.createElement('input');
      time.type = 'time';
      time.value = '17:00';
      time.required = true;
      label.append('Due by (' + state.time_zone + ')', time);
      const note = doc.createElement('p');
      note.textContent = 'Only new arrivals count. Recued checks after the deadline and clears the reminder when the file passes your checks.';
      form.append(label, note);
      const examples = new Map<string, ExpectedFileExample>();
      let cursor: ExpectedFilePage['before'];
      let request = 0;
      const choose = () => {
        const file = examples.get(files.value);
        csv.reset(file && /\.csv$/i.test(file.filename) ? { slug: source.value, record_id: file.record_id, version: file.version } : undefined);
        preview.hidden = !file;
        preview.textContent = file ? 'Watch for “' + file.pattern + '” from ' + file.source
          + (file.pattern.includes('#') || file.source.includes('#') ? '. Each # matches digits or a month name.' : '.') : '';
        submit.disabled = !file || busy;
      };
      const read = async (older: boolean) => {
        const mine = ++request;
        if (!older) {
          files.replaceChildren();
          option(files, 'Choose a file', '');
          examples.clear();
          cursor = undefined;
          choose();
        }
        more.hidden = true;
        feedback.textContent = 'Reading files…';
        try {
          const page = await call('automation.arrival_offers.file_examples', { slug: source.value, ...(cursor ? { before: cursor } : {}) });
          if (!ui.alive() || request !== mine) return;
          for (const f of page.examples) {
            examples.set(f.record_id, f);
            option(files, f.filename + ' · ' + f.source, f.record_id);
          }
          cursor = page.before;
          more.hidden = cursor === undefined;
          feedback.textContent = examples.size ? '' : cursor ? 'No examples on this page. Try older files.'
            : 'No files available. Choose a connected folder or a received email attachment.';
          if (older) files.focus();
        } catch (err) {
          if (ui.alive() && mine === request) {
            feedback.textContent = humanizeRpcError(err);
            more.textContent = 'Try again';
            more.hidden = false;
          }
        }
      };
      files.onchange = choose;
      source.onchange = () => { void read(false); };
      more.onclick = () => { more.textContent = 'Show older files'; void read(true); };
      void read(false);
      commit = () => call('automation.arrival_offers.expect_file', {
        slug: source.value, record_id: files.value, version: examples.get(files.value)!.version,
        ...(csv.value() ? { csv: csv.value() } : {}),
        frequency: frequency.value === 'weekly' ? 'weekly' : frequency.value === 'monthly' ? 'monthly' : 'daily',
        ...(frequency.value === 'daily' ? {} : { day: Number(day.value) }), time: time.value, time_zone: state.time_zone,
      }, { replay: false });
    }
    form.onsubmit = async event => {
      event.preventDefault();
      if (busy || submit.disabled) return;
      const finish = beginWork();
      const controls = form.querySelectorAll<HTMLInputElement | HTMLButtonElement | HTMLSelectElement>('input,select,button');
      for (const field of controls) field.disabled = true;
      busy = submit.disabled = ui.cancel.disabled = true;
      feedback.textContent = 'Saving…';
      try {
        await commit();
        ui.close();
        await load();
        host?.querySelector<HTMLElement>('[data-expect]')?.focus();
      } catch (err) {
        feedback.textContent = humanizeRpcError(err);
      } finally {
        busy = submit.disabled = ui.cancel.disabled = false;
        for (const field of controls) field.disabled = false;
        finish();
      }
    };
    ui.show();
  };

  return {
    mount(root: HTMLElement) {
      host = root.querySelector?.<HTMLElement>('[data-expected-files]') ?? null;
      if (!host) return;
      draw();
      if (!today && !snapshot && !generation) void load();
    },
    load, empty: () => !rows().length, busy: () => busy,
    dispose() { life.abort(); clearTimeout(timer); host = null; },
  };
};
