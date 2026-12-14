import { useState, useCallback } from 'react';

/**
 * Media Selection Hook
 * Handles media file selection for batch operations
 */
export const useMediaSelection = () => {
  const [selectedMedia, setSelectedMedia] = useState(new Set());

  const selectMedia = useCallback((mediaId) => {
    setSelectedMedia(prev => {
      const newSet = new Set(prev);
      if (newSet.has(mediaId)) {
        newSet.delete(mediaId);
      } else {
        newSet.add(mediaId);
      }
      return newSet;
    });
  }, []);

  const selectAll = useCallback((mediaList) => {
    const mediaIds = mediaList.map(media => media.id);
    const allSelected = mediaIds.length > 0 && mediaIds.every(id => selectedMedia.has(id));

    if (allSelected) {
      setSelectedMedia(new Set());
    } else {
      setSelectedMedia(new Set(mediaIds));
    }
  }, [selectedMedia]);

  const clearSelection = useCallback(() => {
    setSelectedMedia(new Set());
  }, []);

  const removeFromSelection = useCallback((mediaIds) => {
    setSelectedMedia(prev => {
      const newSet = new Set(prev);
      mediaIds.forEach(id => newSet.delete(id));
      return newSet;
    });
  }, []);

  const toggleSelection = useCallback((mediaId) => {
    setSelectedMedia(prev => {
      const newSet = new Set(prev);
      if (newSet.has(mediaId)) {
        newSet.delete(mediaId);
      } else {
        newSet.add(mediaId);
      }
      return newSet;
    });
  }, []);

  const isSelected = useCallback((mediaId) => {
    return selectedMedia.has(mediaId);
  }, [selectedMedia]);

  const getSelectedCount = useCallback(() => {
    return selectedMedia.size;
  }, [selectedMedia]);

  const getSelectedIds = useCallback(() => {
    return Array.from(selectedMedia);
  }, [selectedMedia]);

  return {
    selectedMedia,
    setSelectedMedia,
    selectMedia,
    selectAll,
    clearSelection,
    removeFromSelection,
    toggleSelection,
    isSelected,
    getSelectedCount,
    getSelectedIds
  };
};