import { sha256Hex } from '@recued/crypto/hash';

type Row = Record<string, unknown> & { id: string; _record?: { revision?: number } };
const row = (v: unknown): v is Row =>
  typeof v === 'object' && v !== null && 'id' in v && typeof v.id === 'string' && v.id !== '';
const columns = (v: unknown): v is string[] => Array.isArray(v) && v.every(k =>
  typeof k === 'string' && /^[a-zA-Z][a-zA-Z0-9_]*$/.test(k) && !['constructor', 'prototype'].includes(k));
const normalized = (v: unknown) => typeof v === 'string' ? v.trim().replace(/\s+/gu, ' ').toLowerCase() : '';
const digest = (...parts: unknown[]) => sha256Hex(JSON.stringify(parts));

/** Compare two sets of Records by a tuple of nonempty text fields and a numeric
 * value. A match is only a suggestion. A saved choice belongs to the two IDs,
 * their keys and values. A button also pins both revisions, so a stale click
 * cannot apply to a newer pair. One side owns the choice and its CAS write.
 * Two simultaneous claims on the same row must never silently drop that row. */
export const reconcile_rows = (p: Record<string, unknown>) => {
  const { array: left, with: right, keys, value_field: value, decisions_field: decisions, fill = [] } = p;
  if (!Array.isArray(left) || !Array.isArray(right) || !left.every(row) || !right.every(row) ||
      !columns(keys) || !keys.length || !columns(fill) || !columns([value, decisions]) ||
      typeof value !== 'string' || typeof decisions !== 'string') return null;
  const all = [...left, ...right];
  if (new Set(all.map(r => r.id)).size !== all.length) return null;
  const group = (r: Row) => {
    const tuple = keys.map(k => normalized(r[k]));
    return tuple.every(Boolean) && Number.isFinite(r[value]) ? JSON.stringify(tuple) : undefined;
  };
  const index = new Map<string, Row[]>();
  for (const r of right) {
    const key = group(r);
    if (!key) continue;
    const bucket = index.get(key) ?? [];
    bucket.push(r);
    index.set(key, bucket);
  }

  // Ignore bookkeeping revisions when reading a saved decision. Changing an
  // input (including review state or attachment) reopens the pair.
  const fingerprints = new Map(all.map(r => [r.id, digest(Object.keys(r).sort()
    .filter(k => k !== decisions && k !== '_record').map(k => [k, r[k]]))]));
  const candidates = [];
  const claims = new Map<string, number>();
  const picked = new Set<string>();
  for (const a of left) {
    const key = group(a);
    if (!key) continue;
    const saved = String(a[decisions] ?? '').split(',');
    const separate = new Set<string>();
    for (const b of index.get(key) ?? []) {
      // Bound a many-to-many expansion, including groups of identical values.
      if (candidates.length >= 1000) return null;
      const signature = digest(fingerprints.get(a.id), fingerprints.get(b.id));
      const together = saved[0] === 'once:' + signature;
      if (saved.includes('both:' + signature)) separate.add('both:' + signature);
      if (together) {
        picked.add(a.id);
        claims.set(b.id, (claims.get(b.id) ?? 0) + 1);
      }
      candidates.push({ a, b, signature, together, separate });
    }
  }
  const used = new Set<string>();
  const matched = new Map<string, Row>();
  const suggested = new Set<string>();
  const pending = [], decided = [];
  for (const { a, b, signature, together, separate } of candidates) {
    const bothKey = 'both:' + signature;
    const apart = separate.has(bothKey);
    const conflict = together && claims.get(b.id)! > 1;
    if (!together && !apart && (picked.has(a.id) || claims.has(b.id))) continue;
    const token = digest(signature, a._record?.revision, b._record?.revision);
    const base = { left: a, right: b, token };
    if (together || apart) {
      if (together && !conflict) {
        used.add(b.id);
        const combined = { ...a };
        for (const k of fill) {
          if ((a[k] == null || a[k] === '') && Object.hasOwn(b, k)) combined[k] = b[k];
        }
        matched.set(a.id, combined);
      }
      const undo = String(a[decisions]).split(',').filter(t => t !== bothKey && t !== 'once:' + signature).join(',') || 'none';
      decided.push({ ...base, count_once: together && !conflict, status: conflict ? 'Conflicting choices. Undo one.' : together ? 'Counted once' : 'Kept both', undo });
      continue;
    }
    suggested.add(a.id);
    const different = a[value] !== b[value];
    pending.push({ ...base, status: different ? 'Amounts differ' : 'Possible duplicate',
      once: ['once:' + signature, ...separate].join(','), both: [...separate, bothKey].join(','), different });
  }
  const missing = left.filter(a => !picked.has(a.id) && !suggested.has(a.id));
  return {
    rows: [...left.map(a => matched.get(a.id) ?? a), ...right.filter(b => !used.has(b.id))],
    pending, decided, pairs: [...pending, ...decided], missing,
    matched_count: matched.size, pending_count: pending.length, missing_count: missing.length,
    different_count: pending.filter(pair => pair.different).length,
    conflict: [...claims.values()].some(n => n > 1),
  };
};
