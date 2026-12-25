/**
 * WebSocket Event Configuration
 *
 * Centralized event registration for WebSocket events.
 * Add new events here to keep event handling organized and maintainable.
 */

import { debugLogger } from '../utils/debug';
import { websocketService } from './websocketService';
import type { EventConfig } from './websocketService';
import { todoService } from './todoService';

/**
 * Campaign completed event handler
 */
const handleCampaignCompleted = (_event: string, data: any) => {
  debugLogger.log('[WebSocket Event] Campaign completed:', data);
  // TODO: Show notification or update UI
};

/**
 * Message received event handler
 */
const handleMessageReceived = (_event: string, data: any) => {
  debugLogger.log('[WebSocket Event] Message received:', data);
  // TODO: Update message list or show notification
};

/**
 * Sync completed event handler
 */
const handleSyncCompleted = (_event: string, data: any) => {
  debugLogger.log('[WebSocket Event] Sync completed:', data);
  // Trigger data refresh if needed
};

/**
 * Contact updated event handler
 */
const handleContactUpdated = (_event: string, data: any) => {
  debugLogger.log('[WebSocket Event] Contact updated:', data);
  // TODO: Refresh contact list
};

/**
 * Message sent event handler
 */
const handleMessageSent = (_event: string, data: any) => {
  debugLogger.log('[WebSocket Event] Message sent:', data);
  // TODO: Update message status
};

const normalizeTaskPayload = (data: any) => {
  const raw = data?.task || data?.todo || data;
  if (!raw || typeof raw !== 'object') {
    return null;
  }

  const contactIds = Array.isArray(raw.contactIds)
    ? raw.contactIds.map((item: any) => String(item).trim()).filter(Boolean)
    : [];

  const normalized = {
    id: raw.id || raw.todoId || undefined,
    title: typeof raw.title === 'string' ? raw.title.trim() : '',
    completed: raw.completed === true,
    dueDate: raw.dueDate || null,
    contactIds,
    autoExecute: raw.autoExecute === true,
    executionConfig: raw.executionConfig,
    messageId: raw.messageId || undefined,
    executed: raw.executed === true,
    executedAt: raw.executedAt || undefined,
    executionError: raw.executionError || undefined,
  };

  if (!normalized.title) {
    return null;
  }

  return normalized;
};

const sendTaskPushResponse = (requestId: string | undefined, success: boolean, data: any = null, error?: string) => {
  if (!requestId) {
    return;
  }

  websocketService.send({
    id: requestId,
    type: 'response',
    action: 'task.push',
    success,
    data,
    error,
  });
};

const handleTaskPush = (event: string, data: any) => {
  void (async () => {
    debugLogger.log('[WebSocket Event] Task push received:', { event, data });

    const requestId = data?.requestId;
    const taskPayload = normalizeTaskPayload(data);

    if (!taskPayload) {
      const errorMessage = 'Invalid task payload';
      debugLogger.error('[WebSocket Event] Task push invalid payload:', data);
      sendTaskPushResponse(requestId, false, null, errorMessage);
      return;
    }

    try {
      const result = await todoService.bulkUpsert([taskPayload]);
      debugLogger.log('[WebSocket Event] Task push completed:', {
        id: taskPayload.id,
        title: taskPayload.title,
        result,
      });

      sendTaskPushResponse(requestId, true, {
        taskId: taskPayload.id,
        addedIds: result.addedIds,
        updatedIds: result.updatedIds,
      });
    } catch (error: any) {
      const errorMessage = error?.message || 'Failed to push task';
      debugLogger.error('[WebSocket Event] Task push failed:', error);
      sendTaskPushResponse(requestId, false, null, errorMessage);
    }
  })();
};

