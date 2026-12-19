import ActionsConfig from '../config/actionsConfig';
import { debugLogger } from '../utils/debug';
import {
  WAServiceEvent,
  PostMessage,
  WAContact,
  ChatMessage,
  uploadMetadata,
  UploadResponse,
} from '../types/whatsapp';

import { settingService } from './settingService';
import { knowledgeService } from './knowledgeService';
import { timeBasedReplyService } from './timeBasedReplyService';
import { todoService } from './todoService';
import { contactService } from './contactService';
import { apiClient, APIError } from './apiClient';
import { websocketService } from './websocketService';
import { MediaFile, mediaService, storeMediaInLibrary } from './mediaService';
import { DefaultCustomData, GetTodoBadgeCount } from '../utils/functions';
import knowledgeTranslationService from './knowledgeTranslationService';
import { hybridDataProvider } from './dataProvider';
import { credentialService } from './credentialService';
import { workflowService } from './workflowService';
import { calculateChecksumFromArrayBuffer, calculateFileChecksum, convertArrayToMapFormat, convertContactIdToKey, getImageDimensions } from '../utils/common';
import { authService } from './authService';
import { showMessageAccess } from './messageAccess';
import { dbUtils } from '../utils/database';
import { pluginService } from './pluginService';
import messageIndexService, { normalizeMessageId } from './messageIndexService';
import { campaignService } from './campaignService';
import { aiAssistantService } from './aiAssistantService';
import { loadMessageForwardRules } from './messageForwardingRules';
import { callLogSyncManager } from './sync/callLogSyncManager';
import { postMessageToHost } from '../utils/desktopPanelBridge';

interface ServiceListener {
  event: WAServiceEvent;
  callback: (data: any) => void;
}

interface PendingRequest {
  resolve: (value: any) => void;
  reject: (reason?: any) => void;
  timeoutId?: ReturnType<typeof setTimeout>;
}

// WhatsApp API service - communicates with content script
class WhatsAppService {
  private isReady: boolean = false;
  private currentUser: WAContact | null = null;
  private permissions: any = {};
  private pendingRequests: Map<string | number, PendingRequest> = new Map();
  private listeners: Set<ServiceListener> = new Set();
  private messageListeners: Map<string, Set<(message: PostMessage) => void | Promise<void>>> = new Map();
  private lastCheckStatusTime: number = 0;
  private readonly CHECK_STATUS_DEBOUNCE_MS = 2000; 
  private readonly boundHandleMessage = (event: MessageEvent) => this.handleMessage(event);

  constructor() {
    // Listen for messages from content script
    window.addEventListener('message', this.boundHandleMessage);

    // Don't check status immediately - wait for inject script to be ready
    debugLogger.log('WhatsApp service initialized, waiting for inject script to be ready');
  }

  // Expose current permissions
  getPermissions(): any {
    // Prefer in-memory permissions; fallback to localStorage
    if (this.permissions && Object.keys(this.permissions).length > 0) return this.permissions;
    try {
      const stored = localStorage.getItem('wa-plus-permissions');
      if (stored) {
        this.permissions = JSON.parse(stored);
      }
    } catch { }
    return this.permissions || {};
  }

  // Add event listener
  on(event: WAServiceEvent, callback: (data: any) => void): void {
    debugLogger.log('WhatsApp service adding listener:', event);
    // Avoid duplicate registrations by checking existing entries
    for (const listener of this.listeners) {
      if (listener.event === event && listener.callback === callback) {
        return;
      }
    }
    this.listeners.add({ event, callback });
    // If already ready and listener is for 'ready', invoke immediately
    if (event === 'ready' && this.isReady) {
      try {
        callback({ user: this.currentUser, permissions: this.permissions });
      } catch (error) {
        debugLogger.error('Error in immediate ready callback:', error);
      }
    }
  }

  onMessage(type: string, handler: (message: PostMessage) => void | Promise<void>): void {
    if (!this.messageListeners.has(type)) {
      this.messageListeners.set(type, new Set());
    }
    const listeners = this.messageListeners.get(type)!;
    if (listeners.has(handler)) {
      return;
    }
    listeners.add(handler);
  }

  offMessage(type: string, handler: (message: PostMessage) => void | Promise<void>): void {
    const listeners = this.messageListeners.get(type);
    if (!listeners) {
      return;
    }
    listeners.delete(handler);
    if (listeners.size === 0) {
      this.messageListeners.delete(type);
    }
  }

  // Remove event listener
  off(event: WAServiceEvent, callback: (data: any) => void): void {
    debugLogger.log('WhatsApp service removing listener:', event);
    this.listeners.forEach(listener => {
      if (listener.event === event && listener.callback === callback) {
        this.listeners.delete(listener);
      }
    });
  }

  cleanup(): void {
    window.removeEventListener('message', this.boundHandleMessage);
    for (const pending of this.pendingRequests.values()) {
      if (pending.timeoutId) {
        clearTimeout(pending.timeoutId);
      }
      pending.reject(new Error('WhatsAppService cleanup'));
    }
    this.pendingRequests.clear();
    this.listeners.clear();
    this.messageListeners.clear();
  }

  // Emit event to listeners
  emit(event: WAServiceEvent, data: any): void {
    debugLogger.log('WhatsApp service emitting event:', event);
    this.listeners.forEach(listener => {
      if (listener.event === event) {
        try {
          listener.callback(data);
        } catch (error) {
          debugLogger.error('Error in WhatsApp service listener:', error);
        }
      }
    });
  }

