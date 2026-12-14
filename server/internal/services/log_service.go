package services

import (
	"context"
	"encoding/json"
	"time"

	"github.com/wa-plus/wa-plus-extension/server/internal/logger"
	"github.com/wa-plus/wa-plus-extension/server/internal/models"
	"github.com/wa-plus/wa-plus-extension/server/internal/repositories"
	"gorm.io/datatypes"
)

// LogService defines the interface for log business logic
type LogService interface {
	CreateLog(ctx context.Context, log *models.Log) error
	GetLog(ctx context.Context, id uint) (*models.Log, error)
	ListLogs(ctx context.Context, filter repositories.LogFilter) ([]models.Log, int64, error)
	CleanupOldLogs(ctx context.Context, retentionDays int) error
	GetErrorStatistics(ctx context.Context, tenantID uint, hours int) (*ErrorStatistics, error)

	// Helper method to convert logger entry to model
	SaveLogEntry(entry logger.LogEntry) error
}

// ErrorStatistics holds error statistics for a tenant
type ErrorStatistics struct {
	TotalErrors      int64                   `json:"totalErrors"`
	ErrorsLast24h    int64                   `json:"errorsLast24h"`
	ErrorsLastHour   int64                   `json:"errorsLastHour"`
	ErrorsByHour     map[string]int64        `json:"errorsByHour"`
	RecentErrors     []models.Log            `json:"recentErrors"`
}

type logService struct {
	repo repositories.LogRepository
}

// NewLogService creates a new log service
func NewLogService(repo repositories.LogRepository) LogService {
	return &logService{repo: repo}
}

// CreateLog creates a new log entry
func (s *logService) CreateLog(ctx context.Context, log *models.Log) error {
	if log.Timestamp.IsZero() {
		log.Timestamp = time.Now()
	}
	return s.repo.Create(ctx, log)
}

// GetLog retrieves a log entry by ID
func (s *logService) GetLog(ctx context.Context, id uint) (*models.Log, error) {
	return s.repo.GetByID(ctx, id)
}

// ListLogs retrieves logs with filters
func (s *logService) ListLogs(ctx context.Context, filter repositories.LogFilter) ([]models.Log, int64, error) {
	// Set default ordering
	if filter.OrderBy == "" {
		filter.OrderBy = "timestamp"
		filter.OrderDesc = true
	}

	// Set default pagination
	if filter.Page == 0 {
		filter.Page = 1
	}
	if filter.PageSize == 0 {
		filter.PageSize = 50
	}

	return s.repo.List(ctx, filter)
}

// CleanupOldLogs deletes logs older than the specified retention period
func (s *logService) CleanupOldLogs(ctx context.Context, retentionDays int) error {
	if retentionDays <= 0 {
		retentionDays = 30 // Default to 30 days
	}

	beforeDate := time.Now().AddDate(0, 0, -retentionDays)
	return s.repo.DeleteOldLogs(ctx, beforeDate)
}

// GetErrorStatistics retrieves error statistics for a tenant
func (s *logService) GetErrorStatistics(ctx context.Context, tenantID uint, hours int) (*ErrorStatistics, error) {
	if hours <= 0 {
		hours = 24
	}

	stats := &ErrorStatistics{
		ErrorsByHour: make(map[string]int64),
		RecentErrors: make([]models.Log, 0),
	}

	now := time.Now()
	since := now.Add(-time.Duration(hours) * time.Hour)

	// Get total error count
	totalCount, err := s.repo.GetErrorCount(ctx, tenantID, since)
	if err != nil {
		return nil, err
	}
	stats.TotalErrors = totalCount

	// Get errors in last 24 hours
	last24h := now.Add(-24 * time.Hour)
	count24h, err := s.repo.GetErrorCount(ctx, tenantID, last24h)
	if err != nil {
		return nil, err
	}
	stats.ErrorsLast24h = count24h

	// Get errors in last hour
	lastHour := now.Add(-1 * time.Hour)
	countLastHour, err := s.repo.GetErrorCount(ctx, tenantID, lastHour)
	if err != nil {
		return nil, err
	}
	stats.ErrorsLastHour = countLastHour

	// Get recent errors
	filter := repositories.LogFilter{
		TenantID:  tenantID,
		Type:      "error",
		StartDate: since,
		EndDate:   now,
		Page:      1,
		PageSize:  10,
		OrderBy:   "timestamp",
		OrderDesc: true,
	}
	recentErrors, _, err := s.repo.List(ctx, filter)
	if err != nil {
		return nil, err
	}
	stats.RecentErrors = recentErrors

	// Get errors grouped by hour
	// This would require a more complex query, simplified here
	for i := 0; i < hours; i++ {
		hourStart := now.Add(-time.Duration(i) * time.Hour)
		hourEnd := hourStart.Add(time.Hour)

		hourFilter := repositories.LogFilter{
			TenantID:  tenantID,
			Type:      "error",
			StartDate: hourStart,
			EndDate:   hourEnd,
		}
		_, count, err := s.repo.List(ctx, hourFilter)
		if err != nil {
			continue
		}

		hourKey := hourStart.Format("2006-01-02 15:00")
		stats.ErrorsByHour[hourKey] = count
	}

	return stats, nil
}

// SaveLogEntry converts a logger.LogEntry to models.Log and saves it
func (s *logService) SaveLogEntry(entry logger.LogEntry) error {
	// Convert fields to JSON
	var dataJSON datatypes.JSON
	if len(entry.Fields) > 0 {
		fields := make(map[string]interface{})

		// Copy all fields
		for k, v := range entry.Fields {
			fields[k] = v
		}

		// Add additional metadata
		if entry.Source != "" {
			fields["source"] = entry.Source
		}
		if entry.Function != "" {
			fields["function"] = entry.Function
		}
		if entry.Error != "" {
			fields["error"] = entry.Error
		}
		if entry.StackTrace != "" {
			fields["stackTrace"] = entry.StackTrace
		}
		if entry.TraceID != "" {
			fields["traceId"] = entry.TraceID
		}

		jsonData, err := json.Marshal(fields)
		if err == nil {
			dataJSON = datatypes.JSON(jsonData)
		}
	} else {
		// If no fields, create a minimal JSON object with metadata
		fields := make(map[string]interface{})
		if entry.Source != "" {
			fields["source"] = entry.Source
		}
		if entry.Function != "" {
			fields["function"] = entry.Function
		}
		if entry.Error != "" {
			fields["error"] = entry.Error
		}
		if entry.StackTrace != "" {
			fields["stackTrace"] = entry.StackTrace
		}
		if entry.TraceID != "" {
			fields["traceId"] = entry.TraceID
		}

		if len(fields) > 0 {
			jsonData, err := json.Marshal(fields)
			if err == nil {
				dataJSON = datatypes.JSON(jsonData)
			}
		}
	}

	log := &models.Log{
		Type:      mapLogLevel(entry.Level),
		Message:   entry.Message,
		Data:      dataJSON,
		TenantID:  entry.TenantID,
		UserID:    entry.UserID,
		Timestamp: entry.Timestamp,
	}

	// Use background context for database operations
	ctx := context.Background()
	return s.CreateLog(ctx, log)
}

// mapLogLevel maps logger level string to database log type
func mapLogLevel(level string) string {
	switch level {
	case "DEBUG", "INFO":
		return "info"
	case "WARN":
		return "warning"
	case "ERROR", "FATAL":
		return "error"
	default:
		return "info"
	}
}
