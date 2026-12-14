package services

import (
	"context"
	"errors"
	"fmt"
	"math/rand"
	"strings"
	"time"

	"github.com/wa-plus/wa-plus-extension/server/internal/logger"
	"github.com/wa-plus/wa-plus-extension/server/internal/models"
	"github.com/wa-plus/wa-plus-extension/server/internal/repositories"
)

const (
	whatsAppTextMessageType = "text"
	whatsAppWorkerBatchSize = 20
	whatsAppWorkerInterval  = 5 * time.Second

	// whatsAppDefaultMaxAttempts 是消息任务在放弃前的默认处理轮次。
	whatsAppDefaultMaxAttempts = 5
	// whatsAppOfflineRetryInterval 是 retry_until_online 任务因发送账号不在线失败时的重试间隔：
	// 只要还有备用账号就每 5 秒重试，直到某个账号在线并发送成功。
	whatsAppOfflineRetryInterval = 5 * time.Second
)

type WhatsAppMessageTaskService interface {
	// EnqueueTextMessage 入队一条文本消息任务。alternateUserIDs 是备用发送账号 id 列表
	// （英文逗号分隔），发送失败时会按顺序逐个账号重试。
	EnqueueTextMessage(ctx context.Context, userID, alternateUserIDs, chatID, message, quotedMessageID, businessType string, businessID uint) (*models.WhatsAppMessageTask, error)
	Start(ctx context.Context)
	// HandleUserOnline 在用户（配置账号）上线时被调用，立即重试因账号不在线而发送失败的任务。
	HandleUserOnline(ctx context.Context, userID string)
	// RetryFailedTasksWithSender 使用 senderUserID 账号重试所有 failed 状态的消息任务，返回重置的任务数量。
	RetryFailedTasksWithSender(ctx context.Context, senderUserID string) (int64, error)
}

type whatsAppMessageTaskService struct {
	repo     repositories.WhatsAppMessageTaskRepository
	wsSender WhatsAppMessageSender
}

// WhatsAppMessageSender 定义通过在线扩展发送 WhatsApp 消息的接口（由 WebSocket Handler 实现）。
type WhatsAppMessageSender interface {
	SendRequestToUserAndWait(userID string, action string, params map[string]interface{}) (interface{}, error)
	IsUserOnline(userID string) bool
}

func NewWhatsAppMessageTaskService(repo repositories.WhatsAppMessageTaskRepository, wsSender WhatsAppMessageSender) WhatsAppMessageTaskService {
	return &whatsAppMessageTaskService{repo: repo, wsSender: wsSender}
}

func (s *whatsAppMessageTaskService) EnqueueTextMessage(ctx context.Context, userID, alternateUserIDs, chatID, message, quotedMessageID, businessType string, businessID uint) (*models.WhatsAppMessageTask, error) {
	userID = strings.TrimSpace(userID)
	chatID = strings.TrimSpace(chatID)
	message = strings.TrimSpace(message)
	quotedMessageID = strings.TrimSpace(quotedMessageID)
	alternateUserIDs = joinCommaSeparatedValues(splitCommaSeparatedValues(alternateUserIDs))
	if userID == "" {
		return nil, errors.New("userID is required")
	}
	if chatID == "" {
		return nil, errors.New("chatID is required")
	}
	if message == "" {
		return nil, errors.New("message is required")
	}

	task := &models.WhatsAppMessageTask{
		UserID:          userID,
		AlternateUserID: alternateUserIDs,
		ChatID:          chatID,
		Message:         message,
		MessageType:     whatsAppTextMessageType,
		QuotedMessageID: quotedMessageID,
		BusinessType:    strings.TrimSpace(businessType),
		BusinessID:      businessID,
		Status:          models.WhatsAppMessageTaskStatusPending,
		MaxAttempts:     whatsAppDefaultMaxAttempts,
		NextRetryAt:     time.Now(),
	}
	if err := s.repo.Create(ctx, task); err != nil {
		return nil, fmt.Errorf("failed to create WhatsApp message task: %w", err)
	}
	logger.WithContext(ctx).Info("WhatsApp message task enqueued", map[string]interface{}{
		"taskId":           task.ID,
		"userId":           task.UserID,
		"alternateUserIds": task.AlternateUserID,
		"chatId":           task.ChatID,
		"quotedMessageId":  task.QuotedMessageID,
		"businessType":     task.BusinessType,
		"businessId":       task.BusinessID,
		"maxAttempts":      task.MaxAttempts,
		"messageLength":    len(task.Message),
	})
	return task, nil
}

