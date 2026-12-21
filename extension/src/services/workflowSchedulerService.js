import { debugLogger } from '../utils/debug';
import { workflowService } from './workflowService';
import { hybridDataProvider } from './dataProviders/hybridProvider';

/**
 * Workflow Scheduler Service - Handles periodic/scheduled workflow execution
 * Follows todoSchedulerService pattern with 60s interval, 5-min cache
 */
class WorkflowSchedulerService {
  constructor() {
    this.checkInterval = 60000; // Check every minute
    this.intervalId = null;
    this.isRunning = false;

    // Cache for workflows
    this.workflowsCache = null;
    this.cacheExpiry = null;
    this.cacheDuration = 5 * 60 * 1000; // 5 minutes
  }

  /**
   * Start the scheduler
   */
  async start() {
    if (this.isRunning) {
      debugLogger.log('[WorkflowScheduler] Already running');
      return;
    }

    debugLogger.log('[WorkflowScheduler] Starting scheduler');
    this.isRunning = true;

    // Preload workflows cache - wait for it to complete before first check
    try {
      await this.refreshCache();
      debugLogger.log('[WorkflowScheduler] Initial cache loaded successfully');
    } catch (error) {
      debugLogger.warn('[WorkflowScheduler] Failed to preload cache:', error);
    }

    this.intervalId = setInterval(() => {
      this.checkAndExecuteWorkflows();
    }, this.checkInterval);

    // Initial check after cache is loaded
    this.checkAndExecuteWorkflows();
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
    this.workflowsCache = null;
    debugLogger.log('[WorkflowScheduler] Stopped scheduler');
  }

  /**
   * Check if cache is valid
   */
  isCacheValid() {
    return this.cacheExpiry && Date.now() < this.cacheExpiry;
  }

