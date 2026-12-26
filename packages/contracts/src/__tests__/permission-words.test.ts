import { describe, expect, it } from 'vitest';

import { RECIPE_PERMISSIONS } from '../memory.js';
import { permissionWords } from '../permission-words.js';

describe('a permission in words', () => {
  it('says what it lets a pack do, and which service it means', () => {
    expect(permissionWords('notification_send')).toBe('Send notifications');
    expect(permissionWords('mail_send')).toBe('Send email');
    expect(permissionWords('read_connection_hubspot')).toBe('Read your HubSpot connection');
    expect(permissionWords('write_connection_cockroachdb_cloud')).toBe('Write to your CockroachDB Cloud connection');
    expect(permissionWords('read_connection_flyio', () => 'Fly.io')).toBe('Read your Fly.io connection');
  });

  it('is nothing for the one every install grants by itself', () => {
    expect(permissionWords('install_bulk_pack')).toBeNull();
  });

  it('⛔ a code nobody has words for is its own words, never what an object inherits', () => {
    expect(permissionWords('water_plants')).toBe('Water plants');
    expect(permissionWords('constructor')).toBe('Constructor');
    expect(permissionWords('read_connection_')).toBe('Read connection');
  });

  // Known words, not the code with its underscores taken out.
  it('has words of its own for every permission a recipe may ask for', () => {
    for (const code of RECIPE_PERMISSIONS) {
      expect(permissionWords(code)?.toLowerCase(), code).not.toBe(code.replace(/_/g, ' '));
    }
  });
});
