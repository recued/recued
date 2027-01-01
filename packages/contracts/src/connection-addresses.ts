/** Only these exact destinations may inherit a saved credential. No discovery,
 * redirect, pack or caller can supply the replacement. Dates are exclusive UTC. */
export const addressMoves = Object.freeze({
  hubspot: Object.freeze({ kind: 'sign-in', from: 'https://api.hubapi.com/oauth/v1/token', to: 'https://api.hubapi.com/oauth/2026-09/token', until: '2027-02-16', source: 'https://developers.hubspot.com/changelog/v1-oauth-api-deprecation' }),
  runpod: Object.freeze({ kind: 'service', from: 'https://rest.runpod.io', to: 'https://api.runpod.io', until: '2026-11-15', source: 'https://docs.runpod.io/api-reference-v2/migrate-from-v1' }),
});

const moves = Object.values(addressMoves);
export function currentConnectionAddress(kind: 'sign-in' | 'service', address: string): string {
  // Treat whitespace from a pasted address as the form does. Never resolve
  // arbitrary paths, queries or fragments against one of these hosts.
  const value = typeof address === 'string' ? address.trim() : address;
  for (const move of moves) {
    if (move.kind !== kind) continue;
    if (value === move.from || value === move.from + '/') return move.to;
  }
  return address;
}

/** Only HubSpot refreshes, never a code exchange or an API operation. */
export function previousHubSpotTokenAddress(current: string, now: number): string | undefined {
  const move = addressMoves.hubspot;
  return current === move.to && now < Date.parse(move.until) ? move.from : undefined;
}
