import { describe, expect, it } from 'vitest';
import { addressMoves, currentConnectionAddress } from '../connection-addresses.js';
import { siteOrgOf } from '../site-org.js';

describe('addresses that may inherit an enrolled credential', () => {
  it('keeps every move on HTTPS within the same registered domain', () => {
    for (const move of Object.values(addressMoves)) {
      const from = new URL(move.from), to = new URL(move.to);
      expect(siteOrgOf(to.hostname)).toBe(siteOrgOf(from.hostname));
      for (const url of [from, to]) {
        expect(url.protocol).toBe('https:');
        expect(url.username || url.password || url.search || url.hash || url.port).toBe('');
      }
      expect(currentConnectionAddress(move.kind, move.from)).toBe(move.to);
      expect(currentConnectionAddress(move.kind, ' ' + move.from + '/ ')).toBe(move.to);
      expect(currentConnectionAddress(move.kind, move.to)).toBe(move.to);
      expect(currentConnectionAddress(move.kind === 'service' ? 'sign-in' : 'service', move.from)).toBe(move.from);
    }
  });

  it('does not substitute a custom host, a different API or a longer path', () => {
    for (const address of [
      'https://api.runpod.ai', 'http://rest.runpod.io', 'https://rest.runpod.io.other.example',
      'https://rest.runpod.io:8080', 'https://rest.runpod.io/path', 'https://rest.runpod.io?tenant=1',
      'https://api.hubapi.com/oauth/v1/token/other', 'https://api.hubapi.com/oauth/v2/private-apps/get/access-token-info',
    ]) {
      expect(currentConnectionAddress('service', address)).toBe(address);
      expect(currentConnectionAddress('sign-in', address)).toBe(address);
    }
  });
});
