import type { DbAction } from '../types/whatsapp';

/**
 * A token typed straight into a flow stays on the device where it was entered, like saved keys do.
 * These helpers take it out of what leaves the device and put it back when the flow comes in again.
 */

type JsonObject = Record<string, any>;

const isObject = (value: unknown): value is JsonObject =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const parseConfig = (action: unknown): JsonObject | null => {
  if (isObject(action)) return action;
  if (typeof action !== 'string' || !action.trim().startsWith('{')) return null;
  try {
    return JSON.parse(action);
  } catch {
    return null;
  }
};

const graphNodes = (config: JsonObject): JsonObject[] =>
  Array.isArray(config.workflowGraph?.nodes) ? config.workflowGraph.nodes : [];

const sameTarget = (a: JsonObject, b: JsonObject): boolean =>
  typeof a.webhookUrl === 'string' && a.webhookUrl.trim() !== '' && a.webhookUrl === b.webhookUrl;

/**
 * The config with each of its request settings (its own and its graph nodes') passed through
 * `change`, in the type (JSON string or object) it was given. Unchanged settings leave it as it was.
 */
function changeRequestSettings<T>(action: T, change: (settings: JsonObject, node?: JsonObject) => JsonObject): T {
  const config = parseConfig(action);
  if (!config) return action;
  let next = change(config);
  const nodes = graphNodes(config);
  const nextNodes = nodes.map((node) => {
    if (!isObject(node?.data)) return node;
    const data = change(node.data, node);
    return data === node.data ? node : { ...node, data };
  });
  if (nextNodes.some((node, index) => node !== nodes[index])) {
    next = { ...next, workflowGraph: { ...config.workflowGraph, nodes: nextNodes } };
  }
  if (next === config) return action;
  return (typeof action === 'string' ? JSON.stringify(next) : next) as T;
}

/** Drops the named settings where they hold something. */
const without = (settings: JsonObject, names: string[]): JsonObject =>
  names.some((name) => settings[name])
    ? Object.fromEntries(Object.entries(settings).filter(([name]) => !names.includes(name)))
    : settings;

/** Finds the settings in `localAction` that belong to the same step and call the same address. */
function localSettings(localAction: unknown) {
  const local = parseConfig(localAction);
  const nodes = new Map(local ? graphNodes(local).map((node) => [node?.id, node?.data]) : []);
  return (settings: JsonObject, node?: JsonObject): JsonObject | null => {
    const own = !node ? local : node.id ? nodes.get(node.id) : null;
    return isObject(own) && sameTarget(settings, own) ? own : null;
  };
}

/** The flow config as it may go to the cloud. */
export function withoutFlowTokens<T>(action: T): T {
  return changeRequestSettings(action, (settings) => without(settings, ['token', 'manualToken']));
}

/** The flow config as it may go into a file: also without the choice of a saved key, which only this device has. */
export function withoutFlowAccess<T>(action: T): T {
  return changeRequestSettings(action, (settings) => without(settings, ['token', 'manualToken', 'credentialId']));
}

/**
 * A config from the cloud with this device's tokens put back. A token is only reused for the same
 * address, so an edit made elsewhere can't redirect it, and never where a saved key was chosen.
 */
export function restoreFlowTokens<T>(remoteAction: T, localAction: unknown): T {
  const findLocal = localSettings(localAction);
  return changeRequestSettings(remoteAction, (settings, node) => {
    const token = findLocal(settings, node)?.token;
    return !token || settings.token || settings.credentialId ? settings : { ...settings, token };
  });
}

/**
 * A config from a file. Saved keys are chosen on this device, never by a file: each step keeps the
 * key or token it already has here for the same address.
 */
export function importedFlowAction<T>(fileAction: T, localAction: unknown): T {
  const findLocal = localSettings(localAction);
  return changeRequestSettings(fileAction, (settings, node) => {
    const own = findLocal(settings, node);
    const rest = without(settings, ['manualToken', 'credentialId']);
    if (rest.token || !own) return rest;
    if (own.credentialId) return { ...rest, credentialId: own.credentialId };
    return own.token ? { ...rest, token: own.token } : rest;
  });
}

/** What the WhatsApp page needs to list a flow. The panel runs it with its stored settings. */
export function flowListItem({ id, name, icon, label, checked, isDefault, priority, action }: DbAction) {
  const config = parseConfig(action);
  const listed = config && { contextCount: config.contextCount, nextWorkflowId: config.nextWorkflowId };
  return {
    id, name, icon, label, checked, isDefault, priority,
    action: typeof action === 'string' ? (listed ? JSON.stringify(listed) : '') : listed ?? undefined,
  };
}
