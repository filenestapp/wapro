/**
 * The role in a request that saves a WhatsApp user. null clears the role. Without the field the
 * server picks the default role for a new or moved user and keeps the role of any other. That is
 * right while the form has no roles to choose from: not loaded, or not visible to this admin.
 */
export const roleField = (canListRoles: boolean, roles: unknown[] | undefined, chosen: number | undefined): { whatsappRoleId?: number | null } =>
  (canListRoles && roles ? { whatsappRoleId: chosen ?? null } : {});
