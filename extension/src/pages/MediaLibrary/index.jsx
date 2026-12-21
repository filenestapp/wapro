import React, { useState, useEffect, useRef } from 'react';
import { debugLogger } from '../../utils/debug';
import { useTranslation } from '../../hooks/useTranslation';
import { useNotification } from '../../contexts/NotificationContext';
import { mediaAccept, mediaService } from '../../services/mediaService';
import { useExtensionPermissions } from '../../contexts/ExtensionPermissionContext';

// Import custom hooks
import { useMediaLibrary } from './hooks/useMediaLibrary';
import { usePagination } from './hooks/usePagination';
import { useMediaFilters } from './hooks/useMediaFilters';
import { useMediaSelection } from './hooks/useMediaSelection';
import { useBatchOperations } from './hooks/useBatchOperations';
import { useTagManager } from './hooks/useTagManager';

// Import child components
import MediaCard from './components/MediaCard';
import MediaLibraryHeader from './components/MediaLibraryHeader';
import MediaLibraryTabs from './components/MediaLibraryTabs';
import ActionsBar from './components/ActionsBar';
import LoadingSpinner from './components/LoadingSpinner';
import EmptyState from './components/EmptyState';
import Pagination from '../../components/ui/Pagination';
import MediaModal from './components/MediaModal';
import BatchOperationsPanel from './components/BatchOperationsPanel';
import MediaPreviewModal from './components/MediaPreviewModal';
import TagFilter from './components/TagFilter';
import { calculateChecksumFromUrl } from '../../utils/common';

/**
 * Media Library Page
 *
 * Media library management interface with full CRUD operations
 * Following the modular architecture pattern from Contacts page
 *
 * @component
 */
