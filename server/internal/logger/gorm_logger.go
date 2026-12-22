package logger

import (
	"context"
	"errors"
	"fmt"
	"time"

	"gorm.io/gorm"
	gormlogger "gorm.io/gorm/logger"
)

// GormLogger is a custom GORM logger that uses our logger system
type GormLogger struct {
	logger                    *Logger
	LogLevel                  gormlogger.LogLevel
	SlowThreshold             time.Duration
	IgnoreRecordNotFoundError bool
}

// NewGormLogger creates a new GORM logger adapter
func NewGormLogger(logger *Logger) *GormLogger {
	return &GormLogger{
		logger:                    logger,
		LogLevel:                  gormlogger.Warn, // Only log slow queries and errors
		SlowThreshold:             200 * time.Millisecond,
		IgnoreRecordNotFoundError: true,
	}
}

// LogMode implements gormlogger.Interface
func (l *GormLogger) LogMode(level gormlogger.LogLevel) gormlogger.Interface {
	newLogger := *l
	newLogger.LogLevel = level
	return &newLogger
}

// ParamsFilter implements gorm.ParamsFilter: statements are logged with placeholders, never with
// the bound values.
func (l *GormLogger) ParamsFilter(_ context.Context, sql string, _ ...interface{}) (string, []interface{}) {
	return sql, nil
}

// safeArgs replaces message arguments that can carry row data.
func safeArgs(data []interface{}) []interface{} {
	out := make([]interface{}, len(data))
	for i, v := range data {
		switch val := v.(type) {
		case error:
			out[i] = SafeErrorText(val)
		case string:
			out[i] = safeText(val)
		case bool, int, int32, int64, uint, uint32, uint64, float64, time.Duration:
			out[i] = val
		default:
			out[i] = fmt.Sprintf("%T", v)
		}
	}
	return out
}

// Info implements gormlogger.Interface
func (l *GormLogger) Info(ctx context.Context, msg string, data ...interface{}) {
	if l.LogLevel >= gormlogger.Info {
		l.logger.Info(fmt.Sprintf(msg, safeArgs(data)...), map[string]interface{}{
			"component": "gorm",
		})
	}
}

// Warn implements gormlogger.Interface
func (l *GormLogger) Warn(ctx context.Context, msg string, data ...interface{}) {
	if l.LogLevel >= gormlogger.Warn {
		l.logger.Warn(fmt.Sprintf(msg, safeArgs(data)...), map[string]interface{}{
			"component": "gorm",
		})
	}
}

// Error implements gormlogger.Interface
func (l *GormLogger) Error(ctx context.Context, msg string, data ...interface{}) {
	if l.LogLevel >= gormlogger.Error {
		l.logger.Error(fmt.Sprintf(msg, safeArgs(data)...), map[string]interface{}{
			"component": "gorm",
		})
	}
}

// Trace implements gormlogger.Interface - this is where SQL queries are logged
func (l *GormLogger) Trace(ctx context.Context, begin time.Time, fc func() (string, int64), err error) {
	if l.LogLevel <= gormlogger.Silent {
		return
	}

	elapsed := time.Since(begin)
	sql, rows := fc()

	// Create log entry for SQL file
	entry := LogEntry{
		Timestamp: time.Now(),
		Message:   "SQL Query",
		Fields: map[string]interface{}{
			"component": "gorm",
			"elapsed":   elapsed.String(),
			"rows":      rows,
			"sql":       SafeSQL(sql),
		},
	}

	// Determine log level and message
	switch {
	case err != nil && l.LogLevel >= gormlogger.Error && (!errors.Is(err, gorm.ErrRecordNotFound) || !l.IgnoreRecordNotFoundError):
		// Log errors
		entry.Level = "ERROR"
		entry.Message = "GORM query error"
		entry.Error = SafeErrorText(err)
		entry.Fields["error"] = entry.Error
		entry.Fields["errorType"] = fmt.Sprintf("%T", err)

		// Also log to console/app log
		l.logger.Error(entry.Message, entry.Fields)

	case elapsed > l.SlowThreshold && l.SlowThreshold != 0 && l.LogLevel >= gormlogger.Warn:
		// Log slow queries
		entry.Level = "WARN"
		entry.Message = fmt.Sprintf("GORM slow query (>%v)", l.SlowThreshold)

		// Also log to console/app log
		l.logger.Warn(entry.Message, entry.Fields)

	case l.LogLevel >= gormlogger.Info:
		// Log all queries
		entry.Level = "INFO"
		entry.Message = "GORM query"

		// Also log to console/app log
		l.logger.Info(entry.Message, entry.Fields)
	}

	// Always write to SQL log file
	l.logger.WriteToSQLFile(entry)
}
