import { startTimer } from './access';
import { debugLogger } from '../utils/debug';
import { t } from '../utils/translation';
import { authService } from './authService';
import { workflowService } from './workflowService';
import { hybridDataProvider } from './dataProviders/hybridProvider';
import { captureWorkflowSession } from './bulkDispatchSession';
import { isOffline } from './campaignResults';
import {
  captureOriginalDatabase,
  checkFlowPlanBeforeClaim,
  getInFlightKey,
  isClaimContextActive,
  isCurrentDatabase,
} from './scheduleClaim';

const DAY = 24 * 60 * 60 * 1000;
// The due time is checked every minute, so up to this delay a run still counts as on time.
const LATE_AFTER = 10 * 60 * 1000;

// Scheduled Flows currently executing in this panel, keyed by workspace DB + workflow ID,
// so a slow run or overlapping check never starts the same Flow a second time.
const inFlightWorkflowKeys = new Set();

let claimCounter = 0;
const createClaimId = () => {
  claimCounter += 1;
  return `claim_${Date.now()}_${claimCounter}_${Math.random().toString(36).slice(2, 8)}`;
};

/**
 * Workflow Scheduler Service - Handles periodic/scheduled workflow execution
 * Follows todoSchedulerService pattern with 60s interval, 5-min cache
 */
