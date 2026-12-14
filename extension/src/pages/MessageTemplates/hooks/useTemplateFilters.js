import { useState, useMemo, useCallback } from 'react';

export const useTemplateFilters = (initialTemplates = []) => {
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('all');

  const filteredTemplates = useMemo(() => {
    let filtered = initialTemplates;

    if (searchTerm) {
      const lowerSearch = searchTerm.toLowerCase();
      filtered = filtered.filter(template =>
        template.name.toLowerCase().includes(lowerSearch) ||
        template.content.toLowerCase().includes(lowerSearch)
      );
    }

    if (selectedCategory !== 'all') {
      filtered = filtered.filter(template => template.category === selectedCategory);
    }

    return filtered;
  }, [initialTemplates, searchTerm, selectedCategory]);

  const resetFilters = useCallback(() => {
    setSearchTerm('');
    setSelectedCategory('all');
  }, []);

  return {
    searchTerm,
    setSearchTerm,
    selectedCategory,
    setSelectedCategory,
    filteredTemplates,
    resetFilters
  };
};
