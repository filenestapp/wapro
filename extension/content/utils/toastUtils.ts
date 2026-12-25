// Toast notification utility for user feedback
import { t } from '../services/i18nService';

export type ToastType = 'success' | 'warning' | 'error' | 'info';

export interface ToastOptions {
  type?: ToastType;
  duration?: number;
  position?: 'top-right' | 'top-left' | 'bottom-right' | 'bottom-left';
}

/** Error messages must stay visible long enough for the user to read them. */
export const ERROR_TOAST_MIN_DURATION_MS = 10_000;

// Show toast notification with different types and options
export function showToast(message: string, options: ToastOptions = {}): void {
  const {
    type = 'info',
    duration = 3000,
    position = 'top-right'
  } = options;

  // All error prompts (i.e. anything that is not a success) must be shown for
  // at least 10 seconds; callers may request a longer duration.
  const effectiveDuration = type === 'error'
    ? Math.max(duration, ERROR_TOAST_MIN_DURATION_MS)
    : duration;

  // Remove existing toast
  const existingToast = document.querySelector('.wa-plus-toast');
  if (existingToast) {
    existingToast.remove();
  }

  // Define colors and icons for different types
  const typeConfig = {
    success: { bg: '#4CAF50', icon: '✓', color: 'white' },
    warning: { bg: '#FF9800', icon: '⚠', color: 'white' },
    error: { bg: '#F44336', icon: '✗', color: 'white' },
    info: { bg: '#333', icon: 'ℹ', color: 'white' }
  };

  const config = typeConfig[type];

  // Position styles
  const positions: Record<string, Record<string, string>> = {
    'top-right': { top: '20px', right: '20px', bottom: 'unset', left: 'unset' },
    'top-left': { top: '20px', left: '20px', bottom: 'unset', right: 'unset' },
    'bottom-right': { bottom: '20px', right: '20px', top: 'unset', left: 'unset' },
    'bottom-left': { bottom: '20px', left: '20px', top: 'unset', right: 'unset' }
  };

  const positionStyle = positions[position];

  // Create toast element
  const toast = document.createElement('div');
  toast.className = 'wa-plus-toast';
  
  // Add icon and message
  const iconSpan = document.createElement('span');
  iconSpan.textContent = config.icon;
  iconSpan.style.cssText = `
    margin-right: 8px;
    font-weight: bold;
  `;
  
  const messageSpan = document.createElement('span');
  messageSpan.textContent = message;
  messageSpan.style.cssText = `
    flex: 1;
    min-width: 0;
    white-space: pre-line;
    max-height: 60vh;
    overflow-y: auto;
  `;
  
  toast.appendChild(iconSpan);
  toast.appendChild(messageSpan);

  let dismissed = false;
  const dismiss = () => {
    if (dismissed) {
      return;
    }
    dismissed = true;
    toast.remove();
  };

  if (type === 'error') {
    const closeButton = document.createElement('button');
    closeButton.type = 'button';
    closeButton.className = 'wa-plus-toast-close';
    closeButton.setAttribute('aria-label', t('close'));
    closeButton.textContent = '×';
    closeButton.style.cssText = `
      margin-left: 12px;
      padding: 0;
      border: none;
      background: transparent;
      color: ${config.color};
      font-size: 18px;
      line-height: 1;
      cursor: pointer;
      flex-shrink: 0;
    `;
    closeButton.addEventListener('click', (event) => {
      event.stopPropagation();
      dismiss();
    });
    toast.appendChild(closeButton);
  }
  
  toast.style.cssText = `
    position: fixed;
    top: ${positionStyle.top || 'unset'};
    right: ${positionStyle.right || 'unset'};
    bottom: ${positionStyle.bottom || 'unset'};
    left: ${positionStyle.left || 'unset'};
    background: ${config.bg};
    color: ${config.color};
    padding: 12px 16px;
    border-radius: 6px;
    font-size: 14px;
    z-index: 2147483647;
    box-shadow: 0 4px 12px rgba(0,0,0,0.3);
    animation: ${position.includes('right') ? 'slideInRight' : 'slideInLeft'} 0.3s ease-out;
    display: flex;
    align-items: center;
    min-width: 200px;
    max-width: 400px;
    word-wrap: break-word;
  `;

  // Add CSS animation if not exists
  if (!document.head.querySelector('style[data-wa-plus-toast]')) {
    const style = document.createElement('style');
    style.setAttribute('data-wa-plus-toast', 'true');
    style.textContent = `
      @keyframes slideInRight {
        from { 
          transform: translateX(100%); 
          opacity: 0; 
        }
        to { 
          transform: translateX(0); 
          opacity: 1; 
        }
      }
      @keyframes slideOutRight {
        from { 
          transform: translateX(0); 
          opacity: 1; 
        }
        to { 
          transform: translateX(100%); 
          opacity: 0; 
        }
      }
      @keyframes slideInLeft {
        from { 
          transform: translateX(-100%); 
          opacity: 0; 
        }
        to { 
          transform: translateX(0); 
          opacity: 1; 
        }
      }
      @keyframes slideOutLeft {
        from { 
          transform: translateX(0); 
          opacity: 1; 
        }
        to { 
          transform: translateX(-100%); 
          opacity: 0; 
        }
      }
    `;
    document.head.appendChild(style);
  }

  // Add toast to DOM
  document.body.appendChild(toast);

  // Auto remove after the effective duration (errors are never shorter than 10s), but not while somebody is
  // reading: the time starts again when the pointer leaves.
  if (effectiveDuration > 0) {
    const outAnimation = position.includes('right') ? 'slideOutRight' : 'slideOutLeft';
    let timer: ReturnType<typeof setTimeout> | undefined;
    const start = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        toast.style.animation = `${outAnimation} 0.3s ease-in`;
        timer = setTimeout(dismiss, 300);
      }, effectiveDuration);
    };
    toast.onmouseenter = () => {
      clearTimeout(timer);
      toast.style.animation = '';
    };
    toast.onmouseleave = start;
    start();
  }
}

// Convenience methods for different toast types
export const toast = {
  success: (message: string, options?: Omit<ToastOptions, 'type'>) => 
    showToast(message, { ...options, type: 'success' }),
  
  warning: (message: string, options?: Omit<ToastOptions, 'type'>) => 
    showToast(message, { ...options, type: 'warning' }),
  
  error: (message: string, options?: Omit<ToastOptions, 'type'>) => 
    showToast(message, { ...options, type: 'error' }),
  
  info: (message: string, options?: Omit<ToastOptions, 'type'>) => 
    showToast(message, { ...options, type: 'info' })
};