package admin

import (
	"strconv"
	"strings"

	"github.com/gin-gonic/gin"

	"github.com/wa-plus/wa-plus-extension/server/internal/api/response"
	"github.com/wa-plus/wa-plus-extension/server/internal/i18n"
	"github.com/wa-plus/wa-plus-extension/server/internal/middleware"
	"github.com/wa-plus/wa-plus-extension/server/internal/services"
)

type AdminCallLogHandler struct {
	service    services.AdminCallLogService
	translator *i18n.Manager
}

func NewAdminCallLogHandler(service services.AdminCallLogService, translator *i18n.Manager) *AdminCallLogHandler {
	return &AdminCallLogHandler{
		service:    service,
		translator: translator,
	}
}

func (h *AdminCallLogHandler) List(c *gin.Context) {
	page, _ := strconv.Atoi(c.DefaultQuery("page", "1"))
	limitRaw := c.DefaultQuery("pageSize", c.DefaultQuery("limit", "10"))
	limit, _ := strconv.Atoi(limitRaw)
	search := c.Query("search")
	userID := strings.TrimSpace(c.Query("userId"))
	tenantID, ok := resolveScopedTenantID(c, c.Query("tenantId"))
	if !ok {
		return
	}

	if page < 1 {
		page = 1
	}
	if limit < 1 || limit > 100 {
		limit = 10
	}

	startTimestamp, endTimestamp, rangeErr := parseAdminMessageTimestampRange(c)
	if rangeErr != nil {
		response.BadRequestError(c, rangeErr.Error())
		return
	}

	tenantFilter := ""
	if tenantID != nil {
		tenantFilter = strconv.FormatUint(uint64(*tenantID), 10)
	}

	records, total, err := h.service.List(c.Request.Context(), page, limit, search, tenantFilter, userID, startTimestamp, endTimestamp)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.SuccessWithPagination(c, records, page, limit, total)
}

func (h *AdminCallLogHandler) ListByParticipants(c *gin.Context) {
	page, _ := strconv.Atoi(c.DefaultQuery("page", "1"))
	pageSizeRaw := c.DefaultQuery("pageSize", c.DefaultQuery("limit", "20"))
	pageSize, _ := strconv.Atoi(pageSizeRaw)
	from := strings.TrimSpace(c.Query("from"))
	to := strings.TrimSpace(c.Query("to"))
	userID := strings.TrimSpace(c.Query("userId"))
	if from == "" && to == "" {
		response.BadRequestError(c, "from or to is required")
		return
	}

	tenantID, ok := resolveScopedTenantID(c, c.Query("tenantId"))
	if !ok {
		return
	}

	if page < 1 {
		page = 1
	}
	if pageSize < 1 || pageSize > 100 {
		pageSize = 20
	}

	startTimestamp, endTimestamp, rangeErr := parseAdminMessageTimestampRange(c)
	if rangeErr != nil {
		response.BadRequestError(c, rangeErr.Error())
		return
	}

	tenantFilter := ""
	if tenantID != nil {
		tenantFilter = strconv.FormatUint(uint64(*tenantID), 10)
	}

	records, total, err := h.service.ListByParticipants(c.Request.Context(), page, pageSize, from, to, tenantFilter, userID, startTimestamp, endTimestamp)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.SuccessWithPagination(c, records, page, pageSize, total)
}

func (h *AdminCallLogHandler) Get(c *gin.Context) {
	id := c.Param("id")
	tenantID, ok := resolveScopedTenantID(c, c.Query("tenantId"))
	if !ok {
		return
	}
	userID, ok := callLogUserID(c, false)
	if !ok {
		return
	}
	record, err := h.service.Get(c.Request.Context(), id, tenantID, userID)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}
	if record == nil {
		response.NotFoundError(c, h.t(c, "error.notFound"))
		return
	}
	if !ensureTenantAccess(c, record.TenantID) {
		return
	}
	response.Success(c, record)
}

func (h *AdminCallLogHandler) Delete(c *gin.Context) {
	id := c.Param("id")
	tenantID, ok := resolveScopedTenantID(c, c.Query("tenantId"))
	if !ok {
		return
	}
	userID, ok := callLogUserID(c, true)
	if !ok {
		return
	}
	record, err := h.service.Get(c.Request.Context(), id, tenantID, userID)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}
	if record == nil {
		response.NotFoundError(c, h.t(c, "error.notFound"))
		return
	}
	if !ensureTenantAccess(c, record.TenantID) {
		return
	}

	if err := h.service.Delete(c.Request.Context(), id, record.TenantID, record.UserID); err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}
	response.Ok(c)
}

// callLogUserID reads the user whose record is meant: both sides of a call have the same call ID.
func callLogUserID(c *gin.Context, required bool) (uint, bool) {
	raw := strings.TrimSpace(c.Query("userId"))
	if raw == "" && !required {
		return 0, true
	}
	id, err := strconv.ParseUint(raw, 10, 32)
	if err != nil || id == 0 {
		response.BadRequestError(c, "userId must be the ID of the WhatsApp user of the call log")
		return 0, false
	}
	return uint(id), true
}

func (h *AdminCallLogHandler) t(c *gin.Context, key string) string {
	locale := c.GetString(string(middleware.LocaleContextKey))
	return h.translator.T(locale, key, nil)
}
