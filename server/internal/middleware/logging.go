package middleware

import (
	"bytes"
	"context"
	"io"
	"math/rand"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/wa-plus/wa-plus-extension/server/internal/logger"
)

// responseWriter wraps gin.ResponseWriter to capture response body and status
type responseWriter struct {
	gin.ResponseWriter
	body       *bytes.Buffer
	statusCode int
}

func (w *responseWriter) Write(b []byte) (int, error) {
	w.body.Write(b)
	return w.ResponseWriter.Write(b)
}

func (w *responseWriter) WriteString(s string) (int, error) {
	w.body.WriteString(s)
	return w.ResponseWriter.WriteString(s)
}

func (w *responseWriter) WriteHeader(statusCode int) {
	w.statusCode = statusCode
	w.ResponseWriter.WriteHeader(statusCode)
}

// LoggingMiddleware logs HTTP requests and responses
func LoggingMiddleware(log *logger.Logger) gin.HandlerFunc {
	return func(c *gin.Context) {
		// Start timer
		start := time.Now()

		// Generate trace ID
		traceID := generateTraceID()
		c.Set("traceId", traceID)

		// Add trace ID to context
		ctx := context.WithValue(c.Request.Context(), "traceId", traceID)
		c.Request = c.Request.WithContext(ctx)

		// Read request body (for logging)
		var requestBody []byte
		if c.Request.Body != nil {
			requestBody, _ = io.ReadAll(c.Request.Body)
			// Restore body for further processing
			c.Request.Body = io.NopCloser(bytes.NewBuffer(requestBody))
			// Store request body in context for error logging (limit size to 10KB)
			if len(requestBody) > 0 && len(requestBody) < 10240 {
				c.Set("requestBody", string(requestBody))
			}
		}

		// Wrap response writer to capture response
		writer := &responseWriter{
			ResponseWriter: c.Writer,
			body:           bytes.NewBufferString(""),
			statusCode:     200,
		}
		c.Writer = writer

		// Extract tenant and user info if available
		var tenantID uint
		var userID uint
		if tid, exists := c.Get(string(TenantContextKey)); exists {
			if id, ok := tid.(uint); ok {
				tenantID = id
			}
		}
		if uid, exists := c.Get(string(UserContextKey)); exists {
			if id, ok := uid.(uint); ok {
				userID = id
			}
		}

		// Process request
		c.Next()

		// Calculate latency
		latency := time.Since(start)

		// Prepare log fields
		fields := map[string]interface{}{
			"method":     c.Request.Method,
			"path":       c.Request.URL.Path,
			"query":      c.Request.URL.RawQuery,
			"ip":         c.ClientIP(),
			"userAgent":  c.Request.UserAgent(),
			"statusCode": writer.statusCode,
			"latency":    latency.Milliseconds(),
			"traceId":    traceID,
		}

		if tenantID > 0 {
			fields["tenantId"] = tenantID
		}
		if userID > 0 {
			fields["userId"] = userID
		}

		// Add request body for POST/PUT/PATCH (limit size)
		if len(requestBody) > 0 && len(requestBody) < 1024 {
			if c.Request.Method == "POST" || c.Request.Method == "PUT" || c.Request.Method == "PATCH" {
				fields["requestBody"] = string(requestBody)
			}
		}

		// Add response body for errors (limit size)
		if writer.statusCode >= 400 && writer.body.Len() > 0 && writer.body.Len() < 1024 {
			fields["responseBody"] = writer.body.String()
		}

		// Log based on status code
		message := c.Request.Method + " " + c.Request.URL.Path

		if writer.statusCode >= 500 {
			log.Error(message, fields)
		} else if writer.statusCode >= 400 {
			log.Warn(message, fields)
		} else {
			log.Info(message, fields)
		}

		// Log errors if any
		if len(c.Errors) > 0 {
			for _, err := range c.Errors {
				fields["error"] = err.Err
				log.Error("Request error: "+err.Error(), fields)
			}
		}
	}
}

// generateTraceID generates a unique trace ID for request tracking
func generateTraceID() string {
	return time.Now().Format("20060102150405") + "-" + randString(8)
}

// randString generates a random string of specified length
// Uses math/rand which is thread-safe in Go 1.20+
func randString(n int) string {
	const letters = "abcdefghijklmnopqrstuvwxyz0123456789"
	b := make([]byte, n)
	for i := range b {
		b[i] = letters[rand.Intn(len(letters))]
	}
	return string(b)
}

// RecoveryMiddleware recovers from panics and logs them
func RecoveryMiddleware(log *logger.Logger) gin.HandlerFunc {
	return func(c *gin.Context) {
		defer func() {
			if err := recover(); err != nil {
				// Extract context information
				var tenantID uint
				var userID uint
				var traceID string

				if tid, exists := c.Get(string(TenantContextKey)); exists {
					if id, ok := tid.(uint); ok {
						tenantID = id
					}
				}
				if uid, exists := c.Get(string(UserContextKey)); exists {
					if id, ok := uid.(uint); ok {
						userID = id
					}
				}
				if tid, exists := c.Get("traceId"); exists {
					if id, ok := tid.(string); ok {
						traceID = id
					}
				}

				fields := map[string]interface{}{
					"method": c.Request.Method,
					"path":   c.Request.URL.Path,
					"ip":     c.ClientIP(),
					"panic":  err,
				}

				if tenantID > 0 {
					fields["tenantId"] = tenantID
				}
				if userID > 0 {
					fields["userId"] = userID
				}
				if traceID != "" {
					fields["traceId"] = traceID
				}

				log.Error("Panic recovered", fields)

				// Return 500 error
				c.JSON(500, gin.H{
					"code":    -1,
					"message": "Internal server error",
					"data":    nil,
				})
				c.Abort()
			}
		}()

		c.Next()
	}
}
