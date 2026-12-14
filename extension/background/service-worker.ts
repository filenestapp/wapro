// WA Pro Background Service Worker

// Import types
import { ExtensionMessage } from '../src/types/whatsapp';

class WAPlusServiceWorker {
  private keepAliveInterval: NodeJS.Timeout | null = null;

  constructor() {
    this.init();
  }

  private init(): void {
    this.setupEventListeners();
    this.setupKeepAlive();
  }

  private setupEventListeners(): void {
    chrome.runtime.onInstalled.addListener(this.handleInstalled.bind(this));
    chrome.action.onClicked.addListener(this.handleActionClick.bind(this));
    chrome.runtime.onMessage.addListener(this.handleMessage.bind(this));
    chrome.storage.onChanged.addListener(this.handleStorageChange.bind(this));
    chrome.runtime.onStartup.addListener(this.handleStartup.bind(this));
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

  private handleActionClick(tab: chrome.tabs.Tab): void {
    if (!tab.id) return;
    
    // Send message to content script to toggle drawer
    chrome.tabs.sendMessage(tab.id, {
      type: 'TOGGLE_DRAWER'
    }).catch(() => {
      // If content script not loaded, inject it
      chrome.scripting.executeScript({
        target: { tabId: tab.id! },
        files: ['content/content.js']
      });
    });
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
        
      case 'INJECT_SCRIPT':
        return this.handleInjectScript(message, sender, sendResponse);
        
      case 'NOTIFY':
        this.handleNotification(message);
        break;
        
      case 'CAPTURE_SCREENSHOT':
        return this.handleCaptureScreenshot(sender, sendResponse);
        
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

  private handleInjectScript(
    message: ExtensionMessage, 
    sender: chrome.runtime.MessageSender, 
    sendResponse: (response: any) => void
  ): boolean | void {
    if (message.script && sender.tab && sender.tab.id !== undefined) {
      chrome.scripting.executeScript({
        target: { tabId: sender.tab.id },
        func: message.script
      }, (results) => {
        sendResponse({ results });
      });
      return true;
    }
  }

  private handleNotification(message: ExtensionMessage): void {
    chrome.notifications.create({
      type: 'basic',
      iconUrl: 'assets/icon48.png',
      title: message.title || 'WA Pro',
      message: message.message || ''
    });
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

  private handleStartup(): void {
    this.setupKeepAlive();
  }

  private setupKeepAlive(): void {
    // Clear existing interval if any
    if (this.keepAliveInterval) {
      clearInterval(this.keepAliveInterval);
    }
    
    // Keep service worker alive
    this.keepAliveInterval = setInterval(() => {
      chrome.runtime.getPlatformInfo();
    }, 20e3);
  }
}

// Create and initialize the service worker
new WAPlusServiceWorker();