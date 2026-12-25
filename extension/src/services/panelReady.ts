import { ACCESS_EVENT, getCover } from './access';
import { hybridDataProvider } from './dataProvider';
import { settingService } from './settingService';
import { timeBasedReplyService } from './timeBasedReplyService';
import whatsappService from './whatsapp';
import type { ExtensionPermissionSet } from '../config/extensionPermissions';
import { GetTodoBadgeCount } from '../utils/functions';
import { debugLogger } from '../utils/debug';

const DEFAULT_BUTTONS = {
  showSmartReplyBtn: true,
  showTranslateBtn: true,
  showScreenshotBtn: true,
  showQuickReplyBtn: true,
  showAIAnalysisBtn: true,
  showSettingsBtn: true,
};
const TRY_AGAIN_MS = 5_000;
const NO_CALL_REPLIES = { missed: { enabled: false }, rejected: { enabled: false } };

// A field that is left out changes nothing in the WhatsApp page, so everything is switched off by its own value.
const OFF = {
  covered: true,
  autoReplyEnabled: false,
  autoReplyMessage: '',
  knowledgeEntries: [],
  timeBasedReplies: [],
  callAutoReplySettings: NO_CALL_REPLIES,
  pendingCount: 0,
  overdueCount: 0,
  btnConfig: Object.fromEntries(Object.keys(DEFAULT_BUTTONS).map((button) => [button, false])),
};

async function readSettings() {
  const [autoReplyEnabled, autoReplyMessage, language, badge, timeBasedReplies, knowledgeEntries, btnConfig, callAutoReplySettings] = await Promise.all([
    settingService.getSetting('autoReplyEnabled', false),
    settingService.getSetting('autoReplyMessage', ''),
    settingService.getSetting('language', 'en'),
    GetTodoBadgeCount(),
    timeBasedReplyService.getActiveTimeBasedReplies(),
    hybridDataProvider.knowledge.list(),
    settingService.getSetting('chatButtonsConfig', DEFAULT_BUTTONS),
    settingService.getSetting('callAutoReplySettings', null),
  ]);
  return {
    covered: false,
    language,
    autoReplyEnabled,
    autoReplyMessage,
    knowledgeEntries,
    pendingCount: badge.pendingCount,
    overdueCount: badge.overdueCount,
    timeBasedReplies,
    btnConfig,
    callAutoReplySettings: callAutoReplySettings ?? NO_CALL_REPLIES,
  };
}

/** Tells the WhatsApp page what it shows and answers by itself. Nothing while the panel is covered. */
export async function sendReady(permissions: () => ExtensionPermissionSet): Promise<void> {
  const settings = getCover() ? OFF : await readSettings();
  // Covered while the settings were read.
  const reason = getCover();
  whatsappService.sendToContent('APP_READY', { ...(reason ? { ...OFF, reason } : settings), permissions: permissions() });
}

/**
 * Tells the WhatsApp page at once when the panel is covered, and everything again when it is not any more.
 * It is told again later if the settings could not be read, else it would stay switched off.
 * `onUncovered` does what the start left out meanwhile. Returns how to stop.
 */
export function watchCover(permissions: () => ExtensionPermissionSet, isStarted: () => boolean, onUncovered: () => unknown): () => void {
  let covered = getCover() !== null;
  // Counts the changes. What was started for an earlier one ends.
  let change = 0;
  let retry: ReturnType<typeof setTimeout> | undefined;
  const inform = async (mine: number) => {
    try {
      await sendReady(permissions);
    } catch (error) {
      debugLogger.warn('The WhatsApp page was not informed:', error);
      if (mine === change) retry = setTimeout(() => void inform(mine), TRY_AGAIN_MS);
      return;
    }
    if (mine !== change || covered) return;
    try {
      await onUncovered();
    } catch (error) {
      debugLogger.warn('What the start left out did not run:', error);
    }
  };
  const onAccess = () => {
    if (covered === (getCover() !== null)) return;
    covered = !covered;
    change += 1;
    clearTimeout(retry);
    // The start sends it by itself.
    if (covered || isStarted()) void inform(change);
  };
  window.addEventListener(ACCESS_EVENT, onAccess);
  return () => {
    change += 1;
    clearTimeout(retry);
    window.removeEventListener(ACCESS_EVENT, onAccess);
  };
}
