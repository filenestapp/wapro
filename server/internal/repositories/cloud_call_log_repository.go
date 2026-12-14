package repositories

import (
	"context"
	"time"

	"gorm.io/gorm"

	"github.com/wa-plus/wa-plus-extension/server/internal/models"
)

type CloudCallLogRepository interface {
	// Sync methods
	ListSince(ctx context.Context, tenantID uint, since time.Time) ([]models.CloudCallLog, error)

	// Tenant-scoped CRUD methods
	ListByTenantID(ctx context.Context, tenantID uint) ([]models.CloudCallLog, error)
	FindByCallID(ctx context.Context, tenantID uint, callID string) (*models.CloudCallLog, error)
	Create(ctx context.Context, log *models.CloudCallLog) error
	Update(ctx context.Context, log *models.CloudCallLog) error

	// User-scoped methods
	ListByUserIDAndSince(ctx context.Context, userID uint, since time.Time) ([]models.CloudCallLog, error)
	ListByUserID(ctx context.Context, userID uint, limit, offset int) ([]models.CloudCallLog, int64, error)
	ListByUserIDAndTimestampRange(ctx context.Context, userID uint, startTimestamp, endTimestamp int64) ([]models.CloudCallLog, error)
	ListByUserIDWithFilters(ctx context.Context, userID uint, limit, offset int, search, callType, outcome string) ([]models.CloudCallLog, error)
	FindByUserIDAndCallID(ctx context.Context, userID uint, callID string) (*models.CloudCallLog, error)
}

type cloudCallLogRepository struct {
	db *gorm.DB
}

func NewCloudCallLogRepository(db *gorm.DB) CloudCallLogRepository {
	return &cloudCallLogRepository{db: db}
}

func (r *cloudCallLogRepository) ListSince(ctx context.Context, tenantID uint, since time.Time) ([]models.CloudCallLog, error) {
	var records []models.CloudCallLog
	err := r.db.WithContext(ctx).
		Where("tenant_id = ? AND data_updated_at > ?", tenantID, since).
		Order("data_updated_at ASC").
		Find(&records).Error
	return records, err
}

func (r *cloudCallLogRepository) ListByTenantID(ctx context.Context, tenantID uint) ([]models.CloudCallLog, error) {
	var records []models.CloudCallLog
	err := r.db.WithContext(ctx).
		Where("tenant_id = ? AND is_deleted = ?", tenantID, false).
		Order("data_updated_at DESC").
		Find(&records).Error
	return records, err
}

func (r *cloudCallLogRepository) FindByCallID(ctx context.Context, tenantID uint, callID string) (*models.CloudCallLog, error) {
	var record models.CloudCallLog
	err := r.db.WithContext(ctx).
		Where("tenant_id = ? AND call_id = ?", tenantID, callID).
		First(&record).Error
	if err != nil {
		return nil, err
	}
	return &record, nil
}

func (r *cloudCallLogRepository) Create(ctx context.Context, log *models.CloudCallLog) error {
	return r.db.WithContext(ctx).Create(log).Error
}

func (r *cloudCallLogRepository) Update(ctx context.Context, log *models.CloudCallLog) error {
	return r.db.WithContext(ctx).Save(log).Error
}

func (r *cloudCallLogRepository) ListByUserIDAndSince(ctx context.Context, userID uint, since time.Time) ([]models.CloudCallLog, error) {
	var records []models.CloudCallLog
	err := r.db.WithContext(ctx).
		Where("user_id = ? AND is_deleted = ? AND data_updated_at > ?", userID, false, since).
		Order("data_updated_at DESC").
		Find(&records).Error
	return records, err
}

func (r *cloudCallLogRepository) ListByUserID(ctx context.Context, userID uint, limit, offset int) ([]models.CloudCallLog, int64, error) {
	var records []models.CloudCallLog
	query := r.db.WithContext(ctx).Model(&models.CloudCallLog{}).
		Where("user_id = ? AND is_deleted = ?", userID, false)

	var total int64
	if err := query.Count(&total).Error; err != nil {
		return nil, 0, err
	}

	err := query.Order("data_updated_at DESC").Limit(limit).Offset(offset).Find(&records).Error
	return records, total, err
}

func (r *cloudCallLogRepository) ListByUserIDAndTimestampRange(ctx context.Context, userID uint, startTimestamp, endTimestamp int64) ([]models.CloudCallLog, error) {
	var records []models.CloudCallLog
	query := r.db.WithContext(ctx).Model(&models.CloudCallLog{}).
		Where("user_id = ? AND is_deleted = ?", userID, false)
	if startTimestamp > 0 {
		query = query.Where("timestamp >= ?", time.Unix(startTimestamp, 0))
	}
	if endTimestamp > 0 {
		query = query.Where("timestamp <= ?", time.Unix(endTimestamp, 0))
	}
	err := query.Order("timestamp ASC, id ASC").Find(&records).Error
	return records, err
}

func (r *cloudCallLogRepository) ListByUserIDWithFilters(ctx context.Context, userID uint, limit, offset int, search, callType, outcome string) ([]models.CloudCallLog, error) {
	var records []models.CloudCallLog
	query := r.db.WithContext(ctx).Model(&models.CloudCallLog{}).
		Where("user_id = ? AND is_deleted = ?", userID, false)

	// Apply filters if provided
	if search != "" {
		query = query.Where("remote LIKE ? OR from_user LIKE ? OR to_user LIKE ?",
			"%"+search+"%", "%"+search+"%", "%"+search+"%")
	}
	if callType != "" {
		query = query.Where("type = ?", callType)
	}
	if outcome != "" {
		query = query.Where("call_outcome = ?", outcome)
	}

	err := query.Order("data_updated_at DESC").Limit(limit).Offset(offset).Find(&records).Error
	return records, err
}

func (r *cloudCallLogRepository) FindByUserIDAndCallID(ctx context.Context, userID uint, callID string) (*models.CloudCallLog, error) {
	var record models.CloudCallLog
	err := r.db.WithContext(ctx).
		Where("user_id = ? AND call_id = ? AND is_deleted = ?", userID, callID, false).
		First(&record).Error
	if err != nil {
		return nil, err
	}
	return &record, nil
}