class WorkflowSchedulerService {
  constructor() {
    this.checkInterval = 60000; // Check every minute
    this.intervalId = null;
    this.isRunning = false;
    this.startCount = 0;

    // Cache for workflows
    this.workflowsCache = null;
    this.cacheExpiry = null;
    this.cacheSession = null;
    this.cacheDb = null;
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
    this.startCount += 1;
    const start = this.startCount;

    // Preload workflows cache - wait for it to complete before first check
    try {
      await this.refreshCache();
      debugLogger.log('[WorkflowScheduler] Initial cache loaded successfully');
    } catch (error) {
      debugLogger.warn('[WorkflowScheduler] Failed to preload cache:', error);
    }

    // Stopped meanwhile, and perhaps started again.
    if (!this.isRunning || start !== this.startCount) return;

    this.intervalId = startTimer('local', () => {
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
    this.clearCache();
    debugLogger.log('[WorkflowScheduler] Stopped scheduler');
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
   * Refresh workflows cache
   */
  async refreshCache() {
    const session = captureWorkflowSession();
    const originalDb = captureOriginalDatabase();
    try {
      debugLogger.log('[WorkflowScheduler] Refreshing workflows cache');

      // Get workflows from hybrid provider
      const workflows = await hybridDataProvider.actions.list();
      if (!session.current() || (originalDb && !isCurrentDatabase(originalDb))) {
        this.clearCache();
        return;
      }

      this.workflowsCache = workflows || [];
      this.cacheExpiry = Date.now() + this.cacheDuration;
      this.cacheSession = session;
      this.cacheDb = originalDb;

      debugLogger.log(`[WorkflowScheduler] Cached ${this.workflowsCache.length} workflows`);
    } catch (error) {
      debugLogger.error('[WorkflowScheduler] Error refreshing cache:', error);
    }
  }

  /**
   * Get workflows (with caching)
   */
  async getWorkflows() {
    if (this.isCacheValid()) {
      debugLogger.log('[WorkflowScheduler] Using cached workflows');
    } else {
      await this.refreshCache();
    }
    return this.workflowsCache || [];
  }

  /**
   * Check for due workflows and execute them
   */
  async checkAndExecuteWorkflows() {
    const session = captureWorkflowSession();
    const originalDb = captureOriginalDatabase();
    if (!originalDb || !originalDb.isOpen()) {
      this.clearCache();
      return;
    }
    try {
      const now = new Date();
      const workflows = await this.getWorkflows();
      if (!isClaimContextActive(session, originalDb)) {
        this.clearCache();
        return;
      }

      const dueWorkflows = workflows.filter(workflow => this.isActionDue(workflow, now));

      if (dueWorkflows.length === 0) {
        return;
      }

      debugLogger.log(`[WorkflowScheduler] Found ${dueWorkflows.length} workflows to execute`);

      let planUnknown = false;

      // Execute each due workflow, stopping if the session or workspace changes.
      for (const workflow of dueWorkflows) {
        if (planUnknown && !workflow.isDefault) {
          continue;
        }
        const outcome = await this.executeWorkflow(workflow, session);
        if (!outcome) {
          this.clearCache();
          break;
        }
        if (outcome === 'plan-unknown') {
          planUnknown = true;
        }
      }
    } catch (error) {
      debugLogger.error('[WorkflowScheduler] Error checking workflows:', error);
    }
  }

  /**
   * Clear workflows cache
   */
  clearCache() {
    this.workflowsCache = null;
    this.cacheExpiry = null;
    this.cacheSession = null;
    this.cacheDb = null;
  }

  /**
   * Check whether a stored action has an enabled schedule whose due time has passed.
   */
  isActionDue(action, now = new Date()) {
    if (!action) return false;
    const actionData = this.parseActionData(action.action);
    const schedule = actionData?.schedule;
    if (!schedule?.enabled || !schedule.nextRunAt) return false;
    const dueTime = new Date(schedule.nextRunAt).getTime();
    return Number.isFinite(dueTime) && dueTime <= now.getTime();
  }

  /**
   * Atomically claim a due scheduled workflow in the original workspace DB before any step runs.
   * Only the caller whose transaction advances nextRunAt may start the run.
   * The regular run right after a late one is skipped: its messages were just sent.
   */
  async claimWorkflowRun(originalDb, workflowId, now = new Date(), { refusedError = null } = {}) {
    if (!originalDb || !originalDb.isOpen()) {
      return { claimed: false, reason: 'db-unavailable' };
    }

    const claimId = createClaimId();
    let claimed = false;
    let skipped = false;
    let late = false;
    let claimedActionJson = null;
    let claimedVersion;

    try {
      await originalDb.transaction('rw', originalDb.actions, async () => {
        const current = await originalDb.actions.get(workflowId);
        if (!this.isActionDue(current, now)) return;

        const actionData = this.parseActionData(current.action);
        const schedule = actionData.schedule;

        const dueAt = new Date(schedule.nextRunAt);
        skipped = !refusedError && this.hasJustRunLate(schedule, now);
        late = this.hasRegularTimes(schedule) && now.getTime() - dueAt.getTime() > LATE_AFTER;
        schedule.nextRunAt = this.calculateNextRunAfter(schedule, now);
        if (skipped) {
          // Only one: the next regular run always starts.
          delete schedule.lateRunAt;
          schedule.skippedRunAt = dueAt;
        } else {
          delete schedule.skippedRunAt;
          schedule.lastRunAt = now;
          schedule.runCount = (schedule.runCount || 0) + 1;
          schedule.failureCount = (schedule.failureCount || 0) + 1;
          schedule.lastError = refusedError || t('flowNotFinished');
          if (refusedError) {
            delete schedule.lastClaimId;
          } else {
            schedule.lastClaimId = claimId;
          }
        }

        const serialized = JSON.stringify(actionData);
        await originalDb.actions.update(workflowId, {
          action: serialized,
        });

        const stored = await originalDb.actions.get(workflowId);
        claimed = !skipped;
        claimedActionJson = serialized;
        claimedVersion = stored?.version;
      });
    } catch (err) {
      debugLogger.error(`[WorkflowScheduler] Failed to claim workflow ${workflowId}:`, err);
      return { claimed: false, reason: 'db-error', error: err };
    }

    if (skipped) {
      return { claimed: false, reason: 'just-ran-late', actionJson: claimedActionJson, version: claimedVersion };
    }
    if (!claimed) {
      return { claimed: false, reason: 'not-due' };
    }

    return {
      claimed: true,
      claimId,
      late,
      actionJson: claimedActionJson,
      version: claimedVersion,
    };
  }

  /**
   * Push a scheduler-written action JSON through hybridDataProvider only when the stored record
   * still matches what the transaction wrote, so an editor save in between is not overwritten.
   */
  async syncActionIfUnchanged(originalDb, workflowId, expectedActionJson, expectedVersion, session = null) {
    if (!expectedActionJson || !originalDb || !originalDb.isOpen()) {
      return false;
    }
    try {
      const latest = await originalDb.actions.get(workflowId);
      if (!latest || latest.action !== expectedActionJson || latest.version !== expectedVersion) {
        return false;
      }
      if (!isClaimContextActive(session, originalDb)) {
        return false;
      }
      await hybridDataProvider.actions.update(workflowId, {
        action: expectedActionJson,
      });
      return true;
    } catch (err) {
      debugLogger.error(`[WorkflowScheduler] Failed to sync schedule for workflow ${workflowId}:`, err);
      return false;
    }
  }

  /**
   * Record the run outcome without moving nextRunAt a second time and without overwriting
   * schedule edits, disables, or deletions made during the run. `late` is whether the run replaces
   * the next regular one.
   * Returns whether the original session and workspace database are still active.
   */
  async finalizeWorkflowRun(originalDb, workflowId, claimId, success, error = null, session = null, late = false) {
    if (!originalDb || !originalDb.isOpen()) {
      return false;
    }
    const stillCurrentContext = isClaimContextActive(session, originalDb);
    let updatedActionJson = null;
    let updatedVersion;

    try {
      await originalDb.transaction('rw', originalDb.actions, async () => {
        const current = await originalDb.actions.get(workflowId);
        if (!current) return;

        const actionData = this.parseActionData(current.action);
        const schedule = actionData?.schedule;
        if (!schedule || schedule.lastClaimId !== claimId) return;

        if (success && stillCurrentContext) {
          schedule.failureCount = 0;
          schedule.lastError = null;
        } else {
          schedule.lastError = error || t('flowNotFinished');
        }
        if (late && stillCurrentContext) schedule.lateRunAt = schedule.lastRunAt;
        delete schedule.lastClaimId;

        updatedActionJson = JSON.stringify(actionData);
        await originalDb.actions.update(workflowId, {
          action: updatedActionJson,
        });
        const stored = await originalDb.actions.get(workflowId);
        updatedVersion = stored?.version;
      });
    } catch (err) {
      debugLogger.error(`[WorkflowScheduler] Failed to finalize schedule for workflow ${workflowId}:`, err);
      return isClaimContextActive(session, originalDb);
    }

    if (!isClaimContextActive(session, originalDb)) {
      return false;
    }

    if (updatedActionJson) {
      await this.syncActionIfUnchanged(originalDb, workflowId, updatedActionJson, updatedVersion, session);
      return isClaimContextActive(session, originalDb);
    }

    return true;
  }

  /**
   * Execute a single workflow
   */
  async executeWorkflow(workflow, existingSession = null) {
    const session = existingSession || captureWorkflowSession();
    if (!session.current()) {
      return false;
    }
    if (!workflow?.id) {
      return true;
    }
    const originalDb = captureOriginalDatabase();
    if (!originalDb || !originalDb.isOpen()) {
      debugLogger.warn(`[WorkflowScheduler] Cannot claim workflow "${workflow.name || workflow.id}": local database unavailable`);
      return false;
    }

    const inFlightKey = getInFlightKey(originalDb, workflow.id);
    if (inFlightWorkflowKeys.has(inFlightKey)) {
      debugLogger.log(`[WorkflowScheduler] Workflow "${workflow.name || workflow.id}" is already running; skipping overlapping check`);
      return true;
    }
    inFlightWorkflowKeys.add(inFlightKey);

    try {
      let current;
      try {
        current = await originalDb.actions.get(workflow.id);
      } catch (err) {
        debugLogger.error(`[WorkflowScheduler] Failed to read workflow ${workflow.id} before claim:`, err);
        return isClaimContextActive(session, originalDb);
      }

      if (!isClaimContextActive(session, originalDb)) {
        this.clearCache();
        return false;
      }

      if (!this.isActionDue(current, new Date())) {
        this.cacheExpiry = null;
        return true;
      }

      // Decide Flow plan access before claiming so an unknown plan never consumes the due time.
      let refusedError = null;
      if (!current.isDefault) {
        const planCheck = await checkFlowPlanBeforeClaim(session, originalDb, t('flowNotFinished'));
        if (planCheck.status === 'context-changed') {
          this.clearCache();
          return false;
        }
        if (planCheck.status === 'plan-unknown') {
          debugLogger.log(`[WorkflowScheduler] Plan could not be checked for workflow "${workflow.name}"; keeping due time for next check`);
          return 'plan-unknown';
        }
        refusedError = planCheck.refusedError;
      }

      // It waits for the answer, and is still due then.
      if (authService.isWaitingForNumber()) {
        return true;
      }

      // It waits for the connection, or the user would have to continue a paused campaign.
      if (!refusedError && isOffline()) {
        return true;
      }

      // It waits until all contacts are known. The page of the flows says so.
      if (!refusedError && await workflowService.needsChats(current)) {
        return true;
      }
      if (!isClaimContextActive(session, originalDb)) {
        this.clearCache();
        return false;
      }

      const claim = await this.claimWorkflowRun(originalDb, workflow.id, new Date(), { refusedError });
      this.cacheExpiry = null;

      if (!claim.claimed) {
        await this.syncActionIfUnchanged(originalDb, workflow.id, claim.actionJson, claim.version, session);
        if (!isClaimContextActive(session, originalDb)) {
          this.clearCache();
          return false;
        }
        return true;
      }

      if (!isClaimContextActive(session, originalDb)) {
        if (!refusedError) {
          await this.finalizeWorkflowRun(originalDb, workflow.id, claim.claimId, false, t('flowNotFinished'), session);
        }
        this.clearCache();
        return false;
      }

      if (refusedError) {
        await this.syncActionIfUnchanged(originalDb, workflow.id, claim.actionJson, claim.version, session);
        if (!isClaimContextActive(session, originalDb)) {
          this.clearCache();
          return false;
        }
        return true;
      }

      let executionSuccess = false;
      let late = false;
      let errorMessage = '';

      try {
        debugLogger.log(`[WorkflowScheduler] Executing workflow: ${workflow.name}`);

        // Execute workflow with scheduled context
        const context = {
          chatId: 'scheduled',
          scheduledExecution: true,
          automatic: true,
          timestamp: Date.now(),
          workflowName: workflow.name,
          workflowId: workflow.id,
          run: { hasSent: false },
        };

        // executeWorkflow reports failures (including access refusals or post-claim plan-unknown)
        // as a non-zero code rather than throwing, so only code 0 counts as a successful run.
        const result = await workflowService.executeWorkflow(workflow.id, context);
        // A late run that certainly did nothing does not replace the next regular one.
        late = claim.late && context.run.hasSent;
        // Without a matching contact there is nothing to do, for example without a birthday today. That is no error.
        if (result?.code !== 0 && !result?.data?.noRecipients) {
          throw new Error(result?.message || t('flowNotFinished'));
        }
        executionSuccess = true;

        debugLogger.log(`[WorkflowScheduler] Successfully executed workflow: ${workflow.name}`);

      } catch (error) {
        errorMessage = error?.message || error?.toString() || 'Unknown error';
        debugLogger.error(`[WorkflowScheduler] Execution failed for workflow "${workflow.name}":`, error);
        executionSuccess = false;
      }

      const stillActive = await this.finalizeWorkflowRun(originalDb, workflow.id, claim.claimId, executionSuccess, errorMessage, session, late);

      // Invalidate cache so next check sees the finalized state
      this.cacheExpiry = null;
      if (!stillActive) {
        this.clearCache();
        return false;
      }
      return true;
    } finally {
      inFlightWorkflowKeys.delete(inFlightKey);
    }
  }

  /**
   * Calculate next run time from a reference instant, ensuring the result is strictly after now
   * whenever a positive interval is configured.
   */
  calculateNextRunFrom(schedule, now = new Date()) {
    if (!schedule?.enabled) return null;

    const interval = this.getIntervalMilliseconds(schedule);
    if (!interval || interval <= 0) return null;

    let nextRun;
    if (schedule.startTime) {
      nextRun = this.calculateNextRunWithStartTime(schedule, now);
    } else {
      nextRun = new Date(now.getTime() + interval);
    }

    if (nextRun && nextRun.getTime() <= now.getTime()) {
      nextRun = this.addIntervals(nextRun, schedule, 1);
    }

    return nextRun;
  }

  /** Whether it runs at the start time only, every one or more days. Shorter intervals start again at the start time every day. */
  hasRegularTimes(schedule) {
    return Boolean(schedule?.enabled && schedule.startTime) && this.getIntervalMilliseconds(schedule) >= DAY;
  }

  /**
   * The regular time after the run that is due. It can be days late, so the days are counted from
   * the time it was due and not from today.
   */
  calculateNextRunAfter(schedule, now = new Date()) {
    if (!this.hasRegularTimes(schedule)) return this.calculateNextRunFrom(schedule, now);

    const dueAt = new Date(schedule.nextRunAt);
    let count = Math.max(1, Math.floor((now.getTime() - dueAt.getTime()) / this.getIntervalMilliseconds(schedule)));
    while (this.addIntervals(dueAt, schedule, count) <= now) count += 1;
    return this.addIntervals(dueAt, schedule, count);
  }

  /** Whole days keep the start time, also when the clocks change. */
  addIntervals(from, schedule, count) {
    const interval = this.getIntervalMilliseconds(schedule);
    const next = new Date(from);
    if (schedule.startTime && interval % DAY === 0) {
      const [hours, minutes] = schedule.startTime.split(':').map(Number);
      next.setDate(next.getDate() + count * (interval / DAY));
      next.setHours(hours, minutes, 0, 0);
    } else {
      next.setTime(next.getTime() + count * interval);
    }
    return next;
  }

  /**
   * Whether the last run was late and so close that the run that is due now would send the same
   * again: less than half an interval ago and on the same day.
   */
  hasJustRunLate(schedule, now) {
    if (!schedule?.lateRunAt || !this.hasRegularTimes(schedule)) return false;
    const ranAt = new Date(schedule.lateRunAt);
    return now.getTime() - ranAt.getTime() < this.getIntervalMilliseconds(schedule) / 2
      && ranAt.toDateString() === now.toDateString();
  }

  /**
   * Calculate next run time based on schedule
   */
  calculateNextRun(schedule) {
    return this.calculateNextRunFrom(schedule, new Date());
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
      return this.addIntervals(nextRun, schedule, intervalsToSkip);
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
