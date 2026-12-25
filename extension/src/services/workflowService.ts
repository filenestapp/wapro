import type { ApiResponse, DbAction, WorkflowContext } from '../../src/types/whatsapp';
import type { CampaignContactRecord, DbCampaign, DbCampaignContactResult } from '../types/whatsapp/database';
import { buildActionInput } from './integrationInput';
import { integrationErrorText, integrationService } from './integrationService';
import { dbUtils } from '../utils/database';
import debugLogger from '../utils/debug';
import { t } from '../utils/translation';
import { hybridDataProvider } from './dataProvider';
import { contactService } from './contactService';
import whatsappService from './whatsapp';
import { messageService } from './messageService';
import { CampaignRun } from './campaignRun';
import { countUnconfirmed, isOffline } from './campaignResults';
import { createSendCampaignMessage } from './sendCampaignMessage';
import { beginDispatch, captureWorkflowSession, type DispatchSession } from './bulkDispatchSession';
import { localClaimRecovery } from './scheduledCampaignManager';
import {
  isBirthdayToday,
  isBirthdayThisWeek,
  isBirthdayThisMonth,
  getDaysUntilBirthday,
  parseContent,
  hasPlaceholders
} from '../utils/functions';
import { convertContactIdToKey } from '../utils/common';
import { onePerPerson, refusedContacts } from '../utils/contactPairs';
import { isOwnRecipient } from '../utils/ownContacts';
import { sendsToEverybody } from '../pages/Workflows/utils/flowAudience';
import { areChatsKnown, waitForChats } from './chatsKnown';
import {
  getExecutableWorkflowNodes,
  validateWorkflowGraph,
  WORKFLOW_NODE_TYPES,
} from '../pages/Workflows/utils/workflowGraph';
import { createWorkflowNodeContext } from './workflowExecutionContext';
import {
  actionBlockedFor,
  assertWorkflowIntegrationAccess,
  ensureFlowPlanAccess,
  getCurrentWorkflowAccess,
  WorkflowIntegrationAccessError,
  WORKFLOW_PLAN_UNKNOWN,
  WORKFLOW_PLAN_UNKNOWN_CODE,
  WorkflowPlanUnknownError,
} from '../pages/Workflows/utils/workflowAccess';
import { shownError } from '../utils/failureText';

/**
 * Workflow Service - Executes workflow actions
 */
/** WhatsApp's chats are known about a minute after its start. */
const CHATS_WAIT_MS = 120_000;
/** A Flow has its own text when an action did not run: the steps before it may have run. */
const FLOW_TEXTS: Record<string, string> = {
  INTEGRATION_STOPPING: 'cnErrStoppingFlow',
  NUMBER_NOT_CONFIRMED: 'cnErrNumberFlow',
};

class WorkflowService {
  private dbUtils: typeof dbUtils;

  constructor() {
    this.dbUtils = dbUtils;
  }
  /**
   * Execute a workflow action by function ID
   * @param functionId - The ID of the function/action to execute
   * @param context - The execution context (messageId, messageText, chatId, etc.)
   * @returns Promise<ApiResponse<any>>
   */
  async executeWorkflow(functionId: string, context: WorkflowContext, visitedWorkflowIds: Set<string> = new Set()): Promise<ApiResponse<any>> {
    const session = captureWorkflowSession();
    const endDispatch = beginDispatch();
    try {
      return await this.executeWorkflowWithSession(functionId, context, visitedWorkflowIds, session, visitedWorkflowIds.size === 0);
    } finally {
      endDispatch();
    }
  }

