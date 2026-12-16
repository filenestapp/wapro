import React from 'react';
import { Brain } from 'lucide-react';
import { useTranslation } from '../../hooks/useTranslation';
import Toast from '../../components/ui/Toast';
import Prompt from '../../components/ui/Prompt';
import UnifiedTabs from '../../components/ui/UnifiedTabs';
import AnalysisTab from './components/AnalysisTab';
import PromptsTab from './components/PromptsTab';
import HistoryTab from './components/HistoryTab';
import HistoryDetailModal from './components/HistoryDetailModal';
import PromptModal from './components/PromptModal';
import useAIAnalysis from './hooks/useAIAnalysis';
import { useExtensionPermissions } from '../../contexts/ExtensionPermissionContext';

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

      <div className="theme-grape flex-1 overflow-y-auto bg-[#FAF9FF] p-6 dark:bg-gray-900">
        <div className="mb-6">
          <h1 className="text-2xl font-bold text-gray-900 dark:text-gray-100 mb-2 flex items-center gap-2">
            <Brain size={24} />
            {t('aiAnalysis')}
          </h1>
          <p className="text-gray-600 dark:text-gray-400">
            {t('aiAnalysisDescription')}
          </p>
        </div>

        <UnifiedTabs
          tabs={[
            { key: 'analysis', label: t('analysis') },
            { key: 'prompts', label: t('prompts') },
            { key: 'history', label: t('history') }
          ]}
          activeTab={activeTab}
          onTabChange={setActiveTab}
          style="underline"
          className="mb-6"
        />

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
