import type { ModuleSyncResult } from '../appStartupManager';
import { resetModuleSyncTime, type SyncModule } from '../syncTimeManager';
import { contactSyncManager } from './contactSyncManager';
import { messageSyncManager } from './messageSyncManager';
import { todoSyncManager } from './todoSyncManager';
import { knowledgeSyncManager } from './knowledgeSyncManager';
import { campaignSyncManager } from './campaignSyncManager';
import { customTagSyncManager } from './customTagSyncManager';
import { actionSyncManager } from './actionSyncManager';
import { mediaSyncManager } from './mediaSyncManager';
import { aiAnalysisReportSyncManager } from './aiAnalysisReportSyncManager';
import { aiPromptSyncManager } from './aiPromptSyncManager';
import { pluginSyncManager } from './pluginSyncManager';
import { chatListSyncManager } from './chatListSyncManager';
import { callLogSyncManager } from './callLogSyncManager';

type ModuleFullSyncHandler = () => Promise<ModuleSyncResult>;

const moduleFullSyncHandlers: Record<string, ModuleFullSyncHandler> = {
  contacts: () => contactSyncManager.syncAll(),
  messages: () => messageSyncManager.syncAll(),
  todos: () => todoSyncManager.syncAll(),
  knowledge: () => knowledgeSyncManager.syncAll(),
  campaigns: () => campaignSyncManager.syncAll(),
  customTags: () => customTagSyncManager.syncAll(),
  actions: () => actionSyncManager.syncAll(),
  media: () => mediaSyncManager.syncAll(),
  mediaTags: () => mediaSyncManager.syncAll(),
  aiAnalysisReports: () => aiAnalysisReportSyncManager.syncAll(),
  aiPrompts: () => aiPromptSyncManager.syncAll(),
  plugins: () => pluginSyncManager.syncAll(),
  // Chat list syncAll is incremental by design. Full sync must use the legacy full fetch path.
  chatList: () => chatListSyncManager.performSync(),
  callLogs: () => callLogSyncManager.syncAll(),
};

export function canRunModuleFullSync(module: SyncModule): boolean {
  return typeof moduleFullSyncHandlers[module.key] === 'function';
}

export async function runModuleFullSync(module: SyncModule): Promise<void> {
  const handler = moduleFullSyncHandlers[module.key];
  if (!handler) {
    throw new Error(`Unsupported sync module: ${module.key}`);
  }

  await resetModuleSyncTime(module);
  const result = await handler();
  if (result?.status !== 'succeeded') {
    throw new Error(`Module full sync failed: ${module.key}`);
  }
}