  // Handle messages from content script
  async handleMessage(event: MessageEvent): Promise<void> {
    // Safety check for event object
    if (!event || !event.source) {
      debugLogger.warn('Invalid event object received:', event);
      return;
    }

    // Only handle messages from the parent window (content script) or self (postMessage within same window)
    debugLogger.log('WhatsApp service received message event:', event);
    if (event.source !== window.parent && event.source !== window) return;

    if (!event.data || typeof event.data !== 'object') return;

    const message = event.data as PostMessage;

    debugLogger.log('WhatsApp service received message:', message);

    switch (message.type) {
      case 'WA_INJECT_READY':
        debugLogger.log('WhatsApp inject script is ready, starting initial status check', message);
        // Handle permissions delivered with WA_INJECT_READY
        try {
          const perms = message.payload?.permissions || {};
          this.permissions = perms;
          // Persist for later loads as a fallback
          try {
            localStorage.setItem('wa-plus-permissions', JSON.stringify(perms));
          } catch (e) {
            debugLogger.warn('Failed to persist permissions to localStorage:', e);
          }
        } catch (e) {
          debugLogger.warn('Failed to process permissions from WA_INJECT_READY:', e);
        }
        this.handleStatusChange(message);
        break;

      case 'WA_STATUS_CHANGED':
        this.handleStatusChange(message);
        break;

      case 'WA_RESPONSE':
        this.handleResponse(message);
        break;
      case 'UPDATE_CONTACT_LANGUAGE': {
        try {
          const { contactId, language } = (message as any).payload || {};
          if (contactId && language) {
            await contactService.updateCustomData(contactId, { language });
          }
        } catch (e) {
          debugLogger.error('Failed to update contact language:', e);
        }
        break;
      }
      case 'UPDATE_CONTACT_BIRTHDAY': {
        try {
          const { contactId, birthday } = (message as any).payload || {};
          if (contactId && birthday) {
            await contactService.updateCustomData(contactId, { birthday });
          }
        } catch (e) {
          debugLogger.error('Failed to update contact language:', e);
        }
        break;
      }
      case 'UPDATE_CONTACT_AI_ASSISTANT': {
        try {
          const { contactId, enabled } = (message as any).payload || {};
          if (contactId !== undefined) {
            await contactService.updateCustomData(contactId, { aiAssistantEnabled: enabled });
          }
        } catch (e) {
          debugLogger.error('Failed to update contact AI Assistant state:', e);
        }
        break;
      }
      case 'GET_AI_ASSISTANT_BOT_INFO': {
        try {
          debugLogger.log('[whatsapp.ts] GET_AI_ASSISTANT_BOT_INFO received');

          // Get bot info from settings
          const botInfo = await settingService.get('aiAssistantBotInfo');

          debugLogger.log('[whatsapp.ts] Retrieved bot info:', botInfo);

          // Send response back
          this.sendToContent(
            message.response || 'GET_AI_ASSISTANT_BOT_INFO_RESPONSE',
            {
              success: true,
              data: botInfo || null
            },
            message.requestId
          );
        } catch (e) {
          debugLogger.error('Failed to get AI Assistant bot info:', e);
          // Send error response
          this.sendToContent(
            message.response || 'GET_AI_ASSISTANT_BOT_INFO_RESPONSE',
            {
              success: false,
              error: e instanceof Error ? e.message : 'Failed to get bot info',
              data: null
            },
            message.requestId
          );
        }
        break;
      }
      case 'OPEN_CONTACT_SETTINGS': {
        try {
          const { contactId, customData } = (message as any).payload || {};
          debugLogger.log('[whatsapp.ts] OPEN_CONTACT_SETTINGS received:', { contactId, customData });
          if (contactId) {
            // First, dispatch event to navigate to contacts page
            debugLogger.log('[whatsapp.ts] Dispatching navigateToContact event');
            window.dispatchEvent(new CustomEvent('navigateToContact', {
              detail: { contactId, customData }
            }));

            // Then dispatch event to open the modal (for when contacts page is active)
            debugLogger.log('[whatsapp.ts] Dispatching openContactSettings event');
            window.dispatchEvent(new CustomEvent('openContactSettings', {
              detail: { contactId, customData }
            }));
          } else {
            debugLogger.warn('[whatsapp.ts] No contactId in payload');
          }
        } catch (e) {
          debugLogger.error('Failed to open contact settings:', e);
        }
        break;
      }
      case 'OPEN_AI_ANALYSIS': {
        try {
          const { contactId, customData } = (message as any).payload || {};
          debugLogger.log('[whatsapp.ts] OPEN_AI_ANALYSIS received:', { contactId, customData });
          if (contactId) {
            // Store contactId in sessionStorage for auto-selection
            sessionStorage.setItem('aiAnalysisSelectedContact', contactId);

            // Dispatch event to navigate to AI Analysis page
            debugLogger.log('[whatsapp.ts] Dispatching navigateToAIAnalysis event');
            window.dispatchEvent(new CustomEvent('navigateToAIAnalysis', {
              detail: { contactId, customData }
            }));

            // Then dispatch event to open AI Analysis modal (for when AI Analysis page is active)
            debugLogger.log('[whatsapp.ts] Dispatching openAIAnalysis event');
            window.dispatchEvent(new CustomEvent('openAIAnalysis', {
              detail: { contactId, customData }
            }));
          } else {
            debugLogger.warn('[whatsapp.ts] No contactId in OPEN_AI_ANALYSIS payload');
          }
        } catch (e) {
          debugLogger.error('Failed to open AI Analysis:', e);
        }
        break;
      }
      case 'AUTO_REPLY_TOGGLE_CHANGED':
        // Auto reply toggle was changed from MainUI
        // Broadcast the change to all React components that might need it
        settingService.setSetting('autoReplyEnabled', message.payload.enabled);
        window.dispatchEvent(new CustomEvent('autoReplyStateChanged', {
          detail: { enabled: message.payload.enabled }
        }));
        this.sendToContent(
          message.response || 'AUTO_REPLY_STATE_CHANGED',
          { autoReplyEnabled: message.payload.enabled }
        );
        break;
      case 'KNOWLEDGE_ENTRIES_REQUEST':
        // Content script is requesting knowledge base entries
        try {
          const knowledgeEntries = await knowledgeService.list();
          const knowledgeEntriesPayload = knowledgeEntries.map(entry => ({
            id: entry.id,
            title: entry.title,
            answer: entry.answer,
            tags: Array.isArray(entry.tags) ? entry.tags : [],
            createdAt: entry.createdAt ? new Date(entry.createdAt).toISOString() : null,
            updatedAt: entry.updatedAt ? new Date(entry.updatedAt).toISOString() : null
          }));

          const autoReplyMessage = await settingService.getSetting('autoReplyMessage', '');
          const callAutoReplySettings = await settingService.getSetting('callAutoReplySettings', null);
          const timeBasedReplies = await timeBasedReplyService.getActiveTimeBasedReplies();

          this.sendToContent(
            message.response || 'KNOWLEDGE_ENTRIES_RESPONSE',
            {
              autoReplyMessage,
              knowledgeEntries: knowledgeEntriesPayload,
              timeBasedReplies,
              callAutoReplySettings,
            },
            message.requestId
          );
        } catch (err) {
          debugLogger.error('Failed to retrieve knowledge entries for content script:', err);
          this.sendToContent(
            message.response || 'KNOWLEDGE_ENTRIES_RESPONSE',
            {
              autoReplyMessage: '',
              knowledgeEntries: [],
              timeBasedReplies: [],
              callAutoReplySettings: null,
            },
            message.requestId
          );
        }
        break;

      case 'PLUGINS_REQUEST':
        // Content script is requesting enabled plugins for a chat
        try {
          const { chatId } = message.payload || {};
          debugLogger.log('[PLUGINS_REQUEST] Received request for plugins, chatId:', chatId);

          // Get all enabled plugins
          const allPlugins = await pluginService.getPlugins();
          debugLogger.log('[PLUGINS_REQUEST] Retrieved all plugins:', allPlugins?.length || 0);

          // Determine chat scope (individual or group)
          const isGroup = chatId?.includes('@g.us') || false;

          // Filter plugins based on scope and enabled status
          const enabledPlugins = allPlugins.filter((plugin: any) => {
            if (!plugin.enabled) return false;

            // Filter by scope
            if (plugin.scope === 'all') return true;
            if (plugin.scope === 'individual' && !isGroup) return true;
            if (plugin.scope === 'group' && isGroup) return true;

            return false;
          });

          debugLogger.log('[PLUGINS_REQUEST] Filtered enabled plugins:', enabledPlugins.length);

          // Fetch content for each enabled plugin
          const pluginsWithContent = await Promise.all(enabledPlugins.map(async (plugin: any) => {
            try {
              // Call webhook silently during background chat plugin enrichment
              const webhookResponse = await pluginService.callPluginWebhook(plugin, chatId, {
                suppressErrorToast: true,
              });

              return {
                ...plugin,
                content: webhookResponse || null
              };
            } catch (error) {
              debugLogger.error(`[PLUGINS_REQUEST] Failed to fetch content for plugin ${plugin.name}:`, error);
              // Return plugin without content on error
              return {
                ...plugin,
                content: null
              };
            }
          }));

          this.sendToContent(
            message.response || 'PLUGINS_RESPONSE',
            {
              enabledPlugins: pluginsWithContent,
              chatId,
              isGroup
            },
            message.requestId
          );

          debugLogger.log('[PLUGINS_REQUEST] Sent plugins response:', pluginsWithContent.length);
        } catch (err) {
          debugLogger.error('[PLUGINS_REQUEST] Failed to retrieve plugins:', err);
          this.sendToContent(
            message.response || 'PLUGINS_RESPONSE',
            {
              enabledPlugins: [],
              chatId: message.payload?.chatId,
              isGroup: false
            },
            message.requestId
          );
        }
        break;

      case 'MESSAGE_FORWARD_RULES_REQUEST':
        try {
          const rules = await loadMessageForwardRules();
          this.sendToContent(
            message.response || 'MESSAGE_FORWARD_RULES_RESPONSE',
            { rules },
            message.requestId
          );
        } catch (err) {
          debugLogger.error('Failed to retrieve message forwarding rules:', err);
          this.sendToContent(
            message.response || 'MESSAGE_FORWARD_RULES_RESPONSE',
            { rules: [] },
            message.requestId
          );
        }
        break;

      case 'SYNC_CALL_LOGS_FROM_DEVICE':
        try {
          const count = Number(message.payload?.count) || 50;
          const normalizedCount = Math.min(50, Math.max(1, count));
          const logs = await this.request('GET_CALL_LOGS', { count: normalizedCount });
          await callLogSyncManager.syncRawLogs(logs);
          await callLogSyncManager.syncAll();
          this.sendToContent(
            message.response || 'SYNC_CALL_LOGS_FROM_DEVICE_RESPONSE',
            { success: true, count: normalizedCount },
            message.requestId
          );
        } catch (err) {
          debugLogger.error('Failed to sync call logs from device:', err);
          this.sendToContent(
            message.response || 'SYNC_CALL_LOGS_FROM_DEVICE_RESPONSE',
            {
              success: false,
              error: err instanceof Error ? err.message : 'Failed to sync call logs from device',
            },
            message.requestId
          );
        }
        break;

      case 'SYNC_TO_PLUGIN': {
        try {
          const { pluginId, chatId } = (message as any).payload || {};
          debugLogger.log('[SYNC_TO_PLUGIN] Received sync request, pluginId:', pluginId, 'chatId:', chatId);

          // Get contact info for the chatId
          const contactInfo = await contactService.get(chatId);
          debugLogger.log('[SYNC_TO_PLUGIN] Contact info:', contactInfo);

          // Get current user
          const currentUser = await this.getCurrentUser();
          debugLogger.log('[SYNC_TO_PLUGIN] Current user:', currentUser);

          // Sync data to plugin using pluginService
          const syncResponse = await pluginService.syncToPlugin(pluginId, chatId, contactInfo, currentUser);

          debugLogger.log('[SYNC_TO_PLUGIN] Sync completed, response:', syncResponse);

          // Send success response back to content
          this.sendToContent(
            'SYNC_TO_PLUGIN_RESPONSE',
            {
              success: true,
              pluginId,
              chatId,
              response: syncResponse
            }
          );
        } catch (error: any) {
          debugLogger.error('[SYNC_TO_PLUGIN] Failed to sync data to plugin:', error);
          this.sendToContent(
            'SYNC_TO_PLUGIN_RESPONSE',
            {
              success: false,
              error: error?.message || 'sync to plugin error'
            }
          );
        }
        break;
      }

      case 'ADD_TODO_REQUEST': {
        try {
          const { title, contactIds = [], dueDate } = (message as any).payload || {};
          let uniqueContactIds = [];
          if (Array.isArray(contactIds)) {
            for (let i = 0; i < contactIds.length; i++) {
              uniqueContactIds.push(contactIds[i]);
            }
          } else {
            uniqueContactIds.push(contactIds);
          }
          await todoService.create({
            title: title || 'New Todo',
            completed: false,
            contactIds: uniqueContactIds,
            dueDate: dueDate ? new Date(dueDate) : undefined
          });
          const { pendingCount, overdueCount } = await GetTodoBadgeCount();
          this.sendToContent(
            message.response || 'TODO_BADGE_UPDATE',
            { pendingCount, overdueCount }
          );
        } catch (e) {
          debugLogger.error('Failed to add todo from content message:', e);
        }
        break;
      }

      case 'OPEN_TODO_LIST_WITH_CREATE': {
        try {
          // Just log the event, actual handling is done by EventListener and App.tsx
          debugLogger.log('OPEN_TODO_LIST_WITH_CREATE event received');
        } catch (e) {
          debugLogger.error('Failed to process OPEN_TODO_LIST_WITH_CREATE:', e);
        }
        break;
      }

      case 'NEW_MESSAGE_EVENT': {
        try {
          const msg = (message as any)?.payload?.message as ChatMessage;
          let contactId: string | undefined = msg.chatId;
          if (!contactId) {
            debugLogger.warn('NEW_MESSAGE_EVENT missing contactId');
            break;
          }

          // Remove device identifier (e.g., :21) from contactId
          // Format: number:device@c.us -> number@c.us
          const cleanContactId = contactId.replace(/:\d+@/, '@');
          if (cleanContactId !== contactId) {
            debugLogger.log('NEW_MESSAGE_EVENT: Cleaned contactId from', contactId, 'to', cleanContactId);
            contactId = cleanContactId;
          }

          const originalContactId = contactId;

          // Check if contact exists in database before processing
          let existingContact = null;
          try {
            existingContact = await contactService.get(contactId);
            debugLogger.log('Contact exists check for', contactId, ':', existingContact ? 'found' : 'not found');
          } catch (checkError) {
            debugLogger.error('Failed to check contact existence:', checkError);
          }

          // If contact doesn't exist, sync WhatsApp contacts first
          if (!existingContact) {
            try {
              debugLogger.log('Contact not found in database, syncing WhatsApp contacts...');
              // Get current contact from WhatsApp to sync
              const waContact = await this.getContact(contactId);
              if(waContact?.phone) {
                const newContactId = waContact?.phone+'@c.us';
                debugLogger.log('Converted contactId to', newContactId);
                existingContact = await contactService.get(newContactId);
                if(existingContact) {
                  // Check whether existingContact.contactInof.duplicateIds contains contactId.
                  if(existingContact.contactInfo.duplicateIds && existingContact.contactInfo.duplicateIds.length > 0) {
                    let exist = false;
                    for(let i = 0; i < existingContact.contactInfo.duplicateIds.length; i++) {
                      if(existingContact.contactInfo.duplicateIds[i] === contactId) {
                        exist = true;
                        break;
                      }
                    }
                    if(!exist) {
                      existingContact.contactInfo.duplicateIds.push(contactId);
                      await contactService.update(newContactId, existingContact.customData, existingContact.contactInfo);
                    }
                  } else {
                    existingContact.contactInfo.duplicateIds = [contactId];
                    await contactService.update(newContactId, existingContact.customData, existingContact.contactInfo);
                  }
                  contactId = newContactId;
                }
              }
              if (!existingContact && waContact) {
                debugLogger.log('Syncing new contact from WhatsApp:', contactId);
                existingContact = await contactService.create({
                  id: contactId,
                  contactInfo: waContact,
                  customData: DefaultCustomData()
                });
                debugLogger.log('New contact synced successfully:', contactId);
              } else {
                debugLogger.warn('Could not get contact from WhatsApp for sync:', contactId);
              }
            } catch (syncError) {
              debugLogger.error('Failed to sync WhatsApp contact:', syncError);
              // Continue processing even if sync fails
            }
          }

          const lastMessage = {
            id: msg?.id,
            body: msg?.body,
            type: msg?.type,
          };
          const lastMessageTimestamp = msg?.timestamp;

          const preview = this.buildContactPreviewFromMessage(msg);
          const existingPreviewTimestamp = this.getContactPreviewTimestamp(existingContact?.contactInfo?.preview);
          const shouldUpdatePreview = !existingPreviewTimestamp || !preview.t || preview.t >= existingPreviewTimestamp;
          const updatedContactInfo = existingContact?.contactInfo
            ? {
              ...existingContact.contactInfo,
              hasChat: true,
              ...(shouldUpdatePreview ? { preview } : {}),
            }
            : undefined;

          // Update contact's last message data and contactInfo.preview together.
          await contactService.update(
            contactId,
            {
              "lastMessage": lastMessage,
              "lastMessageTimestamp": lastMessageTimestamp,
            },
            updatedContactInfo
          );
          debugLogger.log('Updated contact custom data:', contactId, {
            originalContactId,
            lastMessage,
            lastMessageTimestamp,
            preview: shouldUpdatePreview ? preview : existingContact?.contactInfo?.preview,
          });

          // Sync message to cloud
          try {
            await hybridDataProvider.chatMessages.syncToCloud(msg);
            debugLogger.log('Message synced to cloud:', msg.id);

            // Successfully synced to cloud, add to exclude list
            if (msg.id && msg.timestamp) {
              await dbUtils.excludeMessageIds.add(msg.id, msg.timestamp);
              debugLogger.log('Message added to exclude list:', msg.id);
            }
            if (msg.id && msg.timestamp) {
              await contactService.updateCustomData(contactId, {
                lastSyncedCloudMessageId: msg.id,
                lastSyncedCloudMessageTimestamp: msg.timestamp,
              });
              await dbUtils.chatLastMessages.upsert(contactId, msg.id, msg.timestamp);
            }
          } catch (syncError) {
            debugLogger.error('Failed to sync message to cloud:', syncError);
            // Don't throw - allow local processing to continue even if cloud sync fails
          }
        } catch (e) {
          debugLogger.error('Failed to handle NEW_MESSAGE_EVENT:', e);
        }
        break;
      }

      case 'GET_LANGUAGE_SETTING_REQUEST':
        // Get current language from settingService instead of React hook
        const currentLanguage = await settingService.getSetting('language') || 'en';
        this.sendToContent(
          'LANGUAGE_SETTING_RESPONSE',
          { language: currentLanguage },
          message.requestId
        );
        break;
      case 'GET_CONTACT_DATA_REQUEST':
        try {
          const contactId = message.payload?.contactId;

          const contact = await contactService.get(contactId);
          debugLogger.log('Found contact data:', contact);
          if (!contact && !message.payload?.startup) {
            let waContact = message.payload?.contact;
            if (!waContact) {
              waContact = await this.getContact(contactId);
            }
            if (!waContact) {
              debugLogger.warn('Contact not found:', contactId);
              return;
            }
            await contactService.create({
              id: contactId,
              contactInfo: waContact,
              customData: DefaultCustomData()
            });
          }
          // Merge functions with defaults to ensure new actions are present
          const defaults = ActionsConfig.getDefaultCheckedActions();
          const existing = contact?.customData?.functions || [];
          const existingMap = new Map<string, any>(
            existing.map((f: any) => [String(f.name || '').toLowerCase(), f])
          );
          const merged = [
            // Ensure all defaults exist, favor existing settings (checked/action)
            ...defaults.map((d: any) => {
              const key = String(d.name || '').toLowerCase();
              const ex = existingMap.get(key);
              return ex ? { ...d, ...ex } : d;
            }),
            // Append any custom functions not in defaults
            ...existing.filter((f: any) => !defaults.some((d: any) => String(d.name || '').toLowerCase() === String(f.name || '').toLowerCase()))
          ];
          const contactData = { ...contact?.customData, functions: merged };
          this.sendToContent(
            message.response || 'CONTACT_DATA_RESPONSE',
            {
              chatId: contactId,
              contactData: contactData,
              contactInfo: contact?.contactInfo
            },
            message.requestId
          );
        } catch (error) {
          debugLogger.error('Failed to handle contact data request:', error);
        }
        break;
      case 'MESSAGE_ACTION_LOCKED':
        showMessageAccess(type => this.sendToContent(type));
        break;

      case 'FUNCTION_CLICKED':
        debugLogger.log('Function clicked:', message.payload);
        break;

      case 'LIST_ACTIONS_REQUEST': {
        try {
          // Get only frontend actions from hybridDataProvider
          const all = message.payload?.all === 'all';
          let allActions = [];
          if (all) {
            allActions = await hybridDataProvider.actions.list();
          } else {
            allActions = await hybridDataProvider.actions.listFrontend();
          }
          debugLogger.log('Retrieved frontend actions:', allActions);

          this.sendToContent(
            message.response || 'LIST_ACTIONS_RESPONSE',
            {
              success: true,
              data: allActions
            },
            message.requestId
          );
        } catch (error) {
          debugLogger.error('Failed to list actions:', error);
          this.sendToContent(
            message.response || 'LIST_ACTIONS_RESPONSE',
            {
              success: false,
              error: error instanceof Error ? error.message : 'Failed to list actions',
              data: []
            },
            message.requestId
          );
        }
        break;
      }

      case 'API_REQUEST':
        // Handle API request from content script
        this.handleApiRequest(message);
        break;
      case 'TRANSLATED_KNOWLEDGE':
        const language = message.payload?.language;
        const translatedKnowledge = await knowledgeTranslationService.getTranslation(language);
        this.sendToContent(
          message.response || 'TRANSLATED_KNOWLEDGE_RESPONSE',
          { translatedKnowledge },
          message.requestId
        );
        break;

      case 'EXECUTE_WORKFLOW':
        try {
          const { workflowId, context: workflowContext } = message.payload || {};
          if (!workflowId) {
            throw new Error('Workflow ID is required');
          }

          debugLogger.log('WhatsApp Service: Executing workflow', workflowId);

          // Execute workflow using workflowService
          const result = await workflowService.executeWorkflow(workflowId, workflowContext);

          debugLogger.log('WhatsApp Service: Workflow execution result', result);

          // Send response back
          this.sendToContent(
            message.response || 'EXECUTE_WORKFLOW_RESPONSE',
            result,
            message.requestId
          );
        } catch (error) {
          debugLogger.error('WhatsApp Service: Workflow execution error', error);
          this.sendToContent(
            message.response || 'EXECUTE_WORKFLOW_RESPONSE',
            {
              success: false,
              error: error instanceof Error ? error.message : 'Unknown error'
            },
            message.requestId
          );
        }
        break;

      case 'GET_CREDENTIAL_AUTH_REQUEST':
        try {
          const credentialId = message.payload?.credentialId;
          if (!credentialId) {
            throw new Error('Credential ID is required');
          }

          // Get credential authentication data
          const credentialAuth = await credentialService.getCredentialAuth(credentialId);
          debugLogger.log('Credential auth retrieved:', credentialAuth);
          // Send response back
          this.sendToContent(
            message.response || 'GET_CREDENTIAL_AUTH_RESPONSE',
            {
              success: true,
              data: credentialAuth
            },
            message.requestId
          );
        } catch (error) {
          debugLogger.error('Failed to get credential auth:', error);

          // Send error response
          this.sendToContent(
            message.response || 'GET_CREDENTIAL_AUTH_RESPONSE',
            {
              success: false,
              error: error instanceof Error ? error.message : 'Unknown error'
            },
            message.requestId
          );
        }
        break;

      // case 'EXECUTE_WORKFLOW_REQUEST':
      //   try {
      //     const { functionId, messageId, messageText, chatInfo, contextMessages } = message.payload || {};
      //     if (!functionId) {
      //       throw new Error('Function ID is required');
      //     }

      //     debugLogger.log('Executing workflow:', { functionId, messageId, chatInfo });

      //     // Execute workflow using workflowService
      //     const result = await workflowService.executeWorkflow(functionId, {
      //       messageId: messageId || '',
      //       messageText: messageText || '',
      //       chatInfo: chatInfo || '',
      //       timestamp: Date.now(),
      //       contextMessages: contextMessages,
      //       currentUser: this.currentUser,
      //     });

      //     debugLogger.log('Workflow execution result:', result);

      //     // Send response back
      //     this.sendToContent(
      //       message.response || 'EXECUTE_WORKFLOW_RESPONSE',
      //       result,
      //       message.requestId
      //     );
      //   } catch (error) {
      //     debugLogger.error('Failed to execute workflow:', error);

      //     // Send error response
      //     this.sendToContent(
      //       message.response || 'EXECUTE_WORKFLOW_RESPONSE',
      //       {
      //         success: false,
      //         error: error instanceof Error ? error.message : 'Unknown error',
      //         code: -1
      //       },
      //       message.requestId
      //     );
      //   }
      //   break;

      case 'WHATSAPP_CMD_EVENT': {
        // Receive WhatsApp command from websocketEvents (decoupled via postMessage)
        // This is an event-driven call from Server HTTP → WebSocket → Extension
        try {
          const { namespace, function: functionName, params, requestId } = message.payload || {};

          if (!namespace || !functionName) {
            debugLogger.error('[WHATSAPP_CMD_EVENT] Missing namespace or function:', { namespace, functionName });
            break;
          }

          debugLogger.log('[WHATSAPP_CMD_EVENT] Received WhatsApp command from WebSocket:', {
            namespace,
            functionName,
            params,
            requestId: requestId || 'none (event-based)'
          });

          // CRITICAL: Normalize chatId if present to decode URL-encoded characters
          // This handles cases where chatId comes in as "6586424504%40c.us" instead of "6586424504@c.us"
          let effectiveParams = params || {};
          if (effectiveParams.chatId && typeof effectiveParams.chatId === 'string') {
            try {
              const decodedChatId = decodeURIComponent(effectiveParams.chatId);
              if (decodedChatId !== effectiveParams.chatId) {
                debugLogger.log('[WHATSAPP_CMD_EVENT] Decoded chatId:', effectiveParams.chatId, '→', decodedChatId);
                effectiveParams = { ...effectiveParams, chatId: decodedChatId };
              }
            } catch (e) {
              debugLogger.warn('[WHATSAPP_CMD_EVENT] Failed to decode chatId:', effectiveParams.chatId, e);
            }
          }

          // CRITICAL: For contact.list, add limit to prevent huge response causing WebSocket disconnect
          if (namespace === 'contact' && functionName === 'list') {
            // Default limit to 100 contacts to prevent ~5MB+ response
            const limit = effectiveParams?.limit || 100;
            effectiveParams = { ...effectiveParams, limit };

            debugLogger.log('[WHATSAPP_CMD_EVENT] Limited contact.list to', limit, 'contacts');
          }

          // Forward to content script via WA_REQUEST to execute the WPP command
          // This works for both bidirectional (with requestId) and event-based (without requestId) modes
          debugLogger.log('[WHATSAPP_CMD_EVENT] Calling WPP command:', { namespace, functionName });

          const result = await this.request('WHATSAPP_CMD', {
            namespace,
            function: functionName,
            params: effectiveParams
          });

          debugLogger.log('[WHATSAPP_CMD_EVENT] Command executed successfully');

          // CRITICAL: Check result size before sending to prevent WebSocket fragmentation
          const resultSize = JSON.stringify(result).length;
          debugLogger.log('[WHATSAPP_CMD_EVENT] Result size:', resultSize, 'bytes');

          if (resultSize > 10 * 1024 * 1024) { // 10MB limit
            debugLogger.error('[WHATSAPP_CMD_EVENT] Result too large, skipping:', resultSize);
            if (requestId) {
              websocketService.send({
                id: requestId,
                type: 'response',
                action: 'POST:/whatsapp/cmd',
                success: false,
                data: null,
                error: `Result too large: ${resultSize} bytes`
              });
            }
            return;
          }

          // If requestId exists, send response back via WebSocket (bidirectional mode)
          if (requestId) {
            debugLogger.log('[WHATSAPP_CMD_EVENT] Sending WebSocket response:', requestId);

            // Send WebSocket response message directly (not via apiClient to avoid HTTP routing)
            try {
              websocketService.send({
                id: requestId,
                type: 'response',
                action: 'POST:/whatsapp/cmd',
                success: true,
                data: result,
                error: ''
              });
              debugLogger.log('[WHATSAPP_CMD_EVENT] Response sent successfully');
            } catch (responseError) {
              debugLogger.error('[WHATSAPP_CMD_EVENT] Failed to send response:', responseError);
            }
          }
          // Note: Event-based mode (no requestId) doesn't send response back (fire-and-forget)
        } catch (error) {
          debugLogger.error('[WHATSAPP_CMD_EVENT] Command execution failed:', error);

          // Only send error response if this was a bidirectional WebSocket request
          const { requestId } = message.payload || {};
          if (requestId) {
            try {
              // Send WebSocket error response message directly (not via apiClient)
              websocketService.send({
                id: requestId,
                type: 'response',
                action: 'POST:/whatsapp/cmd',
                success: false,
                data: null,
                error: error instanceof Error ? error.message : 'Unknown error'
              });
              debugLogger.log('[WHATSAPP_CMD_EVENT] Error response sent successfully');
            } catch (responseError) {
              debugLogger.error('[WHATSAPP_CMD_EVENT] Failed to send error response:', responseError);
            }
          }
        }
        break;
      }

      case 'WHATSAPP_CMD': {
        try {
          const { namespace, function: functionName, params } = message.payload || {};

          if (!namespace || !functionName) {
            debugLogger.error('[WHATSAPP_CMD] Missing namespace or function:', { namespace, functionName });
            this.sendToContent(
              message.response || 'WHATSAPP_CMD_RESPONSE',
              {
                success: false,
                error: 'Missing namespace or function parameter'
              },
              message.requestId
            );
            break;
          }

          debugLogger.log('[WHATSAPP_CMD] Executing WPP command:', { namespace, functionName, params });

          // Forward the command to content script via WA_REQUEST
          // The content script will execute: WPP[namespace][functionName](...params)
          const result = await this.request('WHATSAPP_CMD', {
            namespace,
            function: functionName,
            params
          });

          debugLogger.log('[WHATSAPP_CMD] Command result:', result);

          this.sendToContent(
            message.response || 'WHATSAPP_CMD_RESPONSE',
            {
              success: true,
              data: result
            },
            message.requestId
          );
        } catch (error) {
          debugLogger.error('[WHATSAPP_CMD] Command execution failed:', error);
          this.sendToContent(
            message.response || 'WHATSAPP_CMD_RESPONSE',
            {
              success: false,
              error: error instanceof Error ? error.message : 'Command execution failed'
            },
            message.requestId
          );
        }
        break;
      }

      case 'AI_ASSISTANT_ANALYZE': {
        try {
          const {
            chatId,
            messageText,
            contextMessages,
            round,
            maxRounds,
            lastWorkflowResult,
            forceReply,
            autoReplyFallback,
            abortSignal: abortSignalData
          } = message.payload || {};

          if (!chatId || !messageText) {
            throw new Error('Chat ID and message text are required');
          }

          debugLogger.log('AI Assistant analyze request:', {
            chatId,
            messageText,
            round,
            maxRounds,
            forceReply,
            hasAbortSignal: !!abortSignalData,
            hasAutoReplyFallback: !!autoReplyFallback?.message
          });

          // Get knowledge base from local database
          let knowledgeBase: any[] = [];
          try {
            const knowledgeEntries = await knowledgeService.list();
            knowledgeBase = knowledgeEntries || [];
            debugLogger.log('AI Assistant: Retrieved knowledge base from database:', knowledgeBase.length, 'entries');
          } catch (error) {
            debugLogger.warn('AI Assistant: Failed to retrieve knowledge base from database:', error);
          }

          // Get bot info from settings
          const botInfo = await settingService.get('aiAssistantBotInfo');
          debugLogger.log('AI Assistant: Retrieved bot info from settings:', botInfo);

          // Check if request was cancelled before starting
          if (abortSignalData?.aborted) {
            debugLogger.log('AI Assistant: Request cancelled before analysis');
            this.sendToContent(
              message.response || 'AI_ASSISTANT_ANALYZE_RESPONSE',
              {
                success: false,
                error: 'Request cancelled'
              },
              message.requestId
            );
            break;
          }

          // Analyze with AI (will handle cancellation internally)
          const analysisResult = await aiAssistantService.analyzeAndDecide({
            chatId,
            messageText,
            contextMessages: contextMessages || [],
            knowledgeBase,
            round: round || 1,
            maxRounds: maxRounds || 5,
            lastWorkflowResult: lastWorkflowResult,
            forceReply: forceReply || false,
            botInfo: botInfo,
            autoReplyFallback,
            signal: abortSignalData
          });

          debugLogger.log('AI Assistant analysis result:', analysisResult);

          // Send response back
          this.sendToContent(
            message.response || 'AI_ASSISTANT_ANALYZE_RESPONSE',
            {
              success: true,
              data: analysisResult
            },
            message.requestId
          );
        } catch (error) {
          debugLogger.error('AI Assistant analysis error:', error);
          this.sendToContent(
            message.response || 'AI_ASSISTANT_ANALYZE_RESPONSE',
            {
              success: false,
              error: error instanceof Error ? error.message : 'Unknown error'
            },
            message.requestId
          );
        }
        break;
      }

      case 'DRAWER_OPENED':
        break;

      // WhatsApp real-time events handling
      case 'MSG_ACK_CHANGE_EVENT': {
        try {
          const { ack, chat, ids, sender } = message.payload || {};
          debugLogger.log('Received MSG_ACK_CHANGE_EVENT:', { ack, chat, ids, sender });

          if (!ids || !Array.isArray(ids) || ids.length === 0) {
            debugLogger.warn('MSG_ACK_CHANGE_EVENT missing valid ids array', ids);
            break;
          }

          let contactId = typeof chat === 'string'
            ? chat
            : chat?._serialized || chat?.id?._serialized || chat?.id || '';
          if (!contactId) {
            debugLogger.warn('MSG_ACK_CHANGE_EVENT missing valid contact id');
            break;
          }

          // Remove device identifier (e.g., :21) from contactId
          // Format: number:device@c.us -> number@c.us
          const cleanContactId = contactId.replace(/:\d+@/, '@');
          if (cleanContactId !== contactId) {
            debugLogger.log('MSG_ACK_CHANGE_EVENT: Cleaned contactId from', contactId, 'to', cleanContactId);
            contactId = cleanContactId.replace(/_$/, '');
          }

          let contact = await contactService.get(contactId);
          if (!contact) {
            debugLogger.log('MSG_ACK_CHANGE_EVENT: Contact not found in database, fetching from WhatsApp...');
            const waContact = await this.getContact(contactId);
            if (!waContact) {
              debugLogger.warn('MSG_ACK_CHANGE_EVENT: Could not fetch contact info from WhatsApp, continuing campaign ack update');
            } else {
              await contactService.create({
                id: contactId,
                contactInfo: waContact,
                customData: DefaultCustomData()
              });
              // Fetch the created contact to ensure we have a valid contact object
              contact = await contactService.get(contactId);
              if (!contact) {
                debugLogger.warn('MSG_ACK_CHANGE_EVENT: Failed to retrieve newly created contact, continuing campaign ack update');
              } else {
                debugLogger.log('MSG_ACK_CHANGE_EVENT: Contact created successfully');
              }
            }
          }

          const cleanedIds = ids.map((id: string) => {
            return normalizeMessageId(id);
          }).filter(Boolean);

          if (cleanedIds.length === 0) {
            debugLogger.warn('MSG_ACK_CHANGE_EVENT has no normalized message ids:', ids);
            break;
          }

          // Update acknowledgment status in campaigns using message index
          // Map ack values to status: 1 = delivered, 2 = sent, 3 = read
          const ackStatusMap: Record<number, 'sent' | 'delivered' | 'read'> = {
            1: 'sent',
            2: 'delivered',
            3: 'read'
          };

          const newAckStatus = ackStatusMap[ack || 1];
          debugLogger.log('[MSG_ACK_CHANGE] new ack status', ackStatusMap, newAckStatus);

          if (newAckStatus) {
            // Look up each message ID in the index
            const indexEntries = await messageIndexService.lookupMultiple(cleanedIds);
            debugLogger.log('[MSG_ACK_CHANGE] get message', cleanedIds, indexEntries);

            for (const indexEntry of indexEntries) {
              try {
	                if (indexEntry) {
	                  const messageId = indexEntry.messageId;
	                  debugLogger.log('[MSG_ACK_CHANGE] Found message in index:', messageId, '→ campaign:', indexEntry.campaignId);

                  // Update the campaign's contact results
                  const campaign = await campaignService.get(indexEntry.campaignId);

                  if (campaign && campaign.contactResults) {
                    // Convert to Map format if needed
                    const contactResults = convertArrayToMapFormat(
                      campaign.contactResults,
                      campaign.messageContent?.trim() ? 1 : 0,
                      campaign.messageMedia?.length || 0
                    );

                    // Find the specific contact result
                    const contactKey = convertContactIdToKey(indexEntry.contactId);
                    let contactMessages = contactResults[contactKey];
                    let hasNew = false;
                    if (contactMessages && Array.isArray(contactMessages)) {
                      const fallbackIndex = contactMessages.findIndex((result: any) =>
                        normalizeMessageId(result?.messageId) === indexEntry.messageId
                      );
                      let messageResultIndex = typeof indexEntry.messageIndex === 'number'
                        ? indexEntry.messageIndex
                        : fallbackIndex;
                      let newResult = contactMessages[messageResultIndex];
                      if (!newResult && fallbackIndex >= 0) {
                        messageResultIndex = fallbackIndex;
                        newResult = contactMessages[fallbackIndex];
                      }
                      if (!newResult) {
                        debugLogger.warn('[MSG_ACK_CHANGE] Message result not found in campaign contactResults:', indexEntry);
                        continue;
                      }
                      const ackPriority: Record<string, number> = { sent: 1, delivered: 2, read: 3 };
                      const oldAckStatus = newResult.ackStatus;
                      if (oldAckStatus && ackPriority[oldAckStatus] > ackPriority[newAckStatus]) {
                        debugLogger.log('[MSG_ACK_CHANGE] Skip ack downgrade:', oldAckStatus, '→', newAckStatus);
                        continue;
                      }
                      newResult.ackStatus = newAckStatus;
	                      newResult.ackTimestamp = Date.now();
	                      contactMessages[messageResultIndex] = newResult;
	                      contactResults[contactKey] = contactMessages;
	                      hasNew = true;
	                    }
                    if (hasNew) {
                      const updatedCampaign = await campaignService.updateCampaign(indexEntry.campaignId, {
                        contactResults: contactResults
                      });
                      debugLogger.log('[MSG_ACK_CHANGE] Campaign saved successfully:', updatedCampaign?.id, contactResults);
                    }
                  }
                } else {
                  debugLogger.log('[MSG_ACK_CHANGE] Message not found in index (should not happen with lookupMultiple)');
                }
              } catch (error) {
                debugLogger.error('[MSG_ACK_CHANGE] Failed to update campaign acknowledgment status:', error);
              }
            }
          }

          // Call server API to update acknowledgment status
          const response = await apiClient.request('/events/msg-ack-change', {
            method: 'POST',
            body: {
              ack: ack || 0,
              chat: chat || {},
              ids: cleanedIds,
              sender: sender || {}
            },
            headers: {
              'Content-Type': 'application/json'
            }
          });

          debugLogger.log('Message acknowledgment status updated:', response);
        } catch (error) {
          debugLogger.error('Failed to handle MSG_ACK_CHANGE_EVENT:', error);
        }
        break;
      }

      case 'MSG_REVOKE_EVENT': {
        try {
          const { author, from, id, refId, to, type } = message.payload || {};
          debugLogger.log('Received MSG_REVOKE_EVENT:', { author, from, id, refId, to, type });

          if (!id) {
            debugLogger.warn('MSG_REVOKE_EVENT missing message id');
            break;
          }

          let contactId = from?._serialized || '';
          if (!contactId) {
            debugLogger.warn('MSG_REVOKE_EVENT missing valid contact id');
            break;
          }

          // Remove device identifier (e.g., :21) from contactId
          // Format: number:device@c.us -> number@c.us
          const cleanContactId = contactId.replace(/:\d+@/, '@');
          if (cleanContactId !== contactId) {
            debugLogger.log('MSG_REVOKE_EVENT: Cleaned contactId from', contactId, 'to', cleanContactId);
            contactId = cleanContactId;
          }

          let contact = await contactService.get(contactId);
          if (!contact) {
            const waContact = await this.getContact(contactId);
            if (!waContact) {
              debugLogger.warn('MSG_REVOKE_EVENT missing valid contact info');
              break;
            }
            await contactService.create({
              id: contactId,
              contactInfo: waContact,
              customData: DefaultCustomData()
            });
          }

          // Clean message ID: remove device identifier and trailing underscore
          // Format: true_6581634936:21@c.us_3EB055336320710EB82A74_ -> true_6581634936@c.us_3EB055336320710EB82A74
          let cleanedId = id;
          if (typeof id === 'string') {
            // Remove trailing underscore if present
            cleanedId = id.endsWith('_') ? id.slice(0, -1) : id;

            // Split by underscore to process contactId part
            const parts = cleanedId.split('_');
            if (parts.length >= 3) {
              // Clean contactId part (remove :device)
              parts[1] = parts[1].replace(/:\d+@/, '@');
              cleanedId = parts.join('_');

              if (cleanedId !== id) {
                debugLogger.log('MSG_REVOKE_EVENT: Cleaned message ID from', id, 'to', cleanedId);
              }
            }
          }

          // Call server API to mark message as revoked
          const response = await apiClient.request('/events/msg-revoke', {
            method: 'POST',
            body: {
              author: author || {},
              from: from || {},
              id: cleanedId,
              refId: refId || {},
              to: to || {},
              type: type || 'revoke'
            },
            headers: {
              'Content-Type': 'application/json'
            }
          });

          debugLogger.log('Message revoke status updated:', response);
        } catch (error) {
          debugLogger.error('Failed to handle MSG_REVOKE_EVENT:', error);
        }
        break;
      }

      case 'UPDATE_LABEL_EVENT': {
        try {
          const { chat, ids, labels, type } = message.payload || {};
          debugLogger.log('Received UPDATE_LABEL_EVENT:', { chat, ids, labels, type });

          if (!ids || !Array.isArray(ids) || ids.length === 0) {
            debugLogger.warn('UPDATE_LABEL_EVENT missing valid ids array');
            break;
          }
          if (chat) {
            // Remove device identifier from contactId if present
            let contactId = chat.id;
            const cleanContactId = contactId.replace(/:\d+@/, '@');
            if (cleanContactId !== contactId) {
              debugLogger.log('UPDATE_LABEL_EVENT: Cleaned contactId from', contactId, 'to', cleanContactId);
              contactId = cleanContactId;
            }

            const existContact = await contactService.get(contactId);
            if (existContact) {
              await contactService.update(contactId, existContact.customData, chat);
            } else {
              await contactService.create({
                id: contactId,
                contactInfo: chat,
                customData: DefaultCustomData()
              });
            }
          }
        } catch (error) {
          debugLogger.error('Failed to handle UPDATE_LABEL_EVENT:', error);
        }
        break;
      }

      case 'PRESENCE_CHANGE_EVENT': {
        const id = message.payload?.id?._serialized;
        const isOnline = message.payload?.isOnline ? true : false;

        if (id) {
          // Remove device identifier from contactId if present
          let contactId = id;
          const cleanContactId = contactId.replace(/:\d+@/, '@');
          if (cleanContactId !== contactId) {
            debugLogger.log('PRESENCE_CHANGE_EVENT: Cleaned contactId from', contactId, 'to', cleanContactId);
            contactId = cleanContactId;
          }

          const contact = await contactService.get(contactId);
          if (contact && isOnline !== contact?.contactInfo?.online) {
            let contactInfo = contact.contactInfo;
            contactInfo.online = isOnline;
            await contactService.update(contactId, contact.customData, contactInfo);
          }
        }
        break;
      }

      case 'PROCESS_RESPONSE_DATA':
        const data = message.payload;
        if (!data?.todos || !Array.isArray(data.todos)) {
          return;
        }
        try {
          debugLogger.log('WebhookService: Found todos in response, adding them', {
            count: data.todos.length
          });

          // Add each todo from the response
          for (const todo of data.todos) {
            try {
              await todoService.create(todo);
              debugLogger.log('WebhookService: Added todo from webhook response', todo.title || todo);
            } catch (todoError) {
              debugLogger.error('WebhookService: Failed to add todo from webhook response', todoError);
              // Continue with other todos even if one fails
            }
          }

          debugLogger.log('WebhookService: Successfully added todos from webhook response');
        } catch (todosError) {
          debugLogger.error('WebhookService: Error processing todos from webhook response', todosError);
          // Don't fail the entire webhook call if todo processing fails
        } 
  
        break;

      default:
        debugLogger.log('Unknown message type:', message.type);
    }

    this.dispatchContentMessage(message);
  }

