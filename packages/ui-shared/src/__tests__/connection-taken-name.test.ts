/** What the connect form asks before a new connection takes the place of another. */
import { describe, expect, it } from 'vitest';
import type { ConnectionKind, ConnectionView } from '@recued/contracts';

import { resolveConnectionSchema } from '../connection-schemas/index.js';
import {
  freeConnectionName,
  renderTakenConnectionName,
  startingWithAFreeName,
  takenConnectionName,
  valuesThatKeepBoth,
} from '../connections/taken-name.js';

const row = (name: string, display_name = name, kind: ConnectionKind = 'api'): ConnectionView =>
  ({ kind, name, display_name });
const api = resolveConnectionSchema('api')!;
const slack = resolveConnectionSchema('notification', 'slack')!;
const words = (html: string): string => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();

describe('a free name', () => {
  it('is the wanted one, or the next number nobody of that kind has', () => {
    const rows = [row('hubspot'), row('hubspot-2'), row('files', 'Files', 'mcp')];
    expect(freeConnectionName(rows, 'api', 'hubspot')).toBe('hubspot-3');
    expect(freeConnectionName(rows, 'api', 'files')).toBe('files');
  });

  it('is what a form starts with, its number on the label too; a form without a name stays without', () => {
    const starts = { name: 'tavily', display_name: 'Tavily', 'config.vendor': 'tavily' };
    expect(startingWithAFreeName(starts, 'api', [])).toEqual(starts);
    expect(startingWithAFreeName(starts, 'api', [row('tavily')])).toEqual({ ...starts, name: 'tavily-2', display_name: 'Tavily 2' });
    expect(startingWithAFreeName({ 'config.vendor': 'hubspot' }, 'api', [row('hubspot')])).toEqual({ 'config.vendor': 'hubspot' });
  });

  it('stays within the length a name may have', () => {
    const longest = 'a'.repeat(48);
    expect(freeConnectionName([row(longest)], 'api', longest)).toBe(`${'a'.repeat(46)}-2`);
  });
});

describe('a taken name', () => {
  const rows = [row('work', 'Acme <CRM>')];

  it('is one that a connection of the same kind has, however it is typed', () => {
    expect(takenConnectionName(api, { name: ' work ' }, rows)).toMatchObject({ existing: rows[0], freeName: 'work-2' });
    expect(takenConnectionName(api, { name: 'other' }, rows)).toBeNull();
    expect(takenConnectionName(api, { name: 'work' }, [row('work', 'A server', 'mcp')])).toBeNull();
  });

  it('is asked about with the connection that has it, and both answers explained', () => {
    const html = renderTakenConnectionName(takenConnectionName(api, { name: 'work', 'auth.type': 'bearer' }, rows)!, 'https://api.example.test');
    expect(words(html)).toBe('You already have a connection named “work” It is Acme &lt;CRM&gt; (https://api.example.test). '
      + 'Keep both saves the new one as “work-2”. '
      + 'Replace it deletes the settings and sign-in saved there. Everything that uses it then runs with the new one. '
      + 'Go back Replace it Keep both');
  });

  it('is only replaced where the form sets the name: there is one Slack connection', () => {
    const saved = [row('slack', 'Engineering Slack', 'notification')];
    const html = renderTakenConnectionName(takenConnectionName(slack, { name: 'slack', 'auth.type': 'bearer' }, saved)!, '#C0123');
    expect(words(html)).toBe('Replace your Slack connection? You already have Engineering Slack (#C0123). Recued keeps one Slack connection. '
      + 'Replacing it deletes the settings and sign-in saved there. Everything that uses it then runs with the new one. '
      + 'Go back Replace it');
  });

  it('is never replaced by a sign-in through a broker, which the server refuses', () => {
    const html = renderTakenConnectionName(takenConnectionName(api, { name: 'work', 'auth.type': 'managed_oauth' }, rows)!, '');
    expect(words(html)).toBe('You already have a connection named “work” It is Acme &lt;CRM&gt;. '
      + 'Keep both saves the new one as “work-2”. '
      + 'A sign-in through Nango cannot replace it. To change how it signs in, open it and choose Manage authentication. '
      + 'Go back Keep both');
  });

  it('is kept by both under two names, with a number on a label that would be on both', () => {
    const asked = takenConnectionName(api, { name: 'work' }, rows)!;
    expect(valuesThatKeepBoth({ name: 'work', display_name: 'Acme <CRM>', 'auth.token': 'key' }, asked))
      .toEqual({ name: 'work-2', display_name: 'Acme <CRM> 2', 'auth.token': 'key' });
    expect(valuesThatKeepBoth({ name: 'work', display_name: 'Sales' }, asked).display_name).toBe('Sales');
  });
});