  private async executeWorkflowWithSession(
    functionId: string,
    context: WorkflowContext,
    visitedWorkflowIds: Set<string>,
    session: DispatchSession,
    checkFlowPlan: boolean = false
  ): Promise<ApiResponse<any>> {
    try {
      session.assertCurrent();
      debugLogger.log('WorkflowService: Executing workflow', { functionId });

      if (visitedWorkflowIds.has(functionId)) {
        throw new Error(`Workflow cycle detected: ${functionId}`);
      }

      // Step 1: Get action by ID
      const action = await hybridDataProvider.actions.get(functionId);
      session.assertCurrent();
      if (!action) {
        throw new Error(`Action not found: ${functionId}`);
      }

      // Check Flow plan access once at the outermost start of a saved Flow run.
      // Built-in default actions and linked Flows of an already-started run are exempt.
      if (checkFlowPlan && !action.isDefault) {
        await ensureFlowPlanAccess(session);
        session.assertCurrent();
      }

      // Step 2: Parse action configuration
      const actionConfig = this.parseActionConfig(action);
      if (!actionConfig) {
        throw new Error('Invalid action configuration');
      }

      debugLogger.log('WorkflowService: Action config parsed', { functionId, actionType: actionConfig?.actionType });

      // Refuse the whole run before any step if it, or a flow it links to, runs an integration
      // action that the current plan and role do not allow.
      const access = getCurrentWorkflowAccess();
      if (!access.integrations
        && await this.isBlockedByIntegrationAccess(access, actionConfig, new Set([...visitedWorkflowIds, functionId]), session)) {
        throw new WorkflowIntegrationAccessError();
      }
      session.assertCurrent();

      // Before any step, so that none is repeated when the user starts the flow again. The schedulers have checked it.
      if (checkFlowPlan && await this.needsChats(action)) {
        const areKnown = await waitForChats(context.automatic ? CHATS_WAIT_MS : 0);
        session.assertCurrent();
        if (!areKnown) return { data: null, message: t('flowChatsLoading'), code: -1 };
      }

      // Step 3: Execute the action
      const result = await this.executeAction(actionConfig, context, functionId, visitedWorkflowIds, session);

      debugLogger.log('WorkflowService: Action executed', { functionId, code: result?.code });

      return result;
    } catch (error) {
      if (error instanceof WorkflowPlanUnknownError) {
        debugLogger.warn('WorkflowService: Plan could not be checked; deferring workflow run', { functionId });
        return {
          data: { code: WORKFLOW_PLAN_UNKNOWN, deferred: true },
          message: error.message,
          code: WORKFLOW_PLAN_UNKNOWN_CODE,
        };
      }
      debugLogger.error('WorkflowService: Execution failed', error);
      return {
        data: null,
        message: error instanceof Error ? error.message : t('unknownError'),
        code: -1
      };
    }
  }

  /**
   * Whether running this action reaches a step the access does not cover, including through
   * linked flows. Unreadable linked flows count as blocked, so ambiguous runs fail closed.
   */
  private async isBlockedByIntegrationAccess(
    access: any,
    actionConfig: any,
    visited: Set<string>,
    session: DispatchSession
  ): Promise<boolean> {
    session.assertCurrent();
    if (actionBlockedFor(access, actionConfig)) return true;
    const nodes = Array.isArray(actionConfig?.workflowGraph?.nodes) ? actionConfig.workflowGraph.nodes : [];
    for (const node of nodes) {
      if (node?.type !== WORKFLOW_NODE_TYPES.WORKFLOW || !node.data?.workflowId) continue;
      const linkedId = String(node.data.workflowId);
      if (visited.has(linkedId)) continue;
      visited.add(linkedId);
      try {
        session.assertCurrent();
        const linked = await hybridDataProvider.actions.get(linkedId);
        session.assertCurrent();
        if (!linked) continue;
        const linkedConfig = this.parseActionConfig(linked);
        if (!linkedConfig || await this.isBlockedByIntegrationAccess(access, linkedConfig, visited, session)) return true;
      } catch (error) {
        if (!session.current()) throw error;
        debugLogger.warn('WorkflowService: Could not read linked flow for access check', error);
        return true;
      }
    }
    return false;
  }

  /**
   * Parse action configuration from DbAction
   */
  private parseActionConfig(action: DbAction): any {
    try {
      // action.action could be a string (JSON) or an object
      if (typeof action.action === 'string') {
        return JSON.parse(action.action);
      }
      return action.action;
    } catch (error) {
      debugLogger.error('WorkflowService: Failed to parse action config', error);
      return null;
    }
  }

