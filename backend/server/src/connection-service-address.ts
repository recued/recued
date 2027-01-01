import { currentConnectionAddress, type ConnectionKind, type ConnectionRow } from '@recued/contracts';

export function currentServiceConfig(kind: ConnectionKind, config: Record<string, unknown>) {
  if (kind !== 'api' || typeof config.base_url !== 'string') return config;
  const base_url = currentConnectionAddress('service', config.base_url);
  return base_url === config.base_url ? config : { ...config, base_url };
}

// Keep the original bytes for existing account and approval fingerprints. This
// provenance belongs to the row returned by SQLite, never to caller-supplied JSON.
const saved = new WeakMap<ConnectionRow, { original: string; current: string }>();

export function currentServiceRow(row: ConnectionRow): ConnectionRow {
  if (row.kind !== 'api') return row;
  try {
    const config = JSON.parse(row.config_json);
    if (!config || typeof config !== 'object' || Array.isArray(config)) return row;
    const current = currentServiceConfig(row.kind, config);
    if (current !== config) {
      const result = { ...row, config_json: JSON.stringify(current) };
      saved.set(result, { original: row.config_json, current: result.config_json });
      return result;
    }
  } catch { /* Keep damaged rows available for repair as before. */ }
  return row;
}

export function savedConnectionConfig(row: ConnectionRow): string {
  const value = saved.get(row);
  return value && value.current === row.config_json ? value.original : row.config_json;
}
