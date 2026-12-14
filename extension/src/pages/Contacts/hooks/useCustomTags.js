import { useState, useCallback } from 'react';
import { debugLogger } from '../../../utils/debug';
import { customTagService } from '../../../services/customTagService';

/**
 * Custom hook for managing custom tags
 * Handles tag CRUD operations, colors, and filtering
 */
export const useCustomTags = (contacts, setContacts, contactService, showAlert, showConfirm, t) => {
  const [customTags, setCustomTags] = useState([]);
  const [selectedTag, setSelectedTag] = useState(null);
  const [showTagManager, setShowTagManager] = useState(false);
  const [showTagSection, setShowTagSection] = useState(true);
  const [loadingTags, setLoadingTags] = useState(false);
  const [editingTag, setEditingTag] = useState(null);
  const [tagColors, setTagColors] = useState({});

  const loadCustomTags = useCallback(async () => {
    try {
      setLoadingTags(true);
      await customTagService.migrateFromSettings();
      const tags = await customTagService.list();
      setCustomTags(tags.map(tag => tag.name));
      const colorMap = await customTagService.getColorMap();
      setTagColors(colorMap);
    } catch (error) {
      debugLogger.error('Failed to load custom tags:', error);
    } finally {
      setLoadingTags(false);
    }
  }, []);

  const addTag = useCallback(async (tagName) => {
    if (!tagName || !tagName.trim()) return;

    try {
      if (!customTags.includes(tagName)) {
        await customTagService.create({ name: tagName });
        setCustomTags([...customTags, tagName]);
      }
    } catch (error) {
      debugLogger.error('Failed to add tag:', error);
      showAlert({ title: t('error'), message: error.message || t('failedToAddTag'), type: 'error' });
    }
  }, [customTags, showAlert, t]);

  const deleteTag = useCallback(async (tagToDelete) => {
    const confirmed = await showConfirm({
      title: t('confirmDelete'),
      message: t('deleteContactConfirmMessage'),
      type: 'danger',
      confirmText: t('delete'),
      cancelText: t('cancel')
    });
    if (!confirmed) return;

    try {
      const tag = await customTagService.getByName(tagToDelete);
      if (!tag) {
        debugLogger.error('Tag not found in database:', tagToDelete);
        return;
      }

      const updatedContacts = contacts.map(contact => {
        if (contact.customData?.customTags?.includes(tagToDelete)) {
          const updatedCustomTags = contact.customData.customTags.filter(t => t !== tagToDelete);
          return {
            ...contact,
            customData: {
              ...contact.customData,
              customTags: updatedCustomTags
            }
          };
        }
        return contact;
      });

      for (const contact of updatedContacts) {
        if (contact.customData?.customTags !== contacts.find(c => c.id === contact.id)?.customData?.customTags) {
          await contactService.updateCustomData(contact.id, contact.customData || {});
        }
      }

      await customTagService.delete(tag.id);
      setCustomTags(customTags.filter(t => t !== tagToDelete));

      const newColors = { ...tagColors };
      delete newColors[tagToDelete];
      setTagColors(newColors);

      if (selectedTag === tagToDelete) {
        setSelectedTag(null);
      }

      setContacts(updatedContacts);
    } catch (error) {
      debugLogger.error('Failed to delete tag:', error);
      showAlert({ title: t('error'), message: t('failedToDeleteTag'), type: 'error' });
    }
  }, [contacts, customTags, tagColors, selectedTag, contactService, showAlert, showConfirm, t, setContacts]);

  const renameTag = useCallback(async (oldTag, newTag) => {
    if (!newTag.trim() || newTag.trim() === oldTag) return;

    try {
      const tag = await customTagService.getByName(oldTag);
      if (!tag) {
        debugLogger.error('Tag not found in database:', oldTag);
        return;
      }

      const updatedContacts = contacts.map(contact => {
        if (contact.customData?.customTags?.includes(oldTag)) {
          const updatedCustomTags = contact.customData.customTags.map(t =>
            t === oldTag ? newTag.trim() : t
          );
          return {
            ...contact,
            customData: {
              ...contact.customData,
              customTags: updatedCustomTags
            }
          };
        }
        return contact;
      });

      for (const contact of updatedContacts) {
        if (contact.customData?.customTags !== contacts.find(c => c.id === contact.id)?.customData?.customTags) {
          await contactService.updateCustomData(contact.id, contact.customData || {});
        }
      }

      await customTagService.rename(tag.id, newTag.trim());
      setCustomTags(customTags.map(t => t === oldTag ? newTag.trim() : t));

      if (tagColors[oldTag]) {
        const newColors = { ...tagColors };
        newColors[newTag.trim()] = newColors[oldTag];
        delete newColors[oldTag];
        setTagColors(newColors);
      }

      if (selectedTag === oldTag) {
        setSelectedTag(newTag.trim());
      }

      setEditingTag(null);
      setContacts(updatedContacts);
    } catch (error) {
      debugLogger.error('Failed to rename tag:', error);
      showAlert({ title: t('error'), message: error.message || t('failedToRenameTag'), type: 'error' });
    }
  }, [contacts, customTags, tagColors, selectedTag, contactService, showAlert, t, setContacts]);

  const setTagColor = useCallback(async (tagName, color) => {
    try {
      const tag = await customTagService.getByName(tagName);
      if (!tag) {
        debugLogger.error('Tag not found in database:', tagName);
        return;
      }

      await customTagService.setColor(tag.id, color);
      setTagColors({
        ...tagColors,
        [tagName]: color
      });
    } catch (error) {
      debugLogger.error('Failed to set tag color:', error);
    }
  }, [tagColors]);

  return {
    customTags,
    selectedTag,
    setSelectedTag,
    showTagManager,
    setShowTagManager,
    showTagSection,
    setShowTagSection,
    loadingTags,
    editingTag,
    setEditingTag,
    tagColors,
    setTagColors,
    setCustomTags,
    loadCustomTags,
    addTag,
    deleteTag,
    renameTag,
    setTagColor,
  };
};