  // Handle WhatsApp status changes
  handleStatusChange(data: PostMessage): void {
    const wasReady = this.isReady;
    this.isReady = data.payload.ready || false;
    this.currentUser = data.payload.user || null;

    if (this.isReady && !wasReady) {
      this.emit('ready', { user: this.currentUser, permissions: this.permissions });
    } else if (!this.isReady && wasReady) {
      this.emit('disconnected', {});
    }

    this.emit('status-changed', {
      ready: this.isReady,
      user: this.currentUser
    });
  }

  // Handle API responses
  handleResponse(data: PostMessage): void {
    debugLogger.log('WhatsApp service handling response:', data);

    const { requestId, payload } = data;

    if (!requestId) {
      debugLogger.error('payload missing requestId');
      return;
    }

    if (this.pendingRequests.has(requestId)) {
      const pendingRequest = this.pendingRequests.get(requestId)!;
      const { resolve, reject } = pendingRequest;
      if (pendingRequest.timeoutId) {
        clearTimeout(pendingRequest.timeoutId);
      }
      this.pendingRequests.delete(requestId);

      debugLogger.log('Resolving request:', requestId, payload);

      if (payload && payload.error) {
        reject(new Error(payload.error));
      } else {
        resolve(payload);
      }
    } else {
      debugLogger.warn('No pending request found for requestId:', requestId);
    }
  }

