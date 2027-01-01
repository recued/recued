/** D-437 §4.8, §4.9 — an import in words: for whoever ran its recipe, and for the owner's notices. */
import type { NotificationMessage } from '@recued/notification';
import { importCounts, importOutcome, importRecords as records, type ImportView } from '@recued/contracts';
import type { ImportNews } from './import-service.js';

/** How far it is. An AI reads it about the owner; a page that does not draw imports reads it to them. */
export const importProgress = (one: ImportView, to: 'owner' | 'ai'): string => {
  const say = (owner: string, ai: string): string => (to === 'owner' ? owner : ai);
  const read = one.total !== undefined && one.total > one.read ? `${one.read.toLocaleString('en-US')} of ${records(one.total)}` : records(one.read);
  const resume = say("Resume it on the recipe's page.", "The owner can resume it on the recipe's page.");
  if (one.halted?.by === 'problem') {
    return `The import stopped after reading ${read}: ${one.halted.reason ?? 'It cannot go on.'} ${say(resume, one.handed_in
      ? 'Once that is put right, handing in its last part again goes on from there. The owner can also resume it on its page.'
      : 'Once that is put right, running the recipe again with the same settings goes on from there. The owner can also resume it on its page.')}`;
  }
  if (one.halted !== undefined) return `The import is paused after reading ${read}. ${resume}`;
  // One that saves nothing asks nobody.
  const later = one.into === undefined ? '' : one.handed_in ? ' Nothing is saved before somebody has looked at it and said yes.'
    : say(' Nothing is saved until you have looked at it and said yes. You get a message when it is ready.',
      ' Nothing is saved until the owner has looked at it and said yes. They get a message when it is ready.');
  const has = one.handed_in ? 'The list has' : 'The import has read';
  switch (one.phase) {
    case 'reading': return `The import has begun: ${read} read so far. ${one.waiting === undefined ? 'It goes on by itself.' : `It waits and then goes on by itself: ${one.waiting.reason}`}${later}`;
    case 'adding': return `${has} ${read} so far. ${say('It goes on with the next part that is handed in, and is compared after the last one.',
      'Run the recipe again for the next part, with the same name for the list, and say with the last one that it is the last. Then it is compared.')}${later}`;
    case 'comparing': return `${has} ${read}, and they are compared with what is there.${later}`;
    case 'review': return `${has} ${read}: ${importCounts([[one.review!.new, 'new'], [one.review!.changed, 'with other values than here'], [one.review!.same, 'there already'],
      [one.review!.refused, 'that cannot be saved']])}. ${one.handed_in ? `Nothing is saved before somebody says yes: ${say('you, on the recipe\'s page, or the app',
      'the owner on the recipe\'s page, or this app with a recipe that calls the action they are saved with and gives it this import_id and review_id')}.`
      : `Nothing is saved until ${say('you say', 'the owner says')} yes on the recipe's page.`}`;
    case 'saving': return `The import is saving: ${one.done.toLocaleString('en-US')} of ${records(one.to_save)} done.`;
    case 'kept': return `The import has read ${read}.`;
    default: return `The import is over. ${importOutcome(one)}${one.ended_because === undefined ? '' : ` ${one.ended_because}`}`;
  }
};

export const importNotice = ({ kind, import: one }: ImportNews): NotificationMessage => {
  const name = one.from === undefined ? one.recipe_name : `Import from ${one.from}`, by = one.app === undefined ? '' : ` Started by ${one.app}.`;
  switch (kind) {
    case 'review': return { title: `${name}: ready to save`, text: `${records(one.read)} read. Look at them and say yes: nothing is saved before.${by}` };
    case 'stopped': return { title: `${name} stopped`, text: `${one.halted?.reason ?? 'It cannot go on.'} It keeps its place, so you can resume it.${by}` };
    case 'finished': return { title: `${name} is finished`, text: `${importOutcome(one)}${by}` };
  }
};