  /**
   * Refresh workflows cache
   */
  async refreshCache() {
    try {
      debugLogger.log('[WorkflowScheduler] Refreshing workflows cache');

      // Get workflows from hybrid provider
      const workflows = await hybridDataProvider.actions.list();

      this.workflowsCache = workflows || [];
      this.cacheExpiry = Date.now() + this.cacheDuration;

      debugLogger.log(`[WorkflowScheduler] Cached ${this.workflowsCache.length} workflows`);
    } catch (error) {
      debugLogger.error('[WorkflowScheduler] Error refreshing cache:', error);
    }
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
   * Check for due workflows and execute them
   */
  async checkAndExecuteWorkflows() {
    try {
      // Check cache validity
      if (this.isCacheValid()) {
        debugLogger.log('[WorkflowScheduler] Using cached workflows');
      } else {
        await this.refreshCache();
      }

      const now = new Date();
      const workflows = await this.getWorkflows();

      // Find workflows that:
      // 1. Have schedule enabled
      // 2. Have a nextRunAt that has passed
      const dueWorkflows = workflows.filter(workflow => {
        const actionData = this.parseActionData(workflow.action);
        return actionData.schedule?.enabled &&
               actionData.schedule.nextRunAt &&
               new Date(actionData.schedule.nextRunAt) <= now;
      });

      if (dueWorkflows.length === 0) {
        return;
      }

      debugLogger.log(`[WorkflowScheduler] Found ${dueWorkflows.length} workflows to execute`);

      // Execute each due workflow
      for (const workflow of dueWorkflows) {
        await this.executeWorkflow(workflow);
      }
    } catch (error) {
      debugLogger.error('[WorkflowScheduler] Error checking workflows:', error);
    }
  }

  /**
   * Execute a single workflow
   */
  async executeWorkflow(workflow) {
    let executionSuccess = false;
    let errorMessage = '';

    try {
      debugLogger.log(`[WorkflowScheduler] Executing workflow: ${workflow.name}`);

      // Execute workflow with scheduled context
      const context = {
        chatId: 'scheduled',
        scheduledExecution: true,
        timestamp: Date.now(),
        workflowName: workflow.name,
        workflowId: workflow.id
      };

      // executeWorkflow reports failures (including access refusals) as a non-zero code rather
      // than throwing, so only code 0 counts as a successful run.
      const result = await workflowService.executeWorkflow(workflow.id, context);
      if (result?.code !== 0) {
        throw new Error(result?.message || 'Workflow run did not complete');
      }
      executionSuccess = true;

      debugLogger.log(`[WorkflowScheduler] Successfully executed workflow: ${workflow.name}`);

    } catch (error) {
      errorMessage = error?.message || error?.toString() || 'Unknown error';
      debugLogger.error(`[WorkflowScheduler] Execution failed for workflow "${workflow.name}":`, error);
      executionSuccess = false;
    }

    // Update schedule after execution attempt
    await this.updateScheduleAfterExecution(workflow.id, executionSuccess, errorMessage);

    // Invalidate cache so next check sees the updated nextRunAt
    this.cacheExpiry = null;
  }

  /**
   * Update schedule after execution
   */
  async updateScheduleAfterExecution(workflowId, success, error = null) {
    try {
      const workflow = await hybridDataProvider.actions.get(workflowId);
      if (!workflow) {
        debugLogger.warn(`[WorkflowScheduler] Workflow not found: ${workflowId}`);
        return;
      }

      const actionData = this.parseActionData(workflow.action);
      const schedule = actionData.schedule;

      if (!schedule) return;

      // Update execution tracking
      schedule.lastRunAt = new Date();
      schedule.runCount = (schedule.runCount || 0) + 1;

      if (success) {
        schedule.failureCount = 0;
        schedule.lastError = null;
      } else {
        schedule.failureCount = (schedule.failureCount || 0) + 1;
        schedule.lastError = error || 'Unknown error';
      }

      // Calculate next run time
      schedule.nextRunAt = this.calculateNextRun(schedule);

      // Save updated workflow
      await hybridDataProvider.actions.update(workflowId, {
        action: JSON.stringify(actionData)
      });

      debugLogger.log(`[WorkflowScheduler] Schedule updated for workflow ${workflowId}, next run: ${schedule.nextRunAt}`);

    } catch (err) {
      debugLogger.error(`[WorkflowScheduler] Failed to update schedule for workflow ${workflowId}:`, err);
    }
  }

  /**
   * Calculate next run time based on schedule
   */
  calculateNextRun(schedule) {
    if (!schedule.enabled) return null;

    const now = new Date();
    const interval = this.getIntervalMilliseconds(schedule);

    if (!interval || interval === 0) return null;

    // If start time is specified, use it as the base
    if (schedule.startTime) {
      return this.calculateNextRunWithStartTime(schedule, now);
    }

    // Default: simple interval-based calculation
    return new Date(now.getTime() + interval);
  }

  /**
   * Calculate next run time with start time
   * Example: startTime="09:00" means run at 9 AM every interval
   */
  calculateNextRunWithStartTime(schedule, now) {
    const [hours, minutes] = schedule.startTime.split(':').map(Number);

    // Create a date for today at the start time
    const nextRun = new Date(now);
    nextRun.setHours(hours, minutes, 0, 0);

    // If today's start time has passed, move to next interval
    if (nextRun <= now) {
      const interval = this.getIntervalMilliseconds(schedule);

      // Calculate how many intervals we need to add to reach next valid time
      const diff = now.getTime() - nextRun.getTime();
      const intervalsToSkip = Math.ceil(diff / interval);
      nextRun.setTime(nextRun.getTime() + (intervalsToSkip * interval));
    }

    return nextRun;
  }

  /**
   * Get interval in milliseconds from schedule
   */
  getIntervalMilliseconds(schedule) {
    let interval = 0;

    if (schedule.intervalDays) {
      interval += schedule.intervalDays * 24 * 60 * 60 * 1000;
    }
    if (schedule.intervalHours) {
      interval += schedule.intervalHours * 60 * 60 * 1000;
    }
    if (schedule.intervalMinutes) {
      interval += schedule.intervalMinutes * 60 * 1000;
    }

    return interval;
  }

  /**
   * Parse action data from workflow
   */
  parseActionData(action) {
    if (!action) return {};
    if (typeof action === 'string') {
      try {
        return JSON.parse(action);
      } catch (err) {
        return {};
      }
    }
    if (typeof action === 'object' && action !== null) {
      return action;
    }
    return {};
  }

  /**
   * Manually trigger a check (useful for testing)
   */
  async triggerCheck() {
    await this.checkAndExecuteWorkflows();
  }
}

// Create singleton instance
const workflowSchedulerService = new WorkflowSchedulerService();

export default workflowSchedulerService;
