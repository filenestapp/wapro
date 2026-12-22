package logger

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"time"
)

// LogLevel represents the severity of a log entry
type LogLevel int

const (
	DEBUG LogLevel = iota
	INFO
	WARN
	ERROR
	FATAL
)

// String returns the string representation of the log level
func (l LogLevel) String() string {
	switch l {
	case DEBUG:
		return "DEBUG"
	case INFO:
		return "INFO"
	case WARN:
		return "WARN"
	case ERROR:
		return "ERROR"
	case FATAL:
		return "FATAL"
	default:
		return "UNKNOWN"
	}
}

// LogEntry represents a single log entry
type LogEntry struct {
	Timestamp  time.Time              `json:"timestamp"`
	Level      string                 `json:"level"`
	Message    string                 `json:"message"`
	TenantID   uint                   `json:"tenantId,omitempty"`
	UserID     uint                   `json:"userId,omitempty"`
	TraceID    string                 `json:"traceId,omitempty"`
	Source     string                 `json:"source,omitempty"`
	Function   string                 `json:"function,omitempty"`
	Error      string                 `json:"error,omitempty"`
	StackTrace string                 `json:"stackTrace,omitempty"`
	Fields     map[string]interface{} `json:"fields,omitempty"`
}

// Logger is the main logger instance
type Logger struct {
	mu           sync.RWMutex
	level        LogLevel
	outputs      []io.Writer
	enableFile   bool
	logDir       string
	enableDB     bool
	dbCallback   func(entry LogEntry)
	enableCaller bool
	environment  string
	enableSQL    bool
}

var (
	defaultLogger *Logger
	once          sync.Once
)

// Config holds logger configuration
type Config struct {
	Level        string // DEBUG, INFO, WARN, ERROR, FATAL
	EnableFile   bool
	LogDir       string
	EnableDB     bool
	EnableCaller bool
	Environment  string // development, production
	EnableSQL    bool
}

// Initialize sets up the default logger
func Initialize(cfg Config) *Logger {
	once.Do(func() {
		level := parseLogLevel(cfg.Level)

		outputs := []io.Writer{os.Stdout}

		// Create log directory if file logging is enabled
		if cfg.EnableFile {
			if cfg.LogDir == "" {
				cfg.LogDir = "./logs"
			}
			if err := os.MkdirAll(cfg.LogDir, 0755); err != nil {
				fmt.Fprintf(os.Stderr, "Failed to create log directory: %v\n", err)
			}
		}

		defaultLogger = &Logger{
			level:        level,
			outputs:      outputs,
			enableFile:   cfg.EnableFile,
			logDir:       cfg.LogDir,
			enableDB:     cfg.EnableDB,
			enableCaller: cfg.EnableCaller,
			environment:  cfg.Environment,
			enableSQL:    cfg.EnableSQL,
		}
	})

	return defaultLogger
}

// GetLogger returns the default logger instance
func GetLogger() *Logger {
	if defaultLogger == nil {
		// Initialize with default config if not already initialized
		Initialize(Config{
			Level:        "ERROR",
			EnableFile:   true,
			LogDir:       "./logs",
			EnableDB:     false,
			EnableCaller: true,
			Environment:  "development",
			EnableSQL:    false,
		})
	}
	return defaultLogger
}

// SetDBCallback sets the database callback function for persisting logs
func (l *Logger) SetDBCallback(callback func(entry LogEntry)) {
	l.mu.Lock()
	defer l.mu.Unlock()
	l.dbCallback = callback
}

// parseLogLevel converts string level to LogLevel
func parseLogLevel(level string) LogLevel {
	switch strings.ToUpper(level) {
	case "DEBUG":
		return DEBUG
	case "INFO":
		return INFO
	case "WARN", "WARNING":
		return WARN
	case "ERROR":
		return ERROR
	case "FATAL":
		return FATAL
	default:
		return INFO
	}
}

// log is the core logging function
func (l *Logger) log(level LogLevel, msg string, fields map[string]interface{}) {
	l.mu.RLock()
	if level < l.level {
		l.mu.RUnlock()
		return
	}
	l.mu.RUnlock()

	// Work on a sanitized copy: callers reuse their maps, and the database sink runs concurrently.
	fields = sanitizeFields(fields)
	entry := LogEntry{
		Timestamp: time.Now(),
		Level:     level.String(),
		Message:   safeText(msg),
		Fields:    fields,
	}

	// Extract context information if available
	if fields != nil {
		if tenantID, ok := fields["tenantId"].(uint); ok {
			entry.TenantID = tenantID
			delete(fields, "tenantId")
		}
		if userID, ok := fields["userId"].(uint); ok {
			entry.UserID = userID
			delete(fields, "userId")
		}
		if traceID, ok := fields["traceId"].(string); ok {
			entry.TraceID = traceID
			delete(fields, "traceId")
		}
		// Handle error field - convert to string for JSON serialization
		if err, ok := fields["error"].(error); ok {
			entry.Error = SafeErrorText(err)
			// Replace the error object with its type: "%+v" can print the values inside it.
			fields["errorType"] = fmt.Sprintf("%T", err)
			delete(fields, "error") // Remove error object to avoid JSON serialization issues
		}
	}

	// Add caller information
	if l.enableCaller {
		if pc, file, line, ok := runtime.Caller(2); ok {
			entry.Source = fmt.Sprintf("%s:%d", filepath.Base(file), line)
			if fn := runtime.FuncForPC(pc); fn != nil {
				entry.Function = fn.Name()
			}
		}
	}

	// Add stack trace for errors
	if level >= WARN {
		entry.StackTrace = getStackTrace(3)
	}

	// Write to outputs (console)
	l.writeToOutputs(entry)

	// Write to file if enabled
	if l.enableFile {
		l.writeToFile(entry)
	}

	// Write to database if enabled and callback is set
	if l.enableDB && l.dbCallback != nil {
		go l.dbCallback(entry)
	}
}

