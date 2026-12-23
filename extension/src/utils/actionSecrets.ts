/**
 * A token typed straight into a flow stays on the device where it was entered, like saved keys do.
 * These helpers take it out of what goes to the cloud and put it back when the flow comes down again.
 */

type JsonObject = Record<string, any>;

const parseConfig = (action: unknown): JsonObject | null => {
  if (!action) return null;
  if (typeof action === 'object') return action as JsonObject;
  if (typeof action !== 'string' || !action.trim().startsWith('{')) return null;
  try {
    return JSON.parse(action);
  } catch {
    return null;
  }
};

const graphNodes = (config: JsonObject | null): JsonObject[] =>
  Array.isArray(config?.workflowGraph?.nodes) ? config!.workflowGraph.nodes : [];

const sameTarget = (a?: JsonObject, b?: JsonObject): boolean =>
  Boolean(a && b) && (a!.webhookUrl || '') === (b!.webhookUrl || '');

/** Rebuilds a config with each of its request settings (its own and its graph nodes') passed through `change`. */
function mapRequestSettings(
  config: JsonObject,
  change: (settings: JsonObject, nodeId?: string) => JsonObject
): JsonObject {
  const next = change(config);
  const nodes = graphNodes(config);
  if (nodes.length === 0) return next;
  return {
    ...next,
    workflowGraph: {
      ...config.workflowGraph,
      nodes: nodes.map((node) => (node?.data ? { ...node, data: change(node.data, node.id) } : node)),
    },
  };
}

/** The flow config as it may leave the device. Keeps the type (JSON string or object) it was given. */
export function withoutFlowTokens<T>(action: T): T {
  const config = parseConfig(action);
  if (!config) return action;
  let found = false;
  const cleaned = mapRequestSettings(config, (settings) => {
    if (!settings.token) return settings;
    found = true;
    const { token: _token, ...rest } = settings;
    return rest;
  });
  if (!found) return action;
  return (typeof action === 'string' ? JSON.stringify(cleaned) : cleaned) as T;
}

/**
 * A config from the cloud with this device's tokens put back. A token is only reused for the same
 * address, so an edit made elsewhere can't redirect it, and never where a saved key was chosen.
 */
export function restoreFlowTokens<T>(remoteAction: T, localAction: unknown): T {
  const remote = parseConfig(remoteAction);
  const local = parseConfig(localAction);
  if (!remote || !local) return remoteAction;
  const localNodes = new Map(graphNodes(local).map((node) => [node?.id, node?.data]));
  let restored = false;
  const merged = mapRequestSettings(remote, (settings, nodeId) => {
    const own = nodeId === undefined ? local : localNodes.get(nodeId);
    if (!own?.token || settings.token || settings.credentialId || !sameTarget(settings, own)) return settings;
    restored = true;
    return { ...settings, token: own.token };
  });
  if (!restored) return remoteAction;
  return (typeof remoteAction === 'string' ? JSON.stringify(merged) : merged) as T;
}
