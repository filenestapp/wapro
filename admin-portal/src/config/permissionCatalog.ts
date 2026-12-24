import type { PortalPermissionModule } from '../types/portal';

export const permissionModules: PortalPermissionModule[] = [
  { key: 'analytics', label: 'Dashboard', description: 'View tenant or platform dashboard metrics.', actions: ['dashboard', 'system_health', 'top_tenants', 'recent_activity'] },
  { key: 'actions', label: 'Workspace Actions', description: 'Manage workspace action records and activity.', actions: ['list', 'get', 'create', 'update', 'delete'] },
  { key: 'contacts', label: 'Contacts', description: 'Manage workspace contacts.', actions: ['list', 'get', 'list_by_whatsapp_user_phone', 'create', 'update', 'delete'] },
  { key: 'call_logs', label: 'Call Logs', description: 'Inspect and remove workspace call log records.', actions: ['list', 'list_by_participants', 'get', 'delete'] },
  { key: 'chat_messages', label: 'Chat Messages', description: 'Inspect and remove WhatsApp chat messages.', actions: ['list', 'get', 'list_chats', 'get_chat', 'get_contact_messages', 'get_by_phone', 'delete'] },
  { key: 'messages', label: 'Message Templates', description: 'Inspect and remove tenant message templates.', actions: ['list', 'get', 'delete'] },
  { key: 'logs', label: 'Logs', description: 'Inspect platform and tenant audit logs.', actions: ['list', 'get'] },
  { key: 'media', label: 'Media', description: 'Inspect and remove tenant media assets.', actions: ['list', 'get', 'delete'] },
  { key: 'media_tags', label: 'Media Tags', description: 'Manage tags attached to media assets.', actions: ['list', 'get', 'create', 'update', 'delete'] },
  { key: 'todos', label: 'Todos', description: 'Manage task and todo data.', actions: ['list', 'get', 'create', 'update', 'delete'] },
  { key: 'campaigns', label: 'Campaigns', description: 'Manage outreach campaigns.', actions: ['list', 'get', 'create', 'update', 'delete'] },
  { key: 'knowledge', label: 'Knowledge', description: 'Manage tenant knowledge entries.', actions: ['list', 'get', 'create', 'update', 'delete'] },
  { key: 'time_based_replies', label: 'Automation', description: 'Manage time-based reply rules.', actions: ['list', 'get', 'create', 'update', 'delete'] },
  { key: 'custom_tags', label: 'Tags', description: 'Manage tenant custom tags.', actions: ['list', 'get', 'create', 'update', 'delete'] },
  { key: 'tenants', label: 'Tenants', description: 'Manage tenant workspaces.', actions: ['list', 'get', 'create', 'update', 'delete'] },
  { key: 'tenant_public_configs', label: 'Public Config', description: 'Manage tenant public configuration.', actions: ['get', 'update'] },
  { key: 'billing', label: 'Billing', description: 'Buy a plan and open the billing portal.', actions: ['manage'] },
  { key: 'admin_users', label: 'Admin Users', description: 'Manage admin portal users.', actions: ['list', 'get', 'create', 'update', 'delete'] },
  { key: 'users', label: 'WhatsApp Users', description: 'Manage WhatsApp users.', actions: ['list', 'get', 'create', 'update', 'delete'] },
  { key: 'whatsapp_roles', label: 'WhatsApp Roles', description: 'Manage WhatsApp user role definitions.', actions: ['list', 'get', 'create', 'update', 'delete'] },
  { key: 'roles', label: 'Roles', description: 'Manage RBAC roles.', actions: ['list', 'get', 'create', 'update', 'delete'] },
  { key: 'permissions', label: 'Permissions', description: 'Manage RBAC permissions.', actions: ['list', 'get', 'create', 'update', 'delete'] },
  { key: 'sessions', label: 'Sessions', description: 'Inspect active admin sessions.', actions: ['list', 'get', 'delete'] },
  { key: 'api_keys', label: 'API Keys', description: 'Manage integration API keys.', actions: ['list', 'get', 'create', 'update', 'delete'] },
  { key: 'swagger', label: 'API Explorer', description: 'Use OpenAPI documentation and test endpoints.', actions: ['get'] },
  { key: 'settings', label: 'System Settings', description: 'Manage system configuration.', actions: ['list', 'get', 'create', 'update', 'delete'] },
];

export const getPermissionModuleLabel = (resource: string) =>
  permissionModules.find((module) => module.key === resource)?.label || resource;