// writeToOutputs writes the log entry to all configured outputs
func (l *Logger) writeToOutputs(entry LogEntry) {
	var output string
	if l.environment == "production" {
		// JSON format for production
		jsonData, _ := json.Marshal(entry)
		output = string(jsonData) + "\n"
	} else {
		// Human-readable format for development
		output = l.formatHumanReadable(entry)
	}

	l.mu.RLock()
	defer l.mu.RUnlock()
	for _, w := range l.outputs {
		fmt.Fprint(w, output)
	}
}

// formatHumanReadable formats log entry for human reading
func (l *Logger) formatHumanReadable(entry LogEntry) string {
	var sb strings.Builder

	// Color codes
	colors := map[string]string{
		"DEBUG": "\033[36m", // Cyan
		"INFO":  "\033[32m", // Green
		"WARN":  "\033[33m", // Yellow
		"ERROR": "\033[31m", // Red
		"FATAL": "\033[35m", // Magenta
		"RESET": "\033[0m",  // Reset
	}

	color := colors[entry.Level]
	reset := colors["RESET"]

	sb.WriteString(fmt.Sprintf("%s[%s]%s %s ",
		color,
		entry.Level,
		reset,
		entry.Timestamp.Format("2006-01-02 15:04:05.000"),
	))

	if entry.Source != "" {
		sb.WriteString(fmt.Sprintf("[%s] ", entry.Source))
	}

	sb.WriteString(entry.Message)

	if entry.TenantID > 0 {
		sb.WriteString(fmt.Sprintf(" tenantId=%d", entry.TenantID))
	}
	if entry.UserID > 0 {
		sb.WriteString(fmt.Sprintf(" userId=%d", entry.UserID))
	}
	if entry.TraceID != "" {
		sb.WriteString(fmt.Sprintf(" traceId=%s", entry.TraceID))
	}

	if len(entry.Fields) > 0 {
		fieldsJSON, _ := json.Marshal(entry.Fields)
		sb.WriteString(fmt.Sprintf(" fields=%s", string(fieldsJSON)))
	}

	if entry.Error != "" {
		sb.WriteString(fmt.Sprintf(" error=%s", entry.Error))
	}

	if entry.StackTrace != "" {
		sb.WriteString(fmt.Sprintf("\nStack Trace:\n%s", entry.StackTrace))
	}

	sb.WriteString("\n")

	return sb.String()
}

// writeToFile writes log entry to a file
func (l *Logger) writeToFile(entry LogEntry) {
	// Create separate files for different log levels
	var filename string
	if entry.Level == "ERROR" || entry.Level == "FATAL" {
		filename = fmt.Sprintf("error-%s.log", time.Now().Format("2006-01-02"))
	} else {
		filename = fmt.Sprintf("app-%s.log", time.Now().Format("2006-01-02"))
	}

	filepath := filepath.Join(l.logDir, filename)

	file, err := os.OpenFile(filepath, os.O_APPEND|os.O_CREATE|os.O_WRONLY, 0644)
	if err != nil {
		fmt.Fprintf(os.Stderr, "Failed to open log file: %v\n", err)
		return
	}
	defer file.Close()

	// Always use JSON format for file logs
	jsonData, _ := json.Marshal(entry)
	fmt.Fprintf(file, "%s\n", string(jsonData))
}

// WriteToSQLFile writes SQL query log entry to a separate SQL log file
func (l *Logger) WriteToSQLFile(entry LogEntry) {
	if !l.enableSQL {
		return
	}

	filename := fmt.Sprintf("sql-%s.log", time.Now().Format("2006-01-02"))
	filepath := filepath.Join(l.logDir, filename)

	file, err := os.OpenFile(filepath, os.O_APPEND|os.O_CREATE|os.O_WRONLY, 0644)
	if err != nil {
		fmt.Fprintf(os.Stderr, "Failed to open SQL log file: %v\n", err)
		return
	}
	defer file.Close()

	// Always use JSON format for SQL logs
	jsonData, _ := json.Marshal(entry)
	fmt.Fprintf(file, "%s\n", string(jsonData))
}

