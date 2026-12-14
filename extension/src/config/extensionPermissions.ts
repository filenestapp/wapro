export type ExtensionPermissionSet = {
  pages: Record<string, boolean>;
  operations: Record<string, boolean>;
};

export const defaultExtensionPages: Record<string, boolean> = {
  dashboard: true,
  contacts: true,
  'bulk-message': true,
  'message-templates': true,
  'message-forwarding': true,
  'media-library': true,
  'call-logs': true,
  'stats-history': true,
  'message-stats': true,
  'knowledge-base': true,
  todolist: true,
  workflow: true,
  'ai-analysis': true,
  credentials: true,
  plugins: true,
  settings: true,
};

export const defaultExtensionOperations: Record<string, boolean> = {
  'contacts:sync': true,
  'contacts:create': true,
  'contacts:update': true,
  'contacts:delete': true,
  'bulk-message:send': true,
  'bulk-message:create': true,
  'message-templates:create': true,
  'message-templates:update': true,
  'message-templates:delete': true,
  'message-forwarding:update': true,
  'media-library:upload': true,
  'media-library:delete': true,
  'call-logs:delete': true,
  'analytics:export': true,
  'knowledge-base:create': true,
  'knowledge-base:update': true,
  'knowledge-base:delete': true,
  'todolist:create': true,
  'todolist:update': true,
  'todolist:delete': true,
  'workflow:create': true,
  'workflow:update': true,
  'workflow:delete': true,
  'ai-analysis:run': true,
  'settings:update': true,
  'credentials:update': true,
  'plugins:create': true,
  'plugins:update': true,
  'plugins:delete': true,
  smartReply: true,
  translate: true,
  screenshot: true,
  quickReply: true,
  contactSettings: true,
  email: true,
  messageFunctions: true,
};

export const normalizeExtensionPermissions = (permissions?: Partial<ExtensionPermissionSet> | null): ExtensionPermissionSet => ({
  pages: {
    ...defaultExtensionPages,
    ...(permissions?.pages || {}),
  },
  operations: {
    ...defaultExtensionOperations,
    ...(permissions?.operations || {}),
  },
});
