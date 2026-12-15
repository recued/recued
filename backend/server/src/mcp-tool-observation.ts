import type { ConnectionHealth } from '@recued/contracts';

interface ToolObservation {
  observed_at?: number;
  hashes: string[];
}

type StoredMcpHealth = ConnectionHealth & { mcp_tool_observation?: ToolObservation };

const hashList = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every(item => typeof item === 'string' && /^[0-9a-f]{64}$/.test(item));

const readHealth = (json: string | undefined): StoredMcpHealth | undefined => {
  if (!json) return undefined;
  try {
    const value = JSON.parse(json) as StoredMcpHealth | null;
    return value && typeof value === 'object' && !Array.isArray(value) ? value : undefined;
  } catch {
    return undefined;
  }
};

/** Only a completed tools/list establishes the catalog. Older saved probes
 * already have its hashes even though they lack the explicit observation. */
export const readMcpToolObservation = (json: string | undefined): ToolObservation | undefined => {
  const health = readHealth(json);
  const observation = health?.mcp_tool_observation;
  if (observation && hashList(observation.hashes)) return observation;
  return health?.status === 'ok' && hashList(health.tool_hashes)
    ? { observed_at: health.last_probed_at, hashes: health.tool_hashes } : undefined;
};

export const mcpProbeHealthJson = (
  priorJson: string | undefined,
  health: ConnectionHealth,
  mintableHashes = health.tool_hashes,
): string => {
  const observation = health.status === 'ok' && hashList(mintableHashes)
    ? { observed_at: health.last_probed_at, hashes: mintableHashes }
    : readMcpToolObservation(priorJson);
  return JSON.stringify({ ...health, mcp_tool_observation: observation });
};

/** A tool result can update reachability. Keep discovery evidence from the
 * current connection row when a request finishes after a newer probe. */
export const mcpTrafficHealthJson = (priorJson: string | undefined, health: StoredMcpHealth): string => {
  const current = readHealth(priorJson);
  return JSON.stringify({
    ...health,
    tools: current?.tools,
    tool_hashes: current?.tool_hashes,
    mcp_tool_schemas: current?.mcp_tool_schemas,
    push: current?.push,
    mcp_tool_observation: readMcpToolObservation(priorJson),
  });
};
