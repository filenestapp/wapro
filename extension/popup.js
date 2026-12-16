const versionEl = document.getElementById('popup-version');
try {
  const manifest = chrome.runtime.getManifest?.();
  if (versionEl && manifest?.version) {
    versionEl.textContent = `Version ${manifest.version}`;
  }
} catch {
  // Keep default label if manifest metadata is unavailable.
}

chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
  const currentTab = tabs?.[0];
  const isWhatsAppWeb = Boolean(currentTab?.url && currentTab.url.includes('web.whatsapp.com'));

  const actionButton = document.getElementById('action-button');
  const warning = document.getElementById('whatsapp-warning');
  if (!actionButton || !warning) return;

  if (isWhatsAppWeb && currentTab?.id) {
    warning.style.display = 'none';
    actionButton.style.display = 'block';
    actionButton.textContent = 'Open WA Pro Panel';

    actionButton.addEventListener('click', () => {
      sendMessageWithRetry(currentTab.id, { type: 'OPEN_WAPRO_DRAWER' }, 3);
    });
  } else {
    warning.style.display = 'block';
    actionButton.style.display = 'block';
    actionButton.textContent = 'Go to WhatsApp Web';

    actionButton.addEventListener('click', () => {
      chrome.tabs.create({ url: 'https://web.whatsapp.com' }, () => {
        window.close();
      });
    });
  }
});

function sendMessageWithRetry(tabId, message, maxRetries) {
  let retryCount = 0;

  function trySend() {
    chrome.tabs.sendMessage(tabId, message, () => {
      if (chrome.runtime.lastError) {
        if (retryCount < maxRetries) {
          retryCount++;
          setTimeout(trySend, 500);
        } else {
          showNotification('WA Pro is still loading. Refresh WhatsApp Web and try again.');
          chrome.tabs.reload(tabId, () => {
            window.close();
          });
        }
      } else {
        window.close();
      }
    });
  }

  trySend();
}

function showNotification(message) {
  const notification = document.createElement('div');
  notification.style.cssText = `
    position: fixed;
    top: 16px;
    left: 50%;
    transform: translateX(-50%);
    background: #16132B;
    color: white;
    padding: 10px 18px;
    border-radius: 8px;
    box-shadow: 0 4px 12px rgba(0,0,0,0.25);
    z-index: 1000;
    font-size: 12px;
    font-weight: 500;
  `;
  notification.textContent = message;
  document.body.appendChild(notification);

  setTimeout(() => {
    notification.remove();
  }, 3000);
}