// getStackTrace returns the stack trace with detailed information
func getStackTrace(skip int) string {
	var sb strings.Builder
	sb.WriteString("\n")

	for i := skip; ; i++ {
		pc, file, line, ok := runtime.Caller(i)
		if !ok {
			break
		}
		fn := runtime.FuncForPC(pc)
		if fn == nil {
			break
		}

		// Format: file:line function
		funcName := fn.Name()
		// Shorten function name if too long (keep package and function name)
		parts := strings.Split(funcName, "/")
		if len(parts) > 0 {
			funcName = parts[len(parts)-1]
		}

		sb.WriteString(fmt.Sprintf("  at %s (%s:%d)\n", funcName, file, line))
	}

	return sb.String()
}

// Public logging methods

// Debug logs a debug message
func (l *Logger) Debug(msg string, fields ...map[string]interface{}) {
	var f map[string]interface{}
	if len(fields) > 0 {
		f = fields[0]
	}
	l.log(DEBUG, msg, f)
}

// Info logs an info message
func (l *Logger) Info(msg string, fields ...map[string]interface{}) {
	var f map[string]interface{}
	if len(fields) > 0 {
		f = fields[0]
	}
	l.log(INFO, msg, f)
}

// Warn logs a warning message
func (l *Logger) Warn(msg string, fields ...map[string]interface{}) {
	var f map[string]interface{}
	if len(fields) > 0 {
		f = fields[0]
	}
	l.log(WARN, msg, f)
}

// Error logs an error message
func (l *Logger) Error(msg string, fields ...map[string]interface{}) {
	var f map[string]interface{}
	if len(fields) > 0 {
		f = fields[0]
	}
	l.log(ERROR, msg, f)
}

// Fatal logs a fatal message and exits
func (l *Logger) Fatal(msg string, fields ...map[string]interface{}) {
	var f map[string]interface{}
	if len(fields) > 0 {
		f = fields[0]
	}
	l.log(FATAL, msg, f)
	os.Exit(1)
}

// Context-aware logging methods

// WithContext creates a logger with context information
type ContextLogger struct {
	logger *Logger
	ctx    context.Context
}

// WithContext returns a context-aware logger
func (l *Logger) WithContext(ctx context.Context) *ContextLogger {
	return &ContextLogger{
		logger: l,
		ctx:    ctx,
	}
}

// Debug logs a debug message with context
func (cl *ContextLogger) Debug(msg string, fields ...map[string]interface{}) {
	f := cl.extractContextFields(fields...)
	cl.logger.log(DEBUG, msg, f)
}

// Info logs an info message with context
func (cl *ContextLogger) Info(msg string, fields ...map[string]interface{}) {
	f := cl.extractContextFields(fields...)
	cl.logger.log(INFO, msg, f)
}

// Warn logs a warning message with context
func (cl *ContextLogger) Warn(msg string, fields ...map[string]interface{}) {
	f := cl.extractContextFields(fields...)
	cl.logger.log(WARN, msg, f)
}

// Error logs an error message with context
func (cl *ContextLogger) Error(msg string, fields ...map[string]interface{}) {
	f := cl.extractContextFields(fields...)
	cl.logger.log(ERROR, msg, f)
}

// Fatal logs a fatal message with context and exits
func (cl *ContextLogger) Fatal(msg string, fields ...map[string]interface{}) {
	f := cl.extractContextFields(fields...)
	cl.logger.log(FATAL, msg, f)
	os.Exit(1)
}

// extractContextFields extracts fields from context and merges with provided fields
func (cl *ContextLogger) extractContextFields(fields ...map[string]interface{}) map[string]interface{} {
	f := make(map[string]interface{})

	// Extract from context
	if tenantID, ok := cl.ctx.Value("tenantId").(uint); ok {
		f["tenantId"] = tenantID
	}
	if userID, ok := cl.ctx.Value("userId").(uint); ok {
		f["userId"] = userID
	}
	if traceID, ok := cl.ctx.Value("traceId").(string); ok {
		f["traceId"] = traceID
	}

	// Merge with provided fields
	if len(fields) > 0 && fields[0] != nil {
		for k, v := range fields[0] {
			f[k] = v
		}
	}

	return f
}

// Global convenience functions

// Debug logs a debug message using the default logger
func Debug(msg string, fields ...map[string]interface{}) {
	GetLogger().Debug(msg, fields...)
}

// Info logs an info message using the default logger
func Info(msg string, fields ...map[string]interface{}) {
	GetLogger().Info(msg, fields...)
}

// Warn logs a warning message using the default logger
func Warn(msg string, fields ...map[string]interface{}) {
	GetLogger().Warn(msg, fields...)
}

// Error logs an error message using the default logger
func Error(msg string, fields ...map[string]interface{}) {
	GetLogger().Error(msg, fields...)
}

// Fatal logs a fatal message using the default logger and exits
func Fatal(msg string, fields ...map[string]interface{}) {
	GetLogger().Fatal(msg, fields...)
}

// WithContext returns a context-aware logger using the default logger
func WithContext(ctx context.Context) *ContextLogger {
	return GetLogger().WithContext(ctx)
}
