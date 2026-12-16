import React from 'react';

const Switch = ({
  checked,
  onChange,
  disabled = false,
  size = 'md',
  label,
  ariaLabel,
  className = ''
}) => {
  const sizeClasses = {
    sm: 'w-8 h-4',
    md: 'w-11 h-6',
    lg: 'w-14 h-8'
  };

  const thumbSizeClasses = {
    sm: 'w-3 h-3',
    md: 'w-5 h-5',
    lg: 'w-6 h-6'
  };

  const translateClasses = {
    sm: 'translate-x-4',
    md: 'translate-x-5',
    lg: 'translate-x-6'
  };

  return (
    <label className={`flex items-center space-x-2 cursor-pointer ${className}`}>
      {label && (
        <span className="text-sm text-gray-700 dark:text-gray-300 select-none">
          {label}
        </span>
      )}
      <button
        type="button"
        className={`${
          sizeClasses[size]
        } relative inline-flex flex-shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out  ${
          disabled
            ? 'bg-gray-200 dark:bg-gray-700 cursor-not-allowed'
            : checked
            ? 'bg-wa-green'
            : 'bg-gray-300 dark:bg-gray-600'
        }`}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        role="switch"
        aria-checked={checked}
        aria-label={ariaLabel}
      >
        <span
          className={`${
            thumbSizeClasses[size]
          } pointer-events-none inline-block rounded-full bg-white shadow transform ring-0 transition duration-200 ease-in-out ${
            checked ? translateClasses[size] : 'translate-x-0'
          } ${
            disabled ? 'bg-gray-400' : ''
          }`}
        />
      </button>
    </label>
  );
};

export default Switch;