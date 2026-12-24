export type ExtensionPermissionSet = {
  roleUnavailable?: boolean;
  pages: Record<string, boolean>;
  operations: Record<string, boolean>;
};

// Fail-closed defaults: the Free plan without its limited bulk sends (mirrors guestEntitlements in
// server/internal/services/billing_service.go)
export const defaultExtensionPages: Record<string, boolean> = {
  dashboard: true,
  contacts: true,
  'bulk-message': false,
  'message-templates': true,
  'message-forwarding': false,
  'media-library': false,
  'call-logs': false,
  'stats-history': false,
  'message-stats': false,
  'knowledge-base': false,
  todolist: false,
  workflow: false,
  'ai-analysis': false,
  credentials: false,
  plugins: false,
  settings: true,
};

export const defaultExtensionOperations: Record<string, boolean> = {
  'contacts:sync': false,
  'contacts:create': true,
  'contacts:update': true,
  'contacts:delete': true,
  'bulk-message:send': false,
  'bulk-message:create': false,
  'message-templates:create': true,
  'message-templates:update': true,
  'message-templates:delete': true,
  'message-forwarding:update': false,
  'media-library:upload': false,
  'media-library:delete': false,
  'call-logs:delete': false,
  'analytics:export': false,
  'knowledge-base:create': false,
  'knowledge-base:update': false,
  'knowledge-base:delete': false,
  'todolist:create': false,
  'todolist:update': false,
  'todolist:delete': false,
  'workflow:create': false,
  'workflow:update': false,
  'workflow:delete': false,
  'ai-analysis:run': false,
  'settings:update': true,
  'credentials:update': false,
  'plugins:create': false,
  'plugins:update': false,
  'plugins:delete': false,
  smartReply: true,
  translate: true,
  screenshot: true,
  quickReply: true,
  contactSettings: true,
  email: false,
  messageFunctions: false,
};

export const normalizeExtensionPermissions = (
  permissions?: Partial<ExtensionPermissionSet> | null
): ExtensionPermissionSet => {
  const pages = { ...defaultExtensionPages, ...permissions?.pages };
  const operations = { ...defaultExtensionOperations, ...permissions?.operations };
  if (permissions?.roleUnavailable) {
    for (const key of Object.keys(pages)) pages[key] = false;
    for (const key of Object.keys(operations)) operations[key] = false;
    return { roleUnavailable: true, pages, operations };
  }
  return { pages, operations };
};
