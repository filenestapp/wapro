import { startTimer } from './access';
import { debugLogger } from '../utils/debug';
import { runsHere } from './todoDevice';
import { todoService } from './todoService';
import { authService } from './authService';
import { messageService } from './messageService';
import { workflowService } from './workflowService';
import whatsappService from './whatsapp';
import { todoSyncManager } from './sync/todoSyncManager';
import { hybridDataProvider } from './dataProviders/hybridProvider';
import { parseContent, parseRelativeTime } from '../utils/functions';
import { t } from '../utils/translation';
import { beginDispatch, captureWorkflowSession } from './bulkDispatchSession';
import { isOffline } from './campaignResults';
import {
  captureOriginalDatabase,
  checkFlowPlanBeforeClaim,
  getInFlightKey,
  isClaimContextActive,
  isCurrentDatabase,
} from './scheduleClaim';

const TODO_INTERRUPTED_ERROR = 'Execution did not complete';

// A to-do can be deleted or changed on another device. Without an answer of the cloud it waits this long and is then sent.
const CLOUD_WAIT_MS = 10 * 60_000;

// Auto-execute to-dos currently running in this panel, keyed by workspace DB + to-do ID,
// so overlapping checks never start the same to-do a second time.
const inFlightTodoKeys = new Set();

const assertExecutionContext = (session, originalDb) => {
  session?.assertCurrent?.();
  if (originalDb && !isCurrentDatabase(originalDb)) {
    throw new Error('Todo execution stopped because the workspace database changed');
  }
};

class TodoSchedulerService {
  constructor() {
    this.checkInterval = 60000; // Check every minute
    this.intervalId = null;
    this.isRunning = false;

    // Cache for templates and workflows
    this.templatesCache = null;
    this.workflowsCache = null;
    this.cacheExpiry = null;
    this.cacheSession = null;
    this.cacheDb = null;
    this.cacheDuration = 5 * 60 * 1000; // 5 minutes

    // Since when the cloud does not answer, see hasLatestTodos
    this.cloudOutage = null;
  }

  /**
   * Start the scheduler
   */
  start() {
    if (this.isRunning) {
      debugLogger.log('[TodoScheduler] Already running');
      return;
    }

    debugLogger.log('[TodoScheduler] Starting scheduler');
    this.isRunning = true;

    // Preload templates and workflows cache
    this.refreshCache().catch(error => {
      debugLogger.warn('[TodoScheduler] Failed to preload cache:', error);
    });

    this.intervalId = startTimer('local', () => {
      this.checkAndExecuteTodos();
    }, this.checkInterval);

    // Initial check
    this.checkAndExecuteTodos();
  }

  /**
   * Stop the scheduler
   */
  stop() {
    if (this.intervalId) {
      clearInterval(this.intervalId);
      this.intervalId = null;
    }
    this.isRunning = false;
    this.cloudOutage = null;
    this.templatesCache = null;
    this.workflowsCache = null;
    this.cacheExpiry = null;
    this.cacheSession = null;
    this.cacheDb = null;
    debugLogger.log('[TodoScheduler] Stopped scheduler');
  }

  /**
   * Check if cache is valid
   */
  isCacheValid() {
    return Boolean(
      this.cacheExpiry &&
      Date.now() < this.cacheExpiry &&
      (!this.cacheSession || this.cacheSession.current()) &&
      (!this.cacheDb || isCurrentDatabase(this.cacheDb))
    );
  }

