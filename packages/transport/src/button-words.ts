import type { OutboundPromptOption } from './types.js';

/** What a button says, given the longest words its vendor takes: its own, or the short ones it brought for that. ⛔ An
 *  option brings none, and its words are neither cut nor swapped here: they are what the owner agrees to, so a vendor
 *  refuses a prompt whose option is too long for it (`OutboundPromptOption.short_label`). */
export const buttonWords = (option: Pick<OutboundPromptOption, 'label' | 'short_label'>, max: number): string =>
  option.label.length > max && option.short_label !== undefined ? option.short_label : option.label;