// RetryFailedTasksWithSender 把所有 failed 状态的消息任务重置为待重试，并改用 senderUserID 账号发送，
// 由队列 worker 在下一轮轮询时重新发送。
func (s *whatsAppMessageTaskService) RetryFailedTasksWithSender(ctx context.Context, senderUserID string) (int64, error) {
	senderUserID = strings.TrimSpace(senderUserID)
	if senderUserID == "" {
		return 0, errors.New("senderUserID is required")
	}
	if s == nil || s.repo == nil {
		return 0, errors.New("whatsapp message task repository is not available")
	}

	count, err := s.repo.ResetFailedTasksForRetry(ctx, senderUserID, time.Now())
	if err != nil {
		return 0, fmt.Errorf("failed to reset failed WhatsApp message tasks: %w", err)
	}

	logger.WithContext(ctx).Info("failed WhatsApp message tasks reset for retry", map[string]interface{}{
		"userId": senderUserID,
		"count":  count,
	})
	return count, nil
}

func (s *whatsAppMessageTaskService) Start(ctx context.Context) {
	if s == nil || s.repo == nil || s.wsSender == nil {
		logger.WithContext(ctx).Warn("WhatsApp message task worker not started because dependency is missing", nil)
		return
	}

	go func() {
		ticker := time.NewTicker(whatsAppWorkerInterval)
		defer ticker.Stop()

		s.processDueTasks(ctx)
		for {
			select {
			case <-ctx.Done():
				logger.WithContext(context.Background()).Info("WhatsApp message task worker stopped", nil)
				return
			case <-ticker.C:
				s.processDueTasks(ctx)
			}
		}
	}()
}

func (s *whatsAppMessageTaskService) processDueTasks(ctx context.Context) {
	tasks, err := s.repo.FindDueTasks(ctx, whatsAppWorkerBatchSize, time.Now())
	if err != nil {
		logger.WithContext(ctx).Error("failed to find due WhatsApp message tasks", map[string]interface{}{"error": err.Error()})
		return
	}

	for i := range tasks {
		s.processTask(ctx, &tasks[i])
	}
}

// processTask 处理一条消息任务：先使用主账号（user_id）发送，失败后按备用手机号列表
// 逐个解析成账号并依次尝试；任一账号发送成功即结束，全部失败才标记为待重试。
func (s *whatsAppMessageTaskService) processTask(ctx context.Context, task *models.WhatsAppMessageTask) {
	locked, err := s.repo.MarkProcessing(ctx, task.ID)
	if err != nil {
		logger.WithContext(ctx).Error("failed to mark WhatsApp message task processing", map[string]interface{}{"taskId": task.ID, "error": err.Error()})
		return
	}
	if !locked {
		return
	}

	targets := s.sendTargets(task)
	if len(targets) == 0 {
		s.markTaskRetry(ctx, task, task.Attempts+1, "no sendable whatsapp account for task", true)
		return
	}

	var lastError string
	offline := false
	nonOffline := false
	for i, target := range targets {
		sent, waitingOnline, errMessage := s.sendOnce(ctx, task, target.userID, target.isAlternate)
		if sent {
			return
		}
		lastError = errMessage
		if waitingOnline {
			offline = true
		} else {
			nonOffline = true
		}
		logger.WithContext(ctx).Warn("WhatsApp message task attempt failed, trying next account", map[string]interface{}{
			"taskId":        task.ID,
			"targetIndex":   i,
			"userId":        target.userID,
			"isAlternate":   target.isAlternate,
			"waitingOnline": waitingOnline,
			"error":         errMessage,
		})
	}

	// 仅当所有尝试都因账号不在线而失败时才标记为等待上线；只要有一次是非离线错误
	// （如聊天不存在），等待上线也无法解决，应回到正常的退避重试。
	s.markTaskRetry(ctx, task, task.Attempts+1, lastError, offline && !nonOffline)
}

// whatsAppSendTarget 表示一次发送尝试使用的账号；isAlternate 标记是否为备用账号。
type whatsAppSendTarget struct {
	userID      string
	isAlternate bool
}

// sendTargets 返回该任务按顺序尝试的发送账号：主账号在前，随后是备用账号列表中的账号。
// 备用账号 id 在创建任务时已由配置手机号解析并写入 alternate_user_id。
func (s *whatsAppMessageTaskService) sendTargets(task *models.WhatsAppMessageTask) []whatsAppSendTarget {
	targets := make([]whatsAppSendTarget, 0, 1)
	seenUserIDs := make(map[string]struct{})
	if strings.TrimSpace(task.UserID) != "" {
		targets = append(targets, whatsAppSendTarget{userID: task.UserID})
		seenUserIDs[task.UserID] = struct{}{}
	}

	for _, userID := range splitCommaSeparatedValues(task.AlternateUserID) {
		if _, exists := seenUserIDs[userID]; exists {
			continue
		}
		seenUserIDs[userID] = struct{}{}
		targets = append(targets, whatsAppSendTarget{userID: userID, isAlternate: true})
	}
	return targets
}

