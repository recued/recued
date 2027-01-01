/** Whether the window that the server was started in has been closed.
 *
 *  Started by hand, it "runs only while its window stays open" (`setup/install-server.md`). Closing the window sends SIGHUP,
 *  and so does an operator who wants `config.toml` read again. What tells them apart is whether the terminal still takes a
 *  write; a write of nothing shows nothing. Measured 2027-01-01 on macOS and Linux:
 *  - `isatty` and `/dev/tty` go on saying yes on macOS where the server is alone in its window, without a shell.
 *  - An editor's terminal ends its shell first, and is gone about 5 ms after the signal. Hence more than one look.
 *
 *  Its output sent to a file, or `nohup`: no terminal, so it is a reload and the server stays, as before. */

import { writeSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';

const LOOKS = 20;
const BETWEEN_LOOKS_MS = 50;

interface Output {
  readonly fd: number;
  readonly isTTY?: boolean;
}

export interface WindowClosedDeps {
  /** Throws when the terminal is gone. */
  readonly writeNothing?: (fd: number) => void;
  readonly wait?: (ms: number) => Promise<unknown>;
}

export const windowClosed = async (
  { platform, stdout, stderr }: { readonly platform: NodeJS.Platform; readonly stdout?: Output; readonly stderr?: Output },
  { writeNothing = (fd) => { writeSync(fd, ''); }, wait = delay }: WindowClosedDeps = {},
): Promise<boolean> => {
  // Nothing but a closing console sends it there, and Windows ends the process a few seconds later.
  if (platform === 'win32') return true;
  const terminals = [stdout, stderr].flatMap((output) => (output?.isTTY ? [output.fd] : []));
  if (terminals.length === 0) return false;
  for (let look = 0; look < LOOKS; look += 1) {
    if (look > 0) await wait(BETWEEN_LOOKS_MS);
    for (const fd of terminals) {
      try {
        writeNothing(fd);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'EIO') return true;
      }
    }
  }
  return false;
};