  generateRequestId(type: string): string {
    return `${type}_${Date.now()}_${Math.random().toString(36).substring(2, 11)}`;
  }

  // Send request to WhatsApp via content script
  request(type: string, payload: any = {}): Promise<any> {
    return new Promise((resolve, reject) => {
      const requestId = this.generateRequestId(type);
      // Store promise resolvers
      const timeoutId = setTimeout(() => {
        if (this.pendingRequests.has(requestId)) {
          debugLogger.log('Request timeout for:', type, requestId);
          this.pendingRequests.delete(requestId);
          reject(new Error('WhatsApp request timeout'));
        }
      }, 150000);
      this.pendingRequests.set(requestId, { resolve, reject, timeoutId });
      payload.apiType = type;
      const message = {
        type: 'WA_REQUEST', // Message type for content script
        requestId,
        payload: payload, // Data for WhatsApp API
      };

      debugLogger.log('WhatsApp service sending request:', message);

      // Send request to content script  
      //window.parent.postMessage(message, '*');
      this.sendToContent(message.type, message.payload, message.requestId);

    });
  }

  requestContent(type: string, payload: any = {}, timeoutMs: number = 300000): Promise<any> {
    return new Promise((resolve, reject) => {
      const requestId = this.generateRequestId(type);
      const timeoutId = setTimeout(() => {
        if (this.pendingRequests.has(requestId)) {
          this.pendingRequests.delete(requestId);
          reject(new Error(`${type} response timeout`));
        }
      }, timeoutMs);
      this.pendingRequests.set(requestId, { resolve, reject, timeoutId });

      this.sendToContent(type, payload, requestId);
    });
  }

