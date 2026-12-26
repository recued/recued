/** D-418, D-321 — how Windows starts `npx` and other scripts. The lines expected for `cmd.exe` are the ones that a real
 *  Windows 11 took: 59 arguments, these among them, came out as they were written behind a script and behind `npx` itself. */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { programFileStart, windowsProgramStart, windowsScriptMissesNode } from '../windows-program-start.js';

const NPM = 'C:\\Users\\ann\\AppData\\Roaming\\npm';
const NODE = 'C:\\Program Files\\nodejs';
const there = (...files: string[]) => (path: string) => files.includes(path);
const start = (command: string, args: string[], ...files: string[]) =>
  windowsProgramStart(command, args, `${NPM};${NODE}`, { isExecutable: there(...files), readScript: () => '@node "%~dp0\\npx-cli.js" %*' });
/** What `cmd.exe` is given for `arg`, after the script. */
const written = (arg: string): string => {
  const { args } = start('npx', [arg], `${NODE}\\npx.cmd`);
  return args.at(-1)!.slice(`""${NODE}\\npx.cmd" `.length, -1);
};

afterEach(() => vi.unstubAllEnvs());

describe('the program', () => {
  it('is started through cmd.exe when it is a script, however its name is written', () => {
    vi.stubEnv('COMSPEC', 'C:\\WINDOWS\\system32\\cmd.exe');
    for (const name of ['npx', 'npx.cmd', `${NODE}\\npx`, `${NODE}\\npx.cmd`]) {
      expect(start(name, ['-y', 'notes mcp'], `${NODE}\\npx`, `${NODE}\\npx.cmd`)).toEqual({
        command: 'C:\\WINDOWS\\system32\\cmd.exe',
        args: ['/d', '/e:on', '/v:off', '/s', '/c', `""${NODE}\\npx.cmd" -y "notes mcp""`],
        windowsVerbatimArguments: true,
      });
    }
  });

  it('is started itself when it is none, and the first folder that has it counts', () => {
    expect(start('uvx', ['a b'], `${NODE}\\uvx.exe`)).toEqual({ command: `${NODE}\\uvx.exe`, args: ['a b'] });
    expect(start('npx', [], `${NPM}\\npx.exe`, `${NODE}\\npx.cmd`).command).toBe(`${NPM}\\npx.exe`);
    expect(start('npx', [], `${NPM}\\npx.cmd`, `${NODE}\\npx.exe`).windowsVerbatimArguments).toBe(true);
    expect(start('npx', [], `${NODE}\\npx.cmd`, `${NODE}\\npx.exe`).command).toBe(`${NODE}\\npx.exe`);
  });

  it('is reported missing by its name', () => {
    expect(start('npx', ['-y'])).toEqual({ command: 'npx', args: ['-y'] });
    expect(() => start('npx.cmd', ['-y'])).toThrow('spawn npx.cmd ENOENT');
  });
});

describe('an argument for a script', () => {
  it.each([
    ['-y', '-y'],
    ['@acme/notes@latest', '@acme/notes@latest'],
    ['', '""'],
    ['pkg@^1.2.3', '"pkg@^1.2.3"'],
    ['https://x.example/a?b=1&c=2', '"https://x.example/a?b=1&c=2"'],
    ['a" & del b', '"a"" & del b"'],
    ['a\\"b', '"a\\\\""b"'],
    ['C:\\x\\y', 'C:\\x\\y'],
    ['C:\\My Files\\', '"C:\\My Files\\\\"'],
    ['%PATH%', '"%%cd:~,%PATH%%cd:~,%"'],
    ['{"a":"b&c"}', '"{""a"":""b&c""}"'],
  ])('%j is written %j', (arg, line) => {
    expect(written(arg)).toBe(line);
  });

  it('is refused with a line break, which would end the line', () => {
    expect(() => written('a\nb')).toThrow('cannot be given an argument with a line break');
  });
});

/** What npm wrote on that Windows 11 for ESLint, which Node runs, and for OpenCode, a program of its own. */
const HEAD = ['@ECHO off', 'GOTO start', ':find_dp0', 'SET dp0=%~dp0', 'EXIT /b', ':start', 'SETLOCAL', 'CALL :find_dp0'];
const FIND_NODE = [
  '', 'IF EXIST "%dp0%\\node.exe" (', '  SET "_prog=%dp0%\\node.exe"', ') ELSE (', '  SET "_prog=node"', '  SET PATHEXT=%PATHEXT:;.JS;=;%', ')', '',
];
const BY_NODE = [
  ...HEAD, ...FIND_NODE,
  'endLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & "%_prog%"  "%dp0%\\node_modules\\eslint\\bin\\eslint.js" %*', '',
].join('\r\n');
const NATIVE = [...HEAD, '"%dp0%\\node_modules\\opencode-ai\\bin\\opencode.exe"   %*', ''].join('\r\n');
/** The same from an npm before 2020, for a program whose first line gives Node an option. */
const OLDER = [
  ...HEAD, ...FIND_NODE,
  '"%_prog%" --no-warnings "%dp0%\\node_modules\\old\\cli.js" %*', 'ENDLOCAL', 'EXIT /b %errorlevel%', '',
].join('\r\n');
const ESLINT = `${NPM}\\eslint.cmd`;
/** An action's program: its script at `file` holds `text`, and `node.exe` is in these folders. */
const action = (text: string, args: string[], { file = ESLINT, node = [NODE], cwd }: { file?: string; node?: string[]; cwd?: string } = {}) =>
  programFileStart(file, args, `${NODE};${NPM}`, {
    platform: 'win32', cwd, isExecutable: there(...node.map(folder => `${folder}\\node.exe`)), readScript: () => text,
  });