  /**
   * Refresh templates and workflows cache
   */
  async refreshCache() {
    const session = captureWorkflowSession();
    const originalDb = captureOriginalDatabase();
    try {
      debugLogger.log('[TodoScheduler] Refreshing templates and workflows cache');

      // Get templates from messages (they are stored as messages with template field)
      const messagesData = await messageService.list();
      const templates = messagesData
        .filter(msg => msg.template || msg.category === 'template') // Filter template messages
        .map(msg => ({
          id: msg.id,
          name: msg.template || msg.content || '',
          content: msg.content || '',
          category: msg.subject || msg.category || 'custom',
          workflowId: msg.workflowId,
          createdAt: msg.createdAt
        }));

      // Get workflows from actions
      const workflows = await hybridDataProvider.actions.list();
      if (!session.current() || (originalDb && !isCurrentDatabase(originalDb))) {
        this.templatesCache = null;
        this.workflowsCache = null;
        this.cacheExpiry = null;
        this.cacheSession = null;
        this.cacheDb = null;
        return;
      }

      this.templatesCache = templates || [];
      this.workflowsCache = workflows || [];
      this.cacheExpiry = Date.now() + this.cacheDuration;
      this.cacheSession = session;
      this.cacheDb = originalDb;

      debugLogger.log(`[TodoScheduler] Cached ${this.templatesCache.length} templates and ${this.workflowsCache.length} workflows`);
    } catch (error) {
      debugLogger.error('[TodoScheduler] Error refreshing cache:', error);
    }
  }

  /**
   * Get templates (with caching)
   */
  async getTemplates() {
    if (!this.isCacheValid()) {
      await this.refreshCache();
    }
    return this.templatesCache || [];
  }

  /**
   * Get workflows (with caching)
   */
  async getWorkflows() {
    if (!this.isCacheValid()) {
      await this.refreshCache();
    }
    return this.workflowsCache || [];
  }

  /**
   * Get template by ID
   */
  async getTemplate(templateId) {
    const templates = await this.getTemplates();
    return templates.find(t => t.id === templateId);
  }

  /**
   * Get workflow by ID
   */
  async getWorkflow(workflowId) {
    const workflows = await this.getWorkflows();
    return workflows.find(w => w.id === workflowId);
  }

  /**
   * Check for due todos and execute them
   */
  async checkAndExecuteTodos() {
    const session = captureWorkflowSession();
    const originalDb = captureOriginalDatabase();
    if (!originalDb || !originalDb.isOpen()) {
      return;
    }
    try {
      // Refresh cache to ensure we have latest templates and workflows
      await this.refreshCache();
      if (!isClaimContextActive(session, originalDb)) {
        return;
      }

      const now = new Date();
      const todos = await todoService.list();
      if (!isClaimContextActive(session, originalDb)) {
        return;
      }

      const dueTodos = todos.filter(todo => this.isTodoDue(todo, now));

      if (dueTodos.length === 0) {
        return;
      }

      debugLogger.log(`[TodoScheduler] Found ${dueTodos.length} todos to execute`);

      let planUnknown = false;

      // Execute each due todo, stopping if the session or workspace changes.
      for (const { id } of dueTodos) {
        if (!(await this.hasLatestTodos(session, originalDb))) {
          break;
        }
        // The answer can have changed or removed it.
        const todo = await originalDb.todos.get(id);
        if (!isClaimContextActive(session, originalDb)) {
          break;
        }
        if (!this.isTodoDue(todo)) {
          continue;
        }
        if (planUnknown && todo.executionConfig?.type === 'workflow' && todo.executionConfig.workflowId) {
          const workflow = await this.getWorkflowFromDb(originalDb, todo.executionConfig.workflowId);
          if (!isClaimContextActive(session, originalDb)) {
            break;
          }
          if (workflow && !workflow.isDefault) {
            continue;
          }
        }
        const outcome = await this.executeTodo(todo, session);
        if (!outcome) {
          break;
        }
        if (outcome === 'plan-unknown') {
          planUnknown = true;
        }
      }
    } catch (error) {
      debugLogger.error('[TodoScheduler] Error checking todos:', error);
    }
  }

