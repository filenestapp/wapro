import React from 'react';
import { Search } from 'lucide-react';
import UnifiedTabs from '../../../components/ui/UnifiedTabs';

const TemplateFilters = ({
  categories,
  searchTerm,
  onSearchChange,
  selectedCategory,
  onCategoryChange,
  t
}) => (
  <div>
    <div className="flex flex-col sm:flex-row gap-4 mb-6">
      <div className="flex-1 relative">
        <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 text-gray-400" size={20} />
        <input
          type="text"
          placeholder={t('templateSearchPlaceholder')}
          value={searchTerm}
          onChange={(e) => onSearchChange(e.target.value)}
          className="w-full pl-10 pr-4 py-2 border border-gray-300 dark:border-gray-600 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100"
        />
      </div>
    </div>
    <div className="flex items-center">
      <UnifiedTabs
        tabs={categories.map(category => ({
          key: category.value,
          label: category.label,
          count: category.count
        }))}
        activeTab={selectedCategory}
        onTabChange={onCategoryChange}
        style="button"
        showCountBadges={true}
        className="flex-shrink-0"
      />
    </div>
  </div>
);

export default TemplateFilters;
