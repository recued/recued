/** D-444 §10 — the page of "Get a one-word answer by email": reads what there is, holds the form, and sets it up once. */
import { copySentence } from '../data/one-word-answer.js';
import { humanizeRpcError } from '../shell/rpc-error-copy.js';
import { EMAIL_SETUP_STYLES } from './email-automation-styles.js';
import type { FlowCall } from './flow-model.js';
import { ONE_WORD_STYLES, oneWordHtml, sentenceFor, type OneWordPage } from './one-word-answers-view.js';
import { emptyForm, FormProblem, planOneWord, SetUpFailed, setUpOneWord, type OneWordForm } from './one-word-answers.js';

export interface OneWordOptions {
  root: HTMLElement;
  call: FlowCall;
  dish_id: string | undefined;
  beginWork: () => () => void;
}

export const mountOneWordAnswers = ({ root, call, dish_id, beginWork }: OneWordOptions) => {
  const doc = root.ownerDocument;
  const host = doc.createElement('div');
  host.className = 'email-guide one-word';
  const style = doc.createElement('style');
  style.textContent = EMAIL_SETUP_STYLES + ONE_WORD_STYLES;
  root.replaceChildren(style, host);
  const page: OneWordPage = { form: emptyForm(), ...(dish_id && { flow: dish_id }) };
  let disposed = false;
  let busy = false;

  const at = <T extends HTMLElement>(id: string) => host.querySelector<T>(`#${CSS.escape(id)}`);
  const paint = (focus?: string) => {
    if (disposed) return;
    host.innerHTML = oneWordHtml(page);
    if (focus) at(focus)?.focus();
  };
  const readKnown = async () => {
    const [{ types }, { templates }, { dishes, automation_limits }, { instances }] = await Promise.all([
      call('mail_fact.type.list', undefined), call('mail_fact.template.list', undefined), call('dishes.list', {}), call('collection.mail.list', undefined)]);
    return { types, templates, dishes, offered: automation_limits?.one_word_answers === true, mailboxes: instances.length };
  };
  const load = async (focus?: string) => {
    delete page.known;
    delete page.problem;
    paint();
    try {
      page.known = await readKnown();
      paint(focus);
    } catch (err) {
      page.problem = { text: `Recued could not read what you have. ${humanizeRpcError(err)}` };
      paint('ow-problem');
    }
  };

  /** What the fields hold now. A field that is off has no value of its own: its last one stays. */
  const read = (): OneWordForm => {
    const fields = new FormData(at<HTMLFormElement>('ow-form')!);
    const text = (name: string, kept: string) => fields.has(name) ? String(fields.get(name)) : kept;
    return {
      who: text('who', page.form.who), anyone: fields.has('anyone'), subject: text('subject', ''), ai: fields.has('ai'),
      answers: page.form.answers.map(({ typed, start }, i) => ({ typed: text(`word-${i}`, typed), start: text(`start-${i}`, start) })),
    };
  };
  const problemOf = (err: unknown): NonNullable<OneWordPage['problem']> => {
    if (err instanceof FormProblem) return { text: err.message, field: err.field, ...(err.href && { href: err.href }) };
    const failed = err instanceof SetUpFailed ? err : undefined;
    return { text: `${failed?.left
      ? 'Recued could not finish, and could not take everything back. Look in Data → Mail facts → Templates and in Automation → Triggers before you try again.'
      : 'Nothing was set up.'} ${humanizeRpcError(failed?.cause ?? err)}` };
  };
  const setUp = async () => {
    const done = beginWork();
    busy = true;
    delete page.problem;
    paint();
    host.inert = true;
    host.setAttribute('aria-busy', 'true');
    const button = at('ow-set-up');
    if (button) button.textContent = 'Setting it up…';
    try {
      // Against what there is now: another tab may have made one since.
      page.known = await readKnown();
      const plan = planOneWord(page.form, page.known, page.flow);
      page.done = { plan, template_id: await setUpOneWord(call, plan, page.flow) };
    } catch (err) {
      page.problem = problemOf(err);
    } finally {
      busy = false;
      done();
      host.inert = false;
      host.removeAttribute('aria-busy');
      paint(page.done ? 'ow-done' : page.problem?.field ? `ow-${page.problem.field}` : 'ow-problem');
      if (page.done && !disposed) root.scrollTop = 0;
    }
  };

  host.addEventListener('input', () => {
    if (!at('ow-form')) return;
    page.form = read();
    at('ow-sentence')!.textContent = sentenceFor(page.form);
    at<HTMLInputElement>('ow-who')!.disabled = page.form.anyone;
  });
  host.addEventListener('submit', (event) => {
    event.preventDefault();
    if (busy || !at('ow-form')) return;
    page.form = read();
    void setUp();
  });
  host.addEventListener('click', (event) => {
    const button = (event.target as Element).closest('button');
    if (!button || busy) return;
    if (button.id === 'ow-copy') void copySentence(button, at('ow-sentence')!.textContent ?? '');
    if (button.id === 'ow-retry') void load('ow-who');
    if (button.id === 'ow-again') {
      page.form = emptyForm();
      delete page.done;
      void load('ow-who');
    }
    if (button.id === 'ow-add') {
      page.form.answers.push({ typed: '', start: '' });
      paint(`ow-word-${page.form.answers.length - 1}`);
    }
    if (button.dataset.remove) {
      const gone = Number(button.dataset.remove);
      page.form.answers.splice(gone, 1);
      delete page.problem;
      paint(`ow-word-${Math.min(gone, page.form.answers.length - 1)}`);
    }
  });
  void load();
  root.scrollTop = 0;
  return {
    dispose: () => { disposed = true; host.remove(); style.remove(); },
    hasInFlightWork: () => busy,
    hasUnsavedChanges: () => !page.done && JSON.stringify(page.form) !== JSON.stringify(emptyForm()),
    unsavedChangesPrompt: () => 'Leave this form? What you filled in is not set up yet.',
  };
};
