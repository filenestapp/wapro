import { authService } from './authService';
import { db } from '../utils/database';
import { debugLogger } from '../utils/debug';
import { dbUtils } from '../utils/database';
import { appStartupManager, type ManualSyncResult } from './appStartupManager';
import { planAllowsCloudSync } from './billingService';

/**
 * Sync module configuration
 */
export interface SyncModule {
  key: string;
  name: string;
  storageKey: string;
  useDbUtils?: boolean; // Use dbUtils instead of db.settings
  syncInterval?:number;
  /** Where the next pull goes on, in the time of the server. */
  cursorKey?: string;
}

/**
 * Cloud sync configuration
 */
export interface CloudSyncConfig {
  enabled: boolean;
}

const CLOUD_SYNC_CONFIG_KEY = 'cloudSyncEnabled';

/**
 * Sync time info
 */
export interface SyncTimeInfo {
  module: SyncModule;
  lastSyncTime: Date | null;
}

/**
 * All sync modules with their keys
 */
export const SYNC_MODULES: SyncModule[] = [
  {
    key: 'contacts',
    name: 'Contacts',
    storageKey: 'cloudContactsLastSync',
    useDbUtils: true
  },
  {
    key: 'messages',
    name: 'Message Templates',
    storageKey: 'cloudMessagesLastSync'
  },
  {
    key: 'todos',
    name: 'Todos',
    storageKey: 'cloudTodosLastSync'
  },
  {
    key: 'knowledge',
    name: 'Knowledge Base',
    storageKey: 'cloudKnowledgeLastSync'
  },
  {
    key: 'campaigns',
    name: 'Campaigns',
    storageKey: 'campaign_last_sync_time',
    useDbUtils: true
  },
  {
    key: 'customTags',
    name: 'Custom Tags',
    storageKey: 'cloudCustomTagsLastSync'
  },
  {
    key: 'actions',
    name: 'Workflow',
    storageKey: 'cloudActionsLastSync',
    useDbUtils: true
  },
  {
    key: 'media',
    name: 'Media',
    storageKey: 'cloudMediaLastSync',
    cursorKey: 'cloudMediaPullCursor'
  },
  {
    key: 'mediaTags',
    name: 'Media Tags',
    storageKey: 'cloudMediaTagsLastSync'
  },
  {
    key: 'aiAnalysisReports',
    name: 'AI Analysis Reports',
    storageKey: 'cloudAIAnalysisReportsLastSync'
  },
  {
    key: 'aiPrompts',
    name: 'AI Prompts',
    storageKey: 'cloudAIPromptsLastSync'
  },
  {
    key: 'plugins',
    name: 'Plugins',
    storageKey: 'cloudPluginsLastSync',
    useDbUtils: true
  },
  {
    key: 'callLogs',
    name: 'Call Logs',
    storageKey: 'cloudCallLogsLastSync'
  },
  {
    key: 'chatList',
    name: 'Chat Messages',
    storageKey: 'chatListLastSync',
    syncInterval: 60 * 60_000
  }

];

export function getModuleByKey(key: string): SyncModule | undefined {
  return SYNC_MODULES.find(module => module.key === key);
}

/**
 * Get last sync time for a specific module
 */
export async function getModuleLastSyncTime(module: SyncModule): Promise<Date | null> {
  try {
    if (module.useDbUtils) {
      const value = await dbUtils.getSetting(module.storageKey, null) as string | null;
      return value ? new Date(value) : null;
    } else {
      const setting = await db.settings.get(module.storageKey);
      return setting?.value ? new Date(setting.value) : null;
    }
  } catch (error) {
    debugLogger.error(`Failed to get last sync time for ${module.name}:`, error);
    return null;
  }
}

/**
 * Get all sync times
 */
export async function getAllSyncTimes(): Promise<SyncTimeInfo[]> {
  const results = await Promise.all(
    SYNC_MODULES.map(async (module) => ({
      module,
      lastSyncTime: await getModuleLastSyncTime(module)
    }))
  );
  return results;
}

/**
 * Reset last sync time for a specific module
 */
export async function resetModuleSyncTime(module: SyncModule): Promise<void> {
  try {
    if (module.useDbUtils) {
      await dbUtils.setSetting(module.storageKey, null);
    } else {
      await db.settings.delete(module.storageKey);
    }
    if (module.cursorKey) await db.settings.delete(module.cursorKey);
    debugLogger.log(`Reset sync time for ${module.name}`);
  } catch (error) {
    debugLogger.error(`Failed to reset sync time for ${module.name}:`, error);
    throw error;
  }
}

/**
 * Reset all sync times
 */
export async function resetAllSyncTimes(): Promise<void> {
  await Promise.all(
    SYNC_MODULES.map(module => resetModuleSyncTime(module))
  );
  debugLogger.log('Reset all sync times');
}

/**
 * Get sync status summary
 */
export async function getSyncStatusSummary(): Promise<{
  totalModules: number;
  syncedModules: number;
  notSyncedModules: number;
  oldestSync: Date | null;
  newestSync: Date | null;
}> {
  const syncTimes = await getAllSyncTimes();
  const syncedTimes = syncTimes
    .filter(info => info.lastSyncTime !== null)
    .map(info => info.lastSyncTime as Date);

  return {
    totalModules: SYNC_MODULES.length,
    syncedModules: syncedTimes.length,
    notSyncedModules: SYNC_MODULES.length - syncedTimes.length,
    oldestSync: syncedTimes.length > 0
      ? new Date(Math.min(...syncedTimes.map(d => d.getTime())))
      : null,
    newestSync: syncedTimes.length > 0
      ? new Date(Math.max(...syncedTimes.map(d => d.getTime())))
      : null
  };
}

/**
 * Whether the user turned cloud sync on, whatever the plan allows.
 */
export async function isCloudSyncTurnedOn(): Promise<boolean> {
  try {
    const value = await dbUtils.getSetting(CLOUD_SYNC_CONFIG_KEY, null);
    return value === true;
  } catch (error) {
    debugLogger.error('Failed to get cloud sync status:', error);
    return false;
  }
}

/**
 * Whether cloud sync runs: turned on by the user, included in the plan, and the account is connected to the open number.
 */
export async function isCloudSyncEnabled(): Promise<boolean> {
  return (await isCloudSyncTurnedOn()) && planAllowsCloudSync() && authService.isNumberConfirmed();
}

/**
 * Set cloud sync enabled status. Turning it on syncs at once and returns the result.
 */
export async function setCloudSyncEnabled(enabled: boolean): Promise<ManualSyncResult | null> {
  try {
    await dbUtils.setSetting(CLOUD_SYNC_CONFIG_KEY, enabled);
    debugLogger.log(`Cloud sync ${enabled ? 'enabled' : 'disabled'}`);
    return enabled ? await appStartupManager.triggerSyncWithResult() : null;
  } catch (error) {
    debugLogger.error('Failed to set cloud sync status:', error);
    throw error;
  }
}

/**
 * Get cloud sync configuration
 */
export async function getCloudSyncConfig(): Promise<CloudSyncConfig> {
  const enabled = await isCloudSyncEnabled();
  return { enabled };
}
