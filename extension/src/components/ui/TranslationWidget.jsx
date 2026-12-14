import React, { useState } from 'react';
import { debugLogger } from '../../utils/debug';
import { Languages, Loader2 } from 'lucide-react';
import { aiService } from '../../services/aiService';
import { useTranslation } from '../../hooks/useTranslation';
import { useNotification } from '../../contexts/NotificationContext';
import { LANGUAGES } from '../../config/languageConfig';
import LanguageSelector from './LanguageSelector';

/**
 * Translation Widget Component
 * Provides translation functionality with language selection
 */
const TranslationWidget = ({
  sourceText,
  onTranslationComplete,
  className = "",
  disabled = false
}) => {
  const { t } = useTranslation();
  const { showToast } = useNotification();
  const [selectedLanguage, setSelectedLanguage] = useState('en');
  const [isTranslating, setIsTranslating] = useState(false);

  const handleTranslate = async () => {
    if (!sourceText || !sourceText.trim()) {
      showToast({
        title: t('warning'),
        message: t('pleaseEnterTextToTranslate'),
        type: 'warning',
        duration: 3000
      });
      return;
    }

    setIsTranslating(true);
    try {
      const result = await aiService.translateText(sourceText, selectedLanguage);

      if (onTranslationComplete) {
        onTranslationComplete(result.translatedText);
      }

      showToast({
        title: t('success'),
        message: t('textTranslatedTo', {
          language: LANGUAGES.find(lang => lang.code === selectedLanguage)?.nativeName
        }),
        type: 'success',
        duration: 3000
      });
    } catch (error) {
      debugLogger.error('Translation failed:', error);
      showToast({
        title: t('error'),
        message: error.message || t('translationFailed'),
        type: 'error',
        duration: 5000
      });
    } finally {
      setIsTranslating(false);
    }
  };

  return (
    <div className={`flex items-center space-x-3 ${className}`}>
      <div className="min-w-[190px]">
        <LanguageSelector
          value={selectedLanguage}
          onChange={setSelectedLanguage}
          disabled={disabled || isTranslating}
          placeholder={t('selectLanguage')}
          showIcon={false}
        />
      </div>

      <button
        onClick={handleTranslate}
        disabled={disabled || isTranslating || !sourceText?.trim()}
        className="btn-secondary text-sm flex items-center p-1 disabled:opacity-50 disabled:cursor-not-allowed"
      >
        {isTranslating ? (
          <>
            <Loader2 size={14} className="mr-1 animate-spin" />
            {t('translating')}
          </>
        ) : (
          <>
            {/* <Languages size={14} className="mr-1" /> */}
            {t('translate')}
          </>
        )}
      </button>
    </div>
  );
};

export default TranslationWidget;