  sendToContent(type: string, payload?: any, requestId?: string | number): void {
    if (requestId === undefined) requestId = this.generateRequestId(type);
    const message = {
      type,
      requestId,
      payload,
    };
    postMessageToHost(message);
  }

  // API Methods

  // Check if WhatsApp is ready (with debouncing)
  async checkStatus(): Promise<{ ready: boolean; user: WAContact | null }> {

    if (this.isReady) return Promise.resolve({ ready: true, user: this.currentUser })

    const now = Date.now();

    // Debounce rapid calls to checkStatus
    if (now - this.lastCheckStatusTime < this.CHECK_STATUS_DEBOUNCE_MS) {
      debugLogger.log('WhatsApp checkStatus debounced - too many rapid calls');
      return { ready: this.isReady, user: this.currentUser };
    }

    this.lastCheckStatusTime = now;
    debugLogger.log('WhatsApp checkStatus executing...');

    try {
      const result = await this.request('CHECK_READY');
      this.handleStatusChange({
        type: 'WA_STATUS_CHANGED',
        payload: {
          ready: result && result.ready,
          user: result && result.user
        }
      });
      return result;
    } catch (error) {
      debugLogger.error('Error checking WhatsApp status:', error);
      return { ready: false, user: null };
    }
  }

  // Get current user information
  async getCurrentUser(reload?: boolean): Promise<WAContact | null> {
    try {
      if (reload || !this.currentUser) {
        const result = await this.request('GET_CURRENT_USER');
        this.currentUser = result;
      }
      return this.currentUser;
    } catch (error) {
      debugLogger.error('Error getting current user:', error);
      return null;
    }
  }

