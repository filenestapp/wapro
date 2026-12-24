// What every plan can do in the portal besides billing and the account. Everything else needs
// `team_portal` (contract §5). The names are the permissions of the routes that stay open.
const everyPlan = new Set([
  'users:list', 'users:get', 'users:update', 'users:delete',
  'admin_users:list', 'admin_users:get', 'admin_users:delete',
  'sessions:list', 'sessions:get', 'sessions:delete',
  'api_keys:list', 'api_keys:get', 'api_keys:delete',
  'billing:manage',
]);

export const planAllows = (permission: string, teamPortal: boolean) => teamPortal || everyPlan.has(permission);

/**
 * With the whole portal the seats page has the invitations. Without it, open ones are shown with the
 * WhatsApp users, where they can only be withdrawn. An unknown plan (null) shows nothing yet.
 */
export const showsOpenInvitations = (teamPortal: boolean | null, roleLists: boolean) => teamPortal === false && roleLists;

export interface KnownPlan {
  userId: number;
  // null: the plan could not be read.
  teamPortal: boolean | null;
}

/** A late answer for the person who was signed in before must not replace the plan. */
export const planAfterRead = (
  known: KnownPlan | null, readFor: number | undefined, currentUser: number | undefined, teamPortal: boolean,
): KnownPlan | null => (readFor !== undefined && readFor === currentUser ? { userId: readFor, teamPortal } : known);
