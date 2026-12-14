import { Singleton } from "../utils/Singleton";
import { debugLogger } from '../utils/debug';

/**
 * RingService - Handles incoming call ringtone playback
 */
export class RingService  extends Singleton<RingService> {
  private audio: HTMLAudioElement | null = null;
  private playCount = 0;
  private maxPlayCount = 3;
  private isPlaying = false;
  private initializationAttempts = 0;
  private maxInitializationAttempts = 3;
  private initializationTimeout: NodeJS.Timeout | null = null;

  constructor() {
    super();
    // Try to initialize after a short delay to allow Chrome APIs to be available
    this.scheduleInitialization();
  }

  private scheduleInitialization(): void {
    if (this.initializationTimeout) {
      clearTimeout(this.initializationTimeout);
    }

    this.initializationTimeout = setTimeout(() => {
      this.initializeAudio();
    }, 500); // Wait 500ms before attempting initialization
  }

  private initializeAudio(): void {
    try {
      // Check if chrome.runtime is available
      if (typeof chrome === 'undefined' || !chrome.runtime) {
        this.handleInitializationFailure('Chrome runtime not available');
        return;
      }

      // Check if getURL method is available
      if (typeof chrome.runtime.getURL !== 'function') {
        this.handleInitializationFailure('chrome.runtime.getURL not available');
        return;
      }

      // Get the ring.mp3 file URL from the extension assets
      const ringUrl = chrome.runtime.getURL('assets/ring.mp3');

      // Validate the URL
      if (!ringUrl) {
        this.handleInitializationFailure('Failed to get ring audio URL');
        return;
      }

      this.audio = new Audio(ringUrl);
      this.audio.preload = 'auto';
      this.audio.volume = 1.0;

      // Set up event listeners
      this.audio.addEventListener('ended', () => {
        this.playCount++;
        debugLogger.log(`Ring played ${this.playCount}/${this.maxPlayCount} times`);

        if (this.playCount < this.maxPlayCount && this.isPlaying) {
          // Continue playing up to 3 times
          setTimeout(() => {
            if (this.isPlaying && this.audio) {
              this.audio.currentTime = 0;
              this.audio.play().catch(debugLogger.error);
            }
          }, 100); // Small delay between loops
        } else {
          this.stopRing();
        }
      });

      this.audio.addEventListener('error', (error) => {
        debugLogger.error('Error loading ring audio:', error);
        this.handleInitializationFailure('Audio loading error');
      });

      this.audio.addEventListener('canplaythrough', () => {
        debugLogger.log('Ring audio loaded successfully');
        this.initializationAttempts = 0; // Reset attempts on success
      });

    } catch (error) {
      debugLogger.error('Failed to initialize ring audio:', error);
      this.handleInitializationFailure(`Initialization error: ${error}`);
    }
  }

  private handleInitializationFailure(reason: string): void {
    this.initializationAttempts++;
    debugLogger.warn(`Ring audio initialization failed (attempt ${this.initializationAttempts}/${this.maxInitializationAttempts}): ${reason}`);

    if (this.initializationAttempts < this.maxInitializationAttempts) {
      // Schedule retry with exponential backoff
      const delay = Math.pow(2, this.initializationAttempts) * 1000; // 2s, 4s, 8s
      this.initializationTimeout = setTimeout(() => {
        debugLogger.log('Retrying ring audio initialization...');
        this.initializeAudio();
      }, delay);
    } else {
      debugLogger.error('Ring audio initialization failed after maximum attempts');
      // Don't disable the service completely - just allow silent operation
      this.audio = null;
    }
  }

  /**
   * Retry initializing audio if it failed before
   */
  private retryInitialization(): void {
    if (!this.audio && this.initializationAttempts < this.maxInitializationAttempts) {
      this.initializeAudio();
    }
  }

  /**
   * Force retry initialization (useful if Chrome APIs become available later)
   */
  public forceRetryInitialization(): void {
    this.initializationAttempts = 0; // Reset attempt counter
    if (this.initializationTimeout) {
      clearTimeout(this.initializationTimeout);
    }
    this.initializeAudio();
  }

  /**
   * Start playing the ringtone (will loop 3 times)
   */
  public startRing(): void {
    if (this.isPlaying) {
      debugLogger.log('Ring is already playing');
      return;
    }

    this.retryInitialization();

    // Try to initialize audio if not available
    if (!this.audio) {
      this.retryInitialization();
      if (!this.audio) {
        debugLogger.error('Audio not initialized and retry failed');
        return;
      }
    }

    try {
      this.isPlaying = true;
      this.playCount = 0;
      this.audio.currentTime = 0;

      debugLogger.log('Starting ring playback (3 loops)');
      this.audio.play().catch((error) => {
        debugLogger.error('Failed to play ring:', error);
        this.stopRing();
      });
    } catch (error) {
      debugLogger.error('Error starting ring:', error);
      this.stopRing();
    }
  }

  /**
   * Stop playing the ringtone
   */
  public stopRing(): void {
    if (!this.isPlaying) {
      return;
    }

    try {
      this.isPlaying = false;
      this.playCount = 0;

      if (this.audio) {
        this.audio.pause();
        this.audio.currentTime = 0;
      }

      debugLogger.log('Ring playback stopped');
    } catch (error) {
      debugLogger.error('Error stopping ring:', error);
    }
  }

  /**
   * Check if ring is currently playing
   */
  public isRinging(): boolean {
    return this.isPlaying;
  }

  /**
   * Set the volume (0.0 to 1.0)
   */
  public setVolume(volume: number): void {
    if (this.audio) {
      this.audio.volume = Math.max(0, Math.min(1, volume));
    }
  }

  /**
   * Dispose of the service and cleanup resources
   */
  public dispose(): void {
    this.stopRing();
    if (this.audio) {
      this.audio.removeEventListener('ended', this.stopRing);
      this.audio.removeEventListener('error', this.stopRing);
      this.audio = null;
    }
  }
}

// Export singleton instance
// export const ringService = new RingService();