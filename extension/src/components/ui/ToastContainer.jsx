import React from 'react';
import Toast from './Toast';

const ToastContainer = ({ toasts, onHideToast }) => {
  // Group toasts by position
  const groupedToasts = toasts.reduce((groups, toast) => {
    const position = toast.position || 'top-right';
    if (!groups[position]) {
      groups[position] = [];
    }
    groups[position].push(toast);
    return groups;
  }, {});

  return (
    <>
      {Object.entries(groupedToasts).map(([position, positionToasts]) => (
        <div key={position} className="fixed z-50 pointer-events-none">
          <div className={`space-y-2 pointer-events-auto ${getPositionClasses(position)}`}>
            {positionToasts.map((toast) => (
              <Toast
                key={toast.id}
                isOpen={toast.isOpen}
                onClose={() => onHideToast(toast.id)}
                type={toast.type}
                title={toast.title}
                message={toast.message}
                duration={0} // We handle duration in the hook
                position={position}
              />
            ))}
          </div>
        </div>
      ))}
    </>
  );
};

const getPositionClasses = (position) => {
  const positions = {
    'top-right': 'top-4 right-4',
    'top-left': 'top-4 left-4',
    'top-center': 'top-4 left-1/2 transform -translate-x-1/2',
    'bottom-right': 'bottom-4 right-4',
    'bottom-left': 'bottom-4 left-4',
    'bottom-center': 'bottom-4 left-1/2 transform -translate-x-1/2'
  };
  
  return positions[position] || positions['top-right'];
};

export default ToastContainer;