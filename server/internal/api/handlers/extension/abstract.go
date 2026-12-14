package extension

import (
	"bytes"
	"encoding/json"
	"io"
	"strings"
	"time"

	"github.com/gin-gonic/gin"

	"github.com/wa-plus/wa-plus-extension/server/internal/api/response"
	"github.com/wa-plus/wa-plus-extension/server/internal/i18n"
	"github.com/wa-plus/wa-plus-extension/server/internal/logger"
	"github.com/wa-plus/wa-plus-extension/server/internal/middleware"
	"github.com/wa-plus/wa-plus-extension/server/internal/models"
)

var (
	// serverTimezone is cached at package initialization for performance
	// This avoids repeated lookups of time.Local which can be slow
	serverTimezone *time.Location
)

func init() {
	// Cache the server's local timezone at startup
	// This is called once when the package is initialized
	serverTimezone = time.Local
}

type AbstractHandler struct {
	translator *i18n.Manager
}

// singleton
func NewAbstractHandler(translator *i18n.Manager) *AbstractHandler {
	return &AbstractHandler{
		translator: translator,
	}
}

// Helper methods

func (h *AbstractHandler) mustTenant(c *gin.Context) *models.Tenant {
	value, exists := c.Get(string(middleware.TenantContextKey))
	if !exists {
		response.BadRequestError(c, h.t(c, "error.tenant.missing"))
		return nil
	}
	tenant, ok := value.(*models.Tenant)
	if !ok {
		response.BadRequestError(c, h.t(c, "error.tenant.invalid"))
		return nil
	}
	return tenant
}

func (h *AbstractHandler) mustUser(c *gin.Context) *models.User {
	value, exists := c.Get(string(middleware.UserContextKey))
	if !exists {
		response.UnauthorizedError(c, h.t(c, "error.auth.invalidToken"))
		return nil
	}
	user, ok := value.(*models.User)
	if !ok {
		response.UnauthorizedError(c, h.t(c, "error.auth.invalidToken"))
		return nil
	}
	return user
}

func (h *AbstractHandler) mustContext(c *gin.Context) (*models.Tenant, *models.User) {
	tenant := h.mustTenant(c)
	user := h.mustUser(c)
	return tenant, user
}

// t translates a key using the locale from the context.
func (h *AbstractHandler) t(c *gin.Context, key string) string {
	locale := c.GetString(string(middleware.LocaleContextKey))
	return h.translator.T(locale, key, nil)
}

// parseTimeSinceParam parses the 'since' parameter from UTC time string to server's local time.
// This is a package-level helper function that can be used by all sync handlers.
//
// This is necessary because the database connection uses 'loc=Local', which means GORM interprets
// database timestamps as local time. To correctly compare with database timestamps, we need to
// convert the client's UTC time to local time.
//
// For example, if client sends "2025-11-18T02:00:51.804Z" (UTC) and server is in Singapore (UTC+8),
// this function converts it to "2025-11-18T10:00:51.804+08:00" (local time).
//
// Performance: Uses cached serverTimezone instead of time.Local for better performance.
func parseTimeSinceParam(sinceStr string) (time.Time, error) {
	if sinceStr == "" {
		return time.Time{}, nil
	}

	// Try parsing with different RFC3339 formats
	layouts := []string{time.RFC3339}
	var parsed time.Time
	var err error

	for _, layout := range layouts {
		parsed, err = time.Parse(layout, sinceStr)
		if err == nil {
			break
		}
	}

	if err != nil {
		return time.Time{}, err
	}

	// Convert UTC time to local time zone using cached timezone
	// This ensures correct comparison with database timestamps which are stored in local time
	// Using cached serverTimezone is faster than accessing time.Local repeatedly
	localTime := parsed.In(serverTimezone)

	return localTime, nil
}

// responseBodyRecorder 包装 gin.ResponseWriter 以捕获响应体，用于接口入参/出参日志
type responseBodyRecorder struct {
	gin.ResponseWriter
	body       *bytes.Buffer
	statusCode int
}

