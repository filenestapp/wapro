import { useEffect, useRef, useCallback } from 'react';
import { debugLogger } from '../../../utils/debug';
import { campaignService } from '../../../services/campaignService';

/**
 * Hook to protect against data loss during browser refresh
 * Handles beforeunload events and local storage persistence
 */
export const useSendingProtection = (isSending, campaignId, sendingProgress) => {
  const sendingStateRef = useRef(null);
  const SAVE_INTERVAL = 3000; // Save state every 3 seconds

  // Save sending state to localStorage
  const saveSendingState = useCallback((state) => {
    try {
      localStorage.setItem('bulkMessage_sendingState', JSON.stringify({
        ...state,
        timestamp: Date.now()
      }));
    } catch (error) {
      debugLogger.warn('Failed to save sending state:', error);
    }
  }, []);

  // Load sending state from localStorage
  const loadSendingState = useCallback(() => {
    try {
      const saved = localStorage.getItem('bulkMessage_sendingState');
      if (!saved) return null;

      const state = JSON.parse(saved);

      // Check if state is too old (> 24 hours)
      const maxAge = 24 * 60 * 60 * 1000;
      if (Date.now() - state.timestamp > maxAge) {
        localStorage.removeItem('bulkMessage_sendingState');
        return null;
      }

      return state;
    } catch (error) {
      debugLogger.warn('Failed to load sending state:', error);
      return null;
    }
  }, []);

  // Clear sending state from localStorage
  const clearSendingState = useCallback(() => {
    try {
      localStorage.removeItem('bulkMessage_sendingState');
    } catch (error) {
      debugLogger.warn('Failed to clear sending state:', error);
    }
  }, []);

  // Auto-save sending state periodically
  useEffect(() => {
    if (!isSending) return;

    const interval = setInterval(() => {
      const currentState = {
        isSending,
        campaignId,
        sendingProgress,
        lastSaved: Date.now()
      };

      saveSendingState(currentState);
      sendingStateRef.current = currentState;
    }, SAVE_INTERVAL);

    return () => clearInterval(interval);
  }, [isSending, campaignId, sendingProgress, saveSendingState]);

  // Handle beforeunload event
  useEffect(() => {
    const handleBeforeUnload = (e) => {
      return;
      if (!isSending) return;

      // Save current state immediately
      const currentState = {
        isSending,
        campaignId,
        sendingProgress,
        lastSaved: Date.now()
      };
      saveSendingState(currentState);

      // Show warning to user
      const message = 'Messages are still being sent. Are you sure you want to leave? Progress may be lost.';
      e.preventDefault();
      e.returnValue = message;
      return message;
    };

    // window.addEventListener('beforeunload', handleBeforeUnload);
    // return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [isSending, campaignId, sendingProgress, saveSendingState]);

  // Check for interrupted sending on mount
  const checkForInterruptedSending = useCallback(async () => {
    const savedState = loadSendingState();

    if (!savedState || !savedState.isSending) {
      return null;
    }

    try {
      // Verify campaign still exists and check its status
      const campaign = await campaignService.get(savedState.campaignId);

      if (!campaign) {
        clearSendingState();
        return null;
      }

      // Check if campaign is still in a sending state
      const isActuallySending = ['running', 'sending'].includes(campaign.status);

      if (!isActuallySending) {
        clearSendingState();
        return null;
      }

      return {
        savedState,
        campaign,
        canResume: campaign.status === 'paused'
      };
    } catch (error) {
      debugLogger.error('Failed to check interrupted sending:', error);
      clearSendingState();
      return null;
    }
  }, [loadSendingState, clearSendingState]);

  // Emergency save function for critical moments
  const emergencySave = useCallback(async () => {
    if (!campaignId || !sendingProgress) return;

    try {
      // Save current progress to campaign immediately
      await campaignService.update(campaignId, {
        successCount: sendingProgress.success,
        failedCount: sendingProgress.failed,
        updatedAt: new Date().toISOString()
      });

      // Also save to localStorage as backup
      saveSendingState({
        isSending,
        campaignId,
        sendingProgress,
        emergencySaved: true,
        lastSaved: Date.now()
      });
    } catch (error) {
      debugLogger.error('Emergency save failed:', error);
    }
  }, [campaignId, sendingProgress, isSending, saveSendingState]);

  return {
    saveSendingState,
    loadSendingState,
    clearSendingState,
    checkForInterruptedSending,
    emergencySave
  };
};