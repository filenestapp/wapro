import React from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useTranslation } from '../../hooks/useTranslation';

/**
 * Universal Pagination Component
 * Reusable pagination with customizable layout and styling
 *
 * @param {Object} props - Component props
 * @param {number} props.currentPage - Current page number
 * @param {number} props.totalPages - Total number of pages
 * @param {number} props.startItem - Index of first item on page
 * @param {number} props.endItem - Index of last item on page
 * @param {number} props.totalItems - Total number of items
 * @param {Function} props.onPageChange - Handler for page change
 * @param {Function} props.onPrevPage - Handler for previous page
 * @param {Function} props.onNextPage - Handler for next page
 * @param {Object} props.styleConfig - Style configuration
 * @param {string} props.styleConfig.layout - 'vertical' | 'horizontal' - Layout direction (default: 'vertical')
 * @param {string} props.styleConfig.theme - 'blue' | 'green' - Color theme (default: 'blue')
 * @param {boolean} props.styleConfig.showItemsInfo - Whether to show items info (default: true)
 * @param {number} props.styleConfig.visiblePages - Number of visible pages (default: 2)
 * @param {string} props.styleConfig.textSize - 'xs' | 'sm' | 'base' | 'lg' | 'xl' - Text size (default: 'sm')
 * @param {boolean} props.showOnlyOnMultiplePages - Whether to show only when totalPages > 1 (default: true)
 */
const Pagination = ({
  currentPage,
  totalPages,
  startItem,
  endItem,
  totalItems,
  onPageChange,
  onPrevPage,
  onNextPage,
  styleConfig = {},
  showOnlyOnMultiplePages = true
}) => {
  const { t } = useTranslation();

  // Merge with default style config
  const {
    layout = 'vertical',
    theme = 'green',
    showItemsInfo = true,
    visiblePages = 2,
    textSize ='sm',
  } = styleConfig;

  // Hide pagination if only one page and showOnlyOnMultiplePages is true
  if (showOnlyOnMultiplePages && totalPages <= 1) {
    return null;
  }

  // Theme classes
  const themeClasses = {
    blue: {
      active: 'bg-blue-500 text-white border-blue-500',
      inactive: 'border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800 text-gray-700 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-700',
      navButton: 'text-gray-500 hover:text-blue-500 disabled:opacity-50 disabled:cursor-not-allowed',
      navButtonDisabled: 'disabled:opacity-50 disabled:cursor-not-allowed'
    },
    green: {
      active: 'bg-wa-green text-white border-wa-green',
      inactive: 'border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800 text-gray-700 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-700',
      navButton: 'text-gray-500 hover:text-wa-green disabled:opacity-50 disabled:cursor-not-allowed',
      navButtonDisabled: 'disabled:opacity-50 disabled:cursor-not-allowed'
    }
  };

  const currentTheme = themeClasses[theme] || themeClasses.blue;

  // Layout classes
  const layoutClasses = {
    vertical: 'flex flex-col items-center mt-6 space-y-4',
    horizontal: 'flex items-center justify-between mt-2'
  };

  const itemsInfoLayoutClasses = {
    vertical: `text-${textSize} text-gray-600 dark:text-gray-400 text-center`,
    horizontal: `text-${textSize} text-gray-600 dark:text-gray-400`
  };

  const buttonsLayoutClasses = {
    vertical: 'flex items-center space-x-2',
    horizontal: 'flex items-center space-x-2'
  };

  // Generate page numbers with ellipsis logic
  const generatePageNumbers = () => {
    const pages = [];

    // Always show first page
    if (currentPage > 3) {
      pages.push(1);
      if (currentPage > 4) {
        pages.push('...');
      }
    }

    // Show pages around current page
    const startPage = Math.max(1, currentPage - visiblePages);
    const endPage = Math.min(totalPages, currentPage + visiblePages);

    for (let page = startPage; page <= endPage; page++) {
      pages.push(page);
    }

    // Always show last page
    if (currentPage < totalPages - 2) {
      if (currentPage < totalPages - 3) {
        pages.push('...');
      }
      pages.push(totalPages);
    }

    return pages;
  };

  return (
    <div className={layoutClasses[layout]}>
      {/* Items info */}
      {showItemsInfo && (
        <div className={itemsInfoLayoutClasses[layout]}>
          {layout === 'horizontal' ? (
            // Horizontal layout (ContactSelector style)
            `${startItem}-${endItem} ${t('of')} ${totalItems}`
          ) : (
            // Vertical layout (Contacts style)
            t('showingItems', { start: startItem, end: endItem, total: totalItems })
          )}
        </div>
      )}

      {/* Pagination buttons */}
      <div className={buttonsLayoutClasses[layout]}>
        {/* Previous button */}
        <button
          onClick={onPrevPage}
          disabled={currentPage === 1}
          className={`px-3 py-1 text-sm rounded-md border transition-colors duration-150 ${
            layout === 'horizontal'
              ? `p-1 ${currentTheme.navButton}`
              : `border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800 text-gray-700 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-700 ${currentTheme.navButtonDisabled}`
          }`}
        >
          <ChevronLeft size={layout === 'horizontal' ? 16 : 16} />
        </button>

        {/* Page numbers */}
        <div className="flex items-center space-x-1">
          {generatePageNumbers().map((page, index) => {
            if (page === '...') {
              return (
                <span
                  key={`ellipsis-${index}`}
                  className="px-2 text-gray-500"
                >
                  ...
                </span>
              );
            }

            return (
              <button
                key={page}
                onClick={() => onPageChange(page)}
                className={`${
                  layout === 'horizontal' ? 'px-2 py-1 text-xs' : 'px-3 py-1 text-sm'
                } rounded-md border transition-colors duration-150 ${
                  currentPage === page
                    ? currentTheme.active
                    : currentTheme.inactive
                }`}
              >
                {page}
              </button>
            );
          })}
        </div>

        {/* Next button */}
        <button
          onClick={onNextPage}
          disabled={currentPage === totalPages}
          className={`px-3 py-1 text-sm rounded-md border transition-colors duration-150 ${
            layout === 'horizontal'
              ? `p-1 ${currentTheme.navButton}`
              : `border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800 text-gray-700 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-700 ${currentTheme.navButtonDisabled}`
          }`}
        >
          <ChevronRight size={layout === 'horizontal' ? 16 : 16} />
        </button>
      </div>
    </div>
  );
};

export default Pagination;