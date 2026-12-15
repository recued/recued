/** An address can rule out a visit, never establish one. Only for new threads matched by the contractor's email.
 *  Keep the unit separate from the street number. "Flat 2, Harbour House, 1 Quay St" is not "1 Harbour Road". */
const addresses = (text: string): string[] => {
  const normalized = text.normalize('NFKC').toLowerCase().replace(/[’']/gu, '').replace(/[ \t]+/gu, ' ');
  const units = normalized.matchAll(/\b(?:flat|apartment|apt|unit|suite)\.?\s*#?\s*(\d+[a-z]?)\b/gu);
  const streets = normalized.matchAll(/\b(\d+[a-z]?(?: +[\p{L}.-]+){1,5}) +(road|rd|street|st|lane|ln|avenue|ave|drive|dr|way|court|ct|place|pl|terrace|close|boulevard|blvd)\b/gu);
  const suffix: Record<string, string> = {
    rd: 'road', st: 'street', ln: 'lane', ave: 'avenue', dr: 'drive', ct: 'court', pl: 'place', blvd: 'boulevard',
  };
  return [
    ...Array.from(units, match => 'unit ' + match[1]),
    ...Array.from(streets, match => match[1] + ' ' + (suffix[match[2]!] ?? match[2])),
  ];
};

export const contractorAddressConflict = (home: string, email: { subject: string; body_text: string }): boolean => {
  const known = new Set(addresses(home));
  return [...addresses(email.subject), ...addresses(email.body_text)].some(address => !known.has(address));
};
