import { useState, useCallback } from 'react';
import { debugLogger } from '../../../utils/debug';
import { tagService } from '../../../services/tagService';

/**
 * Batch Operations Hook
 * Handles batch operations on selected media files
 */
export const useBatchOperations = (selectedMedia, mediaService, loadMediaFiles, showAlert, t, loadTags) => {
  const [showBatchOperations, setShowBatchOperations] = useState(false);
  const [batchProcessing, setBatchProcessing] = useState(false);
  const [batchSelectedTags, setBatchSelectedTags] = useState([]);

  const executeBatchDeleteOperation = useCallback(async (mediaIds) => {
    if (mediaIds.length === 0) return;

    try {
      setBatchProcessing(true);

      // Delete all selected media files
      await Promise.all(
        mediaIds.map(id => mediaService.delete(id))
      );

      showAlert({
        title: t('success'),
        message: t('mediasDeleted', { count: mediaIds.length }),
        type: 'success'
      });

      // Reload media files
      await loadMediaFiles();

      return { success: true, count: mediaIds.length };
    } catch (error) {
      debugLogger.error('Batch delete failed:', error);
      showAlert({
        title: t('error'),
        message: t('failedToDeleteMedias'),
        type: 'error'
      });
      throw error;
    } finally {
      setBatchProcessing(false);
    }
  }, [mediaService, loadMediaFiles, showAlert, t]);

  const executeBatchTagOperation = useCallback(async (mediaIds, finalTags, operationMode = 'replace') => {
    if (mediaIds.length === 0) return;

    try {
      setBatchProcessing(true);

      // Process each media file individually to handle tag usage counts properly
      for (const mediaId of mediaIds) {
        try {
          // Get current media file to see existing tags
          const media = await mediaService.get(mediaId);
          if (!media) continue;

          const currentTags = media.tags || [];
          let tagsToAdd = [];
          let tagsToRemove = [];

          // Determine which tags to add and remove based on operation mode
          switch (operationMode) {
            case 'replace':
              // Tags to remove: current tags not in finalTags
              tagsToRemove = currentTags.filter(tag => !finalTags.includes(tag));
              // Tags to add: finalTags not in current tags
              tagsToAdd = finalTags.filter(tag => !currentTags.includes(tag));
              break;

            case 'append':
              // Tags to add: finalTags not in current tags
              tagsToAdd = finalTags.filter(tag => !currentTags.includes(tag));
              // Tags to remove: none for append
              tagsToRemove = [];
              break;

            case 'remove':
              // Tags to remove: current tags that are in finalTags
              tagsToRemove = currentTags.filter(tag => finalTags.includes(tag));
              // Tags to add: none for remove
              tagsToAdd = [];
              break;

            default:
              // Default to replace behavior
              tagsToRemove = currentTags.filter(tag => !finalTags.includes(tag));
              tagsToAdd = finalTags.filter(tag => !currentTags.includes(tag));
          }

          // Remove tags first (to decrement usage counts)
          for (const tagName of tagsToRemove) {
            try {
              await tagService.removeTagFromMedia(mediaId, tagName);
            } catch (error) {
              debugLogger.warn(`Failed to remove tag "${tagName}" from media ${mediaId}:`, error);
            }
          }

          // Add tags (to increment usage counts)
          for (const tagName of tagsToAdd) {
            try {
              await tagService.addTagToMedia(mediaId, tagName);
            } catch (error) {
              debugLogger.warn(`Failed to add tag "${tagName}" to media ${mediaId}:`, error);
            }
          }

        } catch (error) {
          debugLogger.error(`Failed to process media ${mediaId}:`, error);
        }
      }

      showAlert({
        title: t('success'),
        message: t('mediaTagsUpdated', { count: mediaIds.length }),
        type: 'success'
      });

      // Reload media files to reflect changes
      await loadMediaFiles();

      // Reload tags to update usage counts
      if (loadTags) {
        try {
          await loadTags();
        } catch (error) {
          debugLogger.warn('Failed to reload tags after batch operation:', error);
        }
      }

      return { success: true, count: mediaIds.length };
    } catch (error) {
      debugLogger.error('Batch tag operation failed:', error);
      showAlert({
        title: t('error'),
        message: t('failedToUpdateMediaTags'),
        type: 'error'
      });
      throw error;
    } finally {
      setBatchProcessing(false);
    }
  }, [mediaService, loadMediaFiles, showAlert, t, loadTags]);

  const executeBatchDownloadOperation = useCallback(async (mediaIds) => {
    if (mediaIds.length === 0) return;

    try {
      setBatchProcessing(true);

      // Get media files data
      const mediaFiles = await Promise.all(
        mediaIds.map(id => mediaService.get(id))
      );

      // Filter out null results
      const validFiles = mediaFiles.filter(file => file !== null);

      if (validFiles.length === 0) {
        throw new Error('No valid media files found');
      }

      // Create download links for each file
      validFiles.forEach(file => {
        const link = document.createElement('a');
        link.href = file.url;
        link.download = file.originalName;
        link.style.display = 'none';
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
      });

      showAlert({
        title: t('success'),
        message: t('mediasDownloaded', { count: validFiles.length }),
        type: 'success'
      });

      return { success: true, count: validFiles.length };
    } catch (error) {
      debugLogger.error('Batch download failed:', error);
      showAlert({
        title: t('error'),
        message: t('failedToDownloadMedias'),
        type: 'error'
      });
      throw error;
    } finally {
      setBatchProcessing(false);
    }
  }, [mediaService, showAlert, t]);

  const executeBatchMoveOperation = useCallback(async (mediaIds, targetLocation) => {
    // This would be for moving files between different storage locations
    // Implementation depends on specific storage system requirements
    debugLogger.log('Batch move operation:', mediaIds, targetLocation);
  }, []);

  const clearBatchOperations = useCallback(() => {
    setBatchSelectedTags([]);
    setBatchProcessing(false);
  }, []);

  return {
    showBatchOperations,
    setShowBatchOperations,
    batchProcessing,
    batchSelectedTags,
    setBatchSelectedTags,
    executeBatchDeleteOperation,
    executeBatchTagOperation,
    executeBatchDownloadOperation,
    executeBatchMoveOperation,
    clearBatchOperations
  };
};