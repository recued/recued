/** Decode document text consistently in Chat, previews and comparisons. */
export const MAX_DOCUMENT_TEXT_BYTES = 2 * 1024 * 1024;
const TEXT_TYPES = ['application/json', 'application/xml', 'application/csv'];

export const documentMediaType = (value: unknown): { essence: string; charset: string | undefined } => {
  const [essence = '', ...params] = String(value ?? '').split(';');
  const charset = params.map(param => {
    const at = param.indexOf('=');
    return at > 0 && param.slice(0, at).trim().toLowerCase() === 'charset'
      ? param.slice(at + 1).trim().replace(/^"|"$/gu, '').trim() : undefined;
  }).find(Boolean);
  return { essence: essence.trim().toLowerCase(), charset };
};

export const isPlainDocumentText = (essence: string): boolean =>
  essence.startsWith('text/') || TEXT_TYPES.includes(essence);

/** Decode by byte-order mark, declared charset, or strict UTF-8. */
export const decodeDocumentText = (bytes: Uint8Array, charset?: string): string | null => {
  const bom = bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf ? 'utf-8'
    : bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf-16le'
    : bytes[0] === 0xfe && bytes[1] === 0xff ? 'utf-16be' : undefined;
  try {
    const text = new TextDecoder(bom ?? charset ?? 'utf-8', { fatal: true }).decode(bytes);
    return text.includes('\u0000') ? null : text;
  } catch { return null; }
};

export const documentTextPrefix = (text: string, limit: number): { text: string; truncated: boolean } => {
  if (text.length <= limit) return { text, truncated: false };
  const last = text.charCodeAt(limit - 1);
  return { text: text.slice(0, last >= 0xd800 && last <= 0xdbff ? limit - 1 : limit), truncated: true };
};
