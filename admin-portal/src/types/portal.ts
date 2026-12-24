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
  | 'seats'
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
  /** Message id of the menu text. Default: nav.<key>. */
  labelId?: string;
  icon: React.ReactNode;
  permission?: string;
  workspacePrimary?: boolean;
}

export interface PortalNavSection {
  key: string;
  mode: PortalRoleMode | 'both';
  /** Show the items without a group heading. */
  untitled?: boolean;
  children: PortalNavItem[];
}

export interface PortalPermissionModule {
  key: string;
  label: string;
  description: string;
  actions: string[];
}
