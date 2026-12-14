// Shared button loading utilities for both mask-based (.wa-plus-icon) and <img>-based buttons

let waProLoadingStylesInjected = false;

function ensureLoadingStyles(): void {
  if (waProLoadingStylesInjected) return;
  const style = document.createElement('style');
  style.id = 'wa-plus-shared-loading-style';
  style.textContent = `
    @keyframes waProSpin { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }
    .wa-plus-rotate { animation: waProSpin 1s linear infinite; display: inline-block; }
    .wa-plus-icon { -webkit-mask-repeat:no-repeat; -webkit-mask-position:center; -webkit-mask-size:contain; mask-repeat:no-repeat; mask-position:center; mask-size:contain; }
  `;
  document.head.appendChild(style);
  waProLoadingStylesInjected = true;
}

export function showLoadingOnButton(button: HTMLElement): void {
  ensureLoadingStyles();

  // Prefer masked icon when available
  const maskIcon = button.querySelector('.wa-plus-icon') as HTMLElement | null;
  const loadingSrc = chrome.runtime.getURL('assets/functions/loading.svg');
  if (maskIcon) {
    const originalUrl = maskIcon.getAttribute('data-icon-url') || '';
    if (!button.getAttribute('data-original-icon')) {
      button.setAttribute('data-original-icon', originalUrl);
    }
    maskIcon.setAttribute('data-icon-url', loadingSrc);
    maskIcon.classList.add('wa-plus-rotate');
    // Re-apply mask for cross-browser
    (maskIcon as HTMLElement).style.webkitMaskImage = `url(${loadingSrc})`;
    maskIcon.style.maskImage = `url(${loadingSrc})`;
  } else {
    // Fallback to <img>
    const img = button.querySelector('img');
    if (img) {
      if (!button.getAttribute('data-original-icon')) {
        button.setAttribute('data-original-icon', img.getAttribute('src') || '');
      }
      img.setAttribute('src', loadingSrc);
      img.classList.add('wa-plus-rotate');
    } else if (!button.getAttribute('data-original-content')) {
      button.setAttribute('data-original-content', button.innerHTML);
      button.innerHTML = `<img src="${loadingSrc}" alt="loading" class="wa-plus-rotate" style="width:16px;height:16px;vertical-align:middle;"/>`;
    }
  }
  button.style.opacity = '0.8';
  button.style.cursor = 'not-allowed';
  (button as HTMLButtonElement).disabled = true;
}

export function clearLoadingFromButton(button: HTMLElement): void {
  // Mask-based icon path
  const maskIcon = button.querySelector('.wa-plus-icon') as HTMLElement | null;
  const originalIcon = button.getAttribute('data-original-icon');
  if (maskIcon) {
    if (originalIcon) {
      maskIcon.setAttribute('data-icon-url', originalIcon);
      maskIcon.classList.remove('wa-plus-rotate');
      (maskIcon as HTMLElement).style.webkitMaskImage = `url(${originalIcon})`;
      maskIcon.style.maskImage = `url(${originalIcon})`;
      button.removeAttribute('data-original-icon');
    } else {
      const originalContent = button.getAttribute('data-original-content');
      if (originalContent) {
        button.innerHTML = originalContent;
        button.removeAttribute('data-original-content');
      }
    }
  } else {
    // <img>-based path
    const img = button.querySelector('img');
    if (img && originalIcon) {
      img.setAttribute('src', originalIcon);
      img.classList.remove('wa-plus-rotate');
      button.removeAttribute('data-original-icon');
    } else {
      const originalContent = button.getAttribute('data-original-content');
      if (originalContent) {
        button.innerHTML = originalContent;
        button.removeAttribute('data-original-content');
      }
    }
  }

  button.style.opacity = '';
  button.style.cursor = '';
  (button as HTMLButtonElement).disabled = false;
}
