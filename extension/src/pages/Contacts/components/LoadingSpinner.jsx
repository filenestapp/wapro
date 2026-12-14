import React from 'react';
import LoadingSpinnerUniversal from '../../../components/ui/LoadingSpinner';

/**
 * Contacts LoadingSpinner Component
 * Wrapper around the universal LoadingSpinner with Contacts-specific defaults
 *
 * @param {number} progress - Progress percentage (0-100)
 * @param {string} status - Status message
 * @param {Object} props - Additional props to pass to universal component
 */
const LoadingSpinner = ({ progress = 0, status = '', ...props }) => {
  return (
    <LoadingSpinnerUniversal
      progress={progress}
      status={status}
      theme="green"
      size="md"
      showIcon={true}
      showProgress={true}
      {...props}
    />
  );
};

export default LoadingSpinner;
