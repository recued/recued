/** D-419 slice 3 — a code in what a goal writes: one that stands for nothing, or an id that says nothing to who reads it.
 *
 *  A made-up code. The model reads `pii.Person1` where a name stood (D-167), and once its call
 *  is read each code it was given is the real value again. So one that is left was made up and stands for nothing, and the
 *  goal's owner, or whoever gets the email, would read the code. Seen live 2026-12-22: a result kept with "the premises at
 *  `pii.Address1`", for an address the model had read as it is. */

import { containsPiiAliasToken } from '@recued/transforms';

/** A word with the dots, dashes and signs a code has inside it, without the full stop after it. */
const WORD = /[\w@-]+(?:\.[\w@-]+)*/gu;

const texts = (value: unknown): string[] => (typeof value === 'string' ? [value]
  : value !== null && typeof value === 'object' ? Object.values(value).flatMap(texts) : []);

/** The codes left in what a call would do, or in a chat's reply. `given`: what the model was sent, whose own words a code
 *  may be. */
export const madeUpCodes = (value: unknown, given = ''): string[] =>
  [...new Set(texts(value).flatMap((text) => text.match(WORD) ?? []).filter((word) => containsPiiAliasToken(word) && !given.includes(word)))];

/** For a text nobody can write again, such as the answer of a turn that is over. */
export const withoutMadeUpCodes = (text: string, given = ''): string =>
  text.replace(WORD, (word) => (containsPiiAliasToken(word) && !given.includes(word) ? '(left out)' : word));

/** What a chat's model is told that wrote one (2026-12-24). ⛔ It names no code: written here, `pii.Person1` would be a text
 *  of the request's own, and the next real name would be hidden under another number. */
export const MADE_UP_CODE_REPAIR = 'Your last reply has a privacy alias that nothing in this request gave you. It stands for nothing, and the'
  + ' owner would read the code itself. Give the same reply again, with every person, company, address and link written as this'
  + ' request shows it: by its name where it shows the name.';

/** Recued's own ids and the addresses of its records. */
const OWN_ID = /#data\/[^\s()[\]<>"'`]+|\b[a-z]+:[0-9a-f]{32}\b|\b(?:[a-z]+_)?[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\b/gu;
/** A link inside the app is read by its words, and its address opens what they name. */
const APP_LINK = /\[([^[\]\n]+)\]\(#[^\s()[\]<>"'`]+\)/gu;

/** The ids somebody would read in it. `links`: it is shown with its links. */
export const ownIdsIn = (text: string, links: boolean): string[] => [...new Set((links ? text.replace(APP_LINK, '$1') : text).match(OWN_ID) ?? [])];

/** What a goal's call leaves for its owner to read. Only a result and a task's note are shown with their links. */
const LEFT: Readonly<Record<string, boolean>> = { title: false, text: true, note: true, why: false, then: false, waiting_for: false, left_out: false };

/** The ids its owner would read in what a call leaves them. Live, 2026-12-22: 7 of 133 results named an email by one. */
export const idsLeft = (args: Readonly<Record<string, unknown>>): string[] =>
  [...new Set(Object.entries(LEFT).flatMap(([key, links]) => (typeof args[key] === 'string' ? ownIdsIn(args[key], links) : [])))];