// sendOnce 使用指定账号向任务目标聊天发送文本消息。由备用账号发送成功时把该账号
// user_id 记录到 sent_user_id；主账号发送成功时不记录。
// 返回是否发送成功；失败时同时返回是否因账号离线导致及失败原因。
func (s *whatsAppMessageTaskService) sendOnce(ctx context.Context, task *models.WhatsAppMessageTask, userID string, isAlternate bool) (sent bool, waitingOnline bool, errMessage string) {
	if userID == "" {
		userID = task.UserID
	}
	if !s.wsSender.IsUserOnline(userID) {
		return false, true, "WhatsApp extension is not connected"
	}

	params := map[string]interface{}{
		"namespace": "chat",
		"function":  "sendTextMessage",
		"params": map[string]interface{}{
			"chatId": task.ChatID,
			"text":   task.Message,
		},
	}
	if task.QuotedMessageID != "" {
		params["params"].(map[string]interface{})["options"] = map[string]interface{}{
			"quotedMsg": task.QuotedMessageID,
		}
	}

	logger.WithContext(ctx).Info("sending WhatsApp message task", map[string]interface{}{
		"taskId":          task.ID,
		"userId":          userID,
		"isAlternate":     isAlternate,
		"chatId":          task.ChatID,
		"quotedMessageId": task.QuotedMessageID,
		"businessType":    task.BusinessType,
		"businessId":      task.BusinessID,
		"message":         task.Message,
		"params":          params,
	})

	response, err := s.wsSender.SendRequestToUserAndWait(userID, "POST:/whatsapp/cmd", params)
	if err != nil {
		return false, isOfflineRelatedError(err), err.Error()
	}
	logger.WithContext(ctx).Info("WhatsApp message task send response", map[string]interface{}{
		"taskId":          task.ID,
		"userId":          userID,
		"isAlternate":     isAlternate,
		"chatId":          task.ChatID,
		"quotedMessageId": task.QuotedMessageID,
		"response":        response,
	})

	// 由备用账号发送成功时把该账号 id 记录到 sent_user_id；主账号发送成功时不记录。
	sentUserID := ""
	if isAlternate {
		sentUserID = userID
	}

	sentAt := time.Now()
	if err = s.repo.MarkSent(ctx, task.ID, "", sentUserID, sentAt); err != nil {
		logger.WithContext(ctx).Error("failed to mark WhatsApp message task sent", map[string]interface{}{"taskId": task.ID, "error": err.Error()})
		return false, false, "failed to mark task sent: " + err.Error()
	}
	logger.WithContext(ctx).Info("WhatsApp message task sent", map[string]interface{}{
		"taskId":       task.ID,
		"userId":       userID,
		"isAlternate":  isAlternate,
		"sentUserId":   sentUserID,
		"chatId":       task.ChatID,
		"businessType": task.BusinessType,
		"businessId":   task.BusinessID,
	})
	return true, false, ""
}

// markTaskRetry 记录一次失败并安排下次重试。attempts 为已处理的轮次。
func (s *whatsAppMessageTaskService) markTaskRetry(ctx context.Context, task *models.WhatsAppMessageTask, attempts int, errMessage string, waitingOnline bool) {
	nextRetryAt := time.Now().Add(whatsAppRetryDelay(attempts))
	if isRetryUntilOnlineTask(task) && waitingOnline {
		// retry_until_online 消息因账号不在线失败时，每 5 秒持续重试直到某个账号在线，
		// 不进入正常的指数退避或 24 小时上限。
		nextRetryAt = time.Now().Add(whatsAppOfflineRetryInterval)
	} else if attempts >= task.MaxAttempts {
		nextRetryAt = time.Now().Add(24 * time.Hour)
	}
	failedAt := time.Now()
	truncatedErr := truncateWhatsAppTaskError(errMessage)

	// 每次失败都记录一条带失败时间与原因的历史记录，便于追溯。
	if err := s.repo.RecordFailure(ctx, task.ID, attempts, truncatedErr, failedAt); err != nil {
		logger.WithContext(ctx).Error("failed to record WhatsApp message task failure", map[string]interface{}{"taskId": task.ID, "error": err.Error()})
	}

	if err := s.repo.MarkFailed(ctx, task.ID, attempts, nextRetryAt, truncatedErr); err != nil {
		logger.WithContext(ctx).Error("failed to mark WhatsApp message task failed", map[string]interface{}{"taskId": task.ID, "error": err.Error()})
		return
	}

	// 因账号不在线导致失败的任务标记为等待上线，账号上线后会被立即重试。
	if waitingOnline {
		if err := s.repo.MarkWaitingOnline(ctx, task.ID, true); err != nil {
			logger.WithContext(ctx).Error("failed to mark WhatsApp message task waiting for online", map[string]interface{}{"taskId": task.ID, "error": err.Error()})
		}
	}

	logger.WithContext(ctx).Warn("WhatsApp message task send failed, will retry", map[string]interface{}{
		"taskId":           task.ID,
		"userId":           task.UserID,
		"alternateUserIds": task.AlternateUserID,
		"chatId":           task.ChatID,
		"attempts":         attempts,
		"maxAttempts":      task.MaxAttempts,
		"nextRetryAt":      nextRetryAt,
		"failedAt":         failedAt,
		"waitingOnline":    waitingOnline,
		"businessType":     task.BusinessType,
		"businessId":       task.BusinessID,
		"error":            truncatedErr,
	})
}

