import { useState, useCallback, useEffect, useRef } from 'react';
import { debugLogger } from '../../../utils/debug';
import { mediaService, uploadAndStoreMedia, processFilesForUpload } from '../../../services/mediaService';

/**
 * Media Library Hook
 * Manages media library state and operations
 */
export const useMediaLibrary = (showAlert, t) => {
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

  // Upload media file using two-step process
  const uploadMediaFile = useCallback(async (file, metadata = {}) => {
    try {
      debugLogger.log('[useMediaLibrary] Starting upload for:', file.name);
      setLoading(true);

      // Step 1: Process file for upload (convert to base64)
      debugLogger.log('[useMediaLibrary] Processing file to base64...');
      const processedFiles = await processFilesForUpload([file]);
      if (processedFiles.length === 0) {
        throw new Error('No valid files to upload');
      }

      debugLogger.log('[useMediaLibrary] File processed, uploading to server...');

      // Step 2: Upload to server and store in local database
      const uploadResults = await uploadAndStoreMedia(processedFiles, [metadata]);

      debugLogger.log('[useMediaLibrary] Upload results:', uploadResults);

      if (uploadResults.length > 0) {
        let newlyAddedFiles = [];
        let duplicateCount = 0;
        const uploadedFiles = uploadResults.map(result => {
          if (result.isDuplicate) duplicateCount += 1;
          return result.file;
        });

        setMediaFiles(prev => {
          const existingIds = new Set(prev.map(file => file.id));
          const uniques = uploadedFiles.filter(file => !existingIds.has(file.id));
          newlyAddedFiles = uniques;
          if (uniques.length === 0) {
            return prev;
          }
          return [...uniques, ...prev];
        });

        if (newlyAddedFiles.length === 0) {
          showAlert({
            title: t('info'),
            message: t('mediaAlreadyExists') || 'This media file already exists in your library.',
            type: 'info'
          });
        } else {
          const message = duplicateCount > 0
            ? `${t('mediaUploadedSuccessfully')} (${duplicateCount} ${t('mediaAlreadyExists')})`
            : t('mediaUploadedSuccessfully');
          showAlert({
            title: t('success'),
            message,
            type: 'success'
          });
        }

        return uploadResults[0]?.file;
      } else {
        throw new Error('Upload failed - no files were processed');
      }
    } catch (error) {
      debugLogger.error('[useMediaLibrary] Failed to upload media:', error);
      showAlert({
        title: t('error'),
        message: error.message || t('failedToUploadMedia'),
        type: 'error'
      });
      throw error;
    } finally {
      setLoading(false);
    }
  }, [showAlert, t]);

  // Delete media file
  const deleteMediaFile = useCallback(async (id) => {
    try {
      await mediaService.delete(id);
      setMediaFiles(prev => prev.filter(file => file.id !== id));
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
  }, [showAlert, t]);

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

  // Handle file selection
  const handleFileSelect = useCallback(async (files) => {
    if (!files || files.length === 0) return;

    debugLogger.log('[useMediaLibrary] File selection triggered, files:', files.length);

    // Filter allowed file types
    const allowedTypes = [
      'image/',
      'video/',
      'audio/',
      'application/pdf',
      'text/plain',
      'application/msword',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
    ];

    const validFiles = Array.from(files).filter(file =>
      allowedTypes.some(type => file.type.startsWith(type))
    );

    debugLogger.log('[useMediaLibrary] Valid files:', validFiles.length, 'out of', files.length);

    if (validFiles.length === 0) {
      showAlert({
        title: t('error'),
        message: t('noValidFiles'),
        type: 'error'
      });
      return;
    }

    // Upload each file sequentially to avoid overwhelming the server
    for (const file of validFiles) {
      try {
        debugLogger.log('[useMediaLibrary] Uploading file:', file.name, file.size, file.type);
        await uploadMediaFile(file);
      } catch (error) {
        debugLogger.error('[useMediaLibrary] Failed to upload file:', file.name, error);
        // Continue with next file even if this one fails
      }
    }
  }, [uploadMediaFile, showAlert, t]);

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
    uploadMediaFile,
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
