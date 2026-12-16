import { useCallback, useEffect, useState } from 'react';
import { debugLogger } from '../../../utils/debug';
import { settingService } from '../../../services/settingService';
import whatsappService from '../../../services/whatsapp';
import { loadVersionInfo } from '../../../utils/common';

export const CHAT_BUTTONS = [
  'showSmartReplyBtn',
  'showTranslateBtn',
  'showQuickReplyBtn',
  'showScreenshotBtn',
  'showAIAnalysisBtn',
];

const DEFAULT_CHAT_BUTTONS = Object.fromEntries(CHAT_BUTTONS.map((key) => [key, true]));
const EMPTY_BUSINESS = { role: '', workContent: '', additionalInfo: '' };

/** Loads and saves the settings shown on the General page. */
export const useSettings = () => {
  const [chatButtons, setChatButtons] = useState(DEFAULT_CHAT_BUTTONS);
  const [business, setBusiness] = useState(EMPTY_BUSINESS);
  const [versionInfo, setVersionInfo] = useState(null);
  const [isBusinessAccount, setIsBusinessAccount] = useState(false);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      try {
        const [buttons, botInfo] = await Promise.all([
          settingService.getSetting('chatButtonsConfig', DEFAULT_CHAT_BUTTONS),
          settingService.get('aiAssistantBotInfo'),
        ]);
        if (cancelled) return;
        setChatButtons({ ...DEFAULT_CHAT_BUTTONS, ...(buttons || {}) });
        setBusiness({ ...EMPTY_BUSINESS, ...(botInfo || {}) });
      } catch (error) {
        debugLogger.error('Settings: failed to load', error);
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    load();
    loadVersionInfo().then((info) => !cancelled && info && setVersionInfo(info));
    whatsappService.getCurrentUser()
      .then((user) => !cancelled && setIsBusinessAccount(Boolean(user?.isBusiness)))
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  const setChatButton = useCallback(async (key, on) => {
    const next = { ...chatButtons, [key]: on };
    setChatButtons(next);
    await settingService.setSetting('chatButtonsConfig', next);
    whatsappService.sendToContent('CHAT_BUTTONS_CONFIG_UPDATED', { btnConfig: next });
  }, [chatButtons]);

  const saveBusiness = useCallback(async (info) => {
    await settingService.set('aiAssistantBotInfo', info);
    setBusiness(info);
  }, []);

  return { loading, chatButtons, setChatButton, business, saveBusiness, versionInfo, isBusinessAccount };
};

export default useSettings;
