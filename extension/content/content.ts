// WA Pro Content Script - Injects floating button and drawer

// Import types
import { MainUI } from './services/ui/MainUI';
import { EventListener } from './listener/EventListener';
import { postMessageToWindow } from './utils/utils';
import { TranslateService } from './services/TranslateService';
import { debugLogger } from './utils/debug';

class WAProContentScript {
  private currentUser: any;
  private mainUI!: MainUI;
  private WAPro!: any;

  constructor() {
    // Prevent multiple injections
    // if (window.waProInjected) return;
    // window.waProInjected = true;

    this.init();
  }


  private initWaPro(): void {
    this.mainUI = MainUI.getInstance();
    this.mainUI.init(this.currentUser, () => {
      const eventListener = new EventListener(this.mainUI, this.WAPro, this.currentUser);
      eventListener.init();
      const translateService = TranslateService.getInstance();
      translateService.setWAPro(this.WAPro);
      // debugLogger.log('iframe ready', this.mainUI.iframe, this.mainUI.iframe?.contentWindow);
      // ApiProxyService.getInstance().setMainUI(this.mainUI).setIframe(this.mainUI.iframe);
      // this.WAPro.initializeEventListeners();
      // setTimeout(() => {
      //   contentI18n.requestLanguageSetting();
      // }, 1000);
    });
  }


  private init(): void {
    // Wait for document to be ready
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', () => this.init());
      return;
    }

    if (window.waProInjected) return;
    window.waProInjected = true;


    // Check if we should inject on this page
    if (this.shouldInject()) {

      // Inject WhatsApp script if on WhatsApp Web
      this.injectWhatsAppScript();
    }
  }

  private shouldInject(): boolean {
    // Don't inject on chrome:// pages or extension pages
    if (window.location.protocol === 'chrome:' ||
      window.location.protocol === 'chrome-extension:' ||
      window.location.protocol === 'moz-extension:') {
      return false;
    }

    // Don't inject on iframes
    if (window !== window.top) {
      return false;
    }

    // Don't inject on not WhatsApp Web
    if (window.location.hostname !== 'web.whatsapp.com') {
      return false;
    }

    return true;
  }


  private injectWhatsAppScript(): void {
    // Only inject on WhatsApp Web
    if (window.location.hostname !== 'web.whatsapp.com') {
      return;
    }

    // Check if already injected
    if (document.getElementById('wa-plus-wpp-script') || document.getElementById('wa-plus-inject-script')) {
      return;
    }

    // if (window.waProInjected) return;

    debugLogger.log('Injecting WPP library first...');

    // First inject the WPP library
    const wppScript = document.createElement('script');
    wppScript.id = 'wa-plus-wpp-script';
    if(process.env.NODE_ENV === 'development'){
      wppScript.src = chrome.runtime.getURL('wapro/wapro.js');
    }else{
      wppScript.src = chrome.runtime.getURL('content/wapro.js');
    }

    wppScript.onload = () => {
      debugLogger.log('WPP library loaded, now injecting wa-inject script...');

      // Create and inject the wa-inject script into page context
      const waInjectScript = document.createElement('script');
      waInjectScript.id = 'wa-plus-inject-script';
      waInjectScript.src = chrome.runtime.getURL('content/wa-inject.js');

      waInjectScript.onload = () => {
        debugLogger.log('WA inject script loaded', window.WPP);
        // Set up communication with the injected script
        this.setupPageCommunication();
      };

      waInjectScript.onerror = (error) => {
        debugLogger.error('Failed to load WA inject script:', error);
        this.initWaPro();
      };

      (document.head || document.documentElement).appendChild(waInjectScript);
    };

    wppScript.onerror = (error) => {
      debugLogger.error('Failed to load WPP library:', error);
      this.initWaPro();
    };

    // Inject WPP library into the page context
    (document.head || document.documentElement).appendChild(wppScript);

    // Note: handleWAResponse is now called from handleMessage

    debugLogger.log('Started WPP library injection process');
  }

  // Setup communication with page-injected script
  private setupPageCommunication(): void {
    // Listen for messages from the injected script
    // Request initialization from the page script

    // window.postMessage({ type: 'WA_PLUS_INIT_REQUEST' }, '*');
    const requestId = postMessageToWindow({ type: 'WA_PLUS_INIT_REQUEST' });
    const messageHandler = (event: MessageEvent) => {
      if (event?.source && event.source !== window) return;
      if (!event?.data || event.data.type !== 'WA_PLUS_READY') return;
      if (event.data.requestId!== requestId) return;

      debugLogger.log('Received WA_PLUS_READY from page script:', event.data);

      // Get the user data and WAPro instance reference
      this.currentUser = event.data.payload.user;

      // Create a proxy to communicate with the page script
      this.WAPro = this.createWAProProxy();

      this.initWaPro();
      // Clean up the event listener
      window.removeEventListener('message', messageHandler);
    };
    window.addEventListener('message', messageHandler);


    
  }

  // Create a proxy object to communicate with the page-injected WAPro
  private createWAProProxy(): any {
    return new Proxy({}, {
      get: (_target, prop) => {
        return (...args: any[]) => {
          return new Promise((resolve, reject) => {
            const requestId = postMessageToWindow({
              type: 'WA_PLUS_REQUEST',
              payload: {
                method: prop,
                args: args,
              }
            });

            let timeoutId: NodeJS.Timeout;
            let resolved = false;

            // Listen for the response
            const responseHandler = (event: MessageEvent) => {
              if (event?.source && event.source !== window) return;
              if (!event?.data || event.data.type !== 'WA_PLUS_RESPONSE') return;
              if (event.data.requestId !== requestId) return;

              if (resolved) return; // Prevent double resolution
              resolved = true;

              // Clean up
              window.removeEventListener('message', responseHandler);
              clearTimeout(timeoutId);

              if (event.data.payload.error) {
                reject(new Error(event.data.payload.error));
              } else {
                resolve(event.data.payload.result);
              }
            };

            // Set up timeout (120 seconds for large contact lists)
            timeoutId = setTimeout(() => {
              if (resolved) return; // Already resolved
              resolved = true;

              // Clean up
              window.removeEventListener('message', responseHandler);
              reject(new Error(`WA Pro method '${String(prop)}' timed out after 120 seconds`));
            }, 120000); // 120 seconds (2 minutes)

            window.addEventListener('message', responseHandler);
          });
        };
      }
    });
  }

}

// Initialize the content script
new WAProContentScript();