  /**
   * Ask the cloud for changes from other devices before a to-do is sent. Without an answer the to-do stays due
   * for the next check, until the cloud was out of reach for CLOUD_WAIT_MS without a break.
   */
  async hasLatestTodos(session, originalDb) {
    const answer = await todoSyncManager.isUpToDate();
    // The answer belongs to a workspace or account that was left. It says nothing about the current one.
    if (!isClaimContextActive(session, originalDb)) return false;

    if (answer !== 'failed') {
      this.cloudOutage = null;
      return true;
    }

    const now = Date.now();
    const outage = this.cloudOutage;
    // The outage starts anew in another workspace or account, after an answer, and after a time without checks,
    // such as a sleeping computer or no due to-do.
    const goesOn = outage && outage.db === originalDb && outage.session.current()
      && todoSyncManager.succeededAt() < outage.since
      && now - outage.lastFailure <= 3 * this.checkInterval;
    this.cloudOutage = { db: originalDb, session, since: goesOn ? outage.since : now, lastFailure: now };
    return now - this.cloudOutage.since >= CLOUD_WAIT_MS;
  }

  /**
   * Check whether a stored to-do is still eligible and due for auto-execution.
   */
  isTodoDue(todo, now = new Date()) {
    if (!todo) return false;
    if (!todo.autoExecute || todo.executed || todo.completed) return false;
    if (!todo.executionConfig || !todo.dueDate) return false;
    // Another device of the account planned it and sends it.
    if (!runsHere(todo)) return false;
    const dueTime = new Date(todo.dueDate).getTime();
    return Number.isFinite(dueTime) && dueTime <= now.getTime();
  }

  /**
   * Check whether a stored to-do still belongs to this claim.
   */
  isTodoClaimCurrent(todo, claimTime) {
    if (!todo || !todo.executed || !todo.executedAt || !claimTime) return false;
    return new Date(todo.executedAt).getTime() === claimTime.getTime();
  }

  /**
   * Read the target workflow from the original workspace DB (falling back to cache).
   */
  async getWorkflowFromDb(originalDb, workflowId) {
    if (!workflowId) return null;
    if (originalDb && originalDb.isOpen()) {
      try {
        const record = await originalDb.actions.get(workflowId);
        return record || null;
      } catch (err) {
        debugLogger.error(`[TodoScheduler] Failed to read workflow ${workflowId} from original DB:`, err);
      }
    }
    return await this.getWorkflow(workflowId);
  }

  /**
   * Atomically claim a due to-do in the original workspace DB before any message or Flow runs.
   * Marks executed: true with completed: false and an honest executionError so an interrupted
   * run neither repeats nor looks completed in TodoItem.
   */
  async claimTodoRun(originalDb, todoId, now = new Date(), { refusedError = null } = {}) {
    if (!originalDb || !originalDb.isOpen()) {
      return { claimed: false, reason: 'db-unavailable' };
    }

    // Whole seconds, as the cloud stores it. The time identifies this run after a sync.
    const executedAt = new Date(Math.floor(now.getTime() / 1000) * 1000);
    let claimed = false;
    let claimedTodo = null;

    try {
      await originalDb.transaction('rw', originalDb.todos, async () => {
        const current = await originalDb.todos.get(todoId);
        if (!this.isTodoDue(current, now)) return;

        const patch = {
          executed: true,
          executedAt,
          completed: false,
          executionError: refusedError || TODO_INTERRUPTED_ERROR,
        };

        await originalDb.todos.update(todoId, patch);
        claimed = true;
        claimedTodo = { ...current, ...patch };
      });
    } catch (err) {
      debugLogger.error(`[TodoScheduler] Failed to claim todo ${todoId}:`, err);
      return { claimed: false, reason: 'db-error', error: err };
    }

    if (!claimed) {
      return { claimed: false, reason: 'not-due' };
    }

    return {
      claimed: true,
      executedAt,
      todo: claimedTodo,
    };
  }

