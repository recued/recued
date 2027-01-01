/** Closing the window of a server started by hand sends the signal that an operator sends to have the settings read again. */

import { describe, expect, it } from 'vitest';
import { windowClosed } from '../lifecycle/window-closed.js';

/** What `write` answers at each look: an error's code, or nothing while the terminal takes it. */
const ask = async (answers: readonly (string | undefined)[], terminals: readonly [boolean, boolean] = [true, true]) => {
  let waited = 0;
  const written = new Set<number>();
  const closed = await windowClosed({
    platform: 'darwin', stdout: { fd: 1, isTTY: terminals[0] }, stderr: { fd: 2, isTTY: terminals[1] },
  }, {
    writeNothing: (fd) => {
      written.add(fd);
      const code = answers[Math.min(waited / 50, answers.length - 1)];
      if (code) throw Object.assign(new Error(code), { code });
    },
    wait: async (ms) => { waited += ms; },
  });
  return { closed, waited, written: [...written] };
};

describe('windowClosed', () => {
  it('sees at once that the terminal is gone', async () => {
    expect(await ask(['EIO'])).toEqual({ closed: true, waited: 0, written: [1] });
  });

  it('looks again, for a shell that passes the signal on before its terminal goes', async () => {
    expect(await ask([undefined, undefined, 'EIO'])).toMatchObject({ closed: true, waited: 100 });
  });

  it('leaves the signal to the operator when the terminal stays, within a second', async () => {
    expect(await ask([undefined])).toEqual({ closed: false, waited: 950, written: [1, 2] });
  });

  it('asks the one that is a terminal', async () => {
    expect(await ask(['EIO'], [false, true])).toEqual({ closed: true, waited: 0, written: [2] });
  });

  it('a server with no terminal has no window: under launchd, systemd or nohup the settings are read again at once', async () => {
    expect(await ask(['EIO'], [false, false])).toEqual({ closed: false, waited: 0, written: [] });
  });

  it('takes no other failure for a closed window', async () => {
    expect(await ask(['EAGAIN'])).toMatchObject({ closed: false });
  });

  it('on Windows only a closing console sends it', async () => {
    expect(await windowClosed({ platform: 'win32' })).toBe(true);
  });

  it('writes nothing on a terminal that is there', async () => {
    // This test's own output: whatever it is, it takes a write of nothing.
    expect(await windowClosed({ platform: 'linux', stdout: { fd: 1, isTTY: true } }, { wait: async () => undefined })).toBe(false);
  });
});
