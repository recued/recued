import type { IncomingMessage, ServerResponse } from 'node:http';
import { isRecipientBrowserToken, RECIPIENT_SESSION_SECONDS } from '../../../reception-recipient-verification.js';

type Purpose = 'download' | 'procedure';

const cookieName = (purpose: Purpose, id: string): string => `__Host-recued-${purpose}-${id}`;

export const readRecipientBrowser = (req: IncomingMessage, purpose: Purpose, id: string): string | undefined => {
  const prefix = `${cookieName(purpose, id)}=`;
  const cookies = (req.headers.cookie ?? '').split(';').map(part => part.trim()).filter(part => part.startsWith(prefix));
  const token = cookies.length === 1 ? cookies[0]!.slice(prefix.length) : undefined;
  return isRecipientBrowserToken(token) ? token : undefined;
};

export const setRecipientBrowser = (
  res: ServerResponse, purpose: Purpose, id: string, token: string, maxAge = RECIPIENT_SESSION_SECONDS,
): void => {
  res.setHeader('Set-Cookie', `${cookieName(purpose, id)}=${token}; Path=/; Max-Age=${maxAge}; Secure; HttpOnly; SameSite=Strict`);
};

export const readRecipientForm = async (req: IncomingMessage): Promise<URLSearchParams | undefined> => {
  if (req.headers['content-type']?.split(';', 1)[0]?.trim().toLowerCase() !== 'application/x-www-form-urlencoded') {
    req.resume();
    return undefined;
  }
  const chunks: Buffer[] = [];
  let bytes = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false }) as AsyncIterable<Buffer>) {
    bytes += chunk.length;
    if (bytes > 1024) {
      req.resume();
      return undefined;
    }
    chunks.push(chunk);
  }
  return new URLSearchParams(Buffer.concat(chunks).toString('utf8'));
};