  /**
   * Send a claimed or finalized to-do state through todoService.update while the local record
   * still belongs to this claim and the original workspace is active. Failures are logged and
   * never abort or restart the run.
   */
  async syncTodoIfClaimCurrent(originalDb, todoId, claimTime, patch, session = null) {
    if (!originalDb || !originalDb.isOpen()) {
      return false;
    }
    try {
      const current = await originalDb.todos.get(todoId);
      if (!this.isTodoClaimCurrent(current, claimTime)) {
        return false;
      }
      if (!isClaimContextActive(session, originalDb)) {
        return false;
      }
      await todoService.update(todoId, patch);
      return true;
    } catch (err) {
      debugLogger.error(`[TodoScheduler] Failed to sync todo ${todoId}:`, err);
      return false;
    }
  }

  /**
   * Record the final execution outcome in the original workspace DB without overwriting
   * user edits, resets, or deletions made during the run.
   * Returns whether the original session and workspace database are still active.
   */
  async finalizeTodoRun(originalDb, todoId, claimTime, success, error = null, session = null) {
    if (!originalDb || !originalDb.isOpen()) {
      return false;
    }
    const isSuccess = Boolean(success && isClaimContextActive(session, originalDb));
    const outcomePatch = isSuccess
      ? { completed: true, executionError: null }
      : { executionError: error || TODO_INTERRUPTED_ERROR };
    let finalized = false;

    try {
      await originalDb.transaction('rw', originalDb.todos, async () => {
        const current = await originalDb.todos.get(todoId);
        if (!this.isTodoClaimCurrent(current, claimTime)) return;

        await originalDb.todos.update(todoId, outcomePatch);
        finalized = true;
      });
    } catch (err) {
      debugLogger.error(`[TodoScheduler] Failed to finalize todo ${todoId}:`, err);
      return isClaimContextActive(session, originalDb);
    }

    if (!isClaimContextActive(session, originalDb)) {
      return false;
    }

    if (finalized) {
      await this.syncTodoIfClaimCurrent(originalDb, todoId, claimTime, {
        executed: true,
        executedAt: claimTime,
        ...outcomePatch,
      }, session);
      return isClaimContextActive(session, originalDb);
    }

    return true;
  }

