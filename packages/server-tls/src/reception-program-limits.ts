/** D-426 § 4 — count a word across all names and both protocols. A waiting
 *  visitor has no place and spends no tokens until the second look succeeds. */
import { isIP, SocketAddress } from 'node:net';

interface Limits {
  concurrent: number;
  perSecond: number;
  burst: number;
}

const WORD: Limits = { concurrent: 3000, perSecond: 400, burst: 6000 };
const ADDRESS: Limits = { concurrent: 2400, perSecond: 300, burst: 4800 };
const WAITING = 3000;
const QUIET = 60_000;

export interface ProgramLimitOptions {
  word?: Limits;
  address?: Limits;
  waiting?: number;
  now?: () => number;
}

type Reason = 'word_concurrent' | 'address_concurrent' | 'word_rate' | 'address_rate' | 'waiting';
export type Admission =
  | { release(): void }
  | { leaveWait(): void }
  | { refused: Reason; log: boolean };

export const isThisComputer = (address: string): boolean => address === '::1' || /^(::ffff:)?127\./.test(address);

/** A local proxy can append a hop to a list supplied by the visitor. Only
 *  the last hop is its word. Do not search further back for a valid IP. */
const lastHop = (chain: string): string | undefined => {
  const hop = chain.slice(chain.lastIndexOf(',') + 1).trim();
  if (isIP(hop)) return hop;
  const match = /^(?:\[([a-f0-9:.]+)\]|([0-9.]+))(?::([0-9]{1,5}))?$/i.exec(hop);
  if (!match || Number(match[3]) > 65535) return undefined;
  const ip = match[1] ?? match[2]!;
  return isIP(ip) ? ip : undefined;
};

export const visitorAddress = (peer: string, forwarded?: string): string => {
  const ip = forwarded && isThisComputer(peer) ? lastHop(forwarded) ?? peer : peer;
  if (!ip.includes(':')) return ip;
  // Node normalizes both forms of mapped IPv4 (including hexadecimal).
  const address = new SocketAddress({ address: ip, family: 'ipv6' }).address;
  if (address.startsWith('::ffff:') && address.includes('.')) return address.slice(7);
  const [left, right] = address.split('::');
  const parts = left ? left.split(':') : [];
  if (right !== undefined) {
    const tail = right ? right.split(':') : [];
    while (parts.length + tail.length < 8) parts.push('0');
    parts.push(...tail);
  }
  return parts.slice(0, 4).join(':') + '::/64';
};

interface Bucket {
  active: number;
  credit: number;
  at: number;
}

interface Word {
  total: Bucket;
  visitors: Map<string, Bucket>;
  idle: Map<string, number>;
  waiting: number;
  refusedAt: number;
}

const bucket = (limits: Limits, at: number): Bucket => ({ active: 0, credit: limits.burst * 1000, at });

// Count thousandths of a token so rounding cannot lose a start at a boundary.
const available = (b: Bucket, limits: Limits, at: number): number =>
  Math.min(limits.burst * 1000, b.credit + (at - b.at) * limits.perSecond);

const take = (b: Bucket, credit: number, at: number): void => {
  b.active += 1;
  b.credit = credit - 1000;
  b.at = at;
};

/** Forget only idle, fully refilled addresses. Insertion order here is last
 *  release order. Bound the work even on the first visit after a long rest. */
const reap = (word: Word, before: number): void => {
  let left = 8;
  for (const [address, at] of word.idle) {
    if (at > before || left-- === 0) break;
    word.idle.delete(address);
    word.visitors.delete(address);
  }
};

const once = (f: () => void) => {
  let done = false;
  return () => {
    if (done) return;
    done = true;
    f();
  };
};

export const createProgramLimits = (options: ProgramLimitOptions = {}) => {
  const { word = WORD, address = ADDRESS, waiting = WAITING, now = () => performance.now() } = options;
  const refill = (limits: Limits) => Math.ceil(limits.burst * 1000 / limits.perSecond);
  const addressIdle = refill(address);
  const wordIdle = Math.max(QUIET, refill(word), addressIdle);
  const words = new Map<string, Word>();
  let nextSweep = 0;

  const state = (name: string, at: number): Word => {
    // An owner can replace a word while its streams are still open.
    if (at >= nextSweep) {
      for (const [key, entry] of words) {
        if (!entry.total.active && !entry.waiting && at - Math.max(entry.total.at, entry.refusedAt) >= wordIdle) {
          words.delete(key);
        }
      }
      nextSweep = at + wordIdle;
    }
    let entry = words.get(name);
    if (!entry) {
      entry = { total: bucket(word, at), visitors: new Map(), idle: new Map(), waiting: 0, refusedAt: -Infinity };
      words.set(name, entry);
    }
    return entry;
  };

  const full = (entry: Word, reason: Reason, again: boolean, at: number): Admission => {
    if (!again && entry.waiting < waiting) {
      entry.waiting += 1;
      return { leaveWait: once(() => { entry.waiting -= 1; }) };
    }
    const log = at - entry.refusedAt >= QUIET;
    entry.refusedAt = at;
    return { refused: again ? reason : 'waiting', log };
  };

  return (name: string, key: string, again = false): Admission => {
    const at = Math.floor(now());
    const entry = state(name, at);
    reap(entry, at - addressIdle);
    const { total, visitors, idle } = entry;
    if (total.active >= word.concurrent) return full(entry, 'word_concurrent', again, at);
    const all = available(total, word, at);
    if (all < 1000) return full(entry, 'word_rate', again, at);
    const visitor = visitors.get(key) ?? bucket(address, at);
    if (visitor.active >= address.concurrent) return full(entry, 'address_concurrent', again, at);
    const own = available(visitor, address, at);
    if (own < 1000) return full(entry, 'address_rate', again, at);

    // Both or neither. In particular, a single busy address cannot spend
    // what is left for the other addresses by asking again and again.
    take(total, all, at);
    take(visitor, own, at);
    visitors.set(key, visitor);
    idle.delete(key);
    return { release: once(() => {
      total.active -= 1;
      visitor.active -= 1;
      if (!visitor.active) idle.set(key, now());
    }) };
  };
};
