import React from 'react';
import {
  Globe,
  Languages,
  Eye,
  RefreshCw,
  Trash2,
  Loader
} from 'lucide-react';
import LanguageSelector from '../../../components/ui/LanguageSelector';
import Modal from '../../../components/ui/Modal';

/**
 * Translation Management component for auto-translating knowledge base content
 */
const TranslationManagement = ({
  autoReplyMessage,
  timeBasedReplies,
  knowledgeEntries,
  translatedLanguages,
  showTranslationDialog,
  selectedLanguageForTranslation,
  isTranslating,
  viewingTranslation,
  showTranslationViewDialog,
  retranslatingLanguages,
  setSelectedLanguageForTranslation,
  setShowTranslationDialog,
  setShowTranslationViewDialog,
  setViewingTranslation,
  setRetranslatingLanguages,
  getLanguageName,
  getAvailableLanguagesForTranslation,
  handleTranslateToLanguage,
  handleViewTranslation,
  handleRetranslate,
  handleDeleteTranslation,
  t
}) => {
  return (
    <>
      {/* Translation Management Section */}
      {(autoReplyMessage || timeBasedReplies.length > 0 || knowledgeEntries.length > 0) && (
        <>
          <div className="space-y-4">
            {/* Add Translation Button */}
            <div className="flex items-center justify-between">
              <div className="flex items-center space-x-2">
                <Globe size={20} className="text-wa-green" />
                <span className="font-medium text-gray-900 dark:text-gray-100">
                  {t('translatedLanguages')} ({translatedLanguages.length})
                </span>
              </div>
              <button
                onClick={() => setShowTranslationDialog(true)}
                className="btn-primary flex items-center text-sm"
                disabled={getAvailableLanguagesForTranslation().length === 0}
              >
                <Languages size={14} className="mr-2" />
                {t('addTranslation')}
              </button>
            </div>

            {/* Translated Languages List */}
            <div className="space-y-2">
              {translatedLanguages.length === 0 ? (
                <div className="text-center py-4 text-gray-500 dark:text-gray-400">
                  {t('noTranslationsYet')}
                </div>
              ) : (
                translatedLanguages.map(langCode => (
                  <div
                    key={langCode}
                    className="flex items-center justify-between p-3 border border-gray-200 dark:border-gray-600 rounded-lg hover:bg-gray-50 dark:hover:bg-gray-700 transition-colors"
                  >
                    <div
                      className="flex items-center space-x-3 flex-1 cursor-pointer"
                      onClick={() => handleViewTranslation(langCode)}
                    >
                      <Globe size={16} className="text-gray-400" />
                      <span className="text-gray-900 dark:text-gray-100">
                        {getLanguageName(langCode)}
                      </span>
                      <span className="text-xs text-gray-500">({langCode})</span>
                    </div>
                    <div className="flex items-center space-x-2">
                      <button
                        onClick={() => handleViewTranslation(langCode)}
                        className="text-gray-400 hover:text-wa-green text-sm p-1"
                        title={t('viewTranslation')}
                      >
                        <Eye size={14} />
                      </button>
                      <button
                        onClick={() => handleRetranslate(langCode)}
                        className="text-gray-400 hover:text-blue-500 text-sm p-1"
                        title={t('retranslate')}
                        disabled={retranslatingLanguages.has(langCode)}
                      >
                        <RefreshCw size={14} className={retranslatingLanguages.has(langCode) ? 'animate-spin' : ''} />
                      </button>
                      <button
                        onClick={() => handleDeleteTranslation(langCode)}
                        className="text-gray-400 hover:text-red-500 text-sm p-1"
                        title={t('deleteTranslation')}
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>

          {/* Translation Dialog */}
          <Modal
            isOpen={showTranslationDialog}
            onClose={() => {
              setShowTranslationDialog(false);
              setSelectedLanguageForTranslation('');
            }}
            title={t('addTranslation')}
            size="sm"
          >
            <div className="space-y-4">
              <div>
                <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
                  {t('selectLanguage')}
                </label>
                <LanguageSelector
                  value={selectedLanguageForTranslation}
                  onChange={setSelectedLanguageForTranslation}
                  placeholder={t('selectLanguagePlaceholder')}
                  disabled={isTranslating}
                  languages={getAvailableLanguagesForTranslation()}
                />
              </div>

              <div className="text-sm text-gray-600 dark:text-gray-400">
                {t('translationWillInclude')}
              </div>
            </div>

            <div className="flex space-x-2 mt-6">
              <button
                onClick={handleTranslateToLanguage}
                disabled={isTranslating || !selectedLanguageForTranslation}
                className="btn-primary flex items-center flex-1"
              >
                {isTranslating ? (
                  <>
                    <Loader size={14} className="mr-2 animate-spin" />
                    {t('translating')}...
                  </>
                ) : (
                  <>
                    <Languages size={14} className="mr-2" />
                    {t('translate')}
                  </>
                )}
              </button>
              <button
                onClick={() => {
                  setShowTranslationDialog(false);
                  setSelectedLanguageForTranslation('');
                }}
                disabled={isTranslating}
                className="btn-secondary flex items-center"
              >
                {t('cancel')}
              </button>
            </div>
          </Modal>

          {/* Translation View Dialog */}
          <Modal
            isOpen={showTranslationViewDialog && viewingTranslation !== null}
            onClose={() => {
              setShowTranslationViewDialog(false);
              setViewingTranslation(null);
            }}
            title={`${t('translationData')}: ${getLanguageName(viewingTranslation?.languageCode || '')}`}
            size="lg"
          >
            <div className="space-y-6">
              {/* Auto-Reply Message */}
              {viewingTranslation?.data.autoReplyMessage && (
                <div>
                  <h4 className="font-medium text-gray-900 dark:text-gray-100 mb-2">
                    {t('autoReplyMessage')}
                  </h4>
                  <div className="p-3 bg-gray-50 dark:bg-gray-700 rounded-lg">
                    <p className="text-gray-700 dark:text-gray-300 text-sm whitespace-pre-wrap">
                      {viewingTranslation.data.autoReplyMessage}
                    </p>
                  </div>
                </div>
              )}

              {/* Time-Based Replies */}
              {viewingTranslation?.data.timeBasedReplies && viewingTranslation.data.timeBasedReplies.length > 0 && (
                <div>
                  <h4 className="font-medium text-gray-900 dark:text-gray-100 mb-2">
                    {t('timeBasedRepliesCount').replace('{0}', viewingTranslation.data.timeBasedReplies.length)}
                  </h4>
                  <div className="space-y-2">
                    {viewingTranslation.data.timeBasedReplies.map((rule, index) => (
                      <div key={index} className="p-3 border border-gray-200 dark:border-gray-600 rounded-lg">
                        <div className="font-medium text-gray-900 dark:text-gray-100 mb-1">
                          {rule.name}
                        </div>
                        <p className="text-gray-600 dark:text-gray-300 text-sm whitespace-pre-wrap">
                          {rule.message}
                        </p>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Knowledge Entries */}
              {viewingTranslation?.data.knowledgeEntries && viewingTranslation.data.knowledgeEntries.length > 0 && (
                <div>
                  <h4 className="font-medium text-gray-900 dark:text-gray-100 mb-2">
                    {t('knowledgeEntriesCount').replace('{0}', viewingTranslation.data.knowledgeEntries.length)}
                  </h4>
                  <div className="space-y-2">
                    {viewingTranslation.data.knowledgeEntries.map((entry, index) => (
                      <div key={index} className="p-3 border border-gray-200 dark:border-gray-600 rounded-lg">
                        <div className="font-medium text-gray-900 dark:text-gray-100 mb-1">
                          {entry.title}
                        </div>
                        <p className="text-gray-600 dark:text-gray-300 text-sm whitespace-pre-wrap">
                          {entry.answer}
                        </p>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>

            <div className="flex justify-end space-x-2">
              <button
                onClick={() => viewingTranslation && handleRetranslate(viewingTranslation.languageCode)}
                disabled={!viewingTranslation || retranslatingLanguages.has(viewingTranslation.languageCode)}
                className="btn-secondary flex items-center"
              >
                {viewingTranslation && retranslatingLanguages.has(viewingTranslation.languageCode) ? (
                  <>
                    <Loader size={14} className="mr-2 animate-spin" />
                    {t('retranslating')}...
                  </>
                ) : (
                  <>
                    <RefreshCw size={14} className="mr-2" />
                    {t('retranslate')}
                  </>
                )}
              </button>
              <button
                onClick={() => {
                  setShowTranslationViewDialog(false);
                  setViewingTranslation(null);
                }}
                className="btn-primary"
              >
                {t('close')}
              </button>
            </div>
          </Modal>
        </>
      )}
    </>
  );
};

export default TranslationManagement;