/**
 * WhatsApp command proxy event handler
 * Proxies commands to WPP (WhatsApp Web Plus) API via postMessage
 *
 * Format:
 * {
 *   namespace: 'chat' | 'contacts' | 'messages' | etc,
 *   function: 'sendTextMessage' | 'getChatById' | etc,
 *   params: { ...function parameters }
 * }
 *
 * Example:
 * {
 *   namespace: 'chat',
 *   function: 'sendTextMessage',
 *   params: {
 *     chatId: '1234567890@c.us',
 *     content: 'Hello world',
 *     options: {}
 *   }
 * }
 */
const handleWhatsappCmd = (event: string, data: any) => {
  debugLogger.log('[WebSocket Event] WhatsApp command request:', { event, data });

  const { namespace, function: functionName, params, requestId } = data || {};

  if (!namespace || !functionName) {
    debugLogger.error('[WebSocket Event] WhatsApp command missing namespace or function:', { namespace, functionName });
    // Send error response if requestId exists
    if (requestId) {
      websocketService.send({
        id: requestId,
        type: 'response',
        action: 'POST:/whatsapp/cmd',
        success: false,
        data: null,
        error: 'Missing namespace or function parameter'
      });
    }
    return;
  }

  // Forward to whatsapp.ts via postMessage to avoid circular dependency
  // Include requestId for bidirectional response
  if (typeof window !== 'undefined') {
    window.postMessage({
      type: 'WHATSAPP_CMD_EVENT',
      payload: {
        namespace,
        function: functionName,
        params: params || {},
        requestId: requestId || null // Critical: Include requestId for response routing
      }
    }, '*');
  }
};

/**
 * WebSocket Event Configuration Registry
 *
 * Add new events to this array to register them automatically.
 *
 * Event configuration:
 * - name: Event name/identifier
 * - description: Human-readable description (optional)
 * - handler: Event handler function
 * - enabled: Set to false to disable event (optional, default: true)
 */
export const websocketEvents: EventConfig[] = [
  {
    name: 'campaign.completed',
    description: 'Triggered when a campaign execution is completed',
    handler: handleCampaignCompleted,
    enabled: true,
  },
  {
    name: 'message.received',
    description: 'Triggered when a new message is received',
    handler: handleMessageReceived,
    enabled: true,
  },
  {
    name: 'sync.completed',
    description: 'Triggered when data synchronization is completed',
    handler: handleSyncCompleted,
    enabled: true,
  },
  {
    name: 'contact.updated',
    description: 'Triggered when a contact is updated',
    handler: handleContactUpdated,
    enabled: true,
  },
  {
    name: 'message.sent',
    description: 'Triggered when a message is successfully sent',
    handler: handleMessageSent,
    enabled: true,
  },
  {
    name: 'todo.push',
    description: 'Push a todo/task to the extension and persist it locally/cloud',
    handler: handleTaskPush,
    enabled: true,
  },
  {
    name: 'task.push',
    description: 'Alias of todo.push',
    handler: handleTaskPush,
    enabled: true,
  },
  {
    name: 'whatsapp.cmd',
    description: 'Proxy commands to WPP (WhatsApp Web Plus) API',
    handler: handleWhatsappCmd,
    enabled: true,
  },
];

let registered = false;

/**
 * Registers all configured events, once for the page. Every connection uses them.
 */
export const initializeWebSocketEvents = (): void => {
  if (registered) return;
  registered = true;
  debugLogger.log('[WebSocket Events] Initializing events...');
  websocketService.registerEvents(websocketEvents);
  debugLogger.log(`[WebSocket Events] Registered ${websocketEvents.length} events`);
};

/**
 * Get event by name
 * Useful for checking if an event is registered or getting its config
 */
export const getEventByName = (name: string): EventConfig | undefined => {
  return websocketEvents.find(event => event.name === name);
};

/**
 * Get all enabled events
 */
export const getEnabledEvents = (): EventConfig[] => {
  return websocketEvents.filter(event => event.enabled !== false);
};

/**
 * Get all disabled events
 */
export const getDisabledEvents = (): EventConfig[] => {
  return websocketEvents.filter(event => event.enabled === false);
};