// HandleUserOnline 在用户（配置账号）上线时被调用，立即重试因账号不在线而发送失败的任务。
// 任务的主账号或备用账号（alternate_user_id 列表）命中该账号时都会被立即重试。
func (s *whatsAppMessageTaskService) HandleUserOnline(ctx context.Context, userID string) {
	if s == nil || s.repo == nil || s.wsSender == nil {
		logger.WithContext(ctx).Warn("WhatsApp message task service is not ready, skip user online handling", nil)
		return
	}

	tasks, err := s.repo.FindWaitingOnlineTasksByUser(ctx, userID, whatsAppWorkerBatchSize)
	if err != nil {
		logger.WithContext(ctx).Error("failed to find offline-waiting WhatsApp message tasks", map[string]interface{}{"userId": userID, "error": err.Error()})
		return
	}
	if len(tasks) == 0 {
		return
	}

	logger.WithContext(ctx).Info("WhatsApp user came online, immediately retrying offline-waiting tasks", map[string]interface{}{
		"userId": userID,
		"count":  len(tasks),
	})

	for i := range tasks {
		// 先清除等待标记，processTask 若再次因不在线失败会重新标记。
		if err := s.repo.MarkWaitingOnline(ctx, tasks[i].ID, false); err != nil {
			logger.WithContext(ctx).Error("failed to clear WhatsApp message task waiting for online", map[string]interface{}{"taskId": tasks[i].ID, "error": err.Error()})
		}
		s.processTask(ctx, &tasks[i])
	}
}

// isRetryUntilOnlineTask 判断任务是否需要在账号离线时持续重试直到发送成功。
func isRetryUntilOnlineTask(task *models.WhatsAppMessageTask) bool {
	return task.BusinessType == models.WhatsAppMessageTaskBusinessTypeRetryUntilOnline
}

// splitCommaSeparatedValues 把英文逗号分隔的配置值拆成去重后的列表（手机号、账号 id 等）。
func splitCommaSeparatedValues(value string) []string {
	value = strings.TrimSpace(value)
	if value == "" {
		return nil
	}
	parts := strings.Split(value, ",")
	seen := make(map[string]struct{}, len(parts))
	values := make([]string, 0, len(parts))
	for _, part := range parts {
		item := strings.TrimSpace(part)
		if item == "" {
			continue
		}
		if _, exists := seen[item]; exists {
			continue
		}
		seen[item] = struct{}{}
		values = append(values, item)
	}
	return values
}

// joinCommaSeparatedValues 把列表拼成英文逗号分隔的字符串。
func joinCommaSeparatedValues(values []string) string {
	return strings.Join(values, ",")
}
func isOfflineRelatedError(err error) bool {
	if err == nil {
		return false
	}
	msg := strings.ToLower(err.Error())
	return strings.Contains(msg, "not connected") || strings.Contains(msg, "timeout")
}

func whatsAppRetryDelay(attempts int) time.Duration {
	delays := []time.Duration{30 * time.Second, 2 * time.Minute, 10 * time.Minute, 30 * time.Minute, 2 * time.Hour}
	if attempts <= 0 {
		attempts = 1
	}
	idx := attempts - 1
	if idx >= len(delays) {
		idx = len(delays) - 1
	}
	return delays[idx] + time.Duration(rand.Intn(30))*time.Second
}

func truncateWhatsAppTaskError(value string) string {
	value = strings.TrimSpace(value)
	if len(value) <= 2000 {
		return value
	}
	return value[:2000]
}