  /**
   * Execute a single todo
   */
  async executeTodo(todo, existingSession = null) {
    const session = existingSession || captureWorkflowSession();
    if (!session.current()) {
      return false;
    }
    if (!todo?.id) {
      return true;
    }
    const originalDb = captureOriginalDatabase();
    if (!originalDb || !originalDb.isOpen()) {
      debugLogger.warn(`[TodoScheduler] Cannot claim todo "${todo.title || todo.id}": local database unavailable`);
      return false;
    }

    const inFlightKey = getInFlightKey(originalDb, todo.id);
    if (inFlightTodoKeys.has(inFlightKey)) {
      debugLogger.log(`[TodoScheduler] Todo "${todo.title || todo.id}" is already running; skipping overlapping check`);
      return true;
    }
    inFlightTodoKeys.add(inFlightKey);
    const endDispatch = beginDispatch();

    try {
      let current;
      try {
        current = await originalDb.todos.get(todo.id);
      } catch (err) {
        debugLogger.error(`[TodoScheduler] Failed to read todo ${todo.id} before claim:`, err);
        return isClaimContextActive(session, originalDb);
      }

      if (!isClaimContextActive(session, originalDb)) {
        return false;
      }

      if (!this.isTodoDue(current, new Date())) {
        return true;
      }

      // Decide Flow plan access before claiming workflow to-dos so an unknown plan keeps
      // the to-do pending for the next check.
      let refusedError = null;
      let targetWorkflow = null;
      if (current.executionConfig?.type === 'workflow' && current.executionConfig.workflowId) {
        targetWorkflow = await this.getWorkflowFromDb(originalDb, current.executionConfig.workflowId);
        if (!isClaimContextActive(session, originalDb)) {
          return false;
        }
        if (targetWorkflow && !targetWorkflow.isDefault) {
          const planCheck = await checkFlowPlanBeforeClaim(session, originalDb, t('flowNotFinished'));
          if (planCheck.status === 'context-changed') {
            return false;
          }
          if (planCheck.status === 'plan-unknown') {
            debugLogger.log(`[TodoScheduler] Plan could not be checked for todo "${current.title}"; keeping todo pending for next check`);
            return 'plan-unknown';
          }
          refusedError = planCheck.refusedError;
        }
      }

      // It waits for the answer, and is still due then.
      if (authService.isWaitingForNumber()) {
        return true;
      }

      // It waits for the connection, or it would count as executed without having sent anything.
      if (!refusedError && isOffline()) {
        return true;
      }

      // It waits until all contacts are known, or a flow for everybody would leave some out.
      if (!refusedError && targetWorkflow && await workflowService.needsChats(targetWorkflow)) {
        return true;
      }
      if (!isClaimContextActive(session, originalDb)) {
        return false;
      }

      const claim = await this.claimTodoRun(originalDb, todo.id, new Date(), { refusedError });
      if (!isClaimContextActive(session, originalDb)) {
        return false;
      }
      if (!claim.claimed) {
        return true;
      }

      // Push the claimed state through todoService.update before the first message so cloud
      // keeps autoExecute, executionConfig and the claimed execution fields.
      await this.syncTodoIfClaimCurrent(originalDb, todo.id, claim.executedAt, {
        executed: true,
        executedAt: claim.executedAt,
        completed: false,
        executionError: refusedError || TODO_INTERRUPTED_ERROR,
      }, session);

      if (!isClaimContextActive(session, originalDb)) {
        return false;
      }

      if (refusedError) {
        return true;
      }

      const claimedTodo = claim.todo;
      const { executionConfig } = claimedTodo;
      let executionSuccess = false;
      let errorMessage = '';

      try {
        debugLogger.log(`[TodoScheduler] Executing todo: ${claimedTodo.title}`);

        if (executionConfig.type === 'message') {
          await this.executeMessage(claimedTodo, session, originalDb);
          executionSuccess = true;
        } else if (executionConfig.type === 'workflow') {
          await this.executeWorkflow(claimedTodo, originalDb, session);
          executionSuccess = true;
        } else {
          throw new Error(`Unknown execution type: ${executionConfig.type}`);
        }
      } catch (execError) {
        errorMessage = execError?.message || execError?.toString() || TODO_INTERRUPTED_ERROR;
        debugLogger.error(`[TodoScheduler] Execution failed for todo "${claimedTodo.title}":`, execError);
        executionSuccess = false;
      }

      if (executionSuccess) {
        debugLogger.log(`[TodoScheduler] Successfully executed todo: ${claimedTodo.title}`);
      } else {
        debugLogger.warn(`[TodoScheduler] Todo execution failed: ${claimedTodo.title}`, {
          error: errorMessage || TODO_INTERRUPTED_ERROR,
        });
      }

      return await this.finalizeTodoRun(originalDb, todo.id, claim.executedAt, executionSuccess, errorMessage, session);
    } finally {
      endDispatch();
      inFlightTodoKeys.delete(inFlightKey);
    }
  }

