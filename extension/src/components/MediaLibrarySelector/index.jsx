import React, { useState, useEffect, useRef } from 'react';
import { debugLogger } from '../../utils/debug';
import { useTranslation } from '../../hooks/useTranslation';
import { useToast } from '../../hooks/useToast';
import { mediaService, uploadAndStoreMedia, processFilesForUpload } from '../../services/mediaService';
import { uploadRefusalText } from '../../utils/uploadErrors';
import { Image, Music, Play, Video, FileIcon } from 'lucide-react';
import Pagination from '../ui/Pagination';
import { valueLabel } from '../../utils/valueLabels';

/**
 * Media Library Selector Component
 * Public component for selecting media files from the library
 * Can be used in other modules like MessageEditor
 */
const MediaLibrarySelector = ({
  isOpen = false,
  onClose,
  onSelect,
  multiple = false,
  allowedTypes = ['image', 'video', 'audio', 'document'],
  maxSelections = 6,
  initialSelected = []
}) => {
  const { t } = useTranslation();
  const { error } = useToast();
  const [mediaFiles, setMediaFiles] = useState([]);
  const [loading, setLoading] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedType, setSelectedType] = useState('all');
  const [sortBy, setSortBy] = useState('createdAt');
  const [sortOrder, setSortOrder] = useState('desc');
  const [selectedMedia, setSelectedMedia] = useState(new Set(initialSelected));
  const [currentPage, setCurrentPage] = useState(1);
  const [totalPages, setTotalPages] = useState(0);
  const [totalItems, setTotalItems] = useState(0);
  const [pageSize] = useState(12);
  const fileInputRef = useRef(null);

  // Load media files
  const loadMediaFiles = async () => {
    setLoading(true);
    try {
      const filter = {
        search: searchTerm || undefined,
        type: selectedType !== 'all' ? selectedType : undefined,
        sortBy,
        sortOrder,
        limit: pageSize,
        offset: (currentPage - 1) * pageSize
      };

      const files = await mediaService.list(filter);

      // Get total count for pagination
      const countFilter = {
        search: searchTerm || undefined,
        type: selectedType !== 'all' ? selectedType : undefined
      };
      const allFiles = await mediaService.list(countFilter);

      // Filter by allowed types
      const filteredFiles = files.filter(file =>
        allowedTypes.includes(file.type)
      );

      const filteredTotal = allFiles.filter(file =>
        allowedTypes.includes(file.type)
      );

      setMediaFiles(filteredFiles);
      setTotalItems(filteredTotal.length);
      setTotalPages(Math.ceil(filteredTotal.length / pageSize));
    } catch (error) {
      debugLogger.error('Failed to load media files:', error);
    } finally {
      setLoading(false);
    }
  };

  // Handle file upload
  const handleFileUpload = async (event) => {
    const files = event.target.files;
    if (!files || files.length === 0) return;

    try {
      setLoading(true);

      const processedFiles = await processFilesForUpload(files);
      if (processedFiles.length === 0) {
        throw new Error('No valid files to upload');
      }

      const results = await uploadAndStoreMedia(processedFiles);
      const allowedUploadedFiles = results
        .filter(({ file }) => allowedTypes.includes(file.type))
        .map(result => result);

      if (allowedUploadedFiles.length > 0) {
        await loadMediaFiles(); // Reload to get updated pagination
      } else {
        await loadMediaFiles();
      }
    } catch (uploadError) {
      debugLogger.error('Failed to upload files:', uploadError);
      await loadMediaFiles(); // Some files may have been added before.
      error(t('error'), uploadRefusalText(t, uploadError?.code) || t('failedToUploadMedia'));
    } finally {
      setLoading(false);
      event.target.value = '';
    }
  };

  // Toggle media selection
  const toggleMediaSelection = (mediaId) => {
    setSelectedMedia(prev => {
      const newSet = new Set(prev);

      if (multiple) {
        if (newSet.has(mediaId)) {
          newSet.delete(mediaId);
        } else {
          if (maxSelections && newSet.size >= maxSelections) {
            // Show toast when trying to select more than maxSelections files
            error(t('selectionLimit'), t('maxSelectionsReached', { count: maxSelections }));
            return prev; // Don't add if max selections reached
          }
          newSet.add(mediaId);
        }
      } else {
        // Single selection mode
        return new Set([mediaId]);
      }

      return newSet;
    });
  };

  // Handle search
  const handleSearch = (value) => {
    setSearchTerm(value);
    setCurrentPage(1);
  };

  // Handle type filter
  const handleTypeFilter = (type) => {
    setSelectedType(type);
    setCurrentPage(1);
  };

  // Handle sort
  const handleSort = (field, order) => {
    setSortBy(field);
    setSortOrder(order);
    setCurrentPage(1);
  };

  // Handle page change
  const handlePageChange = (page) => {
    setCurrentPage(page);
  };

  // Confirm selection
  const handleConfirm = () => {
    const selectedFiles = mediaFiles.filter(file =>
      selectedMedia.has(file.id)
    );

    if (multiple) {
      onSelect(selectedFiles);
    } else {
      onSelect(selectedFiles[0] || null);
    }

    // Clear selection after confirming
    setSelectedMedia(new Set());

    onClose();
  };

  // Initialize and load data
  useEffect(() => {
    if (isOpen) {
      loadMediaFiles();
    } else {
      // Clear selection when modal is closed
      setSelectedMedia(new Set());
    }
  }, [isOpen, searchTerm, selectedType, sortBy, sortOrder, currentPage]);

  // Get available types filtered by allowed types
  const getAvailableTypes = () => {
    const allTypes = ['all', 'image', 'video', 'audio', 'document'];
    return allTypes.filter(type => type === 'all' || allowedTypes.includes(type));
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50 p-4">
      <div className="bg-white dark:bg-gray-800 rounded-xl shadow-2xl max-w-6xl w-full max-h-[90vh] overflow-hidden flex flex-col">
        {/* Header */}
        <div className="flex items-center justify-between p-6 border-b border-gray-200 dark:border-gray-700">
          <h2 className="text-xl font-semibold text-gray-900 dark:text-gray-100">
            {t('selectMedia')} {multiple ? t('selectUpToCount', { count: maxSelections || 'unlimited' }) : t('selectSingleFile')}
          </h2>
          <button
            onClick={onClose}
            className="text-gray-400 hover:text-gray-600 dark:hover:text-gray-300 transition-colors"
          >
            <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>

        {/* Search and Filters */}
        <div className="flex items-center gap-4 p-6 border-b border-gray-200 dark:border-gray-700">
          <div className="flex-1 relative">
            <input
              type="text"
              placeholder={t('searchMedia')}
              value={searchTerm}
              onChange={(e) => handleSearch(e.target.value)}
              className="w-full pl-10 pr-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-700 text-gray-900 dark:text-gray-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
            <svg className="absolute left-3 top-2.5 w-5 h-5 text-gray-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
            </svg>
          </div>

          <select
            value={selectedType}
            onChange={(e) => handleTypeFilter(e.target.value)}
            className="px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-700 text-gray-900 dark:text-gray-100"
          >
            {getAvailableTypes().map(type => (
              <option key={type} value={type}>
                {type === 'all' ? t('allTypes') : valueLabel('mediaType', type, t)}
              </option>
            ))}
          </select>

          <button
            onClick={() => fileInputRef.current?.click()}
            className="px-4 py-2 bg-wa-green text-white rounded-lg hover:bg-wa-green-dark transition-colors flex items-center gap-2"
          >
            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M7 16a4 4 0 01-.88-7.903A5 5 0 1115.9 6L16 6a5 5 0 011 9.9M15 13l-3-3m0 0l-3 3m3-3v12" />
            </svg>
            {t('uploadFiles')}
          </button>

          <input
            ref={fileInputRef}
            type="file"
            multiple={multiple}
            accept="image/*,video/*,audio/*,.pdf,.txt,.doc,.docx"
            onChange={handleFileUpload}
            className="hidden"
          />
        </div>

        {/* Media Grid */}
        <div className="flex-1 overflow-y-auto p-6">
          {loading ? (
            <div className="flex items-center justify-center py-12">
              <div className="w-8 h-8 border-4 border-gray-200 border-t-blue-600 rounded-full animate-spin"></div>
            </div>
          ) : mediaFiles.length > 0 ? (
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-4">
              {mediaFiles.map(media => (
                <div
                  key={media.id}
                  onClick={() => toggleMediaSelection(media.id)}
                  className={`relative group cursor-pointer rounded-lg border-2 transition-all duration-200 hover:shadow-lg ${
                    selectedMedia.has(media.id)
                      ? 'border-blue-500 shadow-lg ring-2 ring-blue-200'
                      : 'border-gray-200 dark:border-gray-600 hover:border-gray-300'
                  }`}
                >
                  {/* Selection Indicator */}
                  <div className="absolute top-2 left-2 z-10">
                    <div
                      className={`w-5 h-5 rounded border-2 flex items-center justify-center ${
                        selectedMedia.has(media.id)
                          ? 'bg-blue-500 border-blue-500'
                          : 'bg-white dark:bg-gray-700 border-gray-300 dark:border-gray-500'
                      }`}
                    >
                      {selectedMedia.has(media.id) && (
                        <svg className="w-3 h-3 text-white" fill="currentColor" viewBox="0 0 20 20">
                          <path fillRule="evenodd" d="M16.707 5.293a1 1 0 010 1.414l-8 8a1 1 0 01-1.414 0l-4-4a1 1 0 011.414-1.414L8 12.586l7.293-7.293a1 1 0 011.414 0z" clipRule="evenodd" />
                        </svg>
                      )}
                    </div>
                  </div>

                  {/* Media Preview */}
                  <div className="aspect-square bg-gray-50 dark:bg-gray-800 rounded-t-lg overflow-hidden">
                    {media.type === 'image' && media.url ? (
                      <>
                        <img
                          src={media.url}
                          alt={media.name}
                          crossOrigin="anonymous"
                          className="w-full h-full object-cover"
                          onError={(e) => {
                            e.target.style.display = 'none';
                            e.target.nextElementSibling.style.display = 'flex';
                          }}
                        />
                        <div className="hidden w-full h-full items-center justify-center bg-gray-100 dark:bg-gray-700">
                          <span className="text-3xl text-gray-400">
                            <Image/>
                          </span>
                        </div>
                      </>
                    ) : (
                      <div className="w-full h-full items-center justify-center bg-gray-100 dark:bg-gray-700 flex">
                        <span className="text-3xl text-gray-400">
                          {media.type === 'video' ? <Video/> :
                           media.type === 'audio' ? <Music/> : <FileIcon/>}
                        </span>
                      </div>
                    )}
                  </div>

                  {/* Media Info */}
                  <div className="p-2">
                    <h4 className="font-medium text-sm text-gray-900 dark:text-gray-100 truncate" title={media.name}>
                      {media.name}
                    </h4>
                    <p className="text-xs text-gray-500 dark:text-gray-400">
                      {valueLabel('mediaType', media.type, t)} • {(media.size / 1024).toFixed(1)} KB
                    </p>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="text-center py-12">
              <div className="text-6xl mb-4">📁</div>
              <h3 className="text-lg font-medium text-gray-900 dark:text-gray-100 mb-2">
                {t('noMediaFilesFound')}
              </h3>
              <p className="text-gray-600 dark:text-gray-400 mb-6">
                {t('uploadSomeFiles')}
              </p>
              <button
                onClick={() => fileInputRef.current?.click()}
                className="px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 transition-colors"
              >
                {t('uploadFiles')}
              </button>
            </div>
          )}

          {/* Pagination */}
          {!loading && totalItems > pageSize && (
            <div className="mt-6 pt-4 border-t border-gray-200 dark:border-gray-700">
              <Pagination
                currentPage={currentPage}
                totalPages={totalPages}
                startItem={(currentPage - 1) * pageSize + 1}
                endItem={Math.min(currentPage * pageSize, totalItems)}
                totalItems={totalItems}
                onPageChange={handlePageChange}
                onPrevPage={() => handlePageChange(Math.max(1, currentPage - 1))}
                onNextPage={() => handlePageChange(Math.min(totalPages, currentPage + 1))}
                styleConfig={{
                  layout: 'horizontal',
                  theme: 'green',
                  showItemsInfo: true
                }}
              />
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between p-6 border-t border-gray-200 dark:border-gray-700">
          <div className="text-sm text-gray-600 dark:text-gray-400">
            {maxSelections ? `${selectedMedia.size} / ${maxSelections} ${t('selectedFiles')}` : `${selectedMedia.size} ${t('selectedFiles')}`}
          </div>
          <div className="flex gap-3">
            <button
              onClick={onClose}
              className="px-4 py-2 text-gray-700 dark:text-gray-300 bg-white dark:bg-gray-700 border border-gray-300 dark:border-gray-600 rounded-lg hover:bg-gray-50 dark:hover:bg-gray-600 transition-colors"
            >
              {t('cancelSelection')}
            </button>
            <button
              onClick={handleConfirm}
              disabled={selectedMedia.size === 0}
              className="px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
            >
              {t('confirmSelectionWithCount', { current: selectedMedia.size, max: maxSelections })}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

export default MediaLibrarySelector;
