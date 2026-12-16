import { useEffect, useCallback, useMemo } from 'react';

/**
 * Media Filters Hook
 * Handles media filtering and sorting logic
 */
export const useMediaFilters = (mediaFiles, searchTerm, selectedType, selectedTags, sortBy, sortOrder, t) => {
  // Available types for filtering
  const types = useMemo(() => {
    const uniqueTypes = [...new Set(mediaFiles.map(file => file.type))];
    return [
      { value: 'all', label: t('allTypes'), count: mediaFiles.length },
      ...uniqueTypes.map(type => ({
        value: type,
        label: ['image', 'video', 'audio', 'document', 'other'].includes(type)
          ? t(`mlType_${type}`)
          : type.charAt(0).toUpperCase() + type.slice(1),
        count: mediaFiles.filter(file => file.type === type).length
      }))
    ];
  }, [mediaFiles, t]);

  // Sort options
  const sortOptions = useMemo(() => [
    { value: 'createdAt', label: t('uploadDate') },
    { value: 'name', label: t('fileName') },
    { value: 'size', label: t('fileSize') },
    { value: 'usedCount', label: t('usageCount') }
  ], [t]);

  // Filter and sort logic
  const filteredMedia = useMemo(() => {
    let filtered = [...mediaFiles];

    // Apply search filter
    if (searchTerm) {
      const searchLower = searchTerm.toLowerCase();
      filtered = filtered.filter(media =>
        media.name.toLowerCase().includes(searchLower) ||
        media.originalName.toLowerCase().includes(searchLower) ||
        (media.description && media.description.toLowerCase().includes(searchLower)) ||
        (media.tags && media.tags.some(tag => tag.toLowerCase().includes(searchLower)))
      );
    }

    // Apply type filter
    if (selectedType && selectedType !== 'all') {
      filtered = filtered.filter(media => media.type === selectedType);
    }

    // Apply tags filter
    if (selectedTags && selectedTags.length > 0) {
      filtered = filtered.filter(media =>
        media.tags && selectedTags.some(tag => media.tags.includes(tag))
      );
    }

    // Apply sorting
    filtered.sort((a, b) => {
      let aValue = a[sortBy];
      let bValue = b[sortBy];

      // Handle string comparison
      if (typeof aValue === 'string') {
        aValue = aValue.toLowerCase();
        bValue = bValue.toLowerCase();
      }

      // Handle undefined/null values
      if (aValue == null) aValue = '';
      if (bValue == null) bValue = '';

      let comparison = 0;
      if (aValue > bValue) {
        comparison = 1;
      } else if (aValue < bValue) {
        comparison = -1;
      }

      return sortOrder === 'desc' ? -comparison : comparison;
    });

    return filtered;
  }, [mediaFiles, searchTerm, selectedType, selectedTags, sortBy, sortOrder]);

  return {
    filteredMedia,
    types,
    sortOptions
  };
};