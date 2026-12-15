import { createCipheriv, createECDH, createHash, createPrivateKey, generateKeyPairSync, hkdfSync, randomBytes, sign } from 'node:crypto';
import type { BrowserPushMessage, BrowserReminderSubscription } from '@recued/contracts';

type Subscription = Pick<BrowserReminderSubscription, 'endpoint' | 'p256dh' | 'auth'>;

/** Chrome's Web Push service. The paired client cannot supply a general HTTP destination. */
export function chromePushEndpoint(value: unknown): URL | null {
  if (typeof value !== 'string' || value.length > 2048) return null;
  try {
    const url = new URL(value);
    return url.origin === 'https://fcm.googleapis.com'
      && !url.username && !url.password && !url.search && !url.hash
      && /^\/(?:fcm\/send|wp)\/[A-Za-z0-9_:-]+$/u.test(url.pathname)
      ? url : null;
  } catch { return null; }
}

const decode = (value: unknown, size: number): Buffer | null => {
  if (typeof value !== 'string' || value.length !== Math.ceil(size * 4 / 3) || !/^[A-Za-z0-9_-]+$/u.test(value)) return null;
  const bytes = Buffer.from(value, 'base64url');
  return bytes.length === size && bytes.toString('base64url') === value ? bytes : null;
};

export function validChromePushSubscription(subscription: Subscription): boolean {
  if (!chromePushEndpoint(subscription?.endpoint) || !decode(subscription.auth, 16)) return false;
  const publicKey = decode(subscription.p256dh, 65);
  if (publicKey?.[0] !== 4) return false;
  try {
    const probe = createECDH('prime256v1');
    probe.generateKeys();
    probe.computeSecret(publicKey);
    return true;
  } catch { return false; }
}

export const newBrowserPushKey = (): string =>
  generateKeyPairSync('ec', { namedCurve: 'prime256v1' }).privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();

export function browserPushPublicKey(privateKey: string): string {
  const { x, y } = createPrivateKey(privateKey).export({ format: 'jwk' });
  if (!x || !y) throw new Error('Browser reminder signing key is invalid.');
  return Buffer.concat([Buffer.from([4]), Buffer.from(x, 'base64url'), Buffer.from(y, 'base64url')]).toString('base64url');
}

/** RFC 8291 single-record aes128gcm encryption using a fresh ECDH key and salt. */
export function encryptBrowserPush(
  payload: Buffer, receiver: Buffer, auth: Buffer, salt: Buffer, sender: ReturnType<typeof createECDH>,
): Buffer {
  const senderPublic = sender.getPublicKey();
  const info = Buffer.concat([Buffer.from('WebPush: info\0'), receiver, senderPublic]);
  const ikm = Buffer.from(hkdfSync('sha256', sender.computeSecret(receiver), auth, info, 32));
  const key = Buffer.from(hkdfSync('sha256', ikm, salt, 'Content-Encoding: aes128gcm\0', 16));
  const nonce = Buffer.from(hkdfSync('sha256', ikm, salt, 'Content-Encoding: nonce\0', 12));
  const cipher = createCipheriv('aes-128-gcm', key, nonce);
  const header = Buffer.alloc(21);
  salt.copy(header);
  header.writeUInt32BE(4096, 16);
  header[20] = senderPublic.length;
  return Buffer.concat([header, senderPublic, cipher.update(payload), cipher.update(Buffer.from([2])), cipher.final(), cipher.getAuthTag()]);
}

export async function sendBrowserPush(opts: {
  subscription: Subscription;
  privateKey: string;
  message: BrowserPushMessage;
  ttl: number;
  now: number;
  signal: AbortSignal;
  fetchImpl?: typeof fetch;
}): Promise<number> {
  const url = chromePushEndpoint(opts.subscription.endpoint);
  if (!url) throw new Error('Unsupported browser push service.');
  const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const signingInput = `${encode({ typ: 'JWT', alg: 'ES256' })}.${encode({
    aud: url.origin, exp: Math.floor(opts.now / 1000) + 12 * 60 * 60,
  })}`;
  const signature = sign('sha256', Buffer.from(signingInput), {
    key: opts.privateKey, dsaEncoding: 'ieee-p1363',
  }).toString('base64url');
  const sender = createECDH('prime256v1');
  sender.generateKeys();
  const { p256dh, auth } = opts.subscription;
  const body = encryptBrowserPush(Buffer.from(JSON.stringify(opts.message)), Buffer.from(p256dh, 'base64url'),
    Buffer.from(auth, 'base64url'), randomBytes(16), sender);
  const subject = 'reminder_id' in opts.message ? opts.message.reminder_id : opts.message.approval_ref;
  const topic = createHash('sha256').update(subject).digest('base64url').slice(0, 32);
  const response = await (opts.fetchImpl ?? fetch)(url, {
    method: 'POST', redirect: 'error',
    headers: {
      Authorization: `vapid t=${signingInput}.${signature}, k=${browserPushPublicKey(opts.privateKey)}`,
      'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream',
      TTL: String(opts.ttl), Topic: topic,
    },
    body: new Uint8Array(body),
    signal: AbortSignal.any([opts.signal, AbortSignal.timeout(6000)]),
  });
  await response.body?.cancel().catch(() => {});
  return response.status;
}
