import React, { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { t } from '../../utils/translation';

/**
 * Unified Modal Component
 *
 * Features:
 * - Click outside to close
 * - Fixed close button on scroll
 * - Escape key to close
 * - Customizable size
 * - Accessible with ARIA attributes
 * - Dynamic height adjustment option
 * - Resizable (bottom-right corner drag)
 */
const Modal = ({
  isOpen,
  onClose,
  title,
  children,
  footer,
  size = 'md', // sm, md, lg, xl, full
  showCloseButton = true,
  closeOnClickOutside = true,
  closeOnEscape = true,
  className = '',
  dynamicHeight = false, // Enable dynamic height adjustment
  minHeight = 'auto', // Default minimum height: 80% of viewport height
  resizable = true // Enable resize functionality
}) => {
  // Handle escape key
  useEffect(() => {
    if (!isOpen || !closeOnEscape) return;

    const handleEscape = (e) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };

    document.addEventListener('keydown', handleEscape);
    return () => document.removeEventListener('keydown', handleEscape);
  }, [isOpen, closeOnEscape, onClose]);

  // Prevent body scroll when modal is open
  useEffect(() => {
    if (isOpen) {
      document.body.style.overflow = 'hidden';
    } else {
      document.body.style.overflow = 'unset';
    }

    return () => {
      document.body.style.overflow = 'unset';
    };
  }, [isOpen]);

  // Dynamic height adjustment
  const contentRef = useRef(null);
  const [isOverflowing, setIsOverflowing] = useState(false);

  // Resize functionality
  const modalRef = useRef(null);
  const [isResizing, setIsResizing] = useState(false);
  const [dimensions, setDimensions] = useState({ width: null, height: null });

  useEffect(() => {
    if (!isOpen || !dynamicHeight) return;

    const checkOverflow = () => {
      if (contentRef.current) {
        const element = contentRef.current;
        const isOverflow = element.scrollHeight > element.clientHeight;
        setIsOverflowing(isOverflow);
      }
    };

    // Check overflow initially
    checkOverflow();

    // Set up observer to detect content changes
    const observer = new ResizeObserver(checkOverflow);
    if (contentRef.current) {
      observer.observe(contentRef.current);
    }

    // Also check on DOM changes that might not trigger ResizeObserver
    const mutationObserver = new MutationObserver(() => {
      setTimeout(checkOverflow, 50); // Small delay to allow layout changes
    });

    if (contentRef.current) {
      mutationObserver.observe(contentRef.current, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['class', 'style']
      });
    }

    return () => {
      observer.disconnect();
      mutationObserver.disconnect();
    };
  }, [isOpen, dynamicHeight]);

  // Resize functionality
  useEffect(() => {
    if (!isOpen || !resizable) return;

    const handleMouseMove = (e) => {
      if (!isResizing || !modalRef.current) return;

      const rect = modalRef.current.getBoundingClientRect();
      const newWidth = e.clientX - rect.left;
      const newHeight = e.clientY - rect.top;

      // Apply constraints
      const maxWidth = window.innerWidth * 0.95;
      const maxHeight = window.innerHeight * 0.95;
      const minWidth = 300;
      const minHeight = 200;

      setDimensions({
        width: Math.max(minWidth, Math.min(newWidth, maxWidth)),
        height: Math.max(minHeight, Math.min(newHeight, maxHeight))
      });
    };

    const handleMouseUp = () => {
      setIsResizing(false);
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
    };

    if (isResizing) {
      document.addEventListener('mousemove', handleMouseMove);
      document.addEventListener('mouseup', handleMouseUp);
      document.body.style.cursor = 'nwse-resize';
      document.body.style.userSelect = 'none';

      return () => {
        document.removeEventListener('mousemove', handleMouseMove);
        document.removeEventListener('mouseup', handleMouseUp);
        document.body.style.cursor = '';
        document.body.style.userSelect = '';
      };
    }
  }, [isOpen, resizable, isResizing]);

  const handleResizeStart = (e) => {
    e.preventDefault();
    e.stopPropagation();
    setIsResizing(true);

    // Store the initial closeOnClickOutside setting
    const originalCloseOnClickOutside = closeOnClickOutside;

    // Prevent modal from closing during resize
    if (originalCloseOnClickOutside) {
      const handleMouseUpResize = () => {
        // Small delay to ensure mouse up is fully processed
        setTimeout(() => {
          setIsResizing(false);
        }, 10);
      };

      document.addEventListener('mouseup', handleMouseUpResize, { once: true });
    }
  };

  if (!isOpen) return null;

  // Size classes
  const sizeClasses = {
    sm: 'max-w-md',
    md: 'max-w-2xl',
    lg: 'max-w-4xl',
    xl: 'max-w-6xl',
    full: 'max-w-full mx-4'
  };

  const handleBackdropClick = () => {
    if (closeOnClickOutside && !isResizing) {
      onClose();
    }
  };

  return (
    <div
      className={`fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center p-4 z-[2147483647] ${isResizing ? 'pointer-events-none' : ''}`}
      onClick={!isResizing ? handleBackdropClick : undefined}
      role="dialog"
      aria-modal="true"
      aria-labelledby={title ? 'modal-title' : undefined}
    >
      <div
        ref={modalRef}
        className={`bg-white dark:bg-gray-800 border border-[#E8E6F2] dark:border-gray-700 rounded-2xl shadow-xl w-full ${sizeClasses[size]} ${dynamicHeight ? 'h-fit' : 'max-h-[90vh]'} flex flex-col relative ${className} ${resizable ? 'resize-modal' : ''} ${isResizing ? 'pointer-events-auto' : ''}`}
        style={{
          zIndex: dynamicHeight ? 41 : 'auto',
          minHeight: minHeight ? minHeight : 'auto',
          width: dimensions.width ? `${dimensions.width}px` : '',
          height: dimensions.height ? `${dimensions.height}px` : '',
          maxWidth: dimensions.width ? 'none' : '',
          pointerEvents: isResizing ? 'auto' : undefined
        }}
        onClick={(e) => {
          if (!isResizing) {
            e.stopPropagation();
          }
        }}
      >
        {/* Header with fixed close button */}
        {(title || showCloseButton) && (
          <div className="flex items-center justify-between p-6 border-b border-[#E8E6F2] dark:border-gray-700 sticky top-0 bg-white dark:bg-gray-800 z-10 rounded-t-2xl">
            {title && (
              <h2
                id="modal-title"
                className="text-xl font-semibold text-gray-900 dark:text-gray-100 pr-8"
              >
                {title}
              </h2>
            )}
            {showCloseButton && (
              <button
                onClick={onClose}
                className="absolute top-4 right-4 text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-200 transition-colors"
                aria-label={t('closeDialog')}
              >
                <X size={24} />
              </button>
            )}
          </div>
        )}

        {/* Content - scrollable based on mode */}
        <div
          ref={contentRef}
          className={`flex-1 p-6 ${dynamicHeight && !isOverflowing ? 'overflow-visible' : 'overflow-y-auto'} ${dynamicHeight ? 'relative' : ''}`}
          style={{ zIndex: dynamicHeight ? 'auto' : 'auto' }}
        >
          {children}
        </div>

        {/* Footer - sticky at bottom */}
        {footer && (
          <div className="sticky bottom-0 bg-[#FAF9FF] dark:bg-gray-900 px-6 py-4 border-t border-[#E8E6F2] dark:border-gray-700 rounded-b-2xl">
            {footer}
          </div>
        )}

        {/* Resize handle */}
        {resizable && (
          <div
            className="absolute bottom-0 right-0 w-4 h-4 cursor-nwse-resize z-20"
            onMouseDown={handleResizeStart}
            title={t('dragToResize')}
            onClick={(e) => e.stopPropagation()}
            onDoubleClick={(e) => e.stopPropagation()}
          >
            <svg
              className="w-full h-full text-gray-400 hover:text-gray-600 dark:text-gray-500 dark:hover:text-gray-300"
              viewBox="0 0 16 16"
              fill="currentColor"
            >
              <path d="M11.5 11.5 L16 16 L11.5 11.5 Z M8 8 L16 16 L8 8 Z M4.5 4.5 L16 16 L4.5 4.5 Z" stroke="currentColor" strokeWidth="1" fill="none"/>
              <circle cx="14" cy="14" r="1.5" fill="currentColor"/>
            </svg>
          </div>
        )}
      </div>
    </div>
  );
};

export default Modal;
