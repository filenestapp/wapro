// The popup opens before the panel, so it cannot read the language saved there: it follows the browser.
const POPUP_TEXTS = {
  en: {
    subtitle: 'Organize chats, templates, and AI replies in WhatsApp Web',
    openHint: 'Open web.whatsapp.com to launch the WA Pro panel.',
    contacts: 'Contact CRM & Tags',
    replies: 'Smart Quick Replies & AI',
    campaigns: 'Campaigns & Workflows',
    openPanel: 'Open WA Pro Panel',
    goToWhatsApp: 'Go to WhatsApp Web',
    stillLoading: 'WA Pro is still loading. Refresh WhatsApp Web and try again.',
    version: 'Version {version}',
  },
  zh: {
    subtitle: '在 WhatsApp 网页版里管理聊天、模板和 AI 回复',
    openHint: '请打开 web.whatsapp.com，再启动 WA Pro 面板。',
    contacts: '客户管理与标签',
    replies: '快捷回复与 AI',
    campaigns: '群发与自动流程',
    openPanel: '打开 WA Pro 面板',
    goToWhatsApp: '前往 WhatsApp 网页版',
    stillLoading: 'WA Pro 仍在加载。请刷新 WhatsApp 网页后重试。',
    version: '版本 {version}',
  },
  es: {
    subtitle: 'Organiza chats, plantillas y respuestas con IA en WhatsApp Web',
    openHint: 'Abre web.whatsapp.com para iniciar el panel de WA Pro.',
    contacts: 'CRM de contactos y etiquetas',
    replies: 'Respuestas rápidas e IA',
    campaigns: 'Campañas y flujos',
    openPanel: 'Abrir el panel de WA Pro',
    goToWhatsApp: 'Ir a WhatsApp Web',
    stillLoading: 'WA Pro todavía se está cargando. Recarga WhatsApp Web e inténtalo de nuevo.',
    version: 'Versión {version}',
  },
  pt: {
    subtitle: 'Organize conversas, modelos e respostas com IA no WhatsApp Web',
    openHint: 'Abra web.whatsapp.com para iniciar o painel do WA Pro.',
    contacts: 'CRM de contatos e tags',
    replies: 'Respostas rápidas e IA',
    campaigns: 'Campanhas e fluxos',
    openPanel: 'Abrir o painel do WA Pro',
    goToWhatsApp: 'Ir para o WhatsApp Web',
    stillLoading: 'O WA Pro ainda está carregando. Recarregue o WhatsApp Web e tente novamente.',
    version: 'Versão {version}',
  },
};

const popupLanguage = (navigator.language || 'en').split('-')[0].toLowerCase();
const texts = POPUP_TEXTS[popupLanguage] || POPUP_TEXTS.en;

document.documentElement.lang = POPUP_TEXTS[popupLanguage] ? popupLanguage : 'en';
document.querySelectorAll('[data-text]').forEach((element) => {
  element.textContent = texts[element.dataset.text];
});

const versionEl = document.getElementById('popup-version');
try {
  const manifest = chrome.runtime.getManifest?.();
  if (versionEl && manifest?.version) {
    versionEl.textContent = texts.version.replace('{version}', manifest.version);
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
    actionButton.textContent = texts.openPanel;

    actionButton.addEventListener('click', () => {
      sendMessageWithRetry(currentTab.id, { type: 'OPEN_WAPRO_DRAWER' }, 3);
    });
  } else {
    warning.style.display = 'block';
    actionButton.style.display = 'block';
    actionButton.textContent = texts.goToWhatsApp;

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
          showNotification(texts.stillLoading);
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
