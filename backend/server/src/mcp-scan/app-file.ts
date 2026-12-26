/** D-418 slice 2 — changes a settings file that belongs to another app (D-418 §6). */

import { accessSync, constants, existsSync, mkdirSync, readFileSync, realpathSync, rmSync, statSync } from 'node:fs';
import { setTimeout as wait } from 'node:timers/promises';

import { writeFileAtomicSync } from '../durable-fs.js';

/** A lock this old was left behind by a program that ended. */
const LOCK_LEFT_BEHIND_MS = 10_000;
const LOCK_TRIES = 60;

const BYTE_ORDER_MARK = '\uFEFF';

const removeLock = (folder: string): void => rmSync(folder, { recursive: true, force: true });

/** Claude Code's own lock: a folder beside its settings file, which it makes while it writes them and waits for when it
 *  is there. (Tried on 2.1.355, 2026-12-22.) */
const takeLock = async (folder: string): Promise<void> => {
  for (let tries = 1; ; tries++) {
    try {
      mkdirSync(folder);
      return;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST' || tries === LOCK_TRIES) throw error;
    }
    const made = statSync(folder, { throwIfNoEntry: false })?.mtimeMs;
    if (made !== undefined && Date.now() - made > LOCK_LEFT_BEHIND_MS) removeLock(folder);
    else await wait(100);
  }
};

/** ⛔ Throws for a file that is not UTF-8: writing it back would change what could not be read. */
const textOf = (file: string): string => new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(readFileSync(file));

const withoutMark = (text: string): string => (text.startsWith(BYTE_ORDER_MARK) ? text.slice(BYTE_ORDER_MARK.length) : text);

/** The settings as `editAppFile` gives them to its edit. Empty when there is no file. */
export const readAppFile = (file: string): string => (existsSync(file) ? withoutMark(textOf(file)) : '');

/** Writes what `edit` makes of the file as it is now, in one step, if that is any different. The file stays where it is and as open or closed to
 *  others as it was, also when the app's path to it is a link. One that is not there starts empty. `edit` throws to leave
 *  it alone. */
export const editAppFile = async (
  { file, locks }: { readonly file: string; readonly locks: boolean },
  edit: (text: string) => string,
): Promise<void> => {
  const lock = `${file}.lock`;
  if (locks) await takeLock(lock);
  try {
    if (!existsSync(file)) {
      writeFileAtomicSync(file, edit(''));
      return;
    }
    const real = realpathSync(file);
    // Replacing a file needs no permission to write in it, so one that is meant to stay as it is has to be asked for.
    accessSync(real, constants.W_OK);
    const text = textOf(real);
    const settings = withoutMark(text);
    const edited = edit(settings);
    if (edited !== settings) writeFileAtomicSync(real, text.slice(0, text.length - settings.length) + edited, statSync(real).mode & 0o777);
  } finally {
    if (locks) removeLock(lock);
  }
};
