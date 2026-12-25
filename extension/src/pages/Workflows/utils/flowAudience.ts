import { isForEverybody } from '../../../utils/ownContacts';
import { WORKFLOW_NODE_TYPES } from './workflowGraph';

type Flow = { id?: string; action?: unknown };

const configOf = (action: unknown): any => {
  try {
    return (typeof action === 'string' ? JSON.parse(action) : action) || {};
  } catch {
    return {};
  }
};

/** Whether a flow, a step of it, or a flow that it runs sends a message to all own contacts. */
export function sendsToEverybody(flow: Flow, flows: Flow[], visited: Set<string> = new Set()): boolean {
  const config = configOf(flow.action);
  const nodes = config.workflowGraph?.nodes;
  if (!Array.isArray(nodes)) return !!(config.customMessage || config.messageTemplateId) && isForEverybody(config.contactFilters);
  return nodes.some(({ type, data }: any) => {
    if (type === WORKFLOW_NODE_TYPES.MESSAGE) return isForEverybody(data?.contactFilters);
    const id = String(data?.workflowId ?? '');
    if (type !== WORKFLOW_NODE_TYPES.WORKFLOW || visited.has(id)) return false;
    visited.add(id);
    const linked = flows.find(other => String(other.id) === id);
    return !!linked && sendsToEverybody(linked, flows, visited);
  });
}
