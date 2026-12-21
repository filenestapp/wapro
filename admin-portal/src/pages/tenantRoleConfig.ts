type Flags = Record<string, boolean>;
const features = ['smartReply', 'translate', 'screenshot', 'quickReply', 'messageFunctions'] as const;
const pageFields = {
  page_dashboard: 'dashboard',
  page_contacts: 'contacts',
  page_bulkMessage: 'bulk-message',
  page_knowledgeBase: 'knowledge-base',
  page_todolist: 'todolist',
  page_settings: 'settings',
} as const;

type Feature = typeof features[number];
type Permissions = Record<Feature, boolean> & { pages: Flags; operations: Flags };
type Assignment = { actionId: number; checked: number };
export type RoleValues = Partial<Record<Feature | keyof typeof pageFields, boolean>> & { actionIds?: number[] };
export type RoleSnapshot = { permissions: Permissions; assignments: Assignment[]; values: RoleValues };

function complete(flags: unknown, catalog: Flags): flags is Flags {
  return !!flags && typeof flags === 'object' && !Array.isArray(flags)
    && Object.keys(catalog).every(key => Object.hasOwn(flags, key))
    && Object.values(flags).every(value => typeof value === 'boolean');
}

export function loadRoleForm(
  permissions: Permissions & { roleUnavailable?: boolean },
  assignments: Assignment[],
  pages: Flags,
  operations: Flags,
): RoleSnapshot {
  if (!permissions || permissions.roleUnavailable || !complete(permissions.pages, pages)
      || !complete(permissions.operations, operations) || !Array.isArray(assignments)
      || assignments.some(a => !Number.isSafeInteger(a?.actionId) || ![0, 1].includes(a.checked))) {
    throw new Error('Incomplete role settings');
  }
  const values: RoleValues = { actionIds: assignments.filter(a => a.checked === 1).map(a => a.actionId) };
  for (const key of features) values[key] = permissions.operations[key];
  for (const [field, key] of Object.entries(pageFields)) {
    values[field as keyof typeof pageFields] = permissions.pages[key];
  }
  return { permissions, assignments, values };
}

export function mergeRoleChanges(
  original: RoleSnapshot, current: RoleSnapshot, values: RoleValues, visibleActions: number[],
) {
  const pages = { ...current.permissions.pages };
  const operations = { ...current.permissions.operations };
  let changed = false;
  const edited = (key: Feature | keyof typeof pageFields) => {
    if (values[key] === undefined || values[key] === original.values[key]) return false;
    if (original.values[key] !== current.values[key]) throw new Error('Role changed while editing');
    changed = true;
    return true;
  };
  for (const field of Object.keys(pageFields) as (keyof typeof pageFields)[]) {
    if (edited(field)) pages[pageFields[field]] = values[field]!;
  }
  for (const key of features) {
    if (edited(key)) operations[key] = values[key]!;
  }

  // Action IDs and 0/1 flags are parallel arrays. Keep assignments outside this page.
  const flags = new Map(current.assignments.map(a => [a.actionId, a.checked]));
  let actionsChanged = false;
  if (values.actionIds) {
    for (const id of visibleActions) {
      const checked = values.actionIds.includes(id);
      const before = original.values.actionIds?.includes(id) ?? false;
      if (checked === before) continue;
      if ((flags.get(id) === 1) !== before) throw new Error('Action changed while editing');
      flags.set(id, Number(checked));
      actionsChanged = true;
    }
  }
  return {
    permissions: changed ? { ...current.permissions, pages, operations,
      ...Object.fromEntries(features.map(key => [key, operations[key]])) } : undefined,
    actions: actionsChanged ? { actionIds: Array.from(flags.keys()), checked: Array.from(flags.values()) } : undefined,
  };
}
