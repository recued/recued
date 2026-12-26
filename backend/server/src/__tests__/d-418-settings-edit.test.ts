/** D-418 slice 2 — taking one server out of an app's settings and putting it back touches nothing else in the file. */

import { describe, expect, it } from 'vitest';

import { hasKept, hasServer, putServerBack, takeServerOut, type ServerPlace } from '../mcp-scan/settings-edit.js';

const json = (name: string, ...servers: string[]): ServerPlace => ({ format: 'json', servers: servers.length === 0 ? ['mcpServers'] : servers, name });
const codex = (name: string): ServerPlace => ({ format: 'toml', servers: ['mcp_servers'], name });

const CURSOR = `{
  "theme" : "dark",
  "mcpServers": {
    "first": { "command": "a", "args": ["{", "}", "\\"notes\\": 1"] },
    "notes": {
      "command": "npx",
      "env": { "NOTES_KEY": "made-up-key" }
    },
    "last": {"url":"https://last.example/mcp"}
  },
  "big": 12345678901234567890
}
`;

describe('a settings file in JSON', () => {
  it('loses the one server and its comma, and nothing else', () => {
    expect(takeServerOut(CURSOR, json('notes'))).toEqual({
      rest: `{
  "theme" : "dark",
  "mcpServers": {
    "first": { "command": "a", "args": ["{", "}", "\\"notes\\": 1"] },
    "last": {"url":"https://last.example/mcp"}
  },
  "big": 12345678901234567890
}
`,
      kept: `"notes": {
      "command": "npx",
      "env": { "NOTES_KEY": "made-up-key" }
    }`,
    });
  });

  it.each(['first', 'notes', 'last'])('has %s back as it was, at the end of the servers', (name) => {
    const { rest, kept } = takeServerOut(CURSOR, json(name))!;
    const back = putServerBack(rest, json(name), kept)!;
    expect(JSON.parse(back)).toEqual(JSON.parse(CURSOR));
    expect(back).toContain(kept);
    expect(back).toContain('"big": 12345678901234567890');
    expect(takeServerOut(back, json(name))).toEqual({ rest, kept });
  });

  it('that has no other server gets it back too, whatever the app left of the place it was in', () => {
    const one = '{\n  "mcpServers": {\n    "notes": {"command":"x"}\n  }\n}';
    const { rest, kept } = takeServerOut(one, json('notes'))!;
    expect(rest).toBe('{\n  "mcpServers": {}\n}');
    expect(putServerBack(rest, json('notes'), kept)).toBe(one);
    for (const empty of ['{}', '', '\n']) {
      expect(putServerBack(empty, json('notes'), kept)).toBe('{\n  "mcpServers": {\n    "notes": {"command":"x"}\n  }\n}');
    }
  });

  it('keeps servers by project where the app does', () => {
    const claude = JSON.stringify({ mcpServers: { notes: { command: 'everywhere' } }, projects: { '/a/b.c': { mcpServers: { notes: { command: 'here' } } } } });
    const place = json('notes', 'projects', '/a/b.c', 'mcpServers');
    const { rest, kept } = takeServerOut(claude, place)!;
    expect(JSON.parse(rest)).toEqual({ mcpServers: { notes: { command: 'everywhere' } }, projects: { '/a/b.c': { mcpServers: {} } } });
    expect(JSON.parse(putServerBack(rest, place, kept)!)).toEqual(JSON.parse(claude));
  });

  it('that names the server twice, or keeps something else in its place, is refused', () => {
    expect(takeServerOut('{"mcpServers":{"notes":{"command":"a"},"notes":{"command":"b"}}}', json('notes'))).toBeNull();
    expect(putServerBack('{"mcpServers":[]}', json('notes'), '"notes": {}')).toBeNull();
    expect(putServerBack('[]', json('notes'), '"notes": {}')).toBeNull();
  });
});

const CODEX = `# my settings
model = "x"

[mcp_servers.first]
command = "a"

# about notes
[mcp_servers.notes]  # mine
command = "npx"
args = [
  "-y",
]

[mcp_servers.notes.env]
NOTES_KEY = "made-up-key"

# about the last one
[mcp_servers."last one"]
url = "https://last.example/mcp"

[mcp_servers.notes.tools.read]
approval_mode = "approve"

[[things]]
since = 2026-12-22T10:00:00Z
`;

describe("Codex's settings, in TOML", () => {
  it('lose all of the server\'s tables, wherever they are, and nothing else', () => {
    const { rest, kept } = takeServerOut(CODEX, codex('notes'))!;
    expect(rest).toBe(`# my settings
model = "x"

[mcp_servers.first]
command = "a"

# about notes

# about the last one
[mcp_servers."last one"]
url = "https://last.example/mcp"


[[things]]
since = 2026-12-22T10:00:00Z
`);
    expect(kept).toContain('[mcp_servers.notes]  # mine');
    expect(kept).toContain('approval_mode = "approve"');
  });

  it.each(['first', 'notes', 'last one'])('have %s back, with all it said', (name) => {
    const { rest, kept } = takeServerOut(CODEX, codex(name))!;
    const back = putServerBack(rest, codex(name), kept)!;
    expect(back.startsWith(rest.trimEnd())).toBe(true);
    expect(back).toContain(kept);
    expect(takeServerOut(back, codex(name))!.kept).toBe(kept);
  });

  it('may hold that server alone, and lines that end as on Windows', () => {
    const one = '[mcp_servers.notes]\r\ncommand = "x"\r\n';
    const { rest, kept } = takeServerOut(one, codex('notes'))!;
    expect(rest.trim()).toBe('');
    expect(putServerBack(rest, codex('notes'), kept)!.trimEnd()).toBe(one.trimEnd());
  });

  it('that write the server in one line are refused: its text cannot be told from its neighbours\'', () => {
    expect(takeServerOut('[mcp_servers]\nnotes = { command = "x" }\n', codex('notes'))).toBeNull();
    expect(takeServerOut('mcp_servers.notes.command = "x"\n', codex('notes'))).toBeNull();
  });
});

it('a kept server is known again in another layout, and not by its name alone', () => {
  const { rest, kept } = takeServerOut(CURSOR, json('notes'))!;
  expect(hasKept(JSON.stringify(JSON.parse(CURSOR)), json('notes'), kept)).toBe(true);
  expect(hasKept(CURSOR.replace('made-up-key', 'another-key'), json('notes'), kept)).toBe(false);
  expect(hasKept(rest, json('notes'), kept)).toBe(false);
  expect(hasKept(CODEX, codex('notes'), takeServerOut(CODEX, codex('notes'))!.kept)).toBe(true);
});

it('a server of that name is never written over', () => {
  expect(hasServer(CURSOR, json('notes'))).toBe(true);
  expect(hasServer(CURSOR, json('Notes'))).toBe(false);
  expect(putServerBack(CURSOR, json('notes'), '"notes": {}')).toBeNull();
  expect(putServerBack(CODEX, codex('notes'), '[mcp_servers.notes]\ncommand = "x"')).toBeNull();
  expect(takeServerOut(CURSOR, json('gone'))).toBeNull();
});
