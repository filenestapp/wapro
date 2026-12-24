import { useState, useCallback, useEffect, useRef } from 'react';
import { MAX_FILE_BYTES } from '../../../config/uploadLimits';
import { debugLogger } from '../../../utils/debug';
import { uploadRefusalText } from '../../../utils/uploadErrors';
import { mediaService, mediaSession, uploadAndStoreMedia, processFilesForUpload } from '../../../services/mediaService';

/**
 * Media Library Hook
 * Manages media library state and operations
 */
export const useMediaLibrary = (showAlert, t, canUpload) => {
  const uploading = useRef(false);
  const allowed = useRef(canUpload);
  allowed.current = canUpload;
  const [mediaFiles, setMediaFiles] = useState([]);
  const [loading, setLoading] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedType, setSelectedType] = useState('all');
  const [sortBy, setSortBy] = useState('createdAt');
  const [sortOrder, setSortOrder] = useState('desc');
  // Remove pagination from this hook - handle pagination at component level
  // const [currentPage, setCurrentPage] = useState(1);
  // const [totalPages, setTotalPages] = useState(0);
  // const [pageSize] = useState(20);
  const [stats, setStats] = useState(null);
  const [selectedFiles, setSelectedFiles] = useState(new Set());

  // Refs for file input
  const fileInputRef = useRef(null);
  const dropZoneRef = useRef(null);

  // Load statistics
  const loadStats = useCallback(async () => {
    try {
      const mediaStats = await mediaService.getStats();
      setStats(mediaStats);
      debugLogger.log('[useMediaLibrary] Stats loaded:', mediaStats);
    } catch (error) {
      debugLogger.error('Failed to load media stats:', error);
    }
  }, []);

  // Load media files
  const loadMediaFiles = useCallback(async () => {
    setLoading(true);
    try {
      debugLogger.log('[useMediaLibrary] Loading media files...');
      // Load all files without filters - let UI handle filtering
      const files = await mediaService.list({});
      setMediaFiles(files);
      debugLogger.log('[useMediaLibrary] Loaded', files.length, 'media files');

      // Also load stats after files are loaded
      loadStats();
    } catch (error) {
      debugLogger.error('Failed to load media files:', error);
      showAlert({
        title: t('error'),
        message: t('failedToLoadMedia'),
        type: 'error'
      });
    } finally {
      setLoading(false);
    }
  }, [showAlert, t, loadStats]);

  // Both file pickers and drag-and-drop use the same sequential pipeline.
  // Return only failed indices so a retry never resubmits the successful files.
  const handleFileSelect = useCallback(async (selection, metadata = []) => {
    const files = Array.from(selection || []);
    if (!files.length || uploading.current || !allowed.current) return null;
    const session = mediaSession();
    uploading.current = true;
    setLoading(true);
    const failures = [];
    const refusals = new Set();
    const results = [];
    try {
      for (const [index, file] of files.entries()) {
        if (!allowed.current || session !== mediaSession()) return null;
        try {
          if (!file.size) throw new Error('Empty file');
          if (file.size > MAX_FILE_BYTES) throw Object.assign(new Error('File too large'), { code: 'FILE_TOO_LARGE' });
          const processed = await processFilesForUpload([file]);
          if (processed.length !== 1) throw new Error('Unsupported media file');
          if (!allowed.current || session !== mediaSession()) return null;
          const [result] = await uploadAndStoreMedia(processed, metadata[index]);
          if (!result?.file) throw new Error('Missing stored media');
          results.push(result);
        } catch (error) {
          failures.push(index);
          refusals.add(error?.code);
        }
      }
      if (session !== mediaSession()) return null;
      if (results.length) {
        setMediaFiles(previous => {
          const unique = new Map(previous.map(file => [file.id, file]));
          for (const { file } of results) unique.set(file.id, file);
          return Array.from(unique.values());
        });
        void loadStats();
      }

      const added = results.filter(result => !result.isDuplicate).length;
      const duplicates = results.length - added;
      const type = failures.length ? 'error' : added ? 'success' : 'info';
      const reasons = Array.from(refusals, code => uploadRefusalText(t, code)).filter(Boolean);
      const message = files.length > 1
        ? [t('mediaUploadSummary', { added, duplicates, failed: failures.length }), ...reasons].join(' ')
        : reasons[0] || t(failures.length ? 'failedToUploadMedia' : added ? 'mediaUploadedSuccessfully' : 'mediaAlreadyExists');
      showAlert({ type, title: t(type), message });
      return failures;
    } finally {
      uploading.current = false;
      setLoading(false);
    }
  }, [showAlert, t, loadStats]);

  // Delete media file
  const deleteMediaFile = useCallback(async (id) => {
    try {
      await mediaService.delete(id);
      setMediaFiles(prev => prev.filter(file => file.id !== id));
      void loadStats();
      showAlert({
        title: t('success'),
        message: t('mediaDeletedSuccessfully'),
        type: 'success'
      });
    } catch (error) {
      debugLogger.error('Failed to delete media:', error);
      showAlert({
        title: t('error'),
        message: t('failedToDeleteMedia'),
        type: 'error'
      });
    }
  }, [showAlert, t, loadStats]);

  // Update media file
  const updateMediaFile = useCallback(async (id, updates) => {
    try {
      const updatedFile = await mediaService.update(id, updates);
      setMediaFiles(prev =>
        prev.map(file => file.id === id ? updatedFile : file)
      );
      showAlert({
        title: t('success'),
        message: t('mediaUpdatedSuccessfully'),
        type: 'success'
      });
      return updatedFile;
    } catch (error) {
      debugLogger.error('Failed to update media:', error);
      showAlert({
        title: t('error'),
        message: t('failedToUpdateMedia'),
        type: 'error'
      });
      throw error;
    }
  }, [showAlert, t]);

  // Toggle file selection
  const toggleFileSelection = useCallback((id) => {
    setSelectedFiles(prev => {
      const newSet = new Set(prev);
      if (newSet.has(id)) {
        newSet.delete(id);
      } else {
        newSet.add(id);
      }
      return newSet;
    });
  }, []);

  // Select all files
  const selectAllFiles = useCallback(() => {
    setSelectedFiles(new Set(mediaFiles.map(file => file.id)));
  }, [mediaFiles]);

  // Clear selection
  const clearSelection = useCallback(() => {
    setSelectedFiles(new Set());
  }, []);

  // Delete selected files
  const deleteSelectedFiles = useCallback(async () => {
    const filesToDelete = Array.from(selectedFiles);

    if (filesToDelete.length === 0) return;

    // Confirmation dialog would be handled by the component
    try {
      await Promise.all(filesToDelete.map(id => deleteMediaFile(id)));
      clearSelection();
    } catch (error) {
      debugLogger.error('Failed to delete selected files:', error);
    }
  }, [selectedFiles, deleteMediaFile, clearSelection]);

  // Search functionality
  const handleSearch = useCallback((query) => {
    setSearchTerm(query);
  }, []);

  // Type filter
  const handleTypeFilter = useCallback((type) => {
    setSelectedType(type);
  }, []);

  // Sort functionality
  const handleSort = useCallback((newSortBy) => {
    setSortBy(newSortBy);
    if (sortBy === newSortBy) {
      // Toggle sort order if same column
      setSortOrder(prev => prev === 'asc' ? 'desc' : 'asc');
    }
  }, [sortBy]);

  // Pagination removed - handled at component level
  // const handlePageChange = useCallback((page) => {
  //   setCurrentPage(page);
  // }, []);

  // Refresh data
  const refreshData = useCallback(() => {
    loadMediaFiles();
    loadStats();
  }, [loadMediaFiles, loadStats]);

  // Note: Data loading is now handled at component level to avoid filtering conflicts

  // Drag and drop handlers
  const handleDragOver = useCallback((e) => {
    e.preventDefault();
    e.stopPropagation();
  }, []);

  const handleDrop = useCallback((e) => {
    e.preventDefault();
    e.stopPropagation();

    const files = e.dataTransfer.files;
    handleFileSelect(files);
  }, [handleFileSelect]);

  const handleDragLeave = useCallback((e) => {
    e.preventDefault();
    e.stopPropagation();
  }, []);

  return {
    // State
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

    // Refs
    fileInputRef,
    dropZoneRef,

    // Actions
    loadMediaFiles,
    loadStats,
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

    // Drag and drop
    handleDragOver,
    handleDrop,
    handleDragLeave
  };
};
