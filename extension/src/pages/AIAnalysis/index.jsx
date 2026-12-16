import React from 'react';
import { useTranslation } from '../../hooks/useTranslation';
import Toast from '../../components/ui/Toast';
import Prompt from '../../components/ui/Prompt';
import AnalysisTab from './components/AnalysisTab';
import PromptsTab from './components/PromptsTab';
import HistoryTab from './components/HistoryTab';
import HistoryDetailModal from './components/HistoryDetailModal';
import PromptModal from './components/PromptModal';
import useAIAnalysis from './hooks/useAIAnalysis';
import { useExtensionPermissions } from '../../contexts/ExtensionPermissionContext';

const TABS = ['analysis', 'prompts', 'history'];

const AIAnalysis = () => {
  const { t } = useTranslation();
  const { hasOperation } = useExtensionPermissions();
  const canRunAnalysis = hasOperation('ai-analysis:run');
  const {
    activeTab,
    setActiveTab,
    contacts,
    selectedContactIds,
    setSelectedContactIds,
    messageCount,
    setMessageCount,
    selectedPrompt,
    setSelectedPrompt,
    prompts,
    analysisResults,
    analysisHistory,
    loading,
    currentAnalysis,
    streamingContent,
    isStreaming,
    useStreaming,
    setUseStreaming,
    streamingContainerRef,
    toast,
    closeToast,
    showToast,
    typewriterContent,
    handleRunAnalysis,
    editingPrompt,
    promptForm,
    handlePromptFieldChange,
    handlePromptModalClose,
    handleSavePrompt,
    handleCreatePrompt,
    handleEditPrompt,
    handleDeletePrompt,
    deletePromptState,
    handleCancelDeletePrompt,
    handleConfirmDeletePrompt,
    deleteHistoryState,
    handleDeleteHistory,
    handleCancelDeleteHistory,
    handleConfirmDeleteHistory,
    viewHistoryItem,
    historyDetailModal,
    closeHistoryDetailModal,
  } = useAIAnalysis(t);

  return (
    <>
      <Toast
        isOpen={toast.isOpen}
        onClose={closeToast}
        type={toast.type}
        title={toast.title}
        message={toast.message}
        duration={5000}
        position="top-right"
      />

      <Prompt
        isOpen={deletePromptState.isOpen}
        onClose={handleCancelDeletePrompt}
        onConfirm={handleConfirmDeletePrompt}
        onCancel={handleCancelDeletePrompt}
        title={t('confirmDelete') || 'Confirm Delete'}
        message={deletePromptState.promptName
          ? (t('confirmDeletePrompt', { name: deletePromptState.promptName }) || `Are you sure you want to delete "${deletePromptState.promptName}"?`)
          : (t('confirmDelete') || 'Are you sure you want to delete this item?')}
        type="confirm"
        variant="danger"
        confirmText={t('delete') || 'Delete'}
        cancelText={t('cancel') || 'Cancel'}
      />

      <Prompt
        isOpen={deleteHistoryState.isOpen}
        onClose={handleCancelDeleteHistory}
        onConfirm={handleConfirmDeleteHistory}
        onCancel={handleCancelDeleteHistory}
        title={t('confirmDelete') || 'Confirm Delete'}
        message={deleteHistoryState.historyTitle
          ? (t('confirmDeleteHistory', { title: deleteHistoryState.historyTitle }) || `Are you sure you want to delete "${deleteHistoryState.historyTitle}"?`)
          : (t('confirmDelete') || 'Are you sure you want to delete this item?')}
        type="confirm"
        variant="danger"
        confirmText={t('delete') || 'Delete'}
        cancelText={t('cancel') || 'Cancel'}
      />

      {editingPrompt !== null && (
        <PromptModal
          t={t}
          isOpen={true}
          editingPrompt={editingPrompt}
          promptForm={promptForm}
          onFieldChange={handlePromptFieldChange}
          onCancel={handlePromptModalClose}
          onSubmit={handleSavePrompt}
        />
      )}

      <div className="flex-1 overflow-y-auto bg-[#FAF9FF] p-6 dark:bg-gray-900">
        <header className="mb-6 flex flex-wrap items-center gap-3">
          <div className="mr-auto min-w-0">
            <h1 className="text-xl font-semibold text-[#16132B] dark:text-gray-50">{t('anTitle')}</h1>
            <p className="mt-0.5 text-sm text-gray-500 dark:text-gray-400">{t('anSubtitle')}</p>
          </div>
          <div role="radiogroup" aria-label={t('anView')} className="flex gap-1 rounded-xl bg-gray-100 p-1 dark:bg-gray-800">
            {TABS.map((tab) => (
              <button
                key={tab}
                type="button"
                role="radio"
                aria-checked={activeTab === tab}
                onClick={() => setActiveTab(tab)}
                className={`h-8 whitespace-nowrap rounded-lg px-3 text-sm ${
                  activeTab === tab
                    ? 'bg-white font-medium text-[#16132B] shadow-sm dark:bg-gray-700 dark:text-gray-50'
                    : 'text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-200'
                }`}
              >
                {t(`anTab_${tab}`)}
              </button>
            ))}
          </div>
        </header>

        <div>
          {activeTab === 'analysis' && (
            <AnalysisTab
              t={t}
              contacts={contacts}
              selectedContactIds={selectedContactIds}
              onSelectContacts={setSelectedContactIds}
              messageCount={messageCount}
              onMessageCountChange={setMessageCount}
              prompts={prompts}
              selectedPrompt={selectedPrompt}
              onPromptChange={setSelectedPrompt}
              onRunAnalysis={handleRunAnalysis}
              loading={loading}
              useStreaming={useStreaming}
              onToggleStreaming={setUseStreaming}
              isStreaming={isStreaming}
              streamingContent={streamingContent}
              streamingContainerRef={streamingContainerRef}
              typewriterContent={typewriterContent}
              currentAnalysis={currentAnalysis}
              analysisResults={analysisResults}
              showToast={showToast}
              canRun={canRunAnalysis}
            />
          )}

          {activeTab === 'prompts' && (
            <PromptsTab
              t={t}
              prompts={prompts}
              onCreatePrompt={handleCreatePrompt}
              onEditPrompt={handleEditPrompt}
              onDeletePrompt={handleDeletePrompt}
            />
          )}

          {activeTab === 'history' && (
            <HistoryTab
              t={t}
              analysisHistory={analysisHistory}
              onViewHistory={viewHistoryItem}
              onDeleteHistory={handleDeleteHistory}
            />
          )}
        </div>
      </div>

      <HistoryDetailModal
        t={t}
        isOpen={historyDetailModal.isOpen}
        onClose={closeHistoryDetailModal}
        historyItem={historyDetailModal.item}
      />
    </>
  );
};

export default AIAnalysis;