  /**
   * Send a single configured message to one contact, checking session and database validity
   * after async lookups before dispatch.
   */
  async sendMessageToContact(todo, contactId, session = null, originalDb = null) {
    const { executionConfig } = todo;
    const {
      messageType = 'text',
      templateId,
      customMessage,
      listConfig,
      eventConfig
    } = executionConfig;

    // Handle template-based messages
    if (templateId) {
      const template = await this.getTemplate(templateId);
      assertExecutionContext(session, originalDb);
      if (!template) {
        throw new Error(`Template not found: ${templateId}`);
      }

      const { type: templateMessageType, content: templateContent } = parseContent(template.content);
      debugLogger.log(`[TodoScheduler] Template "${template.name || template.id}" is of type: ${templateMessageType}`);

      if (templateMessageType === 'list' && templateContent) {
        return await whatsappService.request('SEND_LIST_MESSAGE', {
          contactId,
          listConfig: this.buildListOptions(templateContent)
        });
      } else if (templateMessageType === 'event' && templateContent) {
        return await whatsappService.request('SEND_EVENT_MESSAGE', {
          contactId,
          options: this.buildEventOptions(templateContent)
        });
      } else {
        const messageContent = template.content || template.template || '';
        if (!messageContent) {
          throw new Error('Empty message content in template');
        }
        return await whatsappService.request('SEND_MESSAGE', { contactId, message: messageContent });
      }
    }

    // Handle custom configured messages
    if (messageType === 'list' && listConfig) {
      debugLogger.log(`[TodoScheduler] Sending list message to ${contactId} for todo "${todo.title}"`);
      return await whatsappService.request('SEND_LIST_MESSAGE', {
        contactId,
        listConfig: this.buildListOptions(listConfig)
      });
    } else if (messageType === 'event' && eventConfig) {
      debugLogger.log(`[TodoScheduler] Sending event message to ${contactId} for todo "${todo.title}"`);
      return await whatsappService.request('SEND_EVENT_MESSAGE', {
        contactId,
        options: this.buildEventOptions(eventConfig)
      });
    } else {
      let messageContent = '';

      if (customMessage) {
        messageContent = customMessage;
        debugLogger.log(`[TodoScheduler] Using custom message for todo "${todo.title}"`);
      } else {
        throw new Error('No message source specified');
      }

      if (!messageContent) {
        throw new Error('Empty message content');
      }

      return await whatsappService.request('SEND_MESSAGE', { contactId, message: messageContent });
    }
  }

  /**
   * Execute message sending
   */
  async executeMessage(todo, session = null, originalDb = null) {
    const { contactIds } = todo;

    if (!contactIds || contactIds.length === 0) {
      throw new Error('No contacts specified for message execution');
    }

    const successfulSends = [];
    const failedSends = [];

    for (let i = 0; i < contactIds.length; i += 1) {
      const contactId = contactIds[i];
      if (i > 0) {
        assertExecutionContext(session, originalDb);
      }
      try {
        const returnValue = await this.sendMessageToContact(todo, contactId, session, originalDb);
        if (returnValue && returnValue.messageSendResult === 'OK') {
          successfulSends.push({
            contactId,
            messageId: returnValue.id,
            result: returnValue
          });
        } else {
          failedSends.push({
            contactId,
            reason: returnValue?.messageSendResult || 'Message send result was not OK'
          });
        }
      } catch (error) {
        // After a change of the account or the database this stops the run, as it does after a send that worked.
        assertExecutionContext(session, originalDb);
        debugLogger.error(`[TodoScheduler] Failed to send message to ${contactId}:`, error);
        failedSends.push({
          contactId,
          reason: error?.message || error || 'Promise rejected'
        });
      }
    }

    assertExecutionContext(session, originalDb);

    // Log results
    debugLogger.log(`[TodoScheduler] Message sending results: ${successfulSends.length} successful, ${failedSends.length} failed`);

    // If any sends failed, throw error with details
    if (failedSends.length > 0) {
      const failureDetails = failedSends.map(f => {
        return `${f.contactId}: ${f.reason}`;
      }).join('; ');
      throw new Error(`Failed to send message to ${failedSends.length} contact(s): ${failureDetails}`);
    }

    debugLogger.log(`[TodoScheduler] Successfully sent message to ${successfulSends.length} contact(s)`);
  }