  /**
   * Execute the action with the given context
   */
  private async executeAction(
    actionConfig: any,
    context: WorkflowContext,
    functionId: string | undefined,
    visitedWorkflowIds: Set<string>,
    session: DispatchSession
  ): Promise<ApiResponse<any>> {
    try {
      session.assertCurrent();
      if (actionConfig.workflowGraph) {
        return await this.executeWorkflowGraph(actionConfig, context, functionId, visitedWorkflowIds, session);
      }

      let result: ApiResponse<any>;

      // Check if this is a message type action
      if (actionConfig.customMessage || actionConfig.messageTemplateId) {
        result = await this.executeMessageAction(actionConfig, context, session);
      } else {
        // Anything else runs an integration action
        result = await this.executeIntegrationAction(actionConfig, context, session);
      }
      session.assertCurrent();
      return result;
    } catch (error) {
      debugLogger.error('WorkflowService: Action execution failed', error);
      throw error;
    }
  }

  private async executeWorkflowGraph(
    actionConfig: any,
    context: WorkflowContext,
    functionId: string | undefined,
    visitedWorkflowIds: Set<string>,
    session: DispatchSession
  ): Promise<ApiResponse<any>> {
    const validation = validateWorkflowGraph(actionConfig.workflowGraph);
    if (!validation.valid) {
      // Both failureText functions read the steps.
      const steps = validation.steps.length ? ` (step ${validation.steps.join(', ')})` : '';
      throw new Error(`Invalid workflow graph${steps}: ${validation.errors.join('; ')}`);
    }

    const nextVisited = new Set(visitedWorkflowIds);
    if (functionId) {
      nextVisited.add(functionId);
    }

    const nodes = getExecutableWorkflowNodes(actionConfig.workflowGraph);
    let lastResult: ApiResponse<any> | null = null;
    let previousNode: any = null;

    for (const [index, node] of nodes.entries()) {
      session.assertCurrent();
      const nodeContext = {
        ...createWorkflowNodeContext(context, node, lastResult, previousNode),
        hasRunStep: context.hasRunStep || previousNode !== null,
      };
      lastResult = await this.executeWorkflowNode(node, nodeContext, nextVisited, session);
      session.assertCurrent();
      if (lastResult.code !== 0) {
        // Nothing to do is only fine if nothing comes after it.
        return lastResult.data?.noRecipients && index < nodes.length - 1
          ? { ...lastResult, data: null, message: `${lastResult.message} ${t('flowStepsNotRun')}` }
          : lastResult;
      }
      previousNode = node;
    }

    return lastResult || {
      data: null,
      message: t('flowCompleted'),
      code: 0
    };
  }

  private async executeWorkflowNode(
    node: any,
    context: WorkflowContext,
    visitedWorkflowIds: Set<string>,
    session: DispatchSession
  ): Promise<ApiResponse<any>> {
    session.assertCurrent();
    const nodeConfig = node.data || {};
    debugLogger.log('WorkflowService: Executing graph node', {
      nodeId: node.id,
      nodeType: node.type
    });

    switch (node.type) {
      case WORKFLOW_NODE_TYPES.WEBHOOK:
        return await this.executeIntegrationAction(nodeConfig, context, session);
      case WORKFLOW_NODE_TYPES.MESSAGE:
        return await this.executeMessageAction(nodeConfig, context, session);
      case WORKFLOW_NODE_TYPES.DELAY: {
        const delayedMs = this.getDelayMs(nodeConfig);
        await this.sleep(delayedMs);
        session.assertCurrent();
        return {
          data: { delayedMs },
          message: t('flowDelayCompleted'),
          code: 0
        };
      }
      case WORKFLOW_NODE_TYPES.CONFIRM:
        return await this.executeConfirmNode(node, context, session);
      case WORKFLOW_NODE_TYPES.WORKFLOW:
        if (!nodeConfig.workflowId) {
          throw new Error('Workflow node requires workflowId');
        }
        return await this.executeWorkflowWithSession(nodeConfig.workflowId, context, visitedWorkflowIds, session, false);
      default:
        throw new Error(`Unsupported workflow node type: ${node.type}`);
    }
  }