  // Get contact information
  async getContact(contactId: string): Promise<WAContact | null> {
    try {
      return await this.request('GET_CONTACT', { contactId });
    } catch (error) {
      debugLogger.error('Error getting contact:', error);
      return null;
    }
  }

  // Get all contacts
  async getAllContacts(): Promise<WAContact[]> {
    try {
      return await this.request('GET_ALL_CONTACTS');
    } catch (error) {
      debugLogger.error('Error getting contacts:', error);
      return [];
    }
  }

  /** Chats whose last message is from the customer, longest wait first. */
  async getWaitingChats(limit?: number): Promise<Array<{
    chatId: string;
    name: string;
    lastMessage: string;
    timestamp: number;
    unreadCount: number;
  }>> {
    try {
      const rows = await this.request('GET_WAITING_CHATS', { limit });
      return Array.isArray(rows) ? rows : [];
    } catch (error) {
      debugLogger.error('Error getting waiting chats:', error);
      return [];
    }
  }

  async getGroupParticipants(groupId: string): Promise<WAContact[]> {
    try {
      if (!groupId) return [];
      return await this.request('GET_GROUP_PARTICIPANTS', { groupId });
    } catch (error) {
      debugLogger.error('Error getting group participants:', error);
      return [];
    }
  }

  // Get contact profile picture
  async getProfilePicture(contactId: string): Promise<string | null> {
    try {
      return await this.request('GET_PROFILE_PICTURE', { contactId });
    } catch (error) {
      debugLogger.error('Error getting profile picture:', error);
      return null;
    }
  }