func (w *responseBodyRecorder) Write(b []byte) (int, error) {
	w.body.Write(b)
	return w.ResponseWriter.Write(b)
}

func (w *responseBodyRecorder) WriteString(s string) (int, error) {
	w.body.WriteString(s)
	return w.ResponseWriter.WriteString(s)
}

func (w *responseBodyRecorder) WriteHeader(statusCode int) {
	w.statusCode = statusCode
	w.ResponseWriter.WriteHeader(statusCode)
}

func (w *responseBodyRecorder) Status() int {
	if w.statusCode != 0 {
		return w.statusCode
	}
	return w.ResponseWriter.Status()
}

// logRequestAndResponse 记录接口的入参与出参，便于排查问题。
// 用法：在 handler 入口处调用 defer logRequestAndResponse(c, "handlerName")()
func logRequestAndResponse(c *gin.Context, handlerName string) func() {
	start := time.Now()

	// 读取请求体（读取后恢复，保证后续 ShouldBindJSON 可用）
	var requestBody []byte
	if c.Request.Body != nil {
		requestBody, _ = io.ReadAll(c.Request.Body)
		c.Request.Body = io.NopCloser(bytes.NewBuffer(requestBody))
	}

	log := logger.GetLogger().WithContext(c)
	log.Info("handler request", map[string]interface{}{
		"handler": handlerName,
		"method":  c.Request.Method,
		"path":    c.Request.URL.Path,
		"query":   c.Request.URL.RawQuery,
		"body":    sanitizeLogBody(requestBody),
	})

	// 包装 ResponseWriter 捕获响应体
	writer := &responseBodyRecorder{
		ResponseWriter: c.Writer,
		body:           bytes.NewBufferString(""),
	}
	c.Writer = writer

	return func() {
		log.Info("handler response", map[string]interface{}{
			"handler":    handlerName,
			"method":     c.Request.Method,
			"path":       c.Request.URL.Path,
			"statusCode": writer.Status(),
			"durationMs": time.Since(start).Milliseconds(),
			"body":       sanitizeLogBody(writer.body.Bytes()),
		})
	}
}

// sanitizeLogBody 将请求/响应体中的 base64 文件内容脱敏，避免文件数据写入日志。
// 非 JSON 或无法解析时原样返回；base64 文件值被替换为占位符。
func sanitizeLogBody(raw []byte) string {
	if len(raw) == 0 {
		return ""
	}
	var v interface{}
	if err := json.Unmarshal(raw, &v); err != nil {
		return string(raw)
	}
	sanitized, err := json.Marshal(redactBase64Values(v))
	if err != nil {
		return string(raw)
	}
	return string(sanitized)
}

// redactBase64Values 递归遍历 JSON 值，将疑似 base64 文件内容的字符串替换为占位符。
func redactBase64Values(v interface{}) interface{} {
	switch t := v.(type) {
	case map[string]interface{}:
		for k, val := range t {
			t[k] = redactBase64Values(val)
		}
		return t
	case []interface{}:
		for i, val := range t {
			t[i] = redactBase64Values(val)
		}
		return t
	case string:
		if isBase64FileContent(t) {
			return "[base64 file omitted]"
		}
		return t
	default:
		return v
	}
}

// isBase64FileContent 判断字符串是否为 base64 文件内容。
// 匹配两类：data URI 形式（data:...;base64,...）或超过阈值的纯 base64 长串。
func isBase64FileContent(s string) bool {
	if len(s) > 64 && strings.Contains(s, ";base64,") {
		return true
	}
	// 纯 base64 内容通常较长（超过阈值），且只包含 base64 字符集
	if len(s) <= 512 {
		return false
	}
	hasAlphaNum := false
	for _, r := range s {
		switch {
		case r >= 'A' && r <= 'Z', r >= 'a' && r <= 'z', r >= '0' && r <= '9', r == '+', r == '/', r == '=':
			if !hasAlphaNum && (r >= 'A' && r <= 'Z' || r >= 'a' && r <= 'z' || r >= '0' && r <= '9') {
				hasAlphaNum = true
			}
		default:
			return false
		}
	}
	return hasAlphaNum
}
