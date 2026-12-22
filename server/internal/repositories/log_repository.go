package repositories

import (
	"context"
	"time"

	"gorm.io/gorm"
	"gorm.io/gorm/logger"

	"github.com/wa-plus/wa-plus-extension/server/internal/models"
)

// LogRepository defines the interface for log data access
type LogRepository interface {
	Create(ctx context.Context, log *models.Log) error
	GetByID(ctx context.Context, id uint) (*models.Log, error)
	List(ctx context.Context, filter LogFilter) ([]models.Log, int64, error)
	DeleteOldLogs(ctx context.Context, beforeDate time.Time) error
	GetErrorCount(ctx context.Context, tenantID uint, since time.Time) (int64, error)
}

// LogFilter defines filters for querying logs
type LogFilter struct {
	TenantID  uint
	UserID    uint
	Type      string // 'info', 'warning', 'error'
	StartDate time.Time
	EndDate   time.Time
	Keyword   string
	Page      int
	PageSize  int
	OrderBy   string
	OrderDesc bool
}

type logRepository struct {
	db *gorm.DB
}

// NewLogRepository creates a new log repository
func NewLogRepository(db *gorm.DB) LogRepository {
	return &logRepository{db: db}
}

// Create creates a new log entry
func (r *logRepository) Create(ctx context.Context, log *models.Log) error {
	// A slow or failed log insert must not enqueue another database log.
	// Silence only this write. Its caller still handles the original error.
	return r.db.Session(&gorm.Session{Context: ctx, Logger: logger.Discard}).Create(log).Error
}

// GetByID retrieves a log entry by ID
func (r *logRepository) GetByID(ctx context.Context, id uint) (*models.Log, error) {
	var log models.Log
	err := r.db.WithContext(ctx).First(&log, id).Error
	if err != nil {
		return nil, err
	}
	return &log, nil
}

// logOrderColumns maps each sort key a caller may send to the log column it
// sorts by. Any other key, including none, sorts by timestamp.
var logOrderColumns = map[string]string{
	"id":         "id",
	"type":       "type",
	"timestamp":  "timestamp",
	"createdAt":  "created_at",
	"created_at": "created_at",
	"updatedAt":  "updated_at",
	"updated_at": "updated_at",
	"tenantId":   "tenant_id",
	"tenant_id":  "tenant_id",
	"userId":     "user_id",
	"user_id":    "user_id",
}

func logOrderColumn(orderBy string) string {
	if column, ok := logOrderColumns[orderBy]; ok {
		return column
	}
	return "timestamp"
}

// List retrieves logs with filters
func (r *logRepository) List(ctx context.Context, filter LogFilter) ([]models.Log, int64, error) {
	var logs []models.Log
	var total int64

	query := r.db.WithContext(ctx).Model(&models.Log{})

	// Apply filters
	if filter.TenantID > 0 {
		query = query.Where("tenant_id = ?", filter.TenantID)
	}
	if filter.UserID > 0 {
		query = query.Where("user_id = ?", filter.UserID)
	}
	if filter.Type != "" {
		query = query.Where("type = ?", filter.Type)
	}
	if !filter.StartDate.IsZero() {
		query = query.Where("timestamp >= ?", filter.StartDate)
	}
	if !filter.EndDate.IsZero() {
		query = query.Where("timestamp <= ?", filter.EndDate)
	}
	if filter.Keyword != "" {
		query = query.Where("message LIKE ?", "%"+filter.Keyword+"%")
	}

	// Count total
	if err := query.Count(&total).Error; err != nil {
		return nil, 0, err
	}

	// Apply ordering. The key comes from the request, so only a known column
	// reaches the query.
	orderBy := logOrderColumn(filter.OrderBy)
	if filter.OrderDesc {
		orderBy += " DESC"
	} else {
		orderBy += " ASC"
	}
	query = query.Order(orderBy)

	// Apply pagination
	if filter.Page > 0 && filter.PageSize > 0 {
		offset := (filter.Page - 1) * filter.PageSize
		query = query.Offset(offset).Limit(filter.PageSize)
	}

	// Execute query
	err := query.Find(&logs).Error
	if err != nil {
		return nil, 0, err
	}

	return logs, total, nil
}

// DeleteOldLogs deletes logs older than the specified date
func (r *logRepository) DeleteOldLogs(ctx context.Context, beforeDate time.Time) error {
	return r.db.WithContext(ctx).
		Where("timestamp < ?", beforeDate).
		Delete(&models.Log{}).Error
}

// GetErrorCount returns the count of error logs for a tenant since a specific time
func (r *logRepository) GetErrorCount(ctx context.Context, tenantID uint, since time.Time) (int64, error) {
	var count int64
	err := r.db.WithContext(ctx).
		Model(&models.Log{}).
		Where("tenant_id = ? AND type = ? AND timestamp >= ?", tenantID, "error", since).
		Count(&count).Error
	return count, err
}
