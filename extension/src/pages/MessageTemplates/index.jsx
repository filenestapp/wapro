import React, { useRef, useState } from 'react';
import { useTranslation } from '../../hooks/useTranslation';
import { useNotification } from '../../contexts/NotificationContext';
import Prompt from '../../components/ui/Prompt';
import TransferFormatModal from '../../components/ui/TransferFormatModal';

import { useMessageTemplatesPage } from './hooks/useMessageTemplatesPage';
import TemplateHeader from './components/TemplateHeader';
import TemplateFilters from './components/TemplateFilters';
import TemplateGrid from './components/TemplateGrid';
import TemplateEditorModal from './components/TemplateEditorModal';
import TemplatePreviewModal from './components/TemplatePreviewModal';
import { useExtensionPermissions } from '../../contexts/ExtensionPermissionContext';

const MessageTemplatesPage = ({ onPageChange }) => {
  const { t } = useTranslation();
  const { showToast, showConfirm } = useNotification();
  const { hasOperation } = useExtensionPermissions();
  const canCreateTemplate = hasOperation('message-templates:create');
  const canUpdateTemplate = hasOperation('message-templates:update');
  const canDeleteTemplate = hasOperation('message-templates:delete');
  const fileInputRef = useRef(null);
  const [transferDialog, setTransferDialog] = useState({ isOpen: false, mode: 'export' });
  const [selectedImportFormat, setSelectedImportFormat] = useState('json');

  const {
    loading,
    categories,
    getCategoryColor,
    getCategoryLabel,
    placeholders,
    templates,
    filters,
    modals,
    currentTemplate,
    form,
    media,
    actions
  } = useMessageTemplatesPage({ t, showToast, showConfirm, onPageChange });

  const { filteredTemplates, allTemplates, workflows } = templates;
  const {
    searchTerm,
    setSearchTerm,
    selectedCategory,
    setSelectedCategory
  } = filters;
  const {
    isCreateModalOpen,
    isEditModalOpen,
    isPreviewModalOpen,
    closeModal,
    promptState,
    hidePrompt
  } = modals;

  const {
    formData,
    setFormData,
    isRandomTextMode,
    setIsRandomTextMode,
    randomTexts,
    addRandomText,
    removeRandomText,
    updateRandomText,
    handlePlaceholderClick,
    handleGenerateVariations,
    isGeneratingVariations,
    startTimeMode,
    setStartTimeMode,
    endTimeMode,
    setEndTimeMode,
    startTimeRelative,
    setStartTimeRelative,
    endTimeRelative,
    setEndTimeRelative,
    updateListSection,
    addListSection,
    removeListSection,
    updateListRow,
    addListRow,
    removeListRow,
    setRandomTexts
  } = form;

  const {
    handleCreateTemplate,
    handleEditTemplate,
    handleDuplicateTemplate,
    handlePreviewTemplate,
    handleDeleteTemplate,
    handleBulkMessage,
    handleExportTemplates,
    handleImportTemplates,
    handleSaveTemplate
  } = actions;

  // Show only categories that hold templates (plus "All" and the one picked), with counts.
  const categoryChips = categories
    .map((category) => ({
      ...category,
      count: category.value === 'all'
        ? allTemplates.length
        : allTemplates.filter((template) => template.category === category.value).length
    }))
    .filter((category) => category.value === 'all' || category.count > 0 || category.value === selectedCategory);

  const openTransferDialog = (mode) => {
    setTransferDialog({ isOpen: true, mode });
  };

  const closeTransferDialog = () => {
    setTransferDialog({ isOpen: false, mode: 'export' });
  };

  const handleTransferFormatSelect = async (format) => {
    if (transferDialog.mode === 'export') {
      closeTransferDialog();
      handleExportTemplates(format);
      return;
    }

    setSelectedImportFormat(format);
    closeTransferDialog();
    fileInputRef.current?.click();
  };

  const handleImportFileChange = async (event) => {
    if (!canCreateTemplate && !canUpdateTemplate) {
      event.target.value = '';
      showToast('No permission', 'error');
      return;
    }
    const file = event.target.files?.[0];
    if (!file) return;
    await handleImportTemplates(file, selectedImportFormat);
    event.target.value = '';
  };

  return (
    <div className="theme-grape flex min-h-0 flex-1 flex-col bg-[#FAF9FF] dark:bg-gray-900">
      <div className="flex flex-col gap-4 px-6 pb-4 pt-6">
      <TemplateHeader
        title={t('tabTemplates')}
        count={allTemplates.length}
        ctaLabel={t('createTemplate')}
        menuLabel={t('lbImportExport')}
        exportLabel={t('lbExport', { count: allTemplates.length })}
        importLabel={t('lbImport')}
        onCreate={handleCreateTemplate}
        onExport={() => openTransferDialog('export')}
        onImport={() => openTransferDialog('import')}
        disableExport={allTemplates.length === 0}
        canCreate={canCreateTemplate}
        canImport={canCreateTemplate || canUpdateTemplate}
      />

      <input
        ref={fileInputRef}
        type="file"
        accept={selectedImportFormat === 'csv' ? '.csv,text/csv' : '.json,application/json'}
        className="hidden"
        onChange={handleImportFileChange}
      />

      <TemplateFilters
        categories={categoryChips}
        searchTerm={searchTerm}
        onSearchChange={setSearchTerm}
        selectedCategory={selectedCategory}
        onCategoryChange={setSelectedCategory}
        t={t}
      />

      </div>

      <div className="min-h-0 flex-1 overflow-y-auto border-t border-gray-100 dark:border-gray-800">
      <TemplateGrid
        templates={filteredTemplates}
        workflows={workflows}
        getCategoryLabel={getCategoryLabel}
        t={t}
        onPreview={handlePreviewTemplate}
        onEdit={handleEditTemplate}
        onCreate={handleCreateTemplate}
        onDuplicate={handleDuplicateTemplate}
        onBulkMessage={handleBulkMessage}
        onDelete={handleDeleteTemplate}
        isLoading={loading}
        canCreate={canCreateTemplate}
        canUpdate={canUpdateTemplate}
        canDelete={canDeleteTemplate}
      />
      </div>

      <TemplateEditorModal
        t={t}
        isOpen={isCreateModalOpen || isEditModalOpen}
        isEditMode={isEditModalOpen}
        onClose={closeModal}
        onSave={handleSaveTemplate}
        formData={formData}
        setFormData={setFormData}
        categories={categories}
        workflows={workflows}
        placeholders={placeholders}
        isRandomTextMode={isRandomTextMode}
        setIsRandomTextMode={setIsRandomTextMode}
        randomTexts={randomTexts}
        addRandomText={addRandomText}
        removeRandomText={removeRandomText}
        updateRandomText={updateRandomText}
        handlePlaceholderClick={handlePlaceholderClick}
        handleGenerateVariations={handleGenerateVariations}
        isGeneratingVariations={isGeneratingVariations}
        startTimeMode={startTimeMode}
        setStartTimeMode={setStartTimeMode}
        endTimeMode={endTimeMode}
        setEndTimeMode={setEndTimeMode}
        startTimeRelative={startTimeRelative}
        setStartTimeRelative={setStartTimeRelative}
        endTimeRelative={endTimeRelative}
        setEndTimeRelative={setEndTimeRelative}
        updateListSection={updateListSection}
        addListSection={addListSection}
        removeListSection={removeListSection}
        updateListRow={updateListRow}
        addListRow={addListRow}
        removeListRow={removeListRow}
        // Media props
        fileInputRef={media.fileInputRef}
        showImagePreview={media.showImagePreview}
        previewImageUrl={media.previewImageUrl}
        previewingMedia={media.previewingMedia}
        closeImagePreview={media.closeImagePreview}
        handleMediaUpload={media.handleMediaUpload}
        addMediaFromLibrary={media.addMediaFromLibrary}
        removeMedia={media.removeMedia}
        updateMediaCaption={media.updateMediaCaption}
        toggleCaptionVariationMode={media.toggleCaptionVariationMode}
        updateCaptionVariation={media.updateCaptionVariation}
        addCaptionVariation={media.addCaptionVariation}
        removeCaptionVariation={media.removeCaptionVariation}
        handleGenerateCaptionVariations={media.handleGenerateCaptionVariations}
        openImagePreview={media.openImagePreview}
      />

      <TemplatePreviewModal
        t={t}
        isOpen={isPreviewModalOpen}
        template={currentTemplate}
        categories={categories}
        workflows={workflows}
        getCategoryColor={getCategoryColor}
        onClose={closeModal}
        onEdit={canUpdateTemplate ? handleEditTemplate : undefined}
      />

      <Prompt
        isOpen={promptState.isOpen}
        onClose={hidePrompt}
        onConfirm={promptState.onConfirm}
        onCancel={promptState.onCancel}
        title={promptState.title}
        message={promptState.message}
        type={promptState.type}
        confirmText={promptState.confirmText}
        cancelText={promptState.cancelText}
        placeholder={promptState.placeholder}
        defaultValue={promptState.defaultValue}
        inputType={promptState.inputType}
        required={promptState.required}
        maxLength={promptState.maxLength}
        validation={promptState.validation}
        variant={promptState.variant}
      />

      <TransferFormatModal
        isOpen={transferDialog.isOpen}
        mode={transferDialog.mode}
        title={transferDialog.mode === 'export' ? (t('export') || 'Export') : (t('import') || 'Import')}
        description={transferDialog.mode === 'export'
          ? 'Choose the format to export message templates.'
          : 'Choose the format of the file you want to import.'}
        onClose={closeTransferDialog}
        onSelect={handleTransferFormatSelect}
      />
    </div>
  );
};

export default MessageTemplatesPage;
