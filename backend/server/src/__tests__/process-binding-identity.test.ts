/** D-418, D-321 — a standing approval is for one program as it is now. A package launcher fetches another one each time, so
 *  it gets none, whatever its file is called on Windows. A script npm wrote there only starts another file, so that is part
 *  of what was approved. */

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { describeProcessBinding } from '../process-binding-identity.js';
import { programFileStart } from '../windows-program-start.js';

vi.mock('../windows-program-start.js', async (original) => {
  const real = await original<typeof import('../windows-program-start.js')>();
  return { ...real, programFileStart: vi.fn(real.programFileStart) };
});

let dir: string;
const program = (name: string): string => {
  writeFileSync(join(dir, name), 'made up', { mode: 0o755 });
  return join(dir, name);
};
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'process-binding-')); });
afterEach(() => rmSync(dir, { recursive: true, force: true }));

it.each(['npx', 'npx.cmd', 'uvx.exe', 'NPX.CMD'])('refuses %s', (name) => {
  expect(() => describeProcessBinding({ command: program(name), args: [] })).toThrow('A package launcher cannot freeze');
});

it('takes a program that is none', () => {
  expect(describeProcessBinding({ command: program('notes.cmd'), args: [] }).executable.path).toMatch(/notes\.cmd$/);
});

const onWindows = <T>(act: () => T): T => {
  const here = process.platform;
  Object.defineProperty(process, 'platform', { value: 'win32' });
  try { return act(); } finally { Object.defineProperty(process, 'platform', { value: here }); }
};

it("covers the file npm's script on Windows starts, and the Node that runs it", () => {
  const [script, node, cli] = ['notes.cmd', 'node.exe', 'cli.js'].map(program) as [string, string, string];
  const describe = () => onWindows(() => {
    vi.mocked(programFileStart).mockReturnValueOnce({ command: node, args: ['--no-warnings', cli] });
    return describeProcessBinding({ command: script, args: ['x'] });
  });
  const approved = describe();
  expect(approved.executable.path).toMatch(/notes\.cmd$/);
  expect(approved.scripts.map(({ path }) => path)).toEqual([expect.stringMatching(/node\.exe$/), expect.stringMatching(/cli\.js$/)]);
  expect(describe()).toEqual(approved);
  writeFileSync(cli, 'another program');
  expect(describe()).not.toEqual(approved);
});

it('looks for that Node over the PATH it is given, which Windows calls `Path`', () => {
  onWindows(() => describeProcessBinding({ command: program('notes.cmd'), args: [], env: { Path: 'C:\\nodejs' } }));
  expect(programFileStart).toHaveBeenLastCalledWith(expect.stringMatching(/notes\.cmd$/), [], 'C:\\nodejs');
});

it('of a script that only `cmd.exe` runs covers the script', () => {
  const described = onWindows(() => describeProcessBinding({ command: program('gradle.bat'), args: [] }));
  expect(described.executable.path).toMatch(/gradle\.bat$/);
  expect(described.scripts).toEqual([]);
});

it('on Windows is for no name without an ending: npm puts such a file beside its script, and it is not the one that starts', () => {
  const command = program('notes');
  expect(() => onWindows(() => describeProcessBinding({ command, args: [] }))).toThrow('cannot be resolved on this host');
  expect(describeProcessBinding({ command, args: [] }).executable.path).toMatch(/notes$/);
});
