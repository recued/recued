import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

/** Marker prefix identifying encrypted values in the llm_config value
 *  column. Legacy (pre-encryption) rows lack the prefix and are returned
 *  as-is — new writes always produce prefixed ciphertext when a key is
 *  available. Versioned in case we ever need to rotate the scheme. */
const ENC_PREFIX = 'enc:v1:';

/** Wrap a plaintext string with AES-256-GCM using the provided key. AAD is
 *  typed to each storage row (e.g. `llm_config:slot_1.api_key`) so moved
 *  ciphertext can't decrypt in the wrong place. */
export const encryptSync = (plaintext: string, key: Uint8Array, aad: string): string => {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', Buffer.from(key), iv);
  cipher.setAAD(Buffer.from(aad, 'utf-8'));
  const ct = Buffer.concat([cipher.update(plaintext, 'utf-8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return ENC_PREFIX + Buffer.concat([iv, tag, ct]).toString('base64');
};

/** Reverse of encryptSync. Throws if the payload is malformed or the tag
 *  mismatches (wrong key, wrong AAD, corruption). */
export const decryptSync = (payload: string, key: Uint8Array, aad: string): string => {
  const b = Buffer.from(payload.slice(ENC_PREFIX.length), 'base64');
  if (b.length < 28) throw new Error('llm-config: encrypted payload too short');
  const iv = b.subarray(0, 12);
  const tag = b.subarray(12, 28);
  const ct = b.subarray(28);
  const decipher = createDecipheriv('aes-256-gcm', Buffer.from(key), iv);
  decipher.setAuthTag(tag);
  decipher.setAAD(Buffer.from(aad, 'utf-8'));
  return Buffer.concat([decipher.update(ct), decipher.final()]).toString('utf-8');
};

export const isEncrypted = (v: string): boolean => v.startsWith(ENC_PREFIX);