  // Send message
  async sendMessage(contactId: string, message: string): Promise<boolean> {
    try {
      return await this.request('SEND_MESSAGE', { contactId, message });
    } catch (error) {
      debugLogger.error('Error sending message:', error);
      return false;
    }
  }

  // Get connection info
  getConnectionInfo(): { ready: boolean; user: WAContact | null } {
    return {
      ready: this.isReady,
      user: this.currentUser
    };
  }

  /**
   * Deserialize FormData from transferable object
   */
  private deserializeFormData(serialized: {
    _type: 'FormData';
    entries: Array<{ key: string; value: string | { name: string; type: string; data: ArrayBuffer } }>;
  }): FormData {
    const formData = new FormData();

    for (const entry of serialized.entries) {
      if (typeof entry.value === 'string') {
        // String value
        formData.append(entry.key, entry.value);
      } else {
        // File/Blob value
        //entry.value.data is an ArrayBuffer
        // const blob = new Blob([entry.value.data], { type: entry.value.type });
        // const file = new File([blob], entry.value.name, { type: entry.value.type });
        const file = new File([entry.value.data], entry.value.name, { type: entry.value.type });
        formData.append(entry.key, file);
      }
    }

    return formData;
  }

  /**
   * Handle API request from content script
   */
  private async handleApiRequest(message: PostMessage): Promise<void> {
    const { requestId, payload } = message;

    if (!requestId) {
      debugLogger.error('API_REQUEST missing requestId');
      return;
    }

    try {
      let { endpoint, method = 'GET', body, headers } = payload;

      // Check if body is serialized FormData - deserialize it
      if (body && typeof body === 'object' && body._type === 'FormData') {
        debugLogger.log('Deserializing FormData from postMessage', body);
        body = this.deserializeFormData(body);
        debugLogger.log('Deserialized FormData:', body);
      }

      let uploadChecksum: string | undefined;
      if (endpoint === '/upload' && body instanceof FormData) {
        const file = body.get('file');
        if (file instanceof File) {
          const checksum = await calculateFileChecksum(file);
          if (checksum) {
            const existing = await mediaService.findByChecksum(checksum);
            if (existing) {
              const responsePayload = {
                code: 0,
                data: {
                  fileKey: `uploads/${existing.name}`,
                  fileName: existing.name,
                  fileUrl: existing.url,
                  fileSize: existing.size,
                  checksum: existing.checksum || checksum
                }
              };
              this.sendToContent('API_RESPONSE', responsePayload, requestId);
              return;
            }
            uploadChecksum = checksum;
            body.set('checksum', checksum);
          }
        }
      }

      const translation = endpoint === '/user/ai/translator';
      // Handle guest translation here so the generic AI sign-in dialog and
      // the upgrade prompt cannot both open for the same action.
      if (translation && !authService.isAuthenticated()) {
        throw new APIError('', 401, 'SIGN_IN_REQUIRED', undefined, false);
      }
      const response = await apiClient.request(endpoint, {
        ...(translation ? { suppressErrorToast: true } : {}),
        method: method as any,
        body,
        headers,
      });

      if (translation && response.code !== 0 && this.promptForTranslation(response, requestId)) return;

      if (endpoint === '/upload') {
        const uploadReponse = response as UploadResponse;
        const fileUrl = uploadReponse.data.fileUrl;
        const fileName = uploadReponse.data.fileName || uploadReponse.data.fileKey || 'media-file';
        const metadata = JSON.parse(body.get('metadata') as string) as uploadMetadata;
        try {
          const res = await fetch(fileUrl);
          const blob = await res.blob();
          const mimeType = blob.type || 'application/octet-stream';
          const checksum = uploadChecksum || await calculateChecksumFromArrayBuffer(await blob.arrayBuffer());
          const mediaType = mediaService.getMediaType(mimeType);
          let dimensions = {
            'width': 0,
            'height': 0,
          }
          if (mediaType === 'image') {
            dimensions = await getImageDimensions(body.get('file') as File);
          }
          const fileData = {
            id: authService.generateUniqueId('media'),
            name: fileName,
            originalName: fileName,
            type: mediaType,
            size: uploadReponse.data.fileSize || blob.size,
            url: fileUrl,
            localPath: '',
            mimeType,
            chatId: metadata.chatId,
            messageId: metadata.messageId,
            width: dimensions.width,
            height: dimensions.height,
            duration: 0,
            tags: [],
            description: metadata.caption || '',
            usedCount: 0,
            createdAt: new Date(Date.now()),
            updatedAt: new Date(Date.now()),
            thumbnailUrl: '',
            version: 1,
            checksum,
          } as MediaFile;
          await storeMediaInLibrary(fileData);
        } catch (error) {
          debugLogger.warn('Failed to store uploaded media in library', error);
        }
      }

      // Send successful response back to content script
      this.sendToContent('API_RESPONSE', response, requestId);
    } catch (error: any) {
      if (payload?.endpoint === '/user/ai/translator' && error instanceof APIError &&
          this.promptForTranslation(error, requestId)) return;
      if (error instanceof APIError) {
        this.sendToContent('API_RESPONSE', error.toApiResponse(), requestId);
      } else {
        this.sendToContent('API_RESPONSE', {
          code: -1,
          data: null,
          message: error.message || 'API request failed',
        }, requestId);
      }
    }
  }

