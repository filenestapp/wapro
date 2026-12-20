export interface ExtensionPermissionItem {
  key: string;
  label: string;
  description: string;
  module: string;
}

export interface ExtensionPermissionModule {
  key: string;
  label: string;
  pages: ExtensionPermissionItem[];
  operations: ExtensionPermissionItem[];
}

export const extensionPermissionModules: ExtensionPermissionModule[] = [
  {
    key: 'core',
    label: 'Core Functions',
    pages: [
      { key: 'dashboard', label: 'Dashboard', description: 'View workspace summary and quick entry points.', module: 'core' },
      { key: 'contacts', label: 'Contacts', description: 'Open contact management in the extension.', module: 'core' },
      { key: 'bulk-message', label: 'Bulk Message', description: 'Open bulk messaging workflows.', module: 'core' },
    ],
    operations: [
      { key: 'contacts:sync', label: 'Sync Contacts', description: 'Sync WhatsApp contacts to local or cloud storage.', module: 'core' },
      { key: 'contacts:create', label: 'Create Contact', description: 'Create contact records.', module: 'core' },
      { key: 'contacts:update', label: 'Update Contact', description: 'Update contact records and settings.', module: 'core' },
      { key: 'contacts:delete', label: 'Delete Contact', description: 'Delete contact records.', module: 'core' },
      { key: 'bulk-message:send', label: 'Send Bulk Messages', description: 'Start or resume bulk send tasks.', module: 'core' },
      { key: 'bulk-message:create', label: 'Create Campaign', description: 'Create bulk message campaigns.', module: 'core' },
    ],
  },
  {
    key: 'messages',
    label: 'Message Management',
    pages: [
      { key: 'message-templates', label: 'Message Templates', description: 'Open template management.', module: 'messages' },
      { key: 'media-library', label: 'Media Library', description: 'Open media asset library.', module: 'messages' },
      { key: 'call-logs', label: 'Call Logs', description: 'Open call logs.', module: 'messages' },
    ],
    operations: [
      { key: 'message-templates:create', label: 'Create Template', description: 'Create message templates.', module: 'messages' },
      { key: 'message-templates:update', label: 'Update Template', description: 'Update message templates.', module: 'messages' },
      { key: 'message-templates:delete', label: 'Delete Template', description: 'Delete message templates.', module: 'messages' },
      { key: 'media-library:upload', label: 'Upload Media', description: 'Upload media assets.', module: 'messages' },
      { key: 'media-library:delete', label: 'Delete Media', description: 'Delete media assets.', module: 'messages' },
      { key: 'call-logs:delete', label: 'Delete Call Logs', description: 'Delete call log records.', module: 'messages' },
    ],
  },
  {
    key: 'analytics',
    label: 'Data Analytics',
    pages: [
      { key: 'stats-history', label: 'Stats History', description: 'Open historical statistics.', module: 'analytics' },
      { key: 'message-stats', label: 'Message Stats', description: 'Open message analytics.', module: 'analytics' },
    ],
    operations: [
      { key: 'analytics:export', label: 'Export Analytics', description: 'Export analytics data.', module: 'analytics' },
    ],
  },
  {
    key: 'smart',
    label: 'Smart Tools',
    pages: [
      { key: 'knowledge-base', label: 'Knowledge Base', description: 'Open knowledge base.', module: 'smart' },
      { key: 'todolist', label: 'Todo List', description: 'Open todo list.', module: 'smart' },
      { key: 'workflow', label: 'Workflows', description: 'Open workflow automation.', module: 'smart' },
      { key: 'message-forwarding', label: 'Auto-forward', description: 'Open Auto-forward rules.', module: 'smart' },
      { key: 'ai-analysis', label: 'AI Analysis', description: 'Open AI analysis tools.', module: 'smart' },
    ],
    operations: [
      { key: 'knowledge-base:create', label: 'Create Knowledge', description: 'Create knowledge entries.', module: 'smart' },
      { key: 'knowledge-base:update', label: 'Update Knowledge', description: 'Update knowledge entries.', module: 'smart' },
      { key: 'knowledge-base:delete', label: 'Delete Knowledge', description: 'Delete knowledge entries.', module: 'smart' },
      { key: 'todolist:create', label: 'Create Todo', description: 'Create todo records.', module: 'smart' },
      { key: 'todolist:update', label: 'Update Todo', description: 'Update todo records.', module: 'smart' },
      { key: 'todolist:delete', label: 'Delete Todo', description: 'Delete todo records.', module: 'smart' },
      { key: 'workflow:create', label: 'Create Workflow', description: 'Create workflows.', module: 'smart' },
      { key: 'workflow:update', label: 'Update Workflow', description: 'Update workflows.', module: 'smart' },
      { key: 'workflow:delete', label: 'Delete Workflow', description: 'Delete workflows.', module: 'smart' },
      { key: 'message-forwarding:update', label: 'Manage Auto-forward', description: 'Create, edit, enable or delete Auto-forward rules.', module: 'smart' },
      { key: 'ai-analysis:run', label: 'Run AI Analysis', description: 'Run AI analysis on conversations.', module: 'smart' },
    ],
  },
  {
    key: 'system',
    label: 'System Settings',
    pages: [
      { key: 'credentials', label: 'Credentials', description: 'Open credential settings.', module: 'system' },
      { key: 'plugins', label: 'Plugins', description: 'Open plugin management.', module: 'system' },
      { key: 'settings', label: 'Settings', description: 'Open extension settings.', module: 'system' },
    ],
    operations: [
      { key: 'settings:update', label: 'Update Settings', description: 'Change extension settings.', module: 'system' },
      { key: 'credentials:update', label: 'Update Credentials', description: 'Change credentials.', module: 'system' },
      { key: 'plugins:create', label: 'Create Plugin', description: 'Create plugins.', module: 'system' },
      { key: 'plugins:update', label: 'Update Plugin', description: 'Update plugins.', module: 'system' },
      { key: 'plugins:delete', label: 'Delete Plugin', description: 'Delete plugins.', module: 'system' },
    ],
  },
  {
    key: 'chat',
    label: 'WhatsApp Chat Overlay',
    pages: [],
    operations: [
      { key: 'smartReply', label: 'Smart Reply', description: 'Use smart reply in WhatsApp chat.', module: 'chat' },
      { key: 'translate', label: 'Translate', description: 'Translate chat messages.', module: 'chat' },
      { key: 'screenshot', label: 'Screenshot', description: 'Capture chat screenshots.', module: 'chat' },
      { key: 'quickReply', label: 'Quick Reply', description: 'Use quick reply tools.', module: 'chat' },
      { key: 'contactSettings', label: 'Contact Settings', description: 'Open per-contact settings from chat.', module: 'chat' },
      { key: 'email', label: 'Email Message', description: 'Send or draft email from chat message actions.', module: 'chat' },
      { key: 'messageFunctions', label: 'Message Functions', description: 'Run configured message functions.', module: 'chat' },
    ],
  },
];

export const defaultExtensionPages = Object.fromEntries(
  extensionPermissionModules.flatMap(module => module.pages.map(page => [page.key, true])),
) as Record<string, boolean>;

export const defaultExtensionOperations = Object.fromEntries(
  extensionPermissionModules.flatMap(module => module.operations.map(operation => [operation.key, true])),
) as Record<string, boolean>;

// Catalog keys that a saved role grants only by an explicit true. Auto-forward joined the role
// catalog after roles had been saved without it (#131), so a saved role that lacks these keys is
// shown and saved as denied, matching the server. With no saved map, every key keeps its default.
export const optInExtensionPageKeys = ['message-forwarding'];
export const optInExtensionOperationKeys = ['message-forwarding:update'];

export function resolveRolePermissionMap(
  stored: Record<string, boolean> | null | undefined,
  defaults: Record<string, boolean>,
  optInKeys: string[],
): Record<string, boolean> {
  const resolved = { ...defaults };
  if (stored) {
    optInKeys.forEach(key => {
      resolved[key] = false;
    });
  }
  return { ...resolved, ...(stored || {}) };
}
