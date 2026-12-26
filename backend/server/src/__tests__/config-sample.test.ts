/** Every setting `config.sample.toml` offers is one the server takes. Nobody would notice otherwise: an unknown or misplaced
 *  setting brings no more than a line in the log of whoever uncomments it. */
import { readFileSync } from 'node:fs';
import { RUNTIME_SCHEMA_MAP, parseToml } from '@recued/config';
import { expect, it } from 'vitest';

it('the sample file, with everything it offers uncommented, holds nothing the server would pass over', () => {
  const sample = readFileSync(new URL('../../config.sample.toml', import.meta.url), 'utf8');
  const offers = /^# (?="?[a-z_.]+"? *= )/gmu;
  const { parsed, ...passedOver } = parseToml(sample.replace(offers, ''));
  expect(passedOver).toEqual({ unknown: [], misplaced: [], retired: [], retiredRuntime: [], renamed: [] });
  expect({ ...parsed.bootstrap, ...parsed.runtime }).toMatchObject({ bind_port: 7717, 'mcp.remote_calls_per_minute': 60 });
  expect(Object.keys(parsed.bootstrap).length + Object.keys(parsed.runtime).length).toBe(sample.match(offers)?.length);
  // What it calls the default is the default.
  expect(parsed.runtime['mcp.calls_per_minute']).toBe(RUNTIME_SCHEMA_MAP['mcp.calls_per_minute']?.default);
});
