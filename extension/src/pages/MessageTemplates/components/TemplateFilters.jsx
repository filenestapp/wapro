import React from 'react';
import { Search, X } from 'lucide-react';

const TemplateFilters = ({
  categories,
  searchTerm,
  onSearchChange,
  selectedCategory,
  onCategoryChange,
  t
}) => (
  <div className="flex flex-col gap-3">
    <div className="relative">
      <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" aria-hidden="true" />
      <input
        type="search"
        placeholder={t('tpSearch')}
        aria-label={t('tpSearch')}
        value={searchTerm}
        onChange={(e) => onSearchChange(e.target.value)}
        className="h-10 w-full rounded-xl border border-gray-200 bg-white pl-9 pr-9 text-sm text-gray-900 placeholder:text-gray-400 focus:border-[#B9A8FF] focus:outline-none focus:ring-2 focus:ring-[#5B3BEA]/20 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-100"
      />
      {searchTerm && (
        <button
          type="button"
          onClick={() => onSearchChange('')}
          aria-label={t('lbClearSearch')}
          className="absolute right-2 top-1/2 -translate-y-1/2 rounded-full p-1 text-gray-400 hover:text-gray-600 dark:hover:text-gray-200"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      )}
    </div>
    <div className="wa-pro-no-scrollbar flex items-center gap-2 overflow-x-auto pr-6 [mask-image:linear-gradient(to_right,black_calc(100%-24px),transparent)]">
      {categories.map((category) => {
        const on = selectedCategory === category.value;
        return (
          <button
            key={category.value}
            type="button"
            onClick={() => onCategoryChange(category.value)}
            aria-pressed={on}
            className={`inline-flex h-8 flex-none items-center gap-1.5 whitespace-nowrap rounded-full px-3 text-sm transition-colors ${
              on
                ? 'bg-[#16132B] text-white dark:bg-[#7C63F7]'
                : 'border border-gray-200 bg-white text-gray-600 hover:border-gray-300 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-300'
            }`}
          >
            {category.label}
            {typeof category.count === 'number' && (
              <span className={`tabular-nums ${on ? 'text-white/70' : 'text-gray-400'}`}>{category.count}</span>
            )}
          </button>
        );
      })}
    </div>
  </div>
);

export default TemplateFilters;
