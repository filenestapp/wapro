import React from 'react';
import {
  ApartmentOutlined,
  ApiOutlined,
  BookOutlined,
  CheckCircleOutlined,
  ClockCircleOutlined,
  CloudSyncOutlined,
  ContactsOutlined,
  CreditCardOutlined,
  DashboardOutlined,
  DatabaseOutlined,
  DeploymentUnitOutlined,
  IdcardOutlined,
  KeyOutlined,
  MessageOutlined,
  PhoneOutlined,
  SafetyCertificateOutlined,
  SecurityScanOutlined,
  SendOutlined,
  SettingOutlined,
  TagOutlined,
  TeamOutlined,
  UserOutlined,
} from '@ant-design/icons';
import type { PortalNavSection, PortalPageMeta, PortalRouteKey } from '../types/portal';

export const routeAliases: Record<string, PortalRouteKey> = {
  contacts: 'user-contacts',
  knowledge: 'user-knowledge',
  messages: 'user-messages',
  callLogs: 'call-logs',
  todos: 'user-todos',
  campaigns: 'user-campaigns',
  workflows: 'user-workflows',
  timeBasedReplies: 'user-timeBasedReplies',
  customTags: 'user-customTags',
};

export const adminNavigation: PortalNavSection[] = [
  {
    key: 'today',
    label: 'Today',
    mode: 'workspace',
    icon: <DashboardOutlined />,
    children: [
      { key: 'dashboard', label: 'Today', shortLabel: 'Today', description: 'Business pulse and next actions.', icon: <DashboardOutlined />, permission: 'analytics:dashboard', workspacePrimary: true },
    ],
  },
  {
    key: 'command',
    label: 'Command Center',
    mode: 'control',
    icon: <DashboardOutlined />,
    children: [
      { key: 'dashboard', label: 'Command Center', description: 'Cross-tenant platform overview.', icon: <DashboardOutlined />, permission: 'analytics:dashboard' },
      { key: 'tenant', label: 'Tenants', description: 'Manage tenant workspaces.', icon: <ApartmentOutlined />, permission: 'tenants:list' },
      { key: 'public-config', label: 'Public Config', description: 'Manage public tenant configuration.', icon: <CloudSyncOutlined />, permission: 'tenant_public_configs:get' },
    ],
  },
  {
    key: 'whatsapp-data',
    label: 'WhatsApp Data',
    mode: 'both',
    icon: <DatabaseOutlined />,
    children: [
      { key: 'user-contacts', label: 'Contacts', shortLabel: 'Contacts', description: 'Search and manage tenant WhatsApp contacts.', icon: <ContactsOutlined />, permission: 'contacts:list', workspacePrimary: true },
      { key: 'user-messages', label: 'Message Templates', shortLabel: 'Templates', description: 'Manage tenant WhatsApp message templates.', icon: <MessageOutlined />, permission: 'messages:list', workspacePrimary: true },
      { key: 'call-logs', label: 'Call Logs', shortLabel: 'Call Logs', description: 'Inspect and manage synchronized workspace call logs.', icon: <PhoneOutlined />, permission: 'call_logs:list' },
      { key: 'user-todos', label: 'Todos', shortLabel: 'Todos', description: 'Track open and completed work items.', icon: <CheckCircleOutlined />, permission: 'todos:list', workspacePrimary: true },
      { key: 'user-campaigns', label: 'Campaigns', shortLabel: 'Campaigns', description: 'Manage tenant outreach campaigns.', icon: <SendOutlined />, permission: 'campaigns:list', workspacePrimary: true },
      { key: 'user-knowledge', label: 'Knowledge', shortLabel: 'Knowledge', description: 'Maintain tenant knowledge entries used by automation and support.', icon: <BookOutlined />, permission: 'knowledge:list' },
      { key: 'user-timeBasedReplies', label: 'Automation', shortLabel: 'Automation', description: 'Manage time-based reply rules.', icon: <ClockCircleOutlined />, permission: 'time_based_replies:list' },
      { key: 'user-workflows', label: 'Workflows', shortLabel: 'Workflows', description: 'Manage WhatsApp user workflow actions.', icon: <DeploymentUnitOutlined />, permission: 'cloud_actions:list' },
      { key: 'user-customTags', label: 'Tags', shortLabel: 'Tags', description: 'Organize contacts and workflows with tenant tags.', icon: <TagOutlined />, permission: 'custom_tags:list' },
    ],
  },
  {
    key: 'team',
    label: 'Team',
    mode: 'workspace',
    icon: <TeamOutlined />,
    children: [
      { key: 'admin', label: 'Team Admins', description: 'Manage admin portal users.', icon: <TeamOutlined />, permission: 'admin_users:list' },
      { key: 'user-list', label: 'WhatsApp Users', description: 'Manage WhatsApp users.', icon: <UserOutlined />, permission: 'users:list' },
      { key: 'whatsapp-roles', label: 'WhatsApp Roles', description: 'Configure extension access by WhatsApp user role.', icon: <SafetyCertificateOutlined />, permission: 'whatsapp_roles:list' },
      { key: 'roles', label: 'Roles', description: 'Manage tenant roles.', icon: <IdcardOutlined />, permission: 'roles:list' },
      { key: 'permissions', label: 'Permissions', description: 'Inspect permissions.', icon: <KeyOutlined />, permission: 'permissions:list' },
    ],
  },
  {
    key: 'plan-billing',
    label: 'Billing',
    mode: 'both',
    icon: <CreditCardOutlined />,
    children: [
      { key: 'billing', label: 'Billing', shortLabel: 'Billing', description: 'Plan, usage, and invoices for this workspace.', icon: <CreditCardOutlined /> },
    ],
  },
  {
    key: 'access',
    label: 'People & Access',
    mode: 'both',
    icon: <SecurityScanOutlined />,
    children: [
      { key: 'admin', label: 'Admin Users', description: 'Manage portal users.', icon: <TeamOutlined />, permission: 'admin_users:list' },
      { key: 'user-list', label: 'WhatsApp Users', description: 'Manage WhatsApp users.', icon: <UserOutlined />, permission: 'users:list' },
      { key: 'whatsapp-roles', label: 'WhatsApp Roles', description: 'Configure extension access by WhatsApp user role.', icon: <SafetyCertificateOutlined />, permission: 'whatsapp_roles:list' },
      { key: 'roles', label: 'Roles', description: 'Manage RBAC roles.', icon: <IdcardOutlined />, permission: 'roles:list' },
      { key: 'permissions', label: 'Permissions', description: 'Manage RBAC permissions.', icon: <KeyOutlined />, permission: 'permissions:list' },
      { key: 'sessions', label: 'Sessions', description: 'Inspect admin sessions.', icon: <ClockCircleOutlined />, permission: 'sessions:list' },
    ],
  },
  {
    key: 'developer',
    label: 'Developer Access',
    mode: 'both',
    icon: <ApiOutlined />,
    children: [
      { key: 'api-keys', label: 'API Keys', description: 'Manage integration keys.', icon: <ApiOutlined />, permission: 'api_keys:list' },
    ],
  },
  {
    key: 'system',
    label: 'System',
    mode: 'both',
    icon: <SettingOutlined />,
    children: [
      { key: 'settings', label: 'Settings', description: 'Inspect settings synced from the WAPro extension.', icon: <SettingOutlined />, permission: 'settings:list' },
    ],
  },
];

const buildPageMeta = (): Record<PortalRouteKey, PortalPageMeta> => {
  const entries = new Map<PortalRouteKey, PortalPageMeta>();
  for (const section of adminNavigation) {
    for (const item of section.children) {
      if (!entries.has(item.key)) {
        entries.set(item.key, {
          key: item.key,
          title: item.label,
          eyebrow: section.label,
          description: item.description,
        });
      }
    }
  }
  if (!entries.has('swagger')) {
    entries.set('swagger', {
      key: 'swagger',
      title: 'API Explorer',
      eyebrow: 'Developer Access',
      description: 'Inspect OpenAPI endpoints and schemas.',
    });
  }
  return Object.fromEntries(entries) as Record<PortalRouteKey, PortalPageMeta>;
};

export const pageMeta: Record<PortalRouteKey, PortalPageMeta> = buildPageMeta();

const portalRouteKeySet = new Set<PortalRouteKey>(
  adminNavigation.flatMap((section) => section.children.map((item) => item.key)),
);

export const isPortalRouteKey = (value: string): value is PortalRouteKey =>
  portalRouteKeySet.has(value as PortalRouteKey);

export const getScopeIcon = () => <SafetyCertificateOutlined />;
