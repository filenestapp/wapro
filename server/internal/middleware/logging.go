package middleware

import (
	"bytes"
	"context"
	"io"
	"math/rand"
	"net/url"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/wa-plus/wa-plus-extension/server/internal/logger"
)

// responseWriter wraps gin.ResponseWriter to capture response body and status
type responseWriter struct {
	gin.ResponseWriter
	body       *bytes.Buffer
	statusCode int
	// skipBody disables capturing the response (credential routes are never logged).
	skipBody bool
}

func (w *responseWriter) Write(b []byte) (int, error) {
	if !w.skipBody {
		w.body.Write(b)
	}
	return w.ResponseWriter.Write(b)
}

func (w *responseWriter) WriteString(s string) (int, error) {
	if !w.skipBody {
		w.body.WriteString(s)
	}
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

		// Read request body (for logging). Credential routes are never buffered or logged.
		routePath := strings.SplitN(c.Request.URL.Path, "?", 2)[0]
		credentialRoute := IsCredentialPath(routePath)
		var requestBody []byte
		if c.Request.Body != nil && !credentialRoute {
			requestBody, _ = io.ReadAll(c.Request.Body)
			// Restore body for further processing
			c.Request.Body = io.NopCloser(bytes.NewBuffer(requestBody))
			// Store request body in context for error logging (limit size to 10KB).
			// Credentials, codes and tokens are redacted before anything is logged.
			if len(requestBody) > 0 && len(requestBody) < 10240 {
				c.Set("requestBody", RedactRequestBody(requestBody))
			}
		}

		// Wrap response writer to capture response
		writer := &responseWriter{
			ResponseWriter: c.Writer,
			body:           bytes.NewBufferString(""),
			statusCode:     200,
			skipBody:       credentialRoute,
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
			"path":       loggedPath(c.Request.URL.Path, routePath, credentialRoute),
			"query":      loggedQuery(c.Request.URL.RawQuery, credentialRoute),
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
		if len(requestBody) > 0 && len(requestBody) < 1024 && !credentialRoute {
			if c.Request.Method == "POST" || c.Request.Method == "PUT" || c.Request.Method == "PATCH" {
				fields["requestBody"] = RedactRequestBody(requestBody)
			}
		}

		// Add response body for errors (limit size)
		if writer.statusCode >= 400 && writer.body.Len() > 0 && writer.body.Len() < 1024 && !credentialRoute {
			fields["responseBody"] = RedactResponseBody(writer.body.Bytes())
		}

		// Log based on status code
		message := c.Request.Method + " " + loggedPath(c.Request.URL.Path, routePath, credentialRoute)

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
					"path":   sanitizedPath(c.Request.URL.Path),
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

// loggedQuery omits the query string of credential routes, which may carry codes or tokens.
func loggedQuery(rawQuery string, credentialRoute bool) string {
	if rawQuery == "" {
		return ""
	}
	if credentialRoute {
		return "[REDACTED]"
	}
	// Any route can receive a misrouted credential: mask sensitive keys everywhere.
	values, err := url.ParseQuery(rawQuery)
	if err != nil {
		return "[REDACTED]"
	}
	return RedactQueryValues(values)
}

// loggedPath drops anything after '?' in a credential route's path (the WebSocket bridge can
// put a query into the path).
func loggedPath(path, routePath string, credentialRoute bool) string {
	return routePath
}

// sanitizedPath applies loggedPath to a raw request path.
func sanitizedPath(path string) string {
	route := strings.SplitN(path, "?", 2)[0]
	return loggedPath(path, route, IsCredentialPath(route))
}
