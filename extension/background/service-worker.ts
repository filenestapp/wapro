// WA Pro Background Service Worker

// Import types
import { ExtensionMessage } from '../src/types/whatsapp';
import {
  buildGoogleIdTokenUrl,
  isValidGoogleClientId,
  parseGoogleIdTokenRedirect,
  randomUrlSafeString,
} from '../src/services/auth/googleOAuth';

class WAPlusServiceWorker {
  constructor() {
    this.init();
  }

  private init(): void {
    this.setupEventListeners();
  }

  private setupEventListeners(): void {
    chrome.runtime.onInstalled.addListener(this.handleInstalled.bind(this));
    chrome.runtime.onMessage.addListener(this.handleMessage.bind(this));
    chrome.storage.onChanged.addListener(this.handleStorageChange.bind(this));
  }

  private handleInstalled(details: chrome.runtime.InstalledDetails): void {
    console.log('WA Pro extension installed', details);
    
    // Set default settings on first install
    if (details.reason === 'install') {
      chrome.storage.local.set({
        waplus_settings: {
          theme: 'light',
          language: 'en',
          autoSave: true,
          notificationsEnabled: true
        }
      });
    }
  }

  private handleMessage = (
    message: ExtensionMessage, 
    sender: chrome.runtime.MessageSender, 
    sendResponse: (response: any) => void
  ): boolean | void => {
    switch (message.type) {
      case 'GET_STORAGE':
        return this.handleGetStorage(message, sendResponse);
        
      case 'SET_STORAGE':
        return this.handleSetStorage(message, sendResponse);
        
      case 'CLEAR_STORAGE':
        return this.handleClearStorage(sendResponse);
        
      case 'GET_TAB_INFO':
        this.handleGetTabInfo(sender, sendResponse);
        break;
        
      case 'CAPTURE_SCREENSHOT':
        return this.handleCaptureScreenshot(sender, sendResponse);

      case 'GOOGLE_ID_TOKEN':
        return this.handleGoogleIdToken(message, sender, sendResponse);
        
      default:
        console.log('Unknown message type:', message.type);
    }
  }

  private handleGetStorage(message: ExtensionMessage, sendResponse: (response: any) => void): boolean {
    chrome.storage.local.get(message.keys || null, (result) => {
      sendResponse(result);
    });
    return true; // Keep message channel open for async response
  }

  private handleSetStorage(message: ExtensionMessage, sendResponse: (response: any) => void): boolean {
    chrome.storage.local.set(message.data, () => {
      sendResponse({ success: true });
    });
    return true;
  }

  private handleClearStorage(sendResponse: (response: any) => void): boolean {
    chrome.storage.local.clear(() => {
      sendResponse({ success: true });
    });
    return true;
  }

  private handleGetTabInfo(sender: chrome.runtime.MessageSender, sendResponse: (response: any) => void): void {
    if (sender.tab) {
      sendResponse({
        url: sender.tab.url,
        title: sender.tab.title,
        id: sender.tab.id
      });
    }
  }

  private handleCaptureScreenshot(
    sender: chrome.runtime.MessageSender, 
    sendResponse: (response: any) => void
  ): boolean {
    if (!sender.tab || !sender.tab.id) {
      sendResponse({ success: false, error: 'No active tab found' });
      return true;
    }

    // Capture the visible tab
    chrome.tabs.captureVisibleTab(
      sender.tab.windowId,
      {
        format: 'png',
        quality: 90
      },
      (dataUrl: string) => {
        if (chrome.runtime.lastError) {
          console.error('Screenshot capture error:', chrome.runtime.lastError);
          sendResponse({ 
            success: false, 
            error: chrome.runtime.lastError.message 
          });
          return;
        }

        if (!dataUrl) {
          sendResponse({ 
            success: false, 
            error: 'No screenshot data returned' 
          });
          return;
        }

        sendResponse({ 
          success: true, 
          dataUrl: dataUrl 
        });
      }
    );

    return true; // Keep message channel open for async response
  }

  // Google sign-in for the panel: opens Google's account chooser with chrome.identity and returns
  // an ID token for POST /api/auth/google. Only the extension's panel page may ask (not content
  // scripts running in web.whatsapp.com). The client ID is the worker's own build-time value.
  private handleGoogleIdToken(
    _message: ExtensionMessage,
    sender: chrome.runtime.MessageSender,
    sendResponse: (response: any) => void
  ): boolean {
    const panelUrl = chrome.runtime.getURL('panel/index.html');
    const senderUrl = sender.url || '';
    // The panel page itself, with any query or hash (e.g. ?desktop=true).
    const fromPanel = senderUrl === panelUrl || (senderUrl.startsWith(panelUrl) && /^[?#]/.test(senderUrl.slice(panelUrl.length)));
    if (sender.id !== chrome.runtime.id || !fromPanel) {
      sendResponse({ ok: false, error: 'forbidden' });
      return true;
    }
    const clientId = (globalThis as any).__WA_PLUS_GOOGLE_CLIENT_ID;
    if (!isValidGoogleClientId(clientId) || !chrome.identity?.launchWebAuthFlow) {
      sendResponse({ ok: false, error: 'not_configured' });
      return true;
    }

    const nonce = randomUrlSafeString();
    const state = randomUrlSafeString();
    const url = buildGoogleIdTokenUrl({ clientId, redirectUri: chrome.identity.getRedirectURL(), nonce, state });
    const redirectUri = chrome.identity.getRedirectURL();
    chrome.identity.launchWebAuthFlow({ url, interactive: true }, (redirectUrl) => {
      const lastError = chrome.runtime.lastError?.message || '';
      if (lastError || !redirectUrl) {
        // Chrome reports a closed window as "The user did not approve access."; anything else
        // (no network, a redirect URI Google rejects) is a failure the user should see.
        const cancelled = /did not approve|user cancel|closed/i.test(lastError);
        console.warn('[WAPro] Google sign-in did not finish:', lastError || 'no redirect');
        sendResponse({ ok: false, error: cancelled ? 'cancelled' : 'failed' });
        return;
      }
      const result = parseGoogleIdTokenRedirect(redirectUrl, { state, nonce, redirectUri });
      sendResponse(result.ok ? { ok: true, idToken: result.idToken } : { ok: false, error: result.error });
    });
    return true;
  }

  private handleStorageChange(changes: { [key: string]: chrome.storage.StorageChange }, namespace: string): void {
    if (namespace === 'local') {
      // Broadcast storage changes to all panels
      chrome.runtime.sendMessage({
        type: 'STORAGE_CHANGED',
        changes: changes
      }).catch(() => {
        // No listeners, ignore
      });
    }
  }
}

// Create and initialize the service worker
new WAPlusServiceWorker();