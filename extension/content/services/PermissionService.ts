import { Singleton } from '../utils/Singleton';
import {
  defaultExtensionOperations,
  defaultExtensionPages,
} from '../../src/config/extensionPermissions';

export type PermissionMap = {
  // feature permissions in content UI
  smartReply?: boolean;
  translate?: boolean;
  screenshot?: boolean;
  quickReply?: boolean;
  messageFunctions?: boolean;
  email?: boolean;
  contactSettings?: boolean;
  // panel pages
  pages?: Record<string, boolean>;
  operations?: Record<string, boolean>;
};

/**
 * Centralized permission manager. Source of truth is chrome.storage.local 'userPermissions'.
 * Fail-closed: defaults to the Free plan entitlement baseline when empty or unknown.
 */
export class PermissionService extends Singleton<PermissionService> {
  private permissions: PermissionMap = this.withDefaults({});
  private user: any = null;

  public setUser(user: any) {
    this.user = user;
  }

  public getUser() {
    return this.user;
  }

  public getPermissions(): PermissionMap {
    return this.permissions;
  }

  public has(feature: keyof PermissionMap | string, subKey?: string): boolean {
    if (!feature) return false;
    // page permission (fail-closed on unknown keys)
    if (feature === 'pages') {
      if (!subKey) return false;
      return this.permissions.pages?.[subKey] === true;
    }
    if (feature === 'operations') {
      if (!subKey) return false;
      return this.permissions.operations?.[subKey] === true;
    }
    if (this.permissions.operations && feature in this.permissions.operations) {
      return this.permissions.operations[feature] === true;
    }
    // feature permission (fail-closed on unknown keys)
    const key = feature as keyof PermissionMap;
    return this.permissions[key] === true;
  }

  public hasOperation(operationKey: string): boolean {
    return this.has('operations', operationKey);
  }

  /**
   * Load permissions from chrome.storage.local. Key: 'userPermissions'.
   * If not present, initializes fail-closed Free plan defaults.
   */
  public async load(): Promise<PermissionMap> {
    try {
      const result = await chrome.storage.local.get(['userPermissions']);
      const perms = (result?.userPermissions || {}) as PermissionMap;
      this.permissions = this.withDefaults(perms);
      try {
        localStorage.setItem('wa-plus-permissions', JSON.stringify(this.permissions));
      } catch {}
      return this.permissions;
    } catch {
      this.permissions = this.withDefaults({});
      return this.permissions;
    }
  }

  /**
   * Update and persist permissions
   */
  public async save(perms: PermissionMap): Promise<void> {
    this.permissions = this.withDefaults(perms);
    await chrome.storage.local.set({ userPermissions: this.permissions });
    try {
      localStorage.setItem('wa-plus-permissions', JSON.stringify(this.permissions));
    } catch {}
  }

  public withDefaults(perms: PermissionMap): PermissionMap {
    const safePerms = perms || {};
    const operations: Record<string, boolean> = {
      ...defaultExtensionOperations,
      ...(safePerms.operations || {}),
      ...(safePerms.smartReply !== undefined ? { smartReply: safePerms.smartReply } : {}),
      ...(safePerms.translate !== undefined ? { translate: safePerms.translate } : {}),
      ...(safePerms.screenshot !== undefined ? { screenshot: safePerms.screenshot } : {}),
      ...(safePerms.quickReply !== undefined ? { quickReply: safePerms.quickReply } : {}),
      ...(safePerms.contactSettings !== undefined ? { contactSettings: safePerms.contactSettings } : {}),
      ...(safePerms.email !== undefined ? { email: safePerms.email } : {}),
      ...(safePerms.messageFunctions !== undefined ? { messageFunctions: safePerms.messageFunctions } : {}),
    };

    const pages: Record<string, boolean> = {
      ...defaultExtensionPages,
      ...(safePerms.pages || {}),
    };

    return {
      ...safePerms,
      smartReply: operations.smartReply === true,
      translate: operations.translate === true,
      screenshot: operations.screenshot === true,
      quickReply: operations.quickReply === true,
      contactSettings: operations.contactSettings === true,
      email: operations.email === true,
      messageFunctions: operations.messageFunctions === true,
      pages,
      operations,
    };
  }
}
