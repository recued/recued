import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { serverSwitchLandingAreaLabel } from '../shell/server-switch-continuity.js';

const SRC = join(import.meta.dirname, '..');
/** A sentence or a link that sends a person to the page by a name the menu does not have. */
const oldName = /\b(?:[Ii]n|[Oo]pen|[Cc]heck) Runs\b|\b(?:run|conversion) in Activity\b/u;
const wrong = (text: string): string[] => text.split('\n')
  .filter(line => oldName.test(line) && !/^\s*(?:\/\/|\*|\/\*)/u.test(line));

describe('the page of all runs is called Logs, as in the menu', () => {
  it('no page sends a person to "Runs"', () => {
    const files = (readdirSync(SRC, { recursive: true }) as string[])
      .filter(file => file.endsWith('.ts') && !file.includes('__tests__') && !file.endsWith('.test.ts'));
    expect(files.length).toBeGreaterThan(500);
    expect(files.flatMap(file => wrong(readFileSync(join(SRC, file), 'utf8')).map(line => `${file}: ${line.trim().slice(0, 120)}`))).toEqual([]);
    expect(wrong("  add('a','Review in Runs',root);\n  'Check Runs before trying again.'")).toHaveLength(2);
  });

  it('the note about another server says Logs too', () => {
    expect(serverSwitchLandingAreaLabel('#logs/run-1')).toBe('Logs');
  });
});
