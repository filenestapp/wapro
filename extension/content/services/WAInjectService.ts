// WhatsApp Injection Script - Interacts with WhatsApp Web

// Import types to ensure Window interface extensions are available
import { Singleton } from '../utils/Singleton';
import { debugLogger } from '../utils/debug';
import { recoverFromReadinessFailure } from '../utils/readinessRecovery';
import { WAProService } from './WAProService';

export class WAInjectService extends Singleton<WAInjectService> {
  private isWAReady: boolean = false;
  private funcReady: boolean = false;
  private readinessCheckInterval: NodeJS.Timeout | null = null;
  private readinessFailureHandled: boolean = false;
  
  // WhatsApp API wrapper
  private WAPro: WAProService;


  private readyCallback: ((user: any) => void) | null = null;

  constructor(
  ) {
    super();
    this.WAPro = WAProService.getInstance();
    void this.init().catch((error) => {
      this.handleFinalReadinessFailure(error);
    });
  }

  public getWAPro(): WAProService {
    return this.WAPro;
  }

  public setReadyCallback(callback: (user: any) => void): void {
    this.readyCallback = callback;
  }
  private checkFuncReady(): boolean {
    if (!window.WPP) {
        debugLogger.log('WPP not found, trying to wait for it...');
        return false;
      }

      if(!window.WPP.isFullReady) {
        debugLogger.log('WPP is not ready yet');
        return false;
      }
      
      // debugLogger.log('WPP object found:', window.WPP);
      // debugLogger.log('WPP.conn:', window.WPP.conn);
      // debugLogger.log('WPP.contact:', window.WPP.contact);
      
      // Check if required methods are available
      const hasConn = window.WPP.conn && typeof window.WPP.conn.getMyUserId === 'function';
      const hasContact = window.WPP.contact && typeof window.WPP.contact.get === 'function';
      
      // debugLogger.log('hasConn:', hasConn);
      // debugLogger.log('hasContact:', hasContact);
      
      if (!hasConn && !hasContact) {
        debugLogger.log('Neither WPP.conn nor WPP.contact methods are ready yet');
        return false;
      }
      
      // More lenient check - if WPP exists and at least one service is available
      if (hasConn || hasContact) {
        debugLogger.log('WPP appears to be ready (at least partially)', hasConn, hasContact);
        this.funcReady = true;
        return true;
      }
      
      debugLogger.log('WPP methods not ready yet');
      return false;
  }

  private async checkWhatsAppReadiness(): Promise<void> {
    this.funcReady = this.checkFuncReady();
    if (this.funcReady) {
      debugLogger.log('WhatsApp is now ready!');
      try {
        debugLogger.log('Attempting to get current user after WPP ready...');
        const user = await this.WAPro.getCurrentUser();
        if (user) {
          this.readyCallback?.(user);
          debugLogger.log('Successfully got user and sent WA_READY');
          // Initialize WPP event listeners when WA is ready
          this.WAPro.setWAReadyState(true).initializeEventListeners();
          this.isWAReady = true;
        } else {
          debugLogger.log('Could not get user info yet, will keep trying...');
          // Don't mark as ready yet, keep checking
          // this.isWAReady = false;
        }
      } catch (error) {
        debugLogger.error('Error getting user after ready:', error);
        // Don't mark as ready yet if we can't get user info
        // this.isWAReady = false;
      }
    } else {
      debugLogger.log('WhatsApp is no longer ready', this.isWAReady, this.funcReady);
      // this.isWAReady = false;
      // Direct communication - no need for postMessage
    }
  }

  // Start checking for WhatsApp readiness
  private async startReadinessCheck(): Promise<void> {
    return new Promise<void>(async (resolve, reject) => {
      // Check immediately first
      await this.checkWhatsAppReadiness();

      // If already ready, resolve immediately
      if (this.isWAReady) {
        debugLogger.log('WhatsApp is ready immediately');
        resolve();
        return;
      }

      // Setup timeout for 2 minutes
      const timeoutId = setTimeout(() => {
        if (this.readinessCheckInterval) {
          clearInterval(this.readinessCheckInterval);
          this.readinessCheckInterval = null;
        }
        debugLogger.warn('WhatsApp WPP not ready after 2 minutes, giving up');
        reject(new Error('WhatsApp readiness check timeout after 2 minutes'));
      }, 120000); // 2 minutes = 120000ms

      // Keep checking every 3 seconds
      this.readinessCheckInterval = setInterval(async () => {
        await this.checkWhatsAppReadiness();

        if (this.isWAReady) {
          // Success - clean up and resolve
          if (this.readinessCheckInterval) {
            clearInterval(this.readinessCheckInterval);
            this.readinessCheckInterval = null;
          }
          clearTimeout(timeoutId);
          debugLogger.log('WhatsApp is ready after polling');
          resolve();
        }
      }, 3000); // Check every 3 seconds
    });
  }


  // Initialize when DOM is ready  
  private async init(): Promise<void> {
    debugLogger.log('WA Pro injection script loaded');
    
    try {
      // Wait for WPP library (should already be loaded by content script)
      await this.waitForWPP();
      debugLogger.log('WPP library is available');
    } catch (error) {
      debugLogger.error('Failed to find WPP library:', error);
      // Continue anyway to handle the case
    }
    
    // Start checking for WhatsApp readiness
    await this.startReadinessCheck();
    
    // Also check when window loads and after a longer delay
    // if (document.readyState === 'complete') {
    //   setTimeout(() => this.startReadinessCheck(), 0);
    //   setTimeout(() => this.startReadinessCheck(), 2000); // Extra check after 5s
    // } else {
    //   window.addEventListener('load', () => {
    //     setTimeout(() => this.startReadinessCheck(), 0);
    //     setTimeout(() => this.startReadinessCheck(), 2000); // Extra check after 5s
    //   });
    // }
  }

  // Wait for WPP to be available (it should already be loaded by content script)
  private waitForWPP(): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      // Check if WPP is already available
      debugLogger.log('wait for WPP...', window.WPP?.isReady, window.WPP?.isFullReady);
      
      if (window.WPP?.isReady) {
        debugLogger.log('WPP already available');
        resolve();
        return;
      }
      
      debugLogger.log('Waiting for WPP to initialize...');
      
      // Wait for WPP to be available
      const checkInterval = setInterval(() => {
        debugLogger.log('wait for WPP...', window.WPP?.isReady, window.WPP?.isFullReady);
        if (window.WPP?.isReady) {
          clearInterval(checkInterval);
          debugLogger.log('WPP is now available!');
          resolve();
        }
      }, 500);
      
      // Timeout after 60 seconds
      setTimeout(() => {
        clearInterval(checkInterval);
        if (!window.WPP?.isReady) {
          reject(new Error('WPP library initialization timeout - WPP not found'));
        }
      }, 60000);
    });
  }

  private handleFinalReadinessFailure(error: unknown): void {
    if (this.readinessFailureHandled) {
      return;
    }
    this.readinessFailureHandled = true;

    debugLogger.error('WhatsApp readiness recovery failed:', error);
    recoverFromReadinessFailure(window);
  }

}
