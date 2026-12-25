import React, { useRef, useEffect } from 'react';
import { Ban } from 'lucide-react';
import { AVAILABLE_ICONS } from '../config/iconConfig';
import { t } from '../utils/translation';

/**
 * IconPicker Component
 * @param {Object} props
 * @param {string} props.selectedIcon - Currently selected icon name
 * @param {Function} props.onSelectIcon - Callback when an icon is selected
 * @param {Function} props.onClose - Callback to close the picker
 * @param {boolean} props.allowEmpty - Allow selecting empty/no icon
 */
const IconPicker = ({ selectedIcon, onSelectIcon, onClose, allowEmpty = true }) => {
  const pickerRef = useRef(null);

  useEffect(() => {
    const handleClickOutside = (event) => {
      if (pickerRef.current && !pickerRef.current.contains(event.target)) {
        onClose();
      }
    };

    document.addEventListener('mousedown', handleClickOutside);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
    };
  }, [onClose]);

  return (
    <div
      ref={pickerRef}
      className="absolute z-10 mt-1 w-64 bg-white dark:bg-gray-700 border border-gray-300 dark:border-gray-600 rounded-lg shadow-lg p-3"
    >
      <div className="grid grid-cols-4 gap-2">
        {/* Empty/None option */}
        {allowEmpty && (
          <button
            type="button"
            onClick={() => {
              onSelectIcon('');
              onClose();
            }}
            className={`p-3 rounded hover:bg-gray-100 dark:hover:bg-gray-600 flex items-center justify-center transition-colors ${
              !selectedIcon || selectedIcon === ''
                ? 'bg-wa-green text-white hover:bg-wa-green-dark'
                : 'text-gray-700 dark:text-gray-300'
            }`}
            title={t('none')}
          >
            <Ban size={20} />
          </button>
        )}

        {/* Icon options */}
        {AVAILABLE_ICONS.map(({ name, component: IconComponent }) => (
          <button
            key={name}
            type="button"
            onClick={() => {
              onSelectIcon(name);
              onClose();
            }}
            className={`p-3 rounded hover:bg-gray-100 dark:hover:bg-gray-600 flex items-center justify-center transition-colors ${
              selectedIcon === name
                ? 'bg-wa-green text-white hover:bg-wa-green-dark'
                : 'text-gray-700 dark:text-gray-300'
            }`}
            title={t(`icon_${name}`)}
          >
            <IconComponent size={20} />
          </button>
        ))}
      </div>
    </div>
  );
};

export default IconPicker;