  /**
   * Build list options for SEND_LIST_MESSAGE
   */
  buildListOptions(listConfig) {
    return {
      buttonText: listConfig.buttonText,
      description: listConfig.description || '',
      title: listConfig.title || '',
      footer: listConfig.footer || '',
      sections: (listConfig.sections || []).map(section => ({
        title: section.title || '',
        rows: (section.rows || []).map(row => ({
          rowId: row.rowId,
          title: row.title,
          description: row.description || ''
        }))
      }))
    };
  }

  /**
   * Build event options for SEND_EVENT_MESSAGE
   */
  buildEventOptions(eventConfig) {
    const options = {
      name: eventConfig.name,
      description: eventConfig.description
    };

    // Parse and add start time if provided
    if (eventConfig.startTime) {
      // First try to parse as relative time format (e.g., "TODAY+10H")
      const parsedStartTime = parseRelativeTime(eventConfig.startTime);
      // If parseRelativeTime returns a string, use it; otherwise use original value
      const startTimeValue = parsedStartTime || eventConfig.startTime;
      options.startTime = Math.floor(new Date(startTimeValue).getTime() / 1000);
    }

    // Parse and add end time if provided
    if (eventConfig.endTime) {
      // Parse end time (can be relative to start time or absolute)
      // parseRelativeTime can parse endTime relative to startTime
      const parsedEndTime = parseRelativeTime(eventConfig.endTime, eventConfig.startTime);
      // If parseRelativeTime returns a string, use it; otherwise use original value
      const endTimeValue = parsedEndTime || eventConfig.endTime;
      options.endTime = Math.floor(new Date(endTimeValue).getTime() / 1000);
    }

    // Add location if provided
    if (eventConfig.location) {
      if (eventConfig.location.name || (eventConfig.location.degreesLatitude && eventConfig.location.degreesLongitude)) {
        options.location = {
          degreesLatitude: eventConfig.location.degreesLatitude ? parseFloat(eventConfig.location.degreesLatitude) : undefined,
          degreesLongitude: eventConfig.location.degreesLongitude ? parseFloat(eventConfig.location.degreesLongitude) : undefined,
          name: eventConfig.location.name || undefined
        };
      }
    }

    return options;
  }

  /**
   * Execute workflow
   */
  async executeWorkflow(todo, originalDb = null, session = null) {
    const { executionConfig, contactIds } = todo;

    if (!executionConfig.workflowId) {
      throw new Error('No workflow specified');
    }

    // Get workflow from the original workspace DB (falling back to cache)
    const workflow = await this.getWorkflowFromDb(originalDb, executionConfig.workflowId);
    // workflowService captures the session that is current when it starts, so a switch must stop here.
    assertExecutionContext(session, originalDb);

    if (!workflow) {
      throw new Error(`Workflow not found: ${executionConfig.workflowId}`);
    }

    debugLogger.log(`[TodoScheduler] Executing workflow "${workflow.name || workflow.id}" for todo "${todo.title}"`);

    // Prepare workflow execution context
    const context = {
      todoId: todo.id,
      todoTitle: todo.title,
      contactIds: contactIds || [],
      automatic: true,
    };

    // executeWorkflow reports failures (including access refusals) as a non-zero code rather
    // than throwing, so only code 0 counts as a successful run.
    let result;
    try {
      result = await workflowService.executeWorkflow(executionConfig.workflowId, context);
    } catch (error) {
      debugLogger.error(`[TodoScheduler] Workflow execution failed:`, error);
      throw new Error(error?.message || t('flowNotFinished'));
    }

    if (result?.code !== 0) {
      throw new Error(result?.message || t('flowNotFinished'));
    }

    debugLogger.log(`[TodoScheduler] Workflow executed successfully:`, result);
    debugLogger.log(`[TodoScheduler] Successfully executed workflow: ${workflow.name || workflow.id}`);
  }

  /**
   * Manually trigger a check (useful for testing)
   */
  async triggerCheck() {
    await this.checkAndExecuteTodos();
  }
}

// Create singleton instance
const todoSchedulerService = new TodoSchedulerService();

export default todoSchedulerService;
