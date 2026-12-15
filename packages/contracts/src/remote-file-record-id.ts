const PREFIX = 'file:remote:';

const encode = (text: string): string => {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/u, '');
};

const decode = (part: string): string | null => {
  if (!/^[A-Za-z0-9_-]+$/u.test(part)) return null;
  try {
    const binary = atob(part.replaceAll('-', '+').replaceAll('_', '/'));
    const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(Uint8Array.from(binary, ch => ch.charCodeAt(0)));
    return text && encode(text) === part ? text : null;
  } catch { return null; }
};

export const remoteFileRecordId = (scope: string, targetId: string): string =>
  `${PREFIX}${encode(scope)}:${encode(targetId)}`;

/** A remote file key has exactly two canonical, unpadded UTF-8 components. */
export const parseRemoteFileRecordId = (id: string): { scope: string; target_id: string } | null => {
  if (!id.startsWith(PREFIX)) return null;
  const parts = id.slice(PREFIX.length).split(':');
  if (parts.length !== 2) return null;
  const scope = decode(parts[0]!);
  const target = decode(parts[1]!);
  return scope && target ? { scope, target_id: target } : null;
};
