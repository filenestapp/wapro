import { useState, useCallback, useEffect } from 'react';
import { debugLogger } from '../../../utils/debug';
import { tagService } from '../../../services/tagService';
import { mediaService } from '../../../services/mediaService';

/**
 * Tag Manager Hook
 * Manages media file tags functionality
 */
export const useTagManager = () => {
  const [tags, setTags] = useState([]);
  const [loading, setLoading] = useState(false);
  const [selectedTags, setSelectedTags] = useState([]);

  // Load all tags
  const loadTags = useCallback(async () => {
    setLoading(true);
    try {
      const tagList = await tagService.list();
      setTags(tagList);
    } catch (error) {
      debugLogger.error('Failed to load tags:', error);
      setTags([]); // Ensure empty array on error
    } finally {
      setLoading(false);
    }
  }, []);

  // Create new tag
  const createTag = useCallback(async (tagData) => {
    try {
      const newTag = await tagService.create(tagData);
      setTags(prev => [...prev, newTag]);
      return newTag;
    } catch (error) {
      debugLogger.error('Failed to create tag:', error);
      throw error;
    }
  }, []);

  // Update tag
  const updateTag = useCallback(async (id, updates) => {
    try {
      const updatedTag = await tagService.update(id, updates);
      setTags(prev => prev.map(tag =>
        tag.id === id ? updatedTag : tag
      ));
      return updatedTag;
    } catch (error) {
      debugLogger.error('Failed to update tag:', error);
      throw error;
    }
  }, []);

  // Delete tag
  const deleteTag = useCallback(async (id) => {
    try {
      await tagService.delete(id);
      setTags(prev => prev.filter(tag => tag.id !== id));
      setSelectedTags(prev => prev.filter(tagId => tagId !== id));
    } catch (error) {
      debugLogger.error('Failed to delete tag:', error);
      throw error;
    }
  }, []);

  // Add tag to media file
  const addTagToMedia = useCallback(async (mediaId, tagName) => {
    try {
      const media = await mediaService.get(mediaId);
      if (!media) {
        throw new Error('Media file not found');
      }

      const currentTags = media.tags || [];
      if (!currentTags.includes(tagName)) {
        const updatedMedia = await mediaService.update(mediaId, {
          tags: [...currentTags, tagName]
        });
        return updatedMedia;
      }
      return media;
    } catch (error) {
      debugLogger.error('Failed to add tag to media:', error);
      throw error;
    }
  }, []);

  // Remove tag from media file
  const removeTagFromMedia = useCallback(async (mediaId, tagName) => {
    try {
      const media = await mediaService.get(mediaId);
      if (!media) {
        throw new Error('Media file not found');
      }

      const currentTags = media.tags || [];
      const updatedTags = currentTags.filter(tag => tag !== tagName);

      const updatedMedia = await mediaService.update(mediaId, {
        tags: updatedTags
      });
      return updatedMedia;
    } catch (error) {
      debugLogger.error('Failed to remove tag from media:', error);
      throw error;
    }
  }, []);

  // Update media tags (replace all tags)
  const updateMediaTags = useCallback(async (mediaId, tagNames) => {
    try {
      const updatedMedia = await mediaService.update(mediaId, {
        tags: tagNames
      });
      return updatedMedia;
    } catch (error) {
      debugLogger.error('Failed to update media tags:', error);
      throw error;
    }
  }, []);

  // Toggle tag selection
  const toggleTagSelection = useCallback((tagId) => {
    setSelectedTags(prev =>
      prev.includes(tagId)
        ? prev.filter(id => id !== tagId)
        : [...prev, tagId]
    );
  }, []);

  // Clear tag selection
  const clearTagSelection = useCallback(() => {
    setSelectedTags([]);
  }, []);

  // Select all tags
  const selectAllTags = useCallback(() => {
    setSelectedTags(tags.map(tag => tag.id));
  }, [tags]);

  // Get selected tag objects
  const getSelectedTagObjects = useCallback(() => {
    return tags.filter(tag => selectedTags.includes(tag.id));
  }, [tags, selectedTags]);

  // Get available colors for new tags
  const getAvailableColors = useCallback(async () => {
    return await tagService.getAvailableColors();
  }, []);

  // Update tag usage statistics
  const updateTagUsageStats = useCallback(async (mediaFiles) => {
    try {
      await tagService.updateUsageStats(mediaFiles);
      await loadTags(); // Reload tags with updated usage stats
    } catch (error) {
      debugLogger.error('Failed to update tag usage stats:', error);
    }
  }, [loadTags]);

  // Initialize
  useEffect(() => {
    loadTags();
  }, [loadTags]);

  return {
    tags,
    loading,
    selectedTags,
    loadTags,
    createTag,
    updateTag,
    deleteTag,
    addTagToMedia,
    removeTagFromMedia,
    updateMediaTags,
    toggleTagSelection,
    clearTagSelection,
    selectAllTags,
    getSelectedTagObjects,
    getAvailableColors,
    updateTagUsageStats
  };
};