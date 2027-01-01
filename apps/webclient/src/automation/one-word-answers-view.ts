/** D-444 §10 — "Get a one-word answer by email", as it is drawn. The form holds what the owner typed; nothing is made before
 *  they press "Set it up". */
import { e } from '@recued/ui-shared';
import { mailTemplateAddress } from '../data/mail-template-choices.js';
import { answerWords, askForOneWord } from '../data/one-word-answer.js';
import { serializeShellRoute } from '../shell/route.js';
import { flowHref } from './flow-model.js';
import { MAX_ANSWERS, startable, type OneWordForm, type OneWordKnown, type OneWordPlan } from './one-word-answers.js';

export interface OneWordPage {
  form: OneWordForm;
  /** Absent until it was read. */
  known?: OneWordKnown & { offered: boolean; mailboxes: number };
  /** The automation whose flow this was opened from. */
  flow?: string;
  problem?: { text: string; field?: string; href?: string };
  done?: { plan: OneWordPlan; template_id: string };
}

/** The sentence as the answers stand on the form, also while one is half typed. */
export const sentenceFor = ({ answers }: OneWordForm): string => {
  const words = answers.flatMap(({ typed }) => answerWords(typed)[0] ?? []);
  return words.length === 0 ? '' : askForOneWord(words);
};

const option = (value: string, label: string, chosen: string): string =>
  `<option value="${e(value)}"${value === chosen ? ' selected' : ''}>${e(label)}</option>`;

const sentenceCard = (sentence: string, title: string): string => `<h2>${title}</h2>
  <p class="eg-message"><q id="ow-sentence">${e(sentence)}</q></p>
  <div class="eg-row"><button type="button" id="ow-copy">Copy</button></div>
  <p>Or say it in your own words, in any language. Only the answers must be the same.</p>`;

const formHtml = ({ form, known, flow, problem }: OneWordPage): string => {
  /** The problem stands at its field, which names it. */
  const wrong = (field: string): string => problem?.field !== field ? ''
    : `<p id="ow-problem" class="eg-alert" role="alert">${e(problem.text)}${problem.href ? ` <a href="${e(problem.href)}">Open it</a>` : ''}</p>`;
  const named = (field: string, note = ''): string => problem?.field === field ? ` aria-invalid="true" aria-describedby="ow-problem${note && ` ${note}`}"`
    : note && ` aria-describedby="${note}"`;
  const targets = startable(known!.dishes, flow);
  const asks = known!.dishes.find(({ dish_id }) => dish_id === flow);
  return `<form class="eg-card" id="ow-form" novalidate>
    ${known!.mailboxes === 0 ? `<p class="eg-alert">Recued reads no mailbox yet, so no answer can come in. <a href="${serializeShellRoute('settings', 'connections')}">Connect one</a> too.</p>` : ''}
    ${asks ? `<p>What the answers start is shown in the flow of “${e(asks.name || asks.recipe_id)}”.</p>` : ''}
    <label for="ow-who">Who answers?</label>
    <input id="ow-who" name="who" value="${e(form.who)}" placeholder="ana@company.com" autocomplete="off" autocapitalize="none" spellcheck="false" maxlength="254"${named('who', 'ow-who-note')}${form.anyone ? ' disabled' : ''}>
    ${wrong('who')}
    <small id="ow-who-note">One address, or a company’s domain like company.com for everyone there.</small>
    <label class="ow-tick"><input type="checkbox" name="anyone"${form.anyone ? ' checked' : ''}> Anyone I send it to, like customers who get a quote</label>
    <label for="ow-subject">Words in the subject of your email</label>
    <input id="ow-subject" name="subject" value="${e(form.subject)}" placeholder="Purchase request" autocomplete="off" maxlength="100"${named('subject', 'ow-subject-note')}>
    ${wrong('subject')}
    <small id="ow-subject-note">Each request you send needs them. Leave out what changes, like its number.</small>
    <fieldset>
      <legend>Their answers, and what each one starts</legend>
      ${form.answers.map(({ typed, start }, i) => `<div class="ow-answer">
        <label>Answer ${i + 1}<input id="ow-word-${i}" name="word-${i}" value="${e(typed)}" autocomplete="off" maxlength="200"${named(`word-${i}`)}></label>
        <label>Starts<select id="ow-start-${i}" name="start-${i}"${named(`start-${i}`)}>
          <option value="" disabled${start === '' ? ' selected' : ''}>Choose</option>
          ${option('nothing', 'Nothing', start)}${option('notice', 'Notify me in Recued', start)}
          ${targets.length > 0 ? `<optgroup label="An automation">${targets.map((row) => option(row.dish_id, row.name || row.recipe_id, start)).join('')}</optgroup>` : ''}
        </select></label>
        ${form.answers.length > 1 ? `<button type="button" class="eg-link" data-remove="${i}" aria-label="Remove answer ${i + 1}">Remove</button>` : ''}
        ${wrong(`word-${i}`)}${wrong(`start-${i}`)}
      </div>`).join('')}
      <small>Put a comma between two words for the same answer: Approved, Yes.</small>
      ${form.answers.length < MAX_ANSWERS ? '<div class="eg-row"><button type="button" id="ow-add">Add an answer</button></div>' : ''}
    </fieldset>
    <label class="ow-tick"><input type="checkbox" name="ai"${form.ai ? ' checked' : ''}> Let AI read any other answer before I am asked</label>
    <small>AI can be wrong. Leave this off where an answer spends money.</small>
    ${problem && problem.field === undefined ? `<p id="ow-problem" class="eg-alert" role="alert" tabindex="-1">${e(problem.text)}</p>` : ''}
    <button class="eg-primary" id="ow-set-up">Set it up</button>
  </form>
  <aside class="eg-card eg-side">
    ${sentenceCard(sentenceFor(form), 'Put this under your request')}
    <dl>
      <dt>They write one of the words</dt><dd>It starts what you chose. “Approved, thanks!” counts too.</dd>
      <dt>They write anything else</dt><dd>“Not approved” or “Yes, if it is cheaper” starts nothing. Recued shows it to you with your answers as buttons, and you choose.</dd>
    </dl>
  </aside>`;
};

