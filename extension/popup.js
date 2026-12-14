// Check if current tab is on WhatsApp Web
chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
  const currentTab = tabs[0];
  const isWhatsAppWeb = currentTab.url && currentTab.url.includes('web.whatsapp.com');

  const actionButton = document.getElementById('action-button');
  const warning = document.getElementById('whatsapp-warning');

  if (isWhatsAppWeb) {
    // On WhatsApp Web - show open drawer button
    warning.style.display = 'none';
    actionButton.style.display = 'none';
    // actionButton.textContent = 'Open WA Pro Dashboard';

    // actionButton.addEventListener('click', () => {
    //   // Try to send message to content script with retries
    //   sendMessageWithRetry(currentTab.id, { type: 'OPEN_WAPRO_DRAWER' }, 3);
    // });
  } else {
    // Not on WhatsApp Web - show warning and redirect button
    warning.style.display = 'block';
    actionButton.style.display = 'block';
    actionButton.textContent = 'Go to WhatsApp Web';

    actionButton.addEventListener('click', () => {
      // Open WhatsApp Web in new tab
      chrome.tabs.create({ url: 'https://web.whatsapp.com' }, () => {
        window.close();
      });
    });
  }
});

// Send message with retry mechanism
function sendMessageWithRetry(tabId, message, maxRetries) {
  let retryCount = 0;

  function trySend() {
    chrome.tabs.sendMessage(tabId, message, (response) => {
      if (chrome.runtime.lastError) {
        console.error(`Attempt ${retryCount + 1} failed:`, chrome.runtime.lastError);

        if (retryCount < maxRetries) {
          retryCount++;
          console.log(`Retrying... (${retryCount}/${maxRetries})`);
          setTimeout(trySend, 500); // Wait 500ms before retry
        } else {
          console.error('All retries failed');
          showNotification('Extension not ready. Please refresh WhatsApp Web and try again.');
          // Fallback: reload the tab
          chrome.tabs.reload(tabId, () => {
            showNotification('Refreshing page... Please click the extension icon again.');
            window.close();
          });
        }
      } else {
        console.log('Message sent successfully');
        // Close popup after opening drawer
        window.close();
      }
    });
  }

  trySend();
}

// Show notification helper
function showNotification(message) {
  const notification = document.createElement('div');
  notification.style.cssText = `
    position: fixed;
    top: 20px;
    left: 50%;
    transform: translateX(-50%);
    background: #ff9800;
    color: white;
    padding: 12px 24px;
    border-radius: 8px;
    box-shadow: 0 4px 12px rgba(0,0,0,0.2);
    z-index: 1000;
    font-size: 14px;
    font-weight: 500;
  `;
  notification.textContent = message;
  document.body.appendChild(notification);

  setTimeout(() => {
    notification.remove();
  }, 3000);
}
