import React from 'react';
import Pagination from '../../../components/ui/Pagination';

/**
 * Contacts Pagination Component
 * Wrapper around the universal Pagination component with Contacts-specific styling
 *
 * @param {number} currentPage - Current page number
 * @param {number} totalPages - Total number of pages
 * @param {number} startItem - Index of first item on page
 * @param {number} endItem - Index of last item on page
 * @param {number} totalItems - Total number of items
 * @param {Function} onPageChange - Handler for page change
 * @param {Function} onPrevPage - Handler for previous page
 * @param {Function} onNextPage - Handler for next page
 */
const ContactsPagination = ({
  currentPage,
  totalPages,
  startItem,
  endItem,
  totalItems,
  onPageChange,
  onPrevPage,
  onNextPage
}) => {
  // Use vertical layout with blue theme for Contacts page
  const styleConfig = {
    layout: 'vertical',
    theme: 'green',
    showItemsInfo: true
  };

  return (
    <Pagination
      currentPage={currentPage}
      totalPages={totalPages}
      startItem={startItem}
      endItem={endItem}
      totalItems={totalItems}
      onPageChange={onPageChange}
      onPrevPage={onPrevPage}
      onNextPage={onNextPage}
      styleConfig={styleConfig}
      showOnlyOnMultiplePages={true}
    />
  );
};

export default ContactsPagination;