const startsIn = (starts: OneWordPlan['answers'][number]['starts']): string =>
  starts === 'nothing' ? 'Starts nothing. You find it in Data → Mail facts.' : starts === 'notice' ? 'You get a notice in Recued.' : `Starts “${starts.name || starts.recipe_id}”.`;

const doneHtml = ({ form, flow, done }: OneWordPage): string => {
  const { plan, template_id } = done!;
  const subject = plan.definition.entrance.conditions.find(({ field }) => field === 'subject')!.value;
  const sender = plan.definition.entrance.conditions.find(({ field }) => field === 'from')?.value;
  return `<section class="eg-card">
    <p class="eg-receipt" id="ow-done" role="status" tabindex="-1">Ready. Recued now reads the answers of ${sender === undefined ? 'everyone you send it to' : e(sender)}.</p>
    <dl>
      ${plan.answers.map(({ word, starts }) => `<dt>${e(word)}</dt><dd>${e(startsIn(starts))}</dd>`).join('')}
      <dt>Any other answer</dt><dd>${form.ai ? 'AI reads it. If it is not sure, you are asked.' : 'You are asked, and nothing starts until you choose.'}</dd>
    </dl>
    <p>Each request needs “${e(subject)}” in its subject. Only answers that come from now on count.</p>
    <div class="eg-row"><a href="${e(mailTemplateAddress(template_id))}">Change the words</a>
      <a href="${serializeShellRoute('data', 'mail_fact')}">See the answers</a>
      <a href="${e(flow ? flowHref('dishes', flow) : serializeShellRoute('automation', 'triggers'))}">${flow ? 'Back to the flow' : 'See what they start'}</a>
      <button type="button" class="eg-link" id="ow-again">Set up another</button></div>
  </section>
  <aside class="eg-card eg-side">${sentenceCard(plan.sentence, 'Put this under each request')}</aside>`;
};

export const oneWordHtml = (page: OneWordPage): string => `
  <a href="${e(page.flow ? flowHref('dishes', page.flow) : serializeShellRoute('automation'))}">← ${page.flow ? 'The flow' : 'Automation'}</a>
  <h1>Get a one-word answer by email</h1>
  <p class="eg-origin">You send a request as always. They answer with one word, and the next step starts by itself.</p>
  ${page.done ? `<div class="eg-columns">${doneHtml(page)}</div>`
    : page.known?.offered ? `<div class="eg-columns">${formHtml(page)}</div>`
      : page.known ? '<p class="eg-alert">Your server does not have this yet. Update Recued on it, then open this page again.</p>'
        : page.problem ? `<p id="ow-problem" class="eg-alert" role="alert" tabindex="-1">${e(page.problem.text)}</p><div class="eg-row"><button type="button" id="ow-retry">Try again</button></div>`
          : '<p role="status">Reading what you have…</p>'}`;

/** On top of the other email form's look (`EMAIL_SETUP_STYLES`). */
export const ONE_WORD_STYLES = `
.one-word fieldset { border:0; padding:0; margin:18px 0 0; }
.one-word legend { padding:0; font-weight:600; }
.one-word small { display:block; margin-top:5px; }
.one-word .ow-tick { display:flex; gap:8px; align-items:flex-start; font-weight:400; }
.one-word .ow-tick input { width:18px; height:18px; min-height:0; margin:1px 0 0; flex:none; accent-color:var(--accent); }
.one-word .ow-answer { display:grid; grid-template-columns:minmax(0,1fr) minmax(0,1.3fr) auto; gap:0 10px; align-items:end; }
.one-word .ow-answer .eg-alert { grid-column:1 / -1; }
.one-word .eg-message { font-size:15px; color:var(--fg); }
.one-word [aria-invalid=true] { border-color:var(--danger); }
.one-word :is(input, select, .eg-alert, .eg-receipt) { scroll-margin-top:120px; }
@container (max-width:740px) {
  .one-word .ow-answer { grid-template-columns:minmax(0,1fr) auto; padding-bottom:10px; border-bottom:1px solid var(--border); }
  .one-word .ow-answer label { grid-column:1 / -1; }
  .one-word .ow-answer .eg-link { grid-column:1 / -1; justify-self:start; }
}
`;
