/** D-427 §3.5 — "A file that arrives" on the run modal's Trigger tab: where a file can arrive, and the `triggers.create`
 *  arguments the picks make. The file goes into one of the recipe's file settings (`EventTrigger.fills`). Pure. */

import { ARRIVAL_OFFER_FILE_CAME, FILE_EVENT_NAME_SHAPE, type FileSetting } from '@recued/contracts';

import type { RunModalFileDraft } from './types.js';

export const EMPTY_FILE_DRAFT: RunModalFileDraft = { from: '', named: '', setting: '' };

const ORIGIN_LABEL: Readonly<Record<string, string>> = { mail_attachment: 'By email', messenger_media: 'In a messenger' };

/** Every place a file can arrive: each connected folder, by its name, then the ways Recued receives one. */
export const fileSources = (folders: readonly string[]): ReadonlyArray<{ readonly value: string; readonly label: string }> => [
  ...folders.map((slug) => ({ value: `folder:${slug}`, label: `In the folder “${slug}”` })),
  ...Object.keys(ARRIVAL_OFFER_FILE_CAME).map((origin) => ({ value: `origin:${origin}`, label: ORIGIN_LABEL[origin] ?? origin })),
];

/** What `triggers.create` takes for the form as filled in, or why it cannot be added yet. */
export const fileCreateArgs = (
  draft: RunModalFileDraft,
  settings: readonly FileSetting[],
): { readonly pattern: string; readonly fills: string; readonly filter?: Record<string, string> } | { readonly error: string } => {
  const [kind, name] = [draft.from.slice(0, draft.from.indexOf(':')), draft.from.slice(draft.from.indexOf(':') + 1)];
  if (name === '') return { error: 'Choose where the file arrives.' };
  const fills = settings.length === 1 ? settings[0]!.key : draft.setting;
  if (fills === '') return { error: 'Choose what the file is used as.' };
  const named = draft.named.trim();
  const filter = {
    ...(kind === 'origin' ? { 'record.origin': name } : {}),
    ...(named !== '' ? { [FILE_EVENT_NAME_SHAPE]: named } : {}),
  };
  return {
    pattern: `data.file.${kind === 'folder' ? name : 'received'}.file.created`,
    fills,
    ...(Object.keys(filter).length > 0 ? { filter } : {}),
  };
};
