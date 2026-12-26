import { describe, expect, it } from 'vitest';
import { SETTINGS_FINDER_TARGETS, parseSettingsFinderHash, searchSettingsTargets, settingsFinderHash } from '../settings/settings-finder-targets.js';

describe('Settings finder names and destinations', () => {
  it('finds familiar names and aliases, with the exact title ahead of incidental mentions', () => {
    expect(searchSettingsTargets(SETTINGS_FINDER_TARGETS, 'QUIET HOURS')[0]?.id).toBe('quiet-hours');
    expect(searchSettingsTargets(SETTINGS_FINDER_TARGETS, 'do not disturb')[0]?.id).toBe('quiet-hours');
    expect(searchSettingsTargets(SETTINGS_FINDER_TARGETS, 'time zone')[0]?.id).toBe('timezone');
    expect(searchSettingsTargets(SETTINGS_FINDER_TARGETS, 'default model')[0]?.id).toBe('default-model');
    expect(searchSettingsTargets(SETTINGS_FINDER_TARGETS, 'voice transcription')[0]?.id).toBe('transcription');
    expect(searchSettingsTargets(SETTINGS_FINDER_TARGETS, 'public access')[0]?.id).toBe('exposure');
    expect(searchSettingsTargets(SETTINGS_FINDER_TARGETS, '/webclient')[0]?.id).toBe('webclient');
  });

  it('finds Programs at a path under Hostnames by the words an owner might use', () => {
    for (const query of ['path', 'program', 'port', 'subfolder', 'proxy']) {
      expect(searchSettingsTargets(SETTINGS_FINDER_TARGETS, query)).toContainEqual(
        expect.objectContaining({ title: 'Programs at a path', location: 'Server → Hostnames' }),
      );
    }
  });

  it('separates managing paired devices from connecting a new one', () => {
    for (const phrase of ['rename device', 'remove device', 'last used', 'lost device', 'revoke device']) {
      expect(searchSettingsTargets(SETTINGS_FINDER_TARGETS, phrase)[0]?.id).toBe('devices');
    }
    expect(searchSettingsTargets(SETTINGS_FINDER_TARGETS, 'add a device')[0]?.id).toBe('connect-device');
  });

  it('finds Key Health by the incident or key and keeps certificate renewal separate', () => {
    for (const query of ['leaked key', 'compromised', 'server identity', 'client tokens', 'TLS key', 'keyfile']) {
      expect(searchSettingsTargets(SETTINGS_FINDER_TARGETS, query)[0]?.id).toBe('key-health');
    }
    for (const query of ['renew certificate', 'renew now', 'certificate renewal']) {
      expect(searchSettingsTargets(SETTINGS_FINDER_TARGETS, query)[0]?.id).toBe('certificate-renewal');
    }
    for (const query of ['upload certificate', 'expired certificate', 'replace certificate']) {
      expect(searchSettingsTargets(SETTINGS_FINDER_TARGETS, query)[0]?.id).toBe('certificates');
    }
  });

  it('separates the disk inventory from maintenance tasks and backup storage', () => {
    for (const query of ['Storage', 'server storage', 'disk space', 'what takes space', 'mail copies']) {
      expect(searchSettingsTargets(SETTINGS_FINDER_TARGETS, query)[0]?.id).toBe('storage');
    }
    expect(searchSettingsTargets(SETTINGS_FINDER_TARGETS, 'maintenance')[0]?.id).toBe('maintenance');
    for (const query of ['reclaim', 'reclaim space', 'writes blocked']) {
      expect(searchSettingsTargets(SETTINGS_FINDER_TARGETS, query)[0]?.id).toBe('reclaim-space');
    }
    for (const query of ['failed tasks', 'run now', 'certificate renewal task']) {
      expect(searchSettingsTargets(SETTINGS_FINDER_TARGETS, query)[0]?.id).toBe('maintenance-tasks');
    }
    expect(searchSettingsTargets(SETTINGS_FINDER_TARGETS, 'backup storage')[0]?.id).toBe('backup-restore');
  });

  it('sends "tool catalog" to the AI cards that hold it, never to Chat behaviour', () => {
    // The catalog is set per AI on Providers; Chat behaviour no longer shows it.
    expect(searchSettingsTargets(SETTINGS_FINDER_TARGETS, 'tool catalog').map(entry => entry.id))
      .toEqual(['paid-models', 'free-models']);
  });

  it('requires every query term and treats punctuation as text rather than search syntax', () => {
    expect(searchSettingsTargets(SETTINGS_FINDER_TARGETS, 'model default').map(entry => entry.id)).toEqual(['default-model']);
    expect(searchSettingsTargets(SETTINGS_FINDER_TARGETS, 'quiet nonexistent')).toEqual([]);
    expect(searchSettingsTargets(SETTINGS_FINDER_TARGETS, '.*')).toEqual([]);
  });

  it('separates forgetting saved browser steps from clearing this browser', () => {
    for (const phrase of ['browser steps', 'saved steps', 'forget browser', 'forget browser steps']) {
      expect(searchSettingsTargets(SETTINGS_FINDER_TARGETS, phrase).map(match => match.id)).toEqual(['browser-steps']);
    }
    for (const [term, target] of [['clear browser', 'this-browser'], ['what Recued has learned', 'learned-requests'],
      ['thinking', 'transparency'], ['exclusions', 'last-time']] as const) {
      expect(searchSettingsTargets(SETTINGS_FINDER_TARGETS, term)[0]?.id).toBe(target);
    }
  });

  it('searches only the supplied available destinations', () => {
    const available = SETTINGS_FINDER_TARGETS.filter(entry => entry.section === 'privacy' || entry.id === 'timezone');
    expect(searchSettingsTargets(available, 'quiet hours').map(entry => entry.id)).toEqual(['timezone']);
    expect(searchSettingsTargets(available, 'clear browser')[0]?.id).toBe('this-browser');
  });

  it('round trips an exact panel address and leaves other settings links to their owners', () => {
    const target = SETTINGS_FINDER_TARGETS.find(entry => entry.id === 'quiet-hours')!;
    expect(parseSettingsFinderHash(settingsFinderHash(target))).toEqual({ section: 'notifications', id: 'quiet-hours' });
    for (const hash of ['#settings/server/timezone', '#settings/ai-models/setup', '#settings/server/find', '#chat/server/find/timezone']) {
      expect(parseSettingsFinderHash(hash)).toBeNull();
    }
  });
});
