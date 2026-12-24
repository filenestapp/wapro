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
  DeploymentUnitOutlined,
  IdcardOutlined,
  KeyOutlined,
  LoginOutlined,
  MessageOutlined,
  PhoneOutlined,
  SafetyCertificateOutlined,
  SendOutlined,
  SettingOutlined,
  TagOutlined,
  TeamOutlined,
  UsergroupAddOutlined,
  UserOutlined,
} from '@ant-design/icons';
import type { PortalNavSection, PortalRouteKey } from '../types/portal';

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

// Menu texts are the messages nav.<item key> and nav.section.<section key>. A section without a
// heading (untitled) shows its items at the top level.
export const adminNavigation: PortalNavSection[] = [
  {
    key: 'today',
    mode: 'workspace',
    untitled: true,
    children: [
      { key: 'dashboard', labelId: 'nav.today', icon: <DashboardOutlined />, permission: 'analytics:dashboard', workspacePrimary: true },
    ],
  },
  {
    key: 'command',
    mode: 'control',
    untitled: true,
    children: [
      { key: 'dashboard', icon: <DashboardOutlined />, permission: 'analytics:dashboard' },
      { key: 'tenant', icon: <ApartmentOutlined />, permission: 'tenants:list' },
      { key: 'public-config', icon: <CloudSyncOutlined />, permission: 'tenant_public_configs:get' },
    ],
  },
  {
    key: 'whatsapp-data',
    mode: 'both',
    children: [
      { key: 'user-contacts', icon: <ContactsOutlined />, permission: 'contacts:list', workspacePrimary: true },
      { key: 'user-messages', icon: <MessageOutlined />, permission: 'messages:list', workspacePrimary: true },
      { key: 'user-campaigns', icon: <SendOutlined />, permission: 'campaigns:list', workspacePrimary: true },
      { key: 'user-todos', icon: <CheckCircleOutlined />, permission: 'todos:list', workspacePrimary: true },
      { key: 'call-logs', icon: <PhoneOutlined />, permission: 'call_logs:list' },
      { key: 'user-knowledge', icon: <BookOutlined />, permission: 'knowledge:list' },
      { key: 'user-timeBasedReplies', icon: <ClockCircleOutlined />, permission: 'time_based_replies:list' },
      { key: 'user-workflows', icon: <DeploymentUnitOutlined />, permission: 'cloud_actions:list' },
      { key: 'user-customTags', icon: <TagOutlined />, permission: 'custom_tags:list' },
    ],
  },
  {
    key: 'access',
    mode: 'both',
    children: [
      { key: 'seats', icon: <UsergroupAddOutlined />, permission: 'seats:list' },
      { key: 'admin', icon: <TeamOutlined />, permission: 'admin_users:list' },
      { key: 'user-list', icon: <UserOutlined />, permission: 'users:list' },
      { key: 'whatsapp-roles', icon: <SafetyCertificateOutlined />, permission: 'whatsapp_roles:list' },
      { key: 'roles', icon: <IdcardOutlined />, permission: 'roles:list' },
      { key: 'permissions', icon: <KeyOutlined />, permission: 'permissions:list' },
      { key: 'sessions', icon: <LoginOutlined />, permission: 'sessions:list' },
    ],
  },
  {
    key: 'system',
    mode: 'both',
    children: [
      { key: 'billing', icon: <CreditCardOutlined /> },
      { key: 'public-config', icon: <CloudSyncOutlined />, permission: 'tenant_public_configs:get' },
      { key: 'api-keys', icon: <ApiOutlined />, permission: 'api_keys:list' },
      { key: 'settings', icon: <SettingOutlined />, permission: 'settings:list' },
    ],
  },
];

const portalRouteKeySet = new Set<PortalRouteKey>(
  adminNavigation.flatMap((section) => section.children.map((item) => item.key)),
);

export const isPortalRouteKey = (value: string): value is PortalRouteKey =>
  portalRouteKeySet.has(value as PortalRouteKey);
