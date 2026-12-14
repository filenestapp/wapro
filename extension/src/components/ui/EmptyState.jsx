import React from 'react';
import { User, Plus, Search, Inbox, Users, FileText, AlertCircle } from 'lucide-react';
import { useTranslation } from '../../hooks/useTranslation';

/**
 * EmptyState Component
 * Displays when no data is found with customizable icons and actions
 *
 * @param {Object} props - Component props
 * @param {string} props.type - Type of empty state: 'contacts', 'search', 'campaigns', 'data', 'error'
 * @param {string} props.title - Custom title text (overrides default)
 * @param {string} props.description - Custom description text (overrides default)
 * @param {string} props.searchTerm - Current search term (for search type)
 * @param {string} props.icon - Lucide React icon name
 * @param {React.ReactNode} props.customIcon - Custom icon component
 * @param {Function} props.onAction - Handler for action button
 * @param {string} props.actionText - Custom action button text
 * @param {boolean} props.showAction - Whether to show action button
 * @param {string} props.size - Size variant: 'sm', 'md', 'lg'
 * @param {string} props.className - Additional CSS classes
 */
const EmptyState = ({
  type = 'data',
  title,
  description,
  searchTerm,
  icon,
  customIcon,
  onAction,
  actionText,
  showAction = false,
  size = 'md',
  className = ''
}) => {
  const { t } = useTranslation();

  // Default icons for different types
  const defaultIcons = {
    contacts: User,
    search: Search,
    campaigns: Inbox,
    data: FileText,
    error: AlertCircle
  };

  // Get the appropriate icon
  const IconComponent = customIcon || (icon && defaultIcons[icon]) || defaultIcons[type];

  // Size classes
  const sizeClasses = {
    sm: {
      icon: 'w-8 h-8',
      iconSize: 32,
      title: 'text-lg font-semibold',
      description: 'text-sm',
      button: 'px-3 py-1.5 text-sm'
    },
    md: {
      icon: 'w-12 h-12',
      iconSize: 48,
      title: 'text-lg font-semibold',
      description: 'text-base',
      button: 'px-4 py-2 text-base'
    },
    lg: {
      icon: 'w-16 h-16',
      iconSize: 64,
      title: 'text-xl font-semibold',
      description: 'text-lg',
      button: 'px-6 py-3 text-lg'
    }
  };

  const currentSize = sizeClasses[size] || sizeClasses.md;

  // Default content for different types
  const defaultContent = {
    contacts: {
      title: t('noContactsYet'),
      description: t('noContactsDescription') || 'Start by adding contacts to your address book',
      actionText: t('addContact')
    },
    search: {
      title: t('noSearchResults'),
      description: searchTerm
        ? t('noSearchResultsDescription', { term: searchTerm })
        : t('enterSearchTerm'),
      actionText: t('clearSearch')
    },
    campaigns: {
      title: t('noCampaignsYet'),
      description: t('noCampaignsDescription') || 'Create your first campaign to start sending messages',
      actionText: t('createCampaign')
    },
    data: {
      title: t('noDataYet'),
      description: t('noDataDescription') || 'No data available at the moment',
      actionText: t('refresh')
    },
    error: {
      title: t('errorOccurred'),
      description: t('errorDescription') || 'Something went wrong. Please try again.',
      actionText: t('tryAgain')
    }
  };

  const content = defaultContent[type] || defaultContent.data;
  const finalTitle = title || content.title;
  const finalDescription = description || content.description;
  const finalActionText = actionText || content.actionText;

  return (
    <div className={`text-center py-12 ${className}`}>
      {/* Icon */}
      <div className="mb-4">
        {IconComponent && (
          <IconComponent
            size={currentSize.iconSize}
            className={`mx-auto text-gray-400 ${currentSize.icon}`}
          />
        )}
      </div>

      {/* Title */}
      <h3 className={`${currentSize.title} text-gray-800 dark:text-gray-200 mb-2`}>
        {finalTitle}
      </h3>

      {/* Description */}
      <p className={`${currentSize.description} text-gray-600 dark:text-gray-400 mb-6 max-w-md mx-auto`}>
        {finalDescription}
      </p>

      {/* Action Button */}
      {(showAction || onAction) && (
        <button
          onClick={onAction}
          className={`btn-primary ${currentSize.button} inline-flex items-center`}
        >
          <Plus size={size === 'sm' ? 14 : size === 'lg' ? 20 : 16} className="mr-2" />
          {finalActionText}
        </button>
      )}
    </div>
  );
};

export default EmptyState;