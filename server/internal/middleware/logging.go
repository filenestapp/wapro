package middleware

import (
	"context"
	stdlog "log"
	"math/rand"
	"net/http"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/wa-plus/wa-plus-extension/server/internal/logger"
	"github.com/wa-plus/wa-plus-extension/server/internal/models"
)

// maxLoggedErrorBody bounds how much of an error response is kept to read its error code.
const maxLoggedErrorBody = 1024

// responseWriter captures the status and the start of an error response.
type responseWriter struct {
	gin.ResponseWriter
	body       []byte
	statusCode int
	// skipBody disables capturing (credential routes are never logged).
	skipBody bool
}

func (w *responseWriter) capture(n int, copyTo func([]byte) []byte) {
	// An oversized body is dropped as a whole: a cut one cannot be parsed for its code.
	if !w.skipBody && w.statusCode >= 400 && len(w.body)+n <= maxLoggedErrorBody {
		w.body = copyTo(w.body)
	} else if n > 0 {
		w.skipBody, w.body = true, nil
	}
}

func (w *responseWriter) Write(b []byte) (int, error) {
	w.capture(len(b), func(dst []byte) []byte { return append(dst, b...) })
	return w.ResponseWriter.Write(b)
}

func (w *responseWriter) WriteString(s string) (int, error) {
	w.capture(len(s), func(dst []byte) []byte { return append(dst, s...) })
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

		credentialRoute := IsCredentialPath(c.Request.URL.Path)
		writer := &responseWriter{ResponseWriter: c.Writer, statusCode: 200, skipBody: credentialRoute}
		c.Writer = writer

		// Process request
		c.Next()

		loggedPath := loggedRoute(c)
		method := loggedMethod(c.Request.Method)
		// Bodies are never read here: only the announced and written sizes are logged.
		fields := map[string]interface{}{
			"method":        method,
			"path":          loggedPath,
			"ip":            c.ClientIP(),
			"userAgent":     c.Request.UserAgent(),
			"statusCode":    writer.statusCode,
			"latency":       time.Since(start).Milliseconds(),
			"traceId":       traceID,
			"requestBytes":  c.Request.ContentLength,
			"responseBytes": writer.Size(),
		}
		if !credentialRoute {
			fields["query"] = logger.SummarizeQuery(c.Request.URL.RawQuery)
		}
		addIdentity(c, fields)
		if len(writer.body) > 0 {
			fields["responseBody"] = logger.SummarizeBody(writer.body, true)
		}

		// Log based on status code
		message := method + " " + loggedPath

		if writer.statusCode >= 500 {
			log.Error(message, fields)
		} else if writer.statusCode >= 400 {
			log.Warn(message, fields)
		} else {
			log.Info(message, fields)
		}

		// Log errors if any
		for _, err := range c.Errors {
			fields["error"] = err.Err
			log.Error("Request error", fields)
		}
	}
}

// addIdentity adds the tenant and user that authentication stored for this request.
func addIdentity(c *gin.Context, fields map[string]interface{}) {
	if v, ok := c.Get(string(TenantContextKey)); ok {
		if tenant, ok := v.(*models.Tenant); ok && tenant != nil {
			fields["tenantId"] = tenant.ID
		}
	}
	if v, ok := c.Get(string(UserContextKey)); ok {
		if user, ok := v.(*models.User); ok && user != nil {
			fields["userId"] = user.ID
		}
	}
}

// loggedMethod replaces methods outside the standard set, which a client can make up.
func loggedMethod(method string) string {
	switch method {
	case http.MethodGet, http.MethodHead, http.MethodPost, http.MethodPut, http.MethodPatch,
		http.MethodDelete, http.MethodOptions, http.MethodConnect, http.MethodTrace:
		return method
	}
	return "OTHER"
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
				fields := map[string]interface{}{
					"method": loggedMethod(c.Request.Method),
					"path":   loggedRoute(c),
					"ip":     c.ClientIP(),
					"panic":  logger.PanicSummary(err),
				}
				addIdentity(c, fields)
				if traceID := c.GetString("traceId"); traceID != "" {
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

// loggedRoute names a request by its route template, so IDs in the URL never reach logs. Requests
// that matched no route fall back to the masked path.
func loggedRoute(c *gin.Context) string {
	if route := c.FullPath(); route != "" {
		return route
	}
	return logger.SafePath(c.Request.URL.Path)
}

// GinDebugPrint replaces Gin's debug printer. Gin prints redirect targets with their full query,
// which can carry a code or token, so only the status is kept for those.
func GinDebugPrint(format string, values ...interface{}) {
	if strings.HasPrefix(format, "redirecting request") {
		if len(values) > 0 {
			stdlog.Printf("[GIN-debug] redirecting request %v", values[0])
		}
		return
	}
	stdlog.Printf("[GIN-debug] "+strings.TrimSuffix(format, "\n"), values...)
}
