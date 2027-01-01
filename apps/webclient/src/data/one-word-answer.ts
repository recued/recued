/** D-444 §10 — a one-word answer by email as the owner writes it down: the words that count, and the sentence that asks for
 *  them. The form that sets it up and the template's own page both use these. */
import type { MailTemplateRule } from '@recued/contracts';

/** What the owner typed for one answer: several words for it, with a comma between (each alphabet has its own). */
export const answerWords = (typed: string): string[] =>
  [...new Set(typed.split(/[,،、，]/u).map((word) => word.trim()).filter((word) => word !== ''))];

/** What goes under the request. "Not now" is two words, so the sentence does not ask for one then. */
export const askForOneWord = (answers: readonly string[]): string => {
  const said = answers.length < 2 ? answers.join('') : `${answers.slice(0, -1).join(', ')} or ${answers.at(-1)}`;
  return answers.some((answer) => /\s/u.test(answer)) ? `Please reply with only one of these: ${said}.` : `Please reply with one word: ${said}.`;
};

/** The words a rule takes for one value, as the owner types them. */
export const wordsFor = (rule: MailTemplateRule, value: string): string =>
  rule.find.kind === 'word_alone' ? rule.find.cases.filter((one) => one.value === value).map(({ word }) => word).join(', ') : '';

/** The rule with other words for one value, its answers in the kind's own order (`values`). */
export const withWordsFor = (rule: MailTemplateRule, values: readonly string[], value: string, typed: string): MailTemplateRule => {
  if (rule.find.kind !== 'word_alone') return rule;
  const { cases } = rule.find;
  return {
    ...rule,
    find: {
      kind: 'word_alone',
      cases: values.flatMap((of) => of === value ? answerWords(typed).map((word) => ({ word, value })) : cases.filter((one) => one.value === of)),
    },
  };
};

/** The sentence for a rule: each answer by its first word, in the kind's order. `null` before it has any. */
export const sentenceOf = (rule: MailTemplateRule, values: readonly string[]): string | null => {
  if (rule.find.kind !== 'word_alone') return null;
  const { cases } = rule.find;
  const answers = values.flatMap((value) => cases.find((one) => one.value === value)?.word.trim() || []);
  return answers.length === 0 ? null : askForOneWord(answers);
};

/** Copies a sentence on the owner's click, and says so on the button. */
export const copySentence = async (button: HTMLElement, text: string): Promise<void> => {
  button.setAttribute('aria-live', 'polite');
  try {
    const clipboard = button.ownerDocument.defaultView?.navigator.clipboard;
    if (clipboard === undefined) throw new Error('no clipboard');
    await clipboard.writeText(text);
    button.textContent = 'Copied';
  } catch {
    button.textContent = 'Select it and copy it by hand';
  }
};
