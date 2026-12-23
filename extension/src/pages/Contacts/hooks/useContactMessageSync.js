import { useState, useCallback, useRef } from 'react';
import { chatListSyncManager } from '../../../services/sync/chatListSyncManager';
import { debugLogger } from '../../../utils/debug';

/**
 * Hook to manage per-contact message sync state.
 * Supports full/incremental sync with progress and background execution.
 */
export function useContactMessageSync(showAlert, t) {
  const [syncStates, setSyncStates] = useState({});
  const abortControllers = useRef(new Map());

  const updateSyncState = useCallback((contactId, updates) => {
    setSyncStates(prev => ({
      ...prev,
      [contactId]: { ...prev[contactId], ...updates },
    }));
  }, []);

  const startSync = useCallback(async (contact, mode = 'full', background = false) => {
    const contactId = contact.id;

    // Prevent duplicate syncs
    if (syncStates[contactId]?.syncing) return;

    const controller = new AbortController();
    abortControllers.current.set(contactId, controller);
    // After a cancel, this run neither changes what is shown nor reports anything.
    const isCurrent = () => abortControllers.current.get(contactId) === controller;

    updateSyncState(contactId, {
      syncing: true,
      phase: 'initializing',
      batchCount: 0,
      syncedMessages: 0,
      background,
      error: null,
      mode,
    });

    try {
      const result = await chatListSyncManager.syncContactMessagesPaginated(contact, {
        mode,
        batchSize: 200,
        force: true,
        signal: controller.signal,
        onProgress: (progress) => {
          if (!isCurrent()) return;
          updateSyncState(contactId, {
            phase: progress.phase,
            batchCount: progress.batchCount,
            syncedMessages: progress.syncedMessages,
          });
        },
      });

      if (!isCurrent()) return;
      updateSyncState(contactId, {
        syncing: false,
        phase: result.success ? 'completed' : 'cancelled',
        messageCount: result.messageCount,
      });

      if (result.success && !background) {
        showAlert?.({
          title: t('success'),
          message: t('messagesSynced', { count: result.messageCount }),
          type: 'success',
        });
      }
      // The contact details also show how many messages cannot be stored, so a failure goes first.
      if (result.stopped) {
        showAlert?.({ title: t('error'), message: t('messageSyncOff'), type: 'error' });
      } else if (!result.success) {
        showAlert?.({
          title: t('error'),
          message: t('syncFailed'),
          type: 'error',
        });
      } else if (result.refusedCount > 0) {
        showAlert?.({
          title: t('syncMessages'),
          message: t('messagesNotStored', { count: result.refusedCount }),
          type: 'warning',
        });
      }
    } catch (error) {
      if (!isCurrent()) return;
      debugLogger.error(`Sync failed for contact ${contactId}:`, error);
      updateSyncState(contactId, {
        syncing: false,
        phase: 'error',
        error: error.message,
      });
      showAlert?.({
        title: t('error'),
        message: t('syncFailed'),
        type: 'error',
      });
    } finally {
      if (isCurrent()) abortControllers.current.delete(contactId);
    }
  }, [syncStates, updateSyncState, showAlert, t]);

  const cancelSync = useCallback((contactId) => {
    const controller = abortControllers.current.get(contactId);
    if (controller) {
      controller.abort();
      abortControllers.current.delete(contactId);
    }
    updateSyncState(contactId, {
      syncing: false,
      phase: 'cancelled',
    });
  }, [updateSyncState]);

  const isSyncing = useCallback((contactId) => {
    return !!syncStates[contactId]?.syncing;
  }, [syncStates]);

  const getSyncState = useCallback((contactId) => {
    return syncStates[contactId] || null;
  }, [syncStates]);

  return { syncStates, startSync, cancelSync, isSyncing, getSyncState };
}
