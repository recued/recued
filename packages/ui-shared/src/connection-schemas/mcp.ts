/** D-125 P7.2 — setup and edit forms for MCP connections. */

import type { ConnectionSchema } from './types.js';

const sse: ConnectionSchema = {
  kind: 'mcp',
  subtype: 'sse',
  label: 'MCP — Server-Sent Events',
  description: 'The usual way to reach a hosted AI-tools server over the web.',
  fields: [
    {
      key: 'name',
      label: 'Name',
      type: 'identifier',
      help: 'A short lower-case name you use in Recipes, such as `gh-mcp`, `internal-tools`).',
      placeholder: 'gh-mcp',
    },
    { key: 'display_name', label: 'Display Name', type: 'text', placeholder: 'GitHub MCP' },
    {
      key: 'config.endpoint',
      label: 'Endpoint URL',
      type: 'url',
      placeholder: 'https://mcp.github.com/sse',
    },
    { key: 'config.mcp_tls', label: 'Imported CA', type: 'json', hidden: true, optional: true },
    {
      key: 'auth.type',
      label: 'Auth Type',
      type: 'select',
      options: ['none', 'bearer', 'header', 'query'],
    },
    {
      key: 'auth.token',
      label: 'Bearer Token',
      type: 'secret',
      showWhen: (v) => v['auth.type'] === 'bearer',
    },
    // A repeatable list of N custom credential headers (one for the common
    // single-key case; add more for split-credential vendors). The `header-list`
    // renderer manages the `auth.headers.<i>.*` rows → the `auth.headers` array.
    {
      key: 'auth.headers',
      label: 'Headers',
      type: 'header-list',
      showWhen: (v) => v['auth.type'] === 'header',
      help: 'Sent every time. Add one line per header. Most need only one.',
    },
    {
      key: 'auth.param_name',
      label: 'Name in the address',
      type: 'text',
      placeholder: 'api_key',
      showWhen: (v) => v['auth.type'] === 'query',
      help: 'What stands before the key in the address the server gave you, such as `api_key` in `?api_key=`.',
    },
    { key: 'auth.value', label: 'Key', type: 'secret', showWhen: (v) => v['auth.type'] === 'query' },
  ],
  probe: { description: 'Recued asks what tools it offers, and remembers the list.' },
};

const websocket: ConnectionSchema = {
  kind: 'mcp',
  subtype: 'websocket',
  label: 'MCP — WebSocket',
  description: 'Uses a custom WebSocket transport for MCP.',
  fields: [
    {
      key: 'name',
      label: 'Name',
      type: 'identifier',
      placeholder: 'streaming-mcp',
    },
    { key: 'display_name', label: 'Display Name', type: 'text' },
    {
      key: 'config.endpoint',
      label: 'WebSocket URL',
      type: 'url',
      placeholder: 'wss://mcp.example.com/ws',
    },
    {
      key: 'auth.type',
      label: 'Auth Type',
      type: 'select',
      options: ['none', 'bearer'],
    },
    {
      key: 'auth.token',
      label: 'Bearer Token',
      type: 'secret',
      showWhen: (v) => v['auth.type'] === 'bearer',
    },
  ],
};

const stdio: ConnectionSchema = {
  kind: 'mcp',
  subtype: 'stdio',
  label: 'MCP — stdio (subprocess)',
  description: 'A tools server Recued starts itself. Only your server can do this, not a browser.',
  fields: [
    {
      key: 'name',
      label: 'Name',
      type: 'identifier',
      placeholder: 'local-mcp',
    },
    { key: 'display_name', label: 'Display Name', type: 'text' },
    {
      key: 'config.command',
      label: 'Command',
      type: 'text',
      placeholder: '/usr/local/bin/mcp-server',
      help: 'Absolute path to the executable.',
    },
    {
      key: 'config.args',
      label: 'Arguments (JSON array)',
      type: 'json',
      placeholder: '["--config", "/etc/mcp.toml"]',
      optional: true,
      help: 'You can leave this empty. Write it as a JSON list of words. This list is shown again later, so put no key in it: add the key below, and write ${NAME} here for the program to get it.',
    },
    // Settings an app's file gave the program that hold no key. Not editable here,
    // and listed so that saving this form keeps them: an edit replaces `config`.
    { key: 'config.env', label: 'Environment', type: 'json', hidden: true, optional: true },
    {
      key: 'auth.type',
      label: 'Keys',
      type: 'select',
      options: ['none', 'env'],
      optionLabels: { none: 'It needs none', env: 'Give it one or more' },
    },
    {
      key: 'auth.variables',
      label: 'Keys for the program',
      type: 'env-list',
      showWhen: (v) => v['auth.type'] === 'env',
      help: 'Kept encrypted. The program gets each one as an environment variable when Recued starts it, so use the names its instructions give.',
    },
  ],
};

export const mcpSchemas = { sse, websocket, stdio } as const;

export type McpSubtype = keyof typeof mcpSchemas;