describe('a script npm wrote', () => {
  // Pi's fixed argument, and what an AI may ask of any of them.
  const AWKWARD = ['-- \n\nThe JSON above is your request: {"a":"b & c"}', '%PATH%', 'a" & del b', '!x!', '^', ''];

  it('is not run: Node starts its file, and gets every argument as it was written', () => {
    expect(action(BY_NODE, AWKWARD)).toEqual({
      command: `${NODE}\\node.exe`, args: [`${NPM}\\node_modules\\eslint\\bin\\eslint.js`, ...AWKWARD],
    });
  });

  it('starts a program of its own without Node', () => {
    expect(action(NATIVE, AWKWARD, { node: [] })).toEqual({
      command: `${NPM}\\node_modules\\opencode-ai\\bin\\opencode.exe`, args: AWKWARD,
    });
  });

  it('gives Node the options the program names, in the form older versions wrote too', () => {
    expect(action(OLDER, ['x'])).toEqual({ command: `${NODE}\\node.exe`, args: ['--no-warnings', `${NPM}\\node_modules\\old\\cli.js`, 'x'] });
  });

  it('takes the Node beside it first, as the script does, and says when there is none', () => {
    expect(action(BY_NODE, [], { node: [NODE, NPM] }).command).toBe(`${NPM}\\node.exe`);
    expect(() => action(BY_NODE, [], { node: [] })).toThrow('eslint.cmd starts with Node, and node.exe is neither on its PATH nor beside it');
    const misses = (text: string, file: string, ...node: string[]) =>
      windowsScriptMissesNode(file, NODE, { isExecutable: there(...node.map(folder => `${folder}\\node.exe`)), readScript: () => text });
    expect(misses(BY_NODE, ESLINT)).toBe(true);
    expect(misses(BY_NODE, ESLINT, NPM)).toBe(false);
    expect(misses(BY_NODE, ESLINT, NODE)).toBe(false);
    expect(misses(NATIVE, `${NPM}\\opencode.cmd`)).toBe(false);
    expect(misses(BY_NODE, `${NPM}\\eslint.exe`)).toBe(false);
  });

  it.each([
    ['a line of its own', BY_NODE.replace('SETLOCAL', 'SETLOCAL\r\nSET NODE_OPTIONS=--inspect')],
    ['a second program', `${BY_NODE}"%dp0%\\other.exe" %*\r\n`],
    ['an argument added', BY_NODE.replace('eslint.js" %*', 'eslint.js" --fix %*')],
    ['a sign in the options', BY_NODE.replace('"%_prog%"  ', '"%_prog%" --a&b ')],
    ['no program', HEAD.join('\r\n')],
    ['nothing that says which program', BY_NODE.replace('  SET "_prog=node"\r\n', '')],
    ['a file Windows opens with whatever it likes', NATIVE.replace('opencode.exe', 'opencode.js')],
  ])('with %s is a script like any other', (_what, text) => {
    expect(action(text, ['x']).args.at(-1)).toBe(`""${ESLINT}" x"`);
  });
});

describe('any other script, for an action', () => {
  const GRADLE = 'C:\\gradle\\bin\\gradle.bat';
  const gradle = (args: string[], cwd?: string) => action('@java -jar "%~dp0\\gradle.jar" %*', args, { file: GRADLE, cwd });

  it('is given what `cmd.exe` takes for text', () => {
    expect(gradle(['test', '--tests', 'My Test (1)', 'C:\\My Files\\', "it's=a,b;c", 'é']).args.at(-1))
      .toBe(`""${GRADLE}" test --tests "My Test (1)" "C:\\My Files\\\\" "it's=a,b;c" "é""`);
  });

  it.each(['"', '%', '!', '&', '|', '<', '>', '^', '\t', '\u0000'])('is not given %j', (sign) => {
    expect(() => gradle(['test', `a${sign}b`])).toThrow('gradle.bat is a script, and is given no argument with one of these signs in it');
    // What the owner wrote for an MCP server passes, in quotes.
    expect(() => programFileStart(GRADLE, [`a${sign}b`], NODE, { platform: 'win32', ownersArguments: true, readScript: () => '' })).not.toThrow();
  });

  it('is not given a line break, and does not run in a network folder', () => {
    expect(() => gradle(['a\nb'])).toThrow('cannot be given an argument with a line break');
    for (const folder of ['\\\\nas\\projects', '//nas/projects']) {
      expect(() => gradle(['test'], folder)).toThrow(`cannot run in a network folder (${folder})`);
    }
    expect(gradle(['test'], 'C:\\projects').windowsVerbatimArguments).toBe(true);
    // Node takes one, so npm's own scripts run there.
    expect(action(BY_NODE, ['x'], { cwd: '\\\\nas\\projects' }).command).toBe(`${NODE}\\node.exe`);
  });

  it('that cannot be read goes through `cmd.exe` too, which says what is wrong with it', () => {
    const start = programFileStart(GRADLE, ['x'], NODE, { platform: 'win32', readScript: () => { throw new Error('EACCES'); } });
    expect(start.windowsVerbatimArguments).toBe(true);
  });

  it('is an ordinary file on another system', () => {
    expect(programFileStart('/opt/x.cmd', ['a"b'], '/bin', { platform: 'linux' })).toEqual({ command: '/opt/x.cmd', args: ['a"b'] });
  });
});
