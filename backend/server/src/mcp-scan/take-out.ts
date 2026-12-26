/** D-418 slice 2 (R4) — takes a server Recued has connected out of an AI app's own settings, and puts it back
 *  (D-418 §6). Neither changes a pack, a connection, or anything else in the file.
 *
 *  ⛔ RECUED KEEPS THE SERVER BEFORE IT CHANGES THE FILE, and lets go of that copy only when it can see that the app still
 *  has the server. One copy too many is a row the owner can delete. A key that is in neither place is gone. */

import { isDeepStrictEqual } from 'node:util';
import { RpcError, type McpTakenOut } from '@recued/contracts';

import { ownPlaces } from './app-access.js';
import { editAppFile, readAppFile } from './app-file.js';
import { ownSettings, type Computer, type OwnSettings } from './app-settings.js';
import type { FoundServer } from './scan.js';
import { hasKept, hasServer, putServerBack, takeServerOut, type ServerPlace } from './settings-edit.js';
import type { TakenOutServer, TakenOutStore } from './taken-out-store.js';

interface Deps {
  readonly computer: Computer;
  readonly takenOut: TakenOutStore;
}

const settingsOf = (computer: Computer, server: Pick<TakenOutServer, 'app' | 'project' | 'name'>): OwnSettings => {
  const settings = ownSettings(computer, server);
  if (settings === undefined) throw new RpcError('unavailable', `Recued does not know where ${server.app} keeps its settings.`);
  return settings;
};

/** Why the file is as it was, for the owner. ⛔ Never in the error's own words: JSON.parse quotes the text it stopped at,
 *  which can be a key. */
const leftAsItWas = (error: unknown, app: string, file: string): RpcError => {
  if (error instanceof RpcError) return error;
  const { code } = error as NodeJS.ErrnoException;
  if (code === 'EEXIST') return new RpcError('unavailable', `${app} is saving its settings right now. Try again in a moment.`);
  if (code === 'EACCES' || code === 'EPERM' || code === 'EROFS') return new RpcError('unavailable', `Recued is not allowed to change ${file}.`);
  return new RpcError('unavailable', `Recued could not change ${file}.`);
};

/** The settings without the servers at `places`, and each server's own text. */
const without = (text: string, places: readonly ServerPlace[], file: string): { rest: string; kept: string[] } => {
  let rest = text;
  const kept: string[] = [];
  for (const place of places) {
    const edit = takeServerOut(rest, place);
    if (edit === null) {
      throw new RpcError('unavailable', `Recued cannot take ${place.name} out of ${file} and leave the rest as it is. Take it out in the app itself.`);
    }
    rest = edit.rest;
    kept.push(edit.kept);
  }
  return { rest, kept };
};

/** Whether the app has the very server that was kept. False when that cannot be told now. */
const isBack = async ({ computer, takenOut }: Deps, copy: TakenOutServer): Promise<boolean> => {
  try {
    const { file, place } = settingsOf(computer, copy);
    return hasKept(readAppFile(file), place, await takenOut.open(copy.id));
  } catch {
    return false;
  }
};

export const takenOutServers = (deps: Deps): Promise<McpTakenOut[]> =>
  Promise.all(deps.takenOut.list().map(async copy => ({ ...copy, back: await isBack(deps, copy) })));

/** Takes the server out of every place `app` itself has it. */
export const takeOut = async (deps: Deps, found: FoundServer, app: string): Promise<void> => {
  const { computer, takenOut } = deps;
  const own = ownPlaces(found, app).map(({ entry: { name, project } }) => ({ app, name, ...(project === undefined ? {} : { project }) }));
  const settings = own.map(server => settingsOf(computer, server));
  const places = settings.map(({ place }) => place);
  const [{ file, locks }] = settings;
  // Copies of this same server, from the last time it was taken out: the new ones replace them.
  const older = (await takenOutServers(deps)).filter(copy => copy.back && own.some(server =>
    server.app === copy.app && server.name === copy.name && server.project === copy.project));
  const copies: string[] = [];
  let writing = false;
  try {
    const { kept } = without(readAppFile(file), places, file);
    for (const [at, server] of own.entries()) copies.push(await takenOut.save({ ...server, taken_at: Date.now() }, kept[at]));
    await editAppFile({ file, locks }, (text) => {
      const now = without(text, places, file);
      if (!isDeepStrictEqual(now.kept, kept)) throw new RpcError('unavailable', `${app} changed its settings just now. Look again, then take it out.`);
      writing = true;
      return now.rest;
    });
  } catch (error) {
    // ⛔ An error can also come after the file was written. A copy then goes only if the app still has the server.
    const needless = writing ? (await takenOutServers(deps)).filter(({ back }) => back).map(({ id }) => id) : copies;
    for (const id of copies) if (needless.includes(id)) takenOut.remove(id);
    throw leftAsItWas(error, app, file);
  }
  for (const { id } of older) takenOut.remove(id);
};

/** Writes a server that was taken out back into its app's settings. Recued's copy stays. */
export const putBack = async ({ computer, takenOut }: Deps, id: string): Promise<void> => {
  const kept = await takenOut.open(id);
  const { app, name, ...rest } = takenOut.list().find(copy => copy.id === id)!;
  const { file, locks, place } = settingsOf(computer, { app, name, ...rest });
  try {
    await editAppFile({ file, locks }, (text) => {
      if (hasKept(text, place, kept)) return text;
      if (hasServer(text, place)) {
        throw new RpcError('unavailable', `${app} has another server named ${name} now. Rename or remove that one in ${app}, then put this one back.`);
      }
      const back = putServerBack(text, place, kept);
      if (back === null) throw new RpcError('unavailable', `Recued cannot put ${name} back into ${file} and leave the rest as it is.`);
      return back;
    });
  } catch (error) {
    throw leftAsItWas(error, app, file);
  }
};