  private getDelayMs(nodeConfig: any): number {
    const rawDuration = Number(nodeConfig.duration || 1);
    const duration = Number.isFinite(rawDuration) && rawDuration > 0 ? rawDuration : 1;
    const unit = nodeConfig.unit || 'seconds';
    const multiplier = unit === 'minutes' ? 60_000 : 1_000;
    return Math.min(duration * multiplier, 60 * 60 * 1000);
  }

  private sleep(ms: number): Promise<void> {
    return new Promise(resolve => window.setTimeout(resolve, ms));
  }

  private async executeConfirmNode(node: any, context: WorkflowContext, session: DispatchSession): Promise<ApiResponse<any>> {
    session.assertCurrent();
    const nodeConfig = node.data || {};

    if (context.autoConfirm) {
      debugLogger.log('WorkflowService: Auto-accepting confirm node without UI', {
        nodeId: node.id
      });
      // Emulate the user clicking the confirmation window's confirm button.
      return {
        code: 0,
        message: t('flowConfirmAccepted'),
        data: {
          confirmed: true,
          nodeId: node.id,
          previousNodeResult: (context as any).previousNodeResult || null,
        },
      };
    }

    const confirmation = await whatsappService.requestContent('WORKFLOW_CONFIRMATION_REQUEST', {
      nodeId: node.id,
      nodeType: node.type,
      title: nodeConfig.title || nodeConfig.label || t('workflowConfirmTitlePlaceholder'),
      message: nodeConfig.message || t('workflowConfirmMessage'),
      confirmText: nodeConfig.confirmText || t('continue'),
      cancelText: nodeConfig.cancelText || t('cancel'),
      showPreviousResult: nodeConfig.showPreviousResult !== false,
      previousNodeResult: (context as any).previousNodeResult || null,
      workflowGraph: (context as any).workflowGraph || null,
      incomingMessage: context.incomingMessage,
      originalMessage: context.originalMessage,
      chatId: context.chatId,
    });
    session.assertCurrent();

    if (confirmation?.confirmed) {
      return {
        code: 0,
        message: t('flowConfirmAccepted'),
        data: {
          confirmed: true,
          nodeId: node.id,
          previousNodeResult: (context as any).previousNodeResult || null,
        },
      };
    }

    return {
      code: -1,
      message: confirmation?.message || t('flowConfirmCancelled'),
      data: {
        confirmed: false,
        nodeId: node.id,
        previousNodeResult: (context as any).previousNodeResult || null,
      },
    };
  }

  /**
   * Run the integration action a step names
   */
  private async executeIntegrationAction(actionConfig: any, context: WorkflowContext, session: DispatchSession): Promise<ApiResponse<any>> {
    session.assertCurrent();
    // Recheck right before use: access can change during a run (delays, confirmations, sign-out).
    assertWorkflowIntegrationAccess();

    if (!actionConfig.actionId) {
      throw shownError(t('fpNeedAction'));
    }

    try {
      const { inputs } = await integrationService.getAction(actionConfig.actionId);
      session.assertCurrent();
      const contactIds = (context as { contactIds?: string[] }).contactIds ?? [];
      const input = await buildActionInput(inputs, {
        // A to-do names its contacts instead of a chat.
        chatId: context.chatId || (contactIds.length === 1 ? contactIds[0] : ''),
        // "Then run" passes the text of the result window; the message itself is the original one.
        message: context.incomingMessage && typeof context.incomingMessage === 'object'
          ? context.incomingMessage
          : context.originalMessage,
        messages: context.contextMessages,
        getContact: (id) => contactService.get(id),
        getSender: (id) => whatsappService.getContact(id),
        getUser: () => whatsappService.getCurrentUser(),
      });
      // Access can change while the values are collected.
      session.assertCurrent();
      assertWorkflowIntegrationAccess();
      if (context.run) context.run.hasSent = true;
      const { output } = await integrationService.runAction(actionConfig.actionId, input);
      session.assertCurrent();
      return { code: 0, message: t('flowActionCompleted'), data: output };
    } catch (error) {
      session.assertCurrent();
      if (error instanceof WorkflowIntegrationAccessError) throw error;
      // The caller stops the flow. The text is WA Pro's own, never the external system's.
      // Some of its texts say to try again, which would repeat the steps before this one.
      const flowText = FLOW_TEXTS[String((error as { code?: unknown })?.code)];
      throw new Error(flowText ? t(flowText) : integrationErrorText(error));
    }
  }

