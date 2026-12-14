package repositories

import (
	"context"
	"time"

	"gorm.io/gorm"

	"github.com/wa-plus/wa-plus-extension/server/internal/models"
)

type WhatsAppMessageTaskRepository interface {
	Create(ctx context.Context, task *models.WhatsAppMessageTask) error
	FindDueTasks(ctx context.Context, limit int, now time.Time) ([]models.WhatsAppMessageTask, error)
	// FindWaitingOnlineTasksByUser 查找因账号不在线而失败、需要立即重试的任务：
	// 匹配主发送账号 userID，或备用账号 id 列表中包含 userID 的任务。
	FindWaitingOnlineTasksByUser(ctx context.Context, userID string, limit int) ([]models.WhatsAppMessageTask, error)
	MarkProcessing(ctx context.Context, taskID uint) (bool, error)
	// MarkSent 标记任务发送成功，并把实际发送成功的备用账号 user_id 记入 sent_user_id
	// （sentUserID 为空表示由主账号发送）。
	MarkSent(ctx context.Context, taskID uint, requestID string, sentUserID string, sentAt time.Time) error
	MarkFailed(ctx context.Context, taskID uint, attempts int, nextRetryAt time.Time, lastError string) error
	MarkWaitingOnline(ctx context.Context, taskID uint, waiting bool) error
	// RecordFailure 持久化一次发送失败的记录（失败时间与原因）。
	RecordFailure(ctx context.Context, taskID uint, attempt int, errMessage string, failedAt time.Time) error
	// ResetFailedTasksForRetry 把所有 failed 状态的任务重置为待重试状态，并改用 userID 账号发送。
	ResetFailedTasksForRetry(ctx context.Context, userID string, now time.Time) (int64, error)
}

type whatsAppMessageTaskRepository struct {
	db *gorm.DB
}

func NewWhatsAppMessageTaskRepository(db *gorm.DB) WhatsAppMessageTaskRepository {
	return &whatsAppMessageTaskRepository{db: db}
}

func (r *whatsAppMessageTaskRepository) Create(ctx context.Context, task *models.WhatsAppMessageTask) error {
	return r.db.WithContext(ctx).Create(task).Error
}

func (r *whatsAppMessageTaskRepository) FindDueTasks(ctx context.Context, limit int, now time.Time) ([]models.WhatsAppMessageTask, error) {
	var tasks []models.WhatsAppMessageTask
	// retry_until_online 任务在等待账号上线期间需要每 5 秒持续重试直到成功，
	// 即使 attempts 已达 max_attempts 也允许继续被捞取；其它任务按正常退避重试。
	err := r.db.WithContext(ctx).
		Where("status IN ? AND next_retry_at <= ? AND (attempts < max_attempts OR (business_type = ? AND waiting_online = ?))",
			[]string{models.WhatsAppMessageTaskStatusPending, models.WhatsAppMessageTaskStatusFailed}, now,
			models.WhatsAppMessageTaskBusinessTypeRetryUntilOnline, true).
		Order("next_retry_at ASC, id ASC").
		Limit(limit).
		Find(&tasks).Error
	return tasks, err
}

// FindWaitingOnlineTasksByUser 查找因账号不在线而失败、需要立即重试的任务：
// 匹配主发送账号 userID，或备用账号 id 列表（英文逗号分隔）中包含 userID 的任务。
func (r *whatsAppMessageTaskRepository) FindWaitingOnlineTasksByUser(ctx context.Context, userID string, limit int) ([]models.WhatsAppMessageTask, error) {
	var tasks []models.WhatsAppMessageTask
	err := r.db.WithContext(ctx).
		Where("status = ? AND waiting_online = ? AND attempts < max_attempts AND (user_id = ? OR FIND_IN_SET(?, alternate_user_id))",
			models.WhatsAppMessageTaskStatusFailed, true, userID, userID).
		Order("next_retry_at ASC, id ASC").
		Limit(limit).
		Find(&tasks).Error
	return tasks, err
}

func (r *whatsAppMessageTaskRepository) MarkWaitingOnline(ctx context.Context, taskID uint, waiting bool) error {
	return r.db.WithContext(ctx).
		Model(&models.WhatsAppMessageTask{}).
		Where("id = ?", taskID).
		Updates(map[string]interface{}{
			"waiting_online": waiting,
		}).Error
}

func (r *whatsAppMessageTaskRepository) RecordFailure(ctx context.Context, taskID uint, attempt int, errMessage string, failedAt time.Time) error {
	return r.db.WithContext(ctx).Create(&models.WhatsAppMessageTaskFailure{
		TaskID:   taskID,
		Attempt:  attempt,
		Error:    errMessage,
		FailedAt: failedAt,
	}).Error
}

func (r *whatsAppMessageTaskRepository) MarkProcessing(ctx context.Context, taskID uint) (bool, error) {
	result := r.db.WithContext(ctx).
		Model(&models.WhatsAppMessageTask{}).
		Where("id = ? AND status IN ?", taskID, []string{models.WhatsAppMessageTaskStatusPending, models.WhatsAppMessageTaskStatusFailed}).
		Updates(map[string]interface{}{
			"status": models.WhatsAppMessageTaskStatusProcessing,
		})
	return result.RowsAffected > 0, result.Error
}

func (r *whatsAppMessageTaskRepository) MarkSent(ctx context.Context, taskID uint, requestID string, sentUserID string, sentAt time.Time) error {
	return r.db.WithContext(ctx).
		Model(&models.WhatsAppMessageTask{}).
		Where("id = ?", taskID).
		Updates(map[string]interface{}{
			"status":       models.WhatsAppMessageTaskStatusSent,
			"request_id":   requestID,
			"sent_user_id": sentUserID,
			"last_error":   "",
			"sent_at":      &sentAt,
		}).Error
}

// ResetFailedTasksForRetry 把所有 failed 状态的任务重新置为 pending：
// 改用 userID 账号发送、清空备用手机号与离线等待标记、重置尝试次数并立即到期，
// 由消息队列 worker 重新发送。返回被重置的任务数量。
func (r *whatsAppMessageTaskRepository) ResetFailedTasksForRetry(ctx context.Context, userID string, now time.Time) (int64, error) {
	result := r.db.WithContext(ctx).
		Model(&models.WhatsAppMessageTask{}).
		Where("status = ?", models.WhatsAppMessageTaskStatusFailed).
		Updates(map[string]interface{}{
			"user_id":       userID,
			"status":        models.WhatsAppMessageTaskStatusPending,
			"next_retry_at": now,
			"sent_user_id":  "",
		})
	return result.RowsAffected, result.Error
}

func (r *whatsAppMessageTaskRepository) MarkFailed(ctx context.Context, taskID uint, attempts int, nextRetryAt time.Time, lastError string) error {
	return r.db.WithContext(ctx).
		Model(&models.WhatsAppMessageTask{}).
		Where("id = ?", taskID).
		Updates(map[string]interface{}{
			"status":        models.WhatsAppMessageTaskStatusFailed,
			"attempts":      attempts,
			"next_retry_at": nextRetryAt,
			"last_error":    lastError,
		}).Error
}