  private promptForTranslation(error: { code: number | string; status?: number; data?: any }, requestId: string): boolean {
    if (!showMessageAccess(type => this.sendToContent(type), error)) return false;
    this.sendToContent('API_RESPONSE', {
      code: error.status || error.code, accessPromptShown: true,
    }, requestId);
    return true;
  }

  private buildContactPreviewFromMessage(msg: ChatMessage): { id: string; t: number; body: string; type: string } {
    return {
      id: msg.serialized || msg.id,
      t: msg.t || msg.timestamp || Math.floor(Date.now() / 1000),
      body: msg.body || msg.caption || '',
      type: msg.type || 'chat',
    };
  }

  private getContactPreviewTimestamp(preview: any): number {
    if (!preview) {
      return 0;
    }
    const timestamp = preview.t || preview.timestamp || preview.message?.timestamp || 0;
    return Number(timestamp) || 0;
  }

  private dispatchContentMessage(message: PostMessage): void {
    const listeners = this.messageListeners.get(message.type);
    if (!listeners || listeners.size === 0) {
      return;
    }

    listeners.forEach(handler => {
      try {
        const result = handler(message);
        if (result && typeof (result as Promise<void>).then === 'function') {
          (result as Promise<void>).catch(error => {
            debugLogger.error('WhatsApp service message handler rejected:', error);
          });
        }
      } catch (error) {
        debugLogger.error('WhatsApp service message handler failed:', error);
      }
    });
  }
}

// Create singleton instance
export const whatsappService = new WhatsAppService();
export default whatsappService;
