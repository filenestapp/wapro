package admin

import (
	"net/http"
	"strconv"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/wa-plus/wa-plus-extension/server/internal/api/response"
	"github.com/wa-plus/wa-plus-extension/server/internal/middleware"
	"github.com/wa-plus/wa-plus-extension/server/internal/repositories"
	"github.com/wa-plus/wa-plus-extension/server/internal/services"
)

type LogHandler struct {
	logService services.LogService
}

func NewLogHandler(logService services.LogService) *LogHandler {
	return &LogHandler{
		logService: logService,
	}
}

// ListLogs godoc
// @Summary List logs
// @Description Get a paginated list of logs with filters
// @Tags Admin - Logs
// @Accept json
// @Produce json
// @Param type query string false "Log type (info, warning, error)"
// @Param tenantId query int false "Tenant ID filter"
// @Param userId query int false "User ID filter"
// @Param startDate query string false "Start date (RFC3339 format)"
// @Param endDate query string false "End date (RFC3339 format)"
// @Param keyword query string false "Keyword search in message"
// @Param page query int false "Page number" default(1)
// @Param pageSize query int false "Page size" default(50)
// @Param orderBy query string false "Order by field" default(timestamp)
// @Param orderDesc query bool false "Order descending" default(true)
// @Success 200 {object} response.Response
// @Failure 400 {object} response.Response
// @Failure 401 {object} response.Response
// @Failure 500 {object} response.Response
// @Security BearerAuth
// @Router /admin/logs [get]
func (h *LogHandler) ListLogs(c *gin.Context) {
	ctx := c.Request.Context()

	// Parse query parameters
	filter := repositories.LogFilter{
		Type:    c.Query("type"),
		Keyword: c.Query("keyword"),
	}

	// Parse tenantId
	if tenantIDStr := c.Query("tenantId"); tenantIDStr != "" {
		if tenantID, err := strconv.ParseUint(tenantIDStr, 10, 32); err == nil {
			filter.TenantID = uint(tenantID)
		}
	}

	// Parse userId
	if userIDStr := c.Query("userId"); userIDStr != "" {
		if userID, err := strconv.ParseUint(userIDStr, 10, 32); err == nil {
			filter.UserID = uint(userID)
		}
	}

	// Parse dates
	if startDateStr := c.Query("startDate"); startDateStr != "" {
		if startDate, err := time.Parse(time.RFC3339, startDateStr); err == nil {
			filter.StartDate = startDate
		}
	}
	if endDateStr := c.Query("endDate"); endDateStr != "" {
		if endDate, err := time.Parse(time.RFC3339, endDateStr); err == nil {
			filter.EndDate = endDate
		}
	}

	// Parse pagination
	page, _ := strconv.Atoi(c.DefaultQuery("page", "1"))
	pageSize, _ := strconv.Atoi(c.DefaultQuery("pageSize", "50"))
	filter.Page = page
	filter.PageSize = pageSize

	// Parse ordering
	filter.OrderBy = c.DefaultQuery("orderBy", "timestamp")
	filter.OrderDesc = c.DefaultQuery("orderDesc", "true") == "true"

	// List logs
	logs, total, err := h.logService.ListLogs(ctx, filter)
	if err != nil {
		response.Error(c, http.StatusInternalServerError, http.StatusInternalServerError, err.Error())
		return
	}

	response.Success(c, gin.H{
		"logs":     logs,
		"total":    total,
		"page":     page,
		"pageSize": pageSize,
	})
}

// GetLog godoc
// @Summary Get log by ID
// @Description Get a single log entry by ID
// @Tags Admin - Logs
// @Accept json
// @Produce json
// @Param id path int true "Log ID"
// @Success 200 {object} response.Response
// @Failure 400 {object} response.Response
// @Failure 401 {object} response.Response
// @Failure 404 {object} response.Response
// @Failure 500 {object} response.Response
// @Security BearerAuth
// @Router /admin/logs/{id} [get]
func (h *LogHandler) GetLog(c *gin.Context) {
	ctx := c.Request.Context()

	// Parse log ID
	idStr := c.Param("id")
	id, err := strconv.ParseUint(idStr, 10, 32)
	if err != nil {
		response.Error(c, http.StatusBadRequest, http.StatusBadRequest, err.Error())
		return
	}

	// Get log
	log, err := h.logService.GetLog(ctx, uint(id))
	if err != nil {
		response.Error(c, http.StatusNotFound, http.StatusNotFound, err.Error())
		return
	}

	response.Success(c, log)
}

// GetErrorStatistics godoc
// @Summary Get error statistics
// @Description Get error statistics for a tenant
// @Tags Admin - Logs
// @Accept json
// @Produce json
// @Param tenantId query int true "Tenant ID"
// @Param hours query int false "Number of hours to look back" default(24)
// @Success 200 {object} response.Response
// @Failure 400 {object} response.Response
// @Failure 401 {object} response.Response
// @Failure 500 {object} response.Response
// @Security BearerAuth
// @Router /admin/logs/statistics/errors [get]
func (h *LogHandler) GetErrorStatistics(c *gin.Context) {
	ctx := c.Request.Context()

	// Parse tenantId
	tenantIDStr := c.Query("tenantId")
	if tenantIDStr == "" {
		// If no tenantId is provided, try to get from context
		if tenantID, exists := c.Get(string(middleware.TenantContextKey)); exists {
			if tid, ok := tenantID.(uint); ok {
				// Use tenant ID from context
				tenantIDStr = strconv.FormatUint(uint64(tid), 10)
			}
		}
	}

	if tenantIDStr == "" {
		response.Error(c, http.StatusBadRequest, http.StatusBadRequest, "Tenant ID is required")
		return
	}

	tenantID, err := strconv.ParseUint(tenantIDStr, 10, 32)
	if err != nil {
		response.Error(c, http.StatusBadRequest, http.StatusBadRequest, err.Error())
		return
	}

	// Parse hours
	hours, _ := strconv.Atoi(c.DefaultQuery("hours", "24"))

	// Get statistics
	stats, err := h.logService.GetErrorStatistics(ctx, uint(tenantID), hours)
	if err != nil {
		response.Error(c, http.StatusInternalServerError, http.StatusInternalServerError, err.Error())
		return
	}

	response.Success(c, stats)
}

// CleanupOldLogs godoc
// @Summary Cleanup old logs
// @Description Delete logs older than specified retention days
// @Tags Admin - Logs
// @Accept json
// @Produce json
// @Param retentionDays query int false "Retention days" default(30)
// @Success 200 {object} response.Response
// @Failure 400 {object} response.Response
// @Failure 401 {object} response.Response
// @Failure 500 {object} response.Response
// @Security BearerAuth
// @Router /admin/logs/cleanup [post]
func (h *LogHandler) CleanupOldLogs(c *gin.Context) {
	ctx := c.Request.Context()

	// Parse retention days
	retentionDays, _ := strconv.Atoi(c.DefaultQuery("retentionDays", "30"))

	// Cleanup logs
	err := h.logService.CleanupOldLogs(ctx, retentionDays)
	if err != nil {
		response.Error(c, http.StatusInternalServerError, http.StatusInternalServerError, err.Error())
		return
	}

	response.Success(c, gin.H{
		"message":       "Old logs cleaned up successfully",
		"retentionDays": retentionDays,
	})
}
