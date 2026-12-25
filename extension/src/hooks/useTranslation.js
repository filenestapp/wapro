import React, { createContext, useContext, useState, useEffect } from 'react';
import { debugLogger } from '../utils/debug';
import { translations } from '../i18n/translations';
import { browserLanguage, setCurrentLanguage as shareLanguage } from '../i18n/currentLanguage';
import { settingService } from '../services/settingService';
import whatsappService from '../services/whatsapp';
import { getCurrentDatabase } from '../utils/database';

const TranslationContext = createContext();

export const TranslationProvider = ({ children }) => {
  const [currentLanguage, setCurrentLanguage] = useState('en');
  const [loading, setLoading] = useState(true);

  // Services and shared components show the same language, also right after a change.
  const applyLanguage = (languageCode) => {
    shareLanguage(languageCode);
    setCurrentLanguage(languageCode);
  };

  useEffect(() => {
    const loadLanguage = async () => {
      try {
        // Check if database is ready
        getCurrentDatabase();

        // First, try to get the saved language setting
        const savedLanguage = await settingService.getSetting('language');

        if (savedLanguage) {
          // If saved language exists, use it
          applyLanguage(savedLanguage);
        } else {
          // If no saved language, use browser language as default
          const browserLang = browserLanguage();
          applyLanguage(browserLang);
          // Save the browser language as the initial setting
          await settingService.setSetting('language', browserLang);
        }
      } catch (error) {
        // If database not ready, use browser language and don't log error
        if (!error?.message?.includes('not initialized')) {
          debugLogger.error('Failed to load language setting:', error);
        }
        // Fallback to browser language on error
        applyLanguage(browserLanguage());
      } finally {
        setLoading(false);
      }
    };

    loadLanguage();
  }, []);

  const changeLanguage = async (languageCode) => {
    try {
      await settingService.setSetting('language', languageCode);
      applyLanguage(languageCode);
      whatsappService.sendToContent(
        'LANGUAGE_SETTING_RESPONSE',
        {language: languageCode}
      );
      // window.parent.postMessage({
      //   type: 'LANGUAGE_SETTING_RESPONSE',
      //   payload: {language: languageCode}
      // }, '*');
    } catch (error) {
      debugLogger.error('Failed to save language setting:', error);
    }
  };

  const t = (key, variables = {}, defaultValue = key) => {
    const translation = translations[currentLanguage];
    let text;

    if (!translation) {
      // Fallback to English if current language translation doesn't exist
      text = translations.en[key] || defaultValue;
    } else {
      // Try current language first, then fallback to English, then defaultValue
      text = translation[key] || translations.en[key] || defaultValue;
    }

    if (text === defaultValue && !translations.en[key]) {
      debugLogger.warn("missing translation:", key, "for language:", currentLanguage);
    }

    // Replace variables in the format {{variableName}} or {variableName}
    if (typeof text === 'string' && Object.keys(variables).length > 0) {
      return text.replace(/\{\{(\w+)\}\}|\{(\w+)\}/g, (match, doubleVar, singleVar) => {
        const varName = doubleVar || singleVar;
        return variables[varName] !== undefined ? variables[varName] : match;
      });
    }

    return text;
  };

  const value = {
    currentLanguage,
    changeLanguage,
    t,
    loading
  };

  return React.createElement(
    TranslationContext.Provider,
    { value: value },
    children
  );
};

export const useTranslation = () => {
  const context = useContext(TranslationContext);
  if (!context) {
    throw new Error('useTranslation must be used within a TranslationProvider');
  }
  return context;
};