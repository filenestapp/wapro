import { debugLogger } from '../utils/debug';
import { todoService } from './todoService';
import { messageService } from './messageService';
import { workflowService } from './workflowService';
import whatsappService from './whatsapp';
import { hybridDataProvider } from './dataProviders/hybridProvider';
import { parseContent, parseRelativeTime } from '../utils/functions';
import { captureWorkflowSession } from './bulkDispatchSession';
import { getCurrentDatabase } from '../utils/database';
import {
  isWorkflowPlanUnknownResult,
  WorkflowPlanUnknownError,
} from '../pages/Workflows/utils/workflowAccess';

const captureOriginalDatabase = () => {
  try {
    const db = getCurrentDatabase();
    return typeof db?.isOpen === 'function' ? db : null;
  } catch {
    return null;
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
    this.cacheDuration = 5 * 60 * 1000; // 5 minutes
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

    this.intervalId = setInterval(() => {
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
    this.templatesCache = null;
    this.workflowsCache = null;
    this.cacheExpiry = null;
    this.cacheSession = null;
    debugLogger.log('[TodoScheduler] Stopped scheduler');
  }

  /**
   * Check if cache is valid
   */
  isCacheValid() {
    return Boolean(
      this.cacheExpiry &&
      Date.now() < this.cacheExpiry &&
      (!this.cacheSession || this.cacheSession.current())
    );
  }

  /**
   * Refresh templates and workflows cache
   */
  async refreshCache() {
    const session = captureWorkflowSession();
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
      if (!session.current()) {
        this.templatesCache = null;
        this.workflowsCache = null;
        this.cacheExpiry = null;
        this.cacheSession = null;
        return;
      }

      this.templatesCache = templates || [];
      this.workflowsCache = workflows || [];
      this.cacheExpiry = Date.now() + this.cacheDuration;
      this.cacheSession = session;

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
    try {
      // Refresh cache to ensure we have latest templates and workflows
      await this.refreshCache();
      if (!session.current()) {
        return;
      }

      const now = new Date();
      const todos = await todoService.list();
      if (!session.current()) {
        return;
      }

      // Find todos that:
      // 1. Have autoExecute enabled
      // 2. Have a due date that has passed
      // 3. Have not been executed yet
      // 4. Are not completed
      const dueTodos = todos.filter(todo =>
        todo.autoExecute &&
        !todo.executed &&
        !todo.completed &&
        todo.dueDate &&
        new Date(todo.dueDate) <= now &&
        todo.executionConfig
      );

      if (dueTodos.length === 0) {
        return;
      }

      debugLogger.log(`[TodoScheduler] Found ${dueTodos.length} todos to execute`);

      let planUnknown = false;

      // Execute each due todo, stopping if the session or workspace changes.
      for (const todo of dueTodos) {
        if (!session.current()) {
          break;
        }
        if (planUnknown && todo.executionConfig?.type === 'workflow' && todo.executionConfig.workflowId) {
          const workflow = await this.getWorkflow(todo.executionConfig.workflowId);
          if (!session.current()) {
            break;
          }
          if (workflow && !workflow.isDefault) {
            continue;
          }
        }
        const outcome = await this.executeTodo(todo, session);
        if (outcome === 'plan-unknown') {
          planUnknown = true;
          if (!session.current()) {
            break;
          }
          continue;
        }
        if (!outcome || !session.current()) {
          break;
        }
      }
    } catch (error) {
      debugLogger.error('[TodoScheduler] Error checking todos:', error);
    }
  }

  /**
   * Persist execution state directly to the workspace DB captured before the run.
   */
  async updateTodoInOriginalDb(originalDb, todoId, updateData) {
    if (!originalDb || !originalDb.isOpen()) return;
    try {
      await originalDb.todos.update(todoId, updateData);
    } catch (err) {
      debugLogger.error(`[TodoScheduler] Failed to update todo ${todoId} in original DB:`, err);
    }
  }

  /**
   * Execute a single todo
   */
  async executeTodo(todo, existingSession = null) {
    const session = existingSession || captureWorkflowSession();
    if (!session.current()) {
      return false;
    }
    const originalDb = captureOriginalDatabase();
    let executionSuccess = false;
    let errorMessage = '';

    try {
      debugLogger.log(`[TodoScheduler] Executing todo: ${todo.title}`);

      const { executionConfig } = todo;

      if (!executionConfig) {
        throw new Error('No execution config found');
      }

      // Execute based on type with try-catch to catch actual execution errors
      try {
        if (executionConfig.type === 'message') {
          await this.executeMessage(todo);
          executionSuccess = true;
        } else if (executionConfig.type === 'workflow') {
          await this.executeWorkflow(todo);
          executionSuccess = true;
        } else {
          throw new Error(`Unknown execution type: ${executionConfig.type}`);
        }
      } catch (execError) {
        if (execError instanceof WorkflowPlanUnknownError) {
          debugLogger.log(`[TodoScheduler] Plan could not be checked for todo "${todo.title}"; keeping todo pending for next check`);
          return session.current() ? 'plan-unknown' : false;
        }
        errorMessage = execError.message || execError.toString();
        debugLogger.error(`[TodoScheduler] Execution failed for todo "${todo.title}":`, execError);
        executionSuccess = false;
      }

      // Mark todo as executed with result
      const updateData = {
        executed: true,
        executedAt: new Date(),
      };

      // If execution was successful and the session is still current, also mark as completed
      if (executionSuccess && session.current()) {
        updateData.completed = true;
        updateData.executionError = null; // Clear any previous errors

        debugLogger.log(`[TodoScheduler] Successfully executed todo: ${todo.title}`);
      } else {
        // Keep execution error for failed or stopped executions; never mark as completed
        updateData.executionError = errorMessage || 'Workflow run did not complete';
        debugLogger.warn(`[TodoScheduler] Todo execution failed: ${todo.title}`, { error: updateData.executionError });
      }

      if (session.current()) {
        await todoService.update(todo.id, updateData);
        return true;
      }
      await this.updateTodoInOriginalDb(originalDb, todo.id, updateData);
      return false;

    } catch (error) {
      debugLogger.error(`[TodoScheduler] Error in executeTodo for "${todo.title}":`, error);

      // Mark todo as executed but failed (outer catch block for system errors)
      const failureData = {
        executed: true,
        executedAt: new Date(),
        executionError: error.message || 'Unknown error'
      };
      if (session.current()) {
        await todoService.update(todo.id, failureData);
        return true;
      }
      await this.updateTodoInOriginalDb(originalDb, todo.id, failureData);
      return false;
    }
  }

  /**
   * Execute message sending
   */
  async executeMessage(todo) {
    const { executionConfig, contactIds } = todo;

    if (!contactIds || contactIds.length === 0) {
      throw new Error('No contacts specified for message execution');
    }

    const {
      messageType = 'text',
      templateId,
      customMessage,
      listConfig,
      eventConfig
    } = executionConfig;

    // Send message to each contact based on message type
    const results = await Promise.allSettled(
      contactIds.map(async (contactId) => {
        try {
          // Handle template-based messages
          if (templateId) {
            // Get template from cache
            const template = await this.getTemplate(templateId);
            if (!template) {
              throw new Error(`Template not found: ${templateId}`);
            }

            // Parse template content to determine message type
            const { type: templateMessageType, content: templateContent } = parseContent(template.content);
            debugLogger.log(`[TodoScheduler] Template "${template.name || template.id}" is of type: ${templateMessageType}`);

            if (templateMessageType === 'list' && templateContent) {
              // Send list message from template
              return await whatsappService.request('SEND_LIST_MESSAGE', {
                contactId,
                listConfig: this.buildListOptions(templateContent)
              });
            } else if (templateMessageType === 'event' && templateContent) {
              // Send event message from template
              return await whatsappService.request('SEND_EVENT_MESSAGE', {
                contactId,
                options: this.buildEventOptions(templateContent)
              });
            } else {
              // Send text message from template
              const messageContent = template.content || template.template || '';
              if (!messageContent) {
                throw new Error('Empty message content in template');
              }
              return await whatsappService.sendMessage(contactId, messageContent);
            }
          }

          // Handle custom configured messages
          if (messageType === 'list' && listConfig) {
            // Send list message
            debugLogger.log(`[TodoScheduler] Sending list message to ${contactId} for todo "${todo.title}"`);
            return await whatsappService.request('SEND_LIST_MESSAGE', {
              contactId,
              listConfig: this.buildListOptions(listConfig)
            });
          } else if (messageType === 'event' && eventConfig) {
            // Send event message
            debugLogger.log(`[TodoScheduler] Sending event message to ${contactId} for todo "${todo.title}"`);
            return await whatsappService.request('SEND_EVENT_MESSAGE', {
              contactId,
              options: this.buildEventOptions(eventConfig)
            });
          } else {
            // Send text message (default or custom)
            let messageContent = '';

            if (customMessage) {
              // Use custom message
              messageContent = customMessage;
              debugLogger.log(`[TodoScheduler] Using custom message for todo "${todo.title}"`);
            } else {
              throw new Error('No message source specified');
            }

            if (!messageContent) {
              throw new Error('Empty message content');
            }

            return await whatsappService.sendMessage(contactId, messageContent);
          }
        } catch (error) {
          debugLogger.error(`[TodoScheduler] Failed to send message to ${contactId}:`, error);
          throw error;
        }
      })
    );

    // Analyze results to determine actual success
    const successfulSends = [];
    const failedSends = [];

    results.forEach((result, index) => {
      const contactId = contactIds[index];

      if (result.status === 'rejected') {
        // Promise rejected - definitely failed
        failedSends.push({
          contactId,
          reason: result.reason?.message || result.reason || 'Promise rejected'
        });
      } else if (result.status === 'fulfilled') {
        // Promise fulfilled - but need to check if actually successful
        const returnValue = result.value;

        // Check messageSendResult type: success when messageSendResult === 'OK'
        if (returnValue && returnValue.messageSendResult === 'OK') {
          successfulSends.push({
            contactId,
            messageId: returnValue.id,
            result: returnValue
          });
        } else {
          // Failed - messageSendResult is not 'OK' or missing
          failedSends.push({
            contactId,
            reason: returnValue?.messageSendResult || 'Message send result was not OK'
          });
        }
      }
    });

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
  async executeWorkflow(todo) {
    const { executionConfig, contactIds } = todo;

    if (!executionConfig.workflowId) {
      throw new Error('No workflow specified');
    }

    // Get workflow from cache
    const workflow = await this.getWorkflow(executionConfig.workflowId);

    if (!workflow) {
      throw new Error(`Workflow not found: ${executionConfig.workflowId}`);
    }

    debugLogger.log(`[TodoScheduler] Executing workflow "${workflow.name || workflow.id}" for todo "${todo.title}"`);

    // Prepare workflow execution context
    const context = {
      todoId: todo.id,
      todoTitle: todo.title,
      contactIds: contactIds || [],
    };

    // executeWorkflow reports failures (including access refusals) as a non-zero code rather
    // than throwing, so only code 0 counts as a successful run.
    let result;
    try {
      result = await workflowService.executeWorkflow(executionConfig.workflowId, context);
    } catch (error) {
      debugLogger.error(`[TodoScheduler] Workflow execution failed:`, error);
      throw new Error(error?.message || 'Workflow run did not complete');
    }

    if (isWorkflowPlanUnknownResult(result)) {
      throw new WorkflowPlanUnknownError();
    }

    if (result?.code !== 0) {
      throw new Error(result?.message || 'Workflow run did not complete');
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
