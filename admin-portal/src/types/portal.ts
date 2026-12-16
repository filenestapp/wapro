import type React from 'react';

export type PortalRoleMode = 'workspace' | 'control';

export type PortalRouteKey =
  | 'dashboard'
  | 'tenant'
  | 'public-config'
  | 'permissions'
  | 'roles'
  | 'sessions'
  | 'api-keys'
  | 'swagger'
  | 'admin'
  | 'user-list'
  | 'whatsapp-roles'
  | 'user-contacts'
  | 'user-knowledge'
  | 'user-messages'
  | 'call-logs'
  | 'user-todos'
  | 'user-campaigns'
  | 'user-timeBasedReplies'
  | 'user-workflows'
  | 'user-customTags'
  | 'settings'
  | 'billing';

export interface PortalNavItem {
  key: PortalRouteKey;
  label: string;
  shortLabel?: string;
  description: string;
  icon: React.ReactNode;
  permission?: string;
  controlOnly?: boolean;
  workspacePrimary?: boolean;
}

export interface PortalNavSection {
  key: string;
  label: string;
  mode: PortalRoleMode | 'both';
  icon: React.ReactNode;
  children: PortalNavItem[];
}

export interface PortalPageMeta {
  key: PortalRouteKey;
  title: string;
  eyebrow: string;
  description: string;
}

export interface PortalPermissionModule {
  key: string;
  label: string;
  description: string;
  actions: string[];
}