  /**
   * Execute message type action
   */
  private async executeMessageAction(actionConfig: any, context: WorkflowContext, session: DispatchSession): Promise<ApiResponse<any>> {
    session.assertCurrent();

    // Step 1: Filter contacts based on contactFilters
    const filteredContacts = await this.getRecipients(actionConfig.contactFilters);
    session.assertCurrent();

    if (!filteredContacts || filteredContacts.length === 0) {
      return {
        data: { noRecipients: true },
        message: t('flowNoRecipients'),
        code: -1
      };
    }

    debugLogger.log('WorkflowService: Filtered contacts', { count: filteredContacts.length });

    // Step 2: Get message content (custom message or template)
    let messageContent = await this.getMessageContent(actionConfig);
    session.assertCurrent();

    // Parse message content to get type and actual content
    // For empty content, default to text type with empty string
    const contentToParse = messageContent || JSON.stringify({ messageType: 'text', content: '' });
    const parsedMessage = parseContent(contentToParse);
    debugLogger.log('WorkflowService: Message parsed', {
      type: parsedMessage.type,
      hasContent: !!messageContent,
      hasPlaceholders: messageContent ? hasPlaceholders(messageContent) : false
    });

    // Step 3: Create campaign with all filtered contacts
    // This logic matches BulkMessage: select contacts -> add/load message -> create campaign -> send
    const campaignName = `Workflow-${context.chatId || 'auto'}-${Date.now()}`;

    // Extract media files from template if it's a media type
    let messageMedia: any[] = [];
    if (parsedMessage.type === 'media' && parsedMessage.content?.mediaFiles) {
      messageMedia = parsedMessage.content.mediaFiles;
      messageContent = '';
      debugLogger.log('WorkflowService: Media files extracted from template', { count: messageMedia.length });
    }

    // Validate that we have either text content or media files
    if (!messageContent && messageMedia.length === 0) {
      return {
        data: null,
        message: t('flowNoContent'),
        code: -1
      };
    }

    // The user sees it and can start the Flow again. In any other case the campaign is created and
    // paused, so that its messages are not lost and the steps before it are not repeated.
    if (isOffline() && !context.automatic && !context.hasRunStep) {
      return { data: null, message: t('flowOffline'), code: -1 };
    }

    // Initialize contactResults for all contacts
    const contactResults: Record<string, CampaignContactRecord[]> = {};
    filteredContacts.forEach(contact => {
      const contactKey = convertContactIdToKey(contact.id);
      contactResults[contactKey] = [];

      // Add pending status for the message (text message)
      if (messageMedia.length === 0) {
        contactResults[contactKey].push({
          contactId: contact.id,
          status: 'pending',
          error: undefined,
          sentAt: undefined,
          mediaIndex: -1,
          messageId: undefined
        });
      }

      // Add pending status for each media file
      if (messageMedia.length > 0) {
        for (let mm = 0; mm < messageMedia.length; mm++) {
          contactResults[contactKey].push({
            contactId: contact.id,
            status: 'pending',
            error: undefined,
            sentAt: undefined,
            mediaIndex: mm,
            messageId: undefined
          });
        }
      }
    });

    session.assertCurrent();
    const recover = localClaimRecovery();
    let campaignId: string | undefined;
    let run: CampaignRun | undefined;
    try {
      const created = await CampaignRun.create({
        name: campaignName,
        messageId: actionConfig.messageTemplateId || null,
        contactIds: filteredContacts.map(c => c.id),
        messageContent: messageContent || undefined,
        messageMedia: messageMedia,
        messageType: parsedMessage.type as 'text' | 'list' | 'event' | 'media' | null,
        listConfig: parsedMessage.type === 'list' ? actionConfig.listConfig : null,
        messageDelay: 3,
        contactResults: contactResults as unknown as DbCampaignContactResult
      }, session);
      run = created.run;
      const { campaign } = created;
      campaignId = campaign.id;

      debugLogger.log('WorkflowService: Campaign created', {
        campaignId: campaign.id,
        contactCount: filteredContacts.length,
        messageType: parsedMessage.type,
        hasPlaceholders: messageContent ? hasPlaceholders(messageContent) : false
      });

      session.assertCurrent();

      // Step 4: Execute campaign (SendCampaignMessage will handle placeholder replacement)
      const ended = await this.executeCampaignWithProgress(campaign, session, run);

      debugLogger.log('WorkflowService: Campaign execution ended', { campaignId: campaign.id, status: ended.status });

      // A message without an answer may have arrived.
      if (context.run && (ended.successCount || countUnconfirmed(ended))) context.run.hasSent = true;

      // The next steps may only follow messages that were sent. Single recipients that failed do not stop them.
      if (ended.status !== 'completed' || !ended.successCount) {
        const reason = ended.status === 'paused' ? 'flowMessagePaused' : ended.status === 'completed' ? 'flowNobodyReached' : 'flowMessageNotSent';
        return { data: { campaignId: campaign.id }, message: t(reason), code: -1 };
      }

      return {
        data: {
          campaignId: campaign.id,
          contactCount: filteredContacts.length,
          messageType: parsedMessage.type,
          messageContent: messageContent,
          hasPlaceholders: messageContent ? hasPlaceholders(messageContent) : false
        },
        message: t('flowCampaignStarted', { count: filteredContacts.length }),
        code: 0
      };
    } finally {
      run?.end();
      if (recover && campaignId && !session.current()) {
        await recover(campaignId);
      }
    }
  }

