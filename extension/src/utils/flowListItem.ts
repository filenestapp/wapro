import type { DbAction } from '../types/whatsapp';

const parseConfig = (action: unknown): Record<string, any> | null => {
  if (typeof action === 'object' && action !== null && !Array.isArray(action)) return action;
  if (typeof action !== 'string' || !action.trim().startsWith('{')) return null;
  try {
    return JSON.parse(action);
  } catch {
    return null;
  }
};

/** What the WhatsApp page needs to list a flow. The panel runs it with its stored settings. */
export function flowListItem({ id, name, icon, label, checked, isDefault, priority, action }: DbAction) {
  const config = parseConfig(action);
  const listed = config && { contextCount: config.contextCount, nextWorkflowId: config.nextWorkflowId };
  return {
    id, name, icon, label, checked, isDefault, priority,
    action: typeof action === 'string' ? (listed ? JSON.stringify(listed) : '') : listed ?? undefined,
  };
}
