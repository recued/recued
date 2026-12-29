import { pursuitRhythm, type PursuitRhythm } from './yours.js';

/** D-342 §109. A tool call says what the owner will get. Only stored settings use two fields.
 * A pending call saying Weekly or Daily still means the frequency on its card. */
export const PURSUIT_CHAT_RHYTHMS = {
  slowly: 'slowly', weekly: 'steadily', daily: 'as_much_as_possible', monthly: 'monthly', off: 'off',
} as const satisfies Record<string, PursuitRhythm>;
export type PursuitChatHowOften = keyof typeof PURSUIT_CHAT_RHYTHMS;

export const PURSUIT_HOW_OFTEN_WORDS: Readonly<Record<PursuitChatHowOften, string>> = {
  slowly: 'Slowly: every other week, more as a date gets close',
  weekly: 'Every week',
  daily: 'Every day there is room for it',
  monthly: 'Once a month',
  off: 'Off',
};

/** What an AI reads of a Daily one from before the choice. The form calls it Slowly, but it comes about every fifth day:
 *  read as `slowly`, "every other week" would look like no change to it. Never sent, only read. */
export const PURSUIT_FORMER_DAILY = 'every fifth day' as const;
export type PursuitHowOftenRead = PursuitChatHowOften | typeof PURSUIT_FORMER_DAILY;
/** How often a pursuit comes up, in the word a call sends for it. */
export const pursuitChatHowOften = (settings: Readonly<Record<string, unknown>> | undefined): PursuitHowOftenRead => {
  const rhythm = pursuitRhythm(settings);
  if (rhythm === 'slowly' && settings?.how_often === 'daily') return PURSUIT_FORMER_DAILY;
  return rhythm === 'steadily' ? 'weekly' : rhythm === 'as_much_as_possible' ? 'daily' : rhythm;
};