  /** Whether a flow for everybody would leave out customers whose chats WhatsApp has not loaded yet. */
  async needsChats(action: DbAction): Promise<boolean> {
    return !areChatsKnown() && sendsToEverybody(action, await hybridDataProvider.actions.list());
  }

  /** Who gets a message now. Also counted in the editor. Without conditions these are the user's own contacts. Each person gets it once. */
  async getRecipients(contactFilters: any): Promise<any[]> {
    const matching = (await this.filterContactsByConfig(contactFilters)).filter(isOwnRecipient);
    const all = await contactService.list();
    const refused = refusedContacts(all);
    return onePerPerson(matching.filter(({ id }) => !refused.has(id)), all);
  }

  /**
   * Filter contacts based on contactFilters configuration
   */
  private async filterContactsByConfig(contactFilters: any): Promise<any[]> {
    if (!contactFilters) {
      // Without conditions these are all people. getRecipients keeps the own contacts.
      const allContacts = await contactService.list();
      return allContacts.filter(c => {
        const serverName = c.contactInfo?.serverName || '';
        return serverName === 'Personal' && c.id !== '0@c.us';
      });
    }

    let filtered = await contactService.list();

    // Filter by serverName === 'Personal'
    filtered = filtered.filter(contact => {
      if (contact.id === '0@c.us') return false;
      const serverName = contact.contactInfo?.serverName;
      return serverName === 'Personal';
    });

    // Apply custom tags filter
    if (contactFilters.selectedTags && contactFilters.selectedTags.length > 0) {
      filtered = filtered.filter(contact =>
        contact.customData?.customTags?.some(tag => contactFilters.selectedTags.includes(tag))
      );
    }

    // Apply WhatsApp labels filter
    if (contactFilters.selectedLabels && contactFilters.selectedLabels.length > 0) {
      filtered = filtered.filter(contact =>
        contact.contactInfo?.labels?.some(label => contactFilters.selectedLabels.includes(label))
      );
    }

    // Apply birthday filter
    if (contactFilters.birthdayFilter) {
      filtered = filtered.filter(contact => {
        const birthday = contact.customData?.birthday;
        if (!birthday) return false;

        switch (contactFilters.birthdayFilter) {
          case 'today':
            return isBirthdayToday(birthday);
          case 'week':
            return isBirthdayThisWeek(birthday);
          case 'month':
            return isBirthdayThisMonth(birthday);
          case 'custom':
            if (contactFilters.birthdayDays) {
              const daysUntil = getDaysUntilBirthday(birthday);
              return daysUntil >= 0 && daysUntil <= contactFilters.birthdayDays;
            }
            return true;
          default:
            return true;
        }
      });
    }

    // Apply CED (Contract End Date) filter
    if (contactFilters.cedFilter) {
      filtered = filtered.filter(contact => {
        const ced = contact.customData?.ced;
        if (!ced) return false;

        const now = new Date();
        const contractEndDate = new Date(ced);

        switch (contactFilters.cedFilter) {
          case 'today':
            const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
            const cedToday = new Date(contractEndDate.getFullYear(), contractEndDate.getMonth(), contractEndDate.getDate());
            return cedToday.getTime() === today.getTime();
          case 'week':
            const weekFromNow = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);
            return contractEndDate >= now && contractEndDate <= weekFromNow;
          case 'month':
            const monthFromNow = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);
            return contractEndDate >= now && contractEndDate <= monthFromNow;
          case 'custom':
            if (contactFilters.cedDays) {
              const cutoffDate = new Date(now.getTime() + contactFilters.cedDays * 24 * 60 * 60 * 1000);
              return contractEndDate >= now && contractEndDate <= cutoffDate;
            }
            return true;
          default:
            return true;
        }
      });
    }

    // Apply age filter
    if (contactFilters.minAge !== undefined && contactFilters.minAge !== '' || contactFilters.maxAge !== undefined && contactFilters.maxAge !== '') {
      filtered = filtered.filter(contact => {
        const birthday = contact.customData?.birthday;
        if (!birthday) return false;

        const age = this.calculateAge(birthday);

        if (contactFilters.minAge !== undefined && contactFilters.minAge !== '' && age < contactFilters.minAge) {
          return false;
        }
        if (contactFilters.maxAge !== undefined && contactFilters.maxAge !== '' && age > contactFilters.maxAge) {
          return false;
        }
        return true;
      });
    }

    return filtered;
  }

  /**
   * Get message content from custom message or template
   */
  private async getMessageContent(actionConfig: any): Promise<string | null> {
    // If custom message is provided, use it directly
    if (actionConfig.customMessage) {
      return actionConfig.customMessage;
    }

    // If template is specified, get template content
    if (actionConfig.messageTemplateId) {
      try {
        const templates = await messageService.list();
        const template = templates.find(t => t.id === actionConfig.messageTemplateId);

        if (template) {
          // Return the template field which contains the actual content
          return template.content || null;
        }
      } catch (error) {
        debugLogger.error('WorkflowService: Failed to get template', error);
      }
    }

    return null;
  }

  /**
   * Calculate age from birthday
   */
  private calculateAge(birthday: string | Date): number {
    const bday = new Date(birthday);
    const today = new Date();
    let age = today.getFullYear() - bday.getFullYear();
    const monthDiff = today.getMonth() - bday.getMonth();

    if (monthDiff < 0 || (monthDiff === 0 && today.getDate() < bday.getDate())) {
      age--;
    }

    return age;
  }

  /**
   * Execute a campaign with progress tracking
   */
  private async executeCampaignWithProgress(campaign: any, session: DispatchSession, run: CampaignRun): Promise<DbCampaign> {
    const sender = createSendCampaignMessage(
      campaign,
      campaign.messageDelay || 3,
      (status: any) => {
        // Progress callback for scheduled workflow execution
        debugLogger.log('WorkflowService: Campaign progress', {
          campaignId: campaign.id,
          sentCount: status.sentCount,
          total: status.total,
          successCount: status.successCount,
          errorCount: status.errorCount
        });
      },
      session,
      run
    );

    return sender.process();
  }

  async getAllActions(): Promise<DbAction[]> {
    return await this.dbUtils.getActions();
  }

  /**
   * Get action by ID (helper method)
   */
  async getAction(functionId: string): Promise<DbAction | null> {
    try {
      return await this.dbUtils.getAction(functionId);
    } catch (error) {
      debugLogger.error('WorkflowService: Failed to get action', error);
      return null;
    }
  }
}

// Export singleton instance
export const workflowService = new WorkflowService();

// Export class for testing or custom instances
export default WorkflowService;
