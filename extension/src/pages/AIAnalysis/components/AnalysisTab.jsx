import React, { useMemo } from 'react';
import { Loader2, Play, CheckCircle, Download, X } from 'lucide-react';
import ContactSelector from '../../../components/ContactSelector';
import Switch from '../../../components/ui/Switch';
import MarkdownRenderer from '../../../components/MarkdownRenderer';

const AnalysisTab = ({
  t,
  contacts,
  selectedContactIds,
  onSelectContacts,
  messageCount,
  onMessageCountChange,
  prompts,
  selectedPrompt,
  onPromptChange,
  onRunAnalysis,
  loading,
  useStreaming,
  onToggleStreaming,
  isStreaming,
  streamingContent,
  streamingContainerRef,
  typewriterContent,
  currentAnalysis,
  analysisResults,
  showToast,
  canRun = true,
}) => {
  const selectedContacts = useMemo(
    () => contacts.filter(contact => selectedContactIds.includes(contact.id)),
    [contacts, selectedContactIds]
  );

  const handleRunAnalysisClick = () => {
    if (!canRun) {
      showToast('error', t('error') || 'Error', 'No permission');
      return;
    }
    if (selectedContacts.length === 0) {
      showToast('error', t('error') || 'Error', t('selectContacts') || 'Please select at least one contact');
      return;
    }
    if (!selectedPrompt) {
      showToast('error', t('error') || 'Error', t('selectPrompt') || 'Please select a prompt');
      return;
    }
    onRunAnalysis();
  };

  return (
    <div className="space-y-6">
      <div className="card p-3 mb-6">
        <div className="grid grid-cols-3 gap-3">
          <div className="lg:col-span-2">
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
              {t('selectContacts')}
            </label>
            <ContactSelector
              contacts={contacts}
              value={selectedContactIds}
              onChange={onSelectContacts}
              buttonLabel={t('selectContacts')}
            />
          </div>

          <div>
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
              {t('messageCount')}
            </label>
            <select
              value={messageCount}
              onChange={(e) => onMessageCountChange(Number(e.target.value))}
              className="w-full px-3 py-2 rounded-md bg-white dark:bg-gray-800 border border-gray-300 dark:border-gray-700 text-gray-900 dark:text-gray-100 outline-none focus:ring-2 focus:ring-wa-green"
            >
              <option value={10}>10 {t('messages')}</option>
              <option value={25}>25 {t('messages')}</option>
              <option value={50}>50 {t('messages')}</option>
              <option value={100}>100 {t('messages')}</option>
              <option value={200}>200 {t('messages')}</option>
            </select>
          </div>

          <div>
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
              {t('selectPrompt')}
            </label>
            <select
              value={selectedPrompt}
              onChange={(e) => onPromptChange(e.target.value)}
              className="w-full px-3 py-2 rounded-md bg-white dark:bg-gray-800 border border-gray-300 dark:border-gray-700 text-gray-900 dark:text-gray-100 outline-none focus:ring-2 focus:ring-wa-green"
            >
              <option value="">{t('pleaseSelect')}</option>
              {prompts.filter(prompt => prompt.isActive).map(prompt => (
                <option key={prompt.id} value={prompt.id}>
                  {prompt.name}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3 mt-3">
          <button
            onClick={handleRunAnalysisClick}
            disabled={loading || !canRun}
            className="btn-primary flex items-center justify-center px-4 py-2 text-sm font-medium whitespace-nowrap"
          >
            {loading ? (
              <Loader2 size={16} className="mr-2 animate-spin" />
            ) : (
              <Play size={16} className="mr-2" />
            )}
            {loading ? t('analyzing') : t('runAnalysis')}
          </button>

          <div className="flex items-center space-x-2">
            <span className={`text-xs ${useStreaming ? 'text-wa-green dark:text-wa-green font-medium' : 'text-gray-500 dark:text-gray-400'}`}>
              {t('streaming', 'Streaming')}
            </span>
            <Switch
              checked={useStreaming}
              onChange={onToggleStreaming}
              disabled={loading || isStreaming}
              size="sm"
            />
            <span className={`text-xs ${!useStreaming ? 'text-wa-green dark:text-wa-green font-medium' : 'text-gray-500 dark:text-gray-400'}`}>
              {t('nonStreaming', 'Non-Streaming')}
            </span>
          </div>

          <div className="hidden lg:block">
            <p className="text-xs text-gray-500 dark:text-gray-400 max-w-xs">
              {useStreaming
                ? t('streamingDesc', 'See results appear in real-time (may have connection issues in some environments)')
                : t('nonStreamingDesc', 'Wait for complete analysis (more reliable connection)')}
            </p>
          </div>

          <div className="lg:hidden">
            <p className="text-xs text-gray-500 dark:text-gray-400 text-center max-w-xs">
              {useStreaming ? t('streaming', 'Streaming') : t('nonStreaming', 'Non-Streaming')}
            </p>
          </div>
        </div>

        {selectedContactIds.length > 0 && (
          <div className="mt-3 p-3 bg-gray-50 dark:bg-gray-800 rounded-md">
            <div className="text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
              {t('selectedContacts')} ({selectedContactIds.length})
            </div>
            <div className="flex flex-wrap gap-2">
              {selectedContacts.map(contact => (
                <span key={contact.id} className="inline-flex items-center gap-1 text-xs px-2 py-1 bg-wa-green text-white font-medium rounded-full">
                  {contact.contactInfo?.formattedName || contact.contactInfo?.name || contact.contactInfo?.phone || contact.id.split('@')[0]}
                  <button
                    type="button"
                    onClick={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      onSelectContacts(selectedContactIds.filter(id => id !== contact.id));
                    }}
                    className="hover:bg-white/20 rounded-full p-0.5 transition-colors"
                    title={t('remove') || 'Remove'}
                  >
                    <X size={12} />
                  </button>
                </span>
              ))}
            </div>
          </div>
        )}
      </div>

      {loading && currentAnalysis && (
        <div className="card p-6 mb-6">
          <div className="text-center mb-4">
            <Loader2 size={48} className="mx-auto mb-4 text-wa-green animate-spin" />
            <h3 className="text-lg font-semibold text-gray-900 dark:text-gray-100 mb-2">
              {t('analyzing')}
            </h3>
            <div className="w-full bg-gray-200 dark:bg-gray-700 rounded-full h-2 mb-2">
              <div
                className="bg-wa-green h-2 rounded-full transition-all duration-300"
                style={{ width: `${currentAnalysis.progress || 0}%` }}
              ></div>
            </div>
            <p className="text-sm text-gray-600 dark:text-gray-400">
              {currentAnalysis.status === 'processing' && t('processingContacts')}
              {currentAnalysis.status === 'analyzing' && t('analyzingMessages')}
              {currentAnalysis.status === 'complete' && t('analysisComplete')}
            </p>
          </div>

          {streamingContent && (
            <div
              ref={streamingContainerRef}
              className="mt-6 p-4 bg-gray-50 dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-md max-h-96 overflow-y-auto streaming-scrollbar"
            >
              <div className="flex items-center justify-between mb-3">
                <h4 className="text-sm font-medium text-gray-900 dark:text-gray-100">
                  {t('analysisInProgress') || 'Analysis'} - Typing Preview
                </h4>
                <div className="flex items-center gap-2">
                  <div className="w-2 h-2 bg-wa-green rounded-full animate-pulse"></div>
                  <span className="text-xs text-gray-500 dark:text-gray-400">
                    {isStreaming ? 'Typing...' : 'Complete'}
                  </span>
                </div>
              </div>

              <div className="relative">
                {isStreaming && (
                  <div className="absolute top-2 right-2 z-10 pointer-events-none">
                    <div className="w-3 h-3 border-2 border-wa-green border-t-transparent rounded-full animate-spin"></div>
                  </div>
                )}

                <div className="markdown-content typewriter-wrapper">
                  <div className="relative">
                    <MarkdownRenderer content={typewriterContent} />
                    {isStreaming && typewriterContent.length < streamingContent.length && (
                      <span className="inline-block w-2 h-4 bg-wa-green animate-pulse ml-1 align-text-bottom"></span>
                    )}
                  </div>
                </div>
              </div>

              <div className="mt-3 pt-3 border-t border-gray-200 dark:border-gray-600">
                <div className="flex items-center justify-between text-xs text-gray-500 dark:text-gray-400">
                  <span>Generating analysis...</span>
                  <span>{streamingContent.length} characters</span>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {analysisResults.length > 0 && (
        <div className="card mb-6">
          <div className="p-6">
            <h2 className="text-xl font-semibold text-gray-900 dark:text-gray-100 mb-4 flex items-center gap-2">
              <CheckCircle className="text-wa-green" />
              {t('analysisResults')}
            </h2>
            {analysisResults.map((result, index) => (
              <div key={index} className="border-b border-gray-200 dark:border-gray-700 pb-4 mb-4 last:border-b-0">
                <div className="flex justify-between items-start mb-4">
                  <div>
                    <h3 className="font-medium text-gray-900 dark:text-gray-100">
                      {result.title}
                    </h3>
                    <p className="text-sm text-gray-600 dark:text-gray-400">
                      {result.description}
                    </p>
                  </div>
                  <div className="text-right">
                    <div className="text-sm text-gray-500 dark:text-gray-400">
                      {new Date(result.createdAt).toLocaleString()}
                    </div>
                  </div>
                </div>

                {result.markdownContent && (
                  <div className="mb-4 p-4 bg-gray-50 dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-md">
                    <h4 className="font-medium text-gray-900 dark:text-gray-100 mb-3">{t('analysisResults')}</h4>
                    <MarkdownRenderer content={result.markdownContent} />
                  </div>
                )}

                {result.results?.metrics && (
                  <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-4">
                    <div className="text-center p-3 bg-gray-50 dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-md">
                      <div className="text-2xl font-bold text-gray-900 dark:text-gray-100">{result.results.metrics.totalContacts || 0}</div>
                      <div className="text-sm text-gray-600 dark:text-gray-400">{t('contacts')}</div>
                    </div>
                    <div className="text-center p-3 bg-gray-50 dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-md">
                      <div className="text-2xl font-bold text-gray-900 dark:text-gray-100">{result.results.metrics.totalMessages || 0}</div>
                      <div className="text-sm text-gray-600 dark:text-gray-400">{t('messages')}</div>
                    </div>
                    <div className="text-center p-3 bg-gray-50 dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-md">
                      <div className="text-2xl font-bold text-gray-900 dark:text-gray-100">{result.results.metrics.totalContacts || 0}</div>
                      <div className="text-sm text-gray-600 dark:text-gray-400">{t('analyzed')}</div>
                    </div>
                    <div className="text-center p-3 bg-gray-50 dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-md">
                      <div className="text-2xl font-bold text-gray-900 dark:text-gray-100">{result.results.metrics.totalMessages || 0}</div>
                      <div className="text-sm text-gray-600 dark:text-gray-400">{t('messagesProcessed')}</div>
                    </div>
                  </div>
                )}

                <div className="flex gap-2">
                  <button className="px-4 py-2 rounded-md bg-gray-100 dark:bg-gray-700 text-gray-800 dark:text-gray-100 hover:opacity-90 text-sm flex items-center gap-2">
                    <Download size={16} />
                    {t('export')}
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};

export default AnalysisTab;
