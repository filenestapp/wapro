import { Singleton } from '../utils/Singleton';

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
  pages?: Record<string, boolean>; // e.g., { 'dashboard': true, 'contacts': false }
  operations?: Record<string, boolean>;
};

/**
 * Centralized permission manager. Source of truth is chrome.storage.local 'userPermissions'.
 * If empty, defaults to allow all features.
 */
export class PermissionService extends Singleton<PermissionService> {
  private permissions: PermissionMap = {};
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
    if (!feature) return true;
    // page permission
    if (feature === 'pages') {
      if (!subKey) return true;
      return this.permissions.pages?.[subKey] ?? true;
    }
    if (feature === 'operations') {
      if (!subKey) return true;
      return this.permissions.operations?.[subKey] ?? true;
    }
    if (this.permissions.operations && feature in this.permissions.operations) {
      return this.permissions.operations[feature] ?? true;
    }
    // feature permission
    const key = feature as keyof PermissionMap;
    const val = this.permissions[key];
    return val === undefined ? true : !!val;
  }

  public hasOperation(operationKey: string): boolean {
    return this.has('operations', operationKey);
  }

  /**
   * Load permissions from chrome.storage.local. Key: 'userPermissions'.
   * If not present, initializes default all-true.
   */
  public async load(): Promise<PermissionMap> {
    try {
      const result = await chrome.storage.local.get(['userPermissions']);
      const perms = (result?.userPermissions || {}) as PermissionMap;
      this.permissions = this.withDefaults(perms);
      // Also persist to localStorage for panel fallback reads
      try {
        localStorage.setItem('wa-plus-permissions', JSON.stringify(this.permissions));
      } catch {}
      return this.permissions;
    } catch (e) {
      // Fallback to defaults on error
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

  private withDefaults(perms: PermissionMap): PermissionMap {
    const defaultPages = {
      'dashboard': true,
      'contacts': true,
      'bulk-message': true,
      'message-templates': true,
      'media-library': true,
      'call-logs': true,
      'stats-history': true,
      'message-stats': true,
      'knowledge-base': true,
      'todolist': true,
      'workflow': true,
      'ai-analysis': true,
      'credentials': true,
      'plugins': true,
      'settings': true,
    } as Record<string, boolean>;

    const defaultOperations = {
      'contacts:sync': true,
      'contacts:create': true,
      'contacts:update': true,
      'contacts:delete': true,
      'bulk-message:send': true,
      'bulk-message:create': true,
      'message-templates:create': true,
      'message-templates:update': true,
      'message-templates:delete': true,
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
    } as Record<string, boolean>;

    const operations = {
      ...defaultOperations,
      ...(perms.operations || {}),
      ...(perms.smartReply !== undefined ? { smartReply: perms.smartReply } : {}),
      ...(perms.translate !== undefined ? { translate: perms.translate } : {}),
      ...(perms.screenshot !== undefined ? { screenshot: perms.screenshot } : {}),
      ...(perms.quickReply !== undefined ? { quickReply: perms.quickReply } : {}),
      ...(perms.contactSettings !== undefined ? { contactSettings: perms.contactSettings } : {}),
      ...(perms.email !== undefined ? { email: perms.email } : {}),
      ...(perms.messageFunctions !== undefined ? { messageFunctions: perms.messageFunctions } : {}),
    };

    return {
      smartReply: operations.smartReply,
      translate: operations.translate,
      screenshot: operations.screenshot,
      quickReply: operations.quickReply,
      contactSettings: operations.contactSettings,
      email: operations.email,
      messageFunctions: operations.messageFunctions,
      pages: { ...defaultPages, ...(perms.pages || {}) },
      operations,
      ...perms,
    };
  }
}