const MediaLibrary = () => {
  const { t } = useTranslation();
  const { showToast, showConfirm } = useNotification();

  // Refs for file input
  const fileInputRef = useRef(null);
  const dropZoneRef = useRef(null);

  // Modal states
  const [showAddModal, setShowAddModal] = useState(false);
  const [editingMedia, setEditingMedia] = useState(null);
  const [showPreviewModal, setShowPreviewModal] = useState(false);
  const [previewMedia, setPreviewMedia] = useState(null);

  // Initialize all custom hooks
  const { hasOperation } = useExtensionPermissions();
  const canUpload = hasOperation('media-library:upload');
  const mediaHook = useMediaLibrary(showToast, t, canUpload);
  const {
    mediaFiles,
    loading,
    searchTerm,
    selectedType,
    sortBy,
    sortOrder,
    // currentPage, // Removed - handled at component level
    // totalPages,   // Removed - handled at component level
    stats,
    selectedFiles,
    fileInputRef: hookFileInputRef,
    dropZoneRef: hookDropZoneRef,
    loadMediaFiles,
    deleteMediaFile,
    updateMediaFile,
    handleFileSelect,
    toggleFileSelection,
    selectAllFiles,
    clearSelection,
    deleteSelectedFiles,
    handleSearch,
    handleTypeFilter,
    handleSort,
    // handlePageChange, // Removed - handled at component level
    refreshData,
    handleDragOver,
    handleDrop,
    handleDragLeave
  } = mediaHook;

  // Initialize tag manager hook
  const tagManagerHook = useTagManager();
  const { tags: availableTags, createTag, addTagToMedia, removeTagFromMedia, loadTags } = tagManagerHook;

  // State for tag filtering
  const [selectedTags, setSelectedTags] = useState([]);

  const filtersHook = useMediaFilters(
    mediaFiles,
    searchTerm,
    selectedType,
    selectedTags,
    sortBy,
    sortOrder,
    t
  );
  const {
    filteredMedia,
    types,
    sortOptions
  } = filtersHook;

  const paginationHook = usePagination(filteredMedia, 12);
  const {
    currentPage: paginatedPage,
    totalPages: paginatedPages,
    startItem,
    endItem,
    paginatedItems,
    goToPage,
    nextPage,
    prevPage,
    resetPage
  } = paginationHook;

  const selectionHook = useMediaSelection();
  const {
    selectedMedia,
    setSelectedMedia,
    selectMedia,
    selectAll,
    clearSelection: clearMediaSelection,
    removeFromSelection
  } = selectionHook;

  const batchOpsHook = useBatchOperations(
    selectedMedia,
    mediaService,
    loadMediaFiles,
    showToast,
    t,
    loadTags
  );
  const {
    showBatchOperations,
    setShowBatchOperations,
    batchProcessing,
    batchSelectedTags,
    setBatchSelectedTags,
    executeBatchDeleteOperation,
    executeBatchTagOperation
  } = batchOpsHook;

  // Initialize data on mount
  useEffect(() => {
    debugLogger.log('[MediaLibrary] Component mounted, loading data...');
    loadMediaFiles();
  }, []); // Only run on mount, not when loadMediaFiles changes

  // Reset pagination when filters change
  useEffect(() => {
    resetPage();
  }, [searchTerm, selectedType, selectedTags, sortBy, sortOrder, resetPage]);

  // Sync file refs
  useEffect(() => {
    if (fileInputRef.current && hookFileInputRef) {
      hookFileInputRef.current = fileInputRef.current;
    }
    if (dropZoneRef.current && hookDropZoneRef) {
      hookDropZoneRef.current = dropZoneRef.current;
    }
  }, [fileInputRef, dropZoneRef, hookFileInputRef, hookDropZoneRef]);

  // Handler functions
  const handleDeleteMedia = async (media) => {
    const confirmed = await showConfirm({
      title: t('confirmDelete'),
      message: t('deleteMediaConfirmMessage'),
      type: 'danger',
      confirmText: t('delete'),
      cancelText: t('cancel')
    });
    if (!confirmed) return;

    try {
      await deleteMediaFile(media.id);
      removeFromSelection([media.id]);
    } catch (error) {
      debugLogger.error('Could not remove media', error);
    }
  };

  const handleDeleteSelectedMedia = async () => {
    if (selectedMedia.size === 0) return;

    const mediaIds = Array.from(selectedMedia);
    const confirmed = await showConfirm({
      title: t('confirmDelete'),
      message: t('deleteMediasConfirmMessage', { count: mediaIds.length }),
      type: 'danger',
      confirmText: t('delete'),
      cancelText: t('cancel')
    });
    if (!confirmed) return;

    try {
      await executeBatchDeleteOperation(mediaIds);
      clearMediaSelection();
      showToast({ title: t('success'), message: t('mediasDeleted'), type: 'success' });
    } catch (error) {
      showToast({ title: t('error'), message: t('failedToDeleteMedias'), type: 'error' });
    }
  };

  const handlePreviewMedia = (media) => {
    setPreviewMedia(media);
    setShowPreviewModal(true);
  };

  const handleSelectAll = () => {
    selectAll(paginatedItems);
  };

  const handleFileInputChange = (event) => {
    const files = event.target.files;
    handleFileSelect(files);
    // Reset input
    event.target.value = '';
  };

  const handleDragOverWrapper = (e) => {
    handleDragOver(e);
  };

  const handleDropWrapper = (e) => {
    handleDrop(e);
  };

  const handleDragLeaveWrapper = (e) => {
    handleDragLeave(e);
  };

  return (
    <div className="min-h-0 flex-1 space-y-4 overflow-y-auto bg-[#FAF9FF] p-6 dark:bg-gray-900">
      {/* Header */}
      <MediaLibraryHeader
        stats={stats}
        onAddMedia={canUpload && !loading ? () => setShowAddModal(true) : undefined}
        onRefresh={refreshData}
      />

      {/* Type Tabs */}
      <MediaLibraryTabs
        types={types}
        selectedType={selectedType}
        onTypeFilter={handleTypeFilter}
      />

      {/* Tag Filter */}
      <TagFilter
        availableTags={availableTags}
        selectedTags={selectedTags}
        onTagToggle={(tag) => {
          setSelectedTags(prev => {
            const tagName = typeof tag === 'string' ? tag : tag.name;
            return prev.includes(tagName)
              ? prev.filter(t => t !== tagName)
              : [...prev, tagName];
          });
        }}
        onClearAll={() => setSelectedTags([])}
        onTagCreate={createTag}
        onTagUpdate={tagManagerHook.updateTag}
        onTagDelete={tagManagerHook.deleteTag}
        onTagsChanged={loadTags}
        showClearButton={true}
      />

      {/* Actions Bar (Search, Filter, Sort, Batch Operations) */}
      <ActionsBar
        searchTerm={searchTerm}
        selectedCount={selectedMedia.size}
        showTypeFilter={false}
        showSortOptions={true}
        types={types}
        sortOptions={sortOptions}
        selectedType={selectedType}
        sortBy={sortBy}
        sortOrder={sortOrder}
        allSelected={selectedMedia.size === paginatedItems.length && paginatedItems.length > 0}
        onSearchChange={handleSearch}
        onTypeFilter={handleTypeFilter}
        onSort={handleSort}
        onSelectAll={handleSelectAll}
        onToggleBatchOps={() => setShowBatchOperations(!showBatchOperations)}
        onFileUpload={canUpload ? () => fileInputRef.current?.click() : undefined}
      />

      {/* Hidden file input */}
      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept={mediaAccept}
        disabled={!canUpload || loading}
        onChange={handleFileInputChange}
        className="hidden"
      />

      {/* Batch Operations Panel */}
      {showBatchOperations && (
        <BatchOperationsPanel
          selectedCount={selectedMedia.size}
          batchProcessing={batchProcessing}
          onClose={() => setShowBatchOperations(false)}
          onDelete={handleDeleteSelectedMedia}
          selectedMediaIds={Array.from(selectedMedia)}
          onTagOperation={executeBatchTagOperation}
          availableTags={availableTags}
        />
      )}

      {/* Media Grid with Drag and Drop */}
      <div
        ref={dropZoneRef}
        className="relative"
        onDragOver={handleDragOverWrapper}
        onDrop={handleDropWrapper}
        onDragLeave={handleDragLeaveWrapper}
      >
        {loading ? (
          <LoadingSpinner />
        ) : paginatedItems.length > 0 ? (
          <>
            {/* Media Cards Grid */}
            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6 gap-4">
              {paginatedItems.map(media => (
                <MediaCard
                  key={media.id}
                  media={media}
                  isSelected={selectedMedia.has(media.id)}
                  onSelect={selectMedia}
                  onEdit={(media) => setEditingMedia(media)}
                  onPreview={handlePreviewMedia}
                  onDelete={handleDeleteMedia}
                  availableTags={availableTags}
                />
              ))}
            </div>

            {/* Pagination */}
            <Pagination
              currentPage={paginatedPage}
              totalPages={paginatedPages}
              startItem={startItem}
              endItem={endItem}
              totalItems={filteredMedia.length}
              onPageChange={goToPage}
              onPrevPage={prevPage}
              onNextPage={nextPage}
              styleConfig={{ layout: 'horizontal', theme: 'green', showItemsInfo: true }}
            />
          </>
        ) : (
          <EmptyState
            searchTerm={searchTerm}
            selectedType={selectedType}
            onAddMedia={canUpload && !loading ? () => setShowAddModal(true) : undefined}
            onFileUpload={canUpload ? () => fileInputRef.current?.click() : undefined}
          />
        )}
      </div>

      {/* Media Add/Edit Modal */}
      {((showAddModal && canUpload) || editingMedia) && (
        <MediaModal
          media={editingMedia}
          isOpen={showAddModal || !!editingMedia}
          mediaService={mediaService}
          showAlert={showToast}
          onUpload={handleFileSelect}
          onClose={() => {
            setShowAddModal(false);
            setEditingMedia(null);
          }}
          onSave={() => {
            if (editingMedia) loadMediaFiles();
            setShowAddModal(false);
            setEditingMedia(null);
          }}
        />
      )}

      {/* Media Preview Modal */}
      <MediaPreviewModal
        isOpen={showPreviewModal}
        media={previewMedia}
        availableTags={availableTags}
        onClose={() => {
          setShowPreviewModal(false);
          setPreviewMedia(null);
        }}
        onEdit={(media) => {
          setEditingMedia(media);
          setShowPreviewModal(false);
        }}
        onDelete={handleDeleteMedia}
      />
    </div>
  );
};

export default MediaLibrary;
