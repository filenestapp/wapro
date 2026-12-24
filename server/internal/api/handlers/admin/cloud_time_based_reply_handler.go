package admin

import (
	"errors"
	"strconv"

	"github.com/gin-gonic/gin"
	"gorm.io/gorm"

	"github.com/wa-plus/wa-plus-extension/server/internal/api/response"
	"github.com/wa-plus/wa-plus-extension/server/internal/i18n"
	"github.com/wa-plus/wa-plus-extension/server/internal/middleware"
	"github.com/wa-plus/wa-plus-extension/server/internal/services"
)

type AdminCloudTimeBasedReplyHandler struct {
	service    services.AdminCloudTimeBasedReplyService
	translator *i18n.Manager
}

func NewAdminCloudTimeBasedReplyHandler(service services.AdminCloudTimeBasedReplyService, translator *i18n.Manager) *AdminCloudTimeBasedReplyHandler {
	return &AdminCloudTimeBasedReplyHandler{
		service:    service,
		translator: translator,
	}
}

func (h *AdminCloudTimeBasedReplyHandler) ListTimeBasedReplies(c *gin.Context) {
	page, _ := strconv.Atoi(c.DefaultQuery("page", "1"))
	limit, _ := strconv.Atoi(c.DefaultQuery("limit", "10"))
	search := c.Query("search")
	tenantID, ok := resolveScopedTenantID(c, c.Query("tenantId"))
	if !ok {
		return
	}
	enabled := c.Query("enabled")
	userID := c.Query("userId")

	if page < 1 {
		page = 1
	}
	if limit < 1 || limit > 100 {
		limit = 10
	}

	tenantFilter := ""
	if tenantID != nil {
		tenantFilter = strconv.FormatUint(uint64(*tenantID), 10)
	}

	replies, total, err := h.service.ListTimeBasedReplies(c.Request.Context(), page, limit, search, tenantFilter, enabled, userID)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.timeBasedReply.listFailed"), err)
		return
	}

	response.SuccessWithPagination(c, replies, page, limit, total)
}

func (h *AdminCloudTimeBasedReplyHandler) GetTimeBasedReply(c *gin.Context) {
	id := c.Param("id")

	reply, err := h.service.GetTimeBasedReply(c.Request.Context(), id)
	if err != nil && !errors.Is(err, gorm.ErrRecordNotFound) {
		response.InternalServerError(c, h.t(c, "error.timeBasedReply.getFailed"), err)
		return
	}

	if reply == nil {
		response.NotFoundError(c, h.t(c, "error.timeBasedReply.notFound"))
		return
	}

	if !ensureTenantAccess(c, reply.TenantID) {
		return
	}

	response.Success(c, reply)
}

func (h *AdminCloudTimeBasedReplyHandler) DeleteTimeBasedReply(c *gin.Context) {
	id := c.Param("id")

	reply, err := h.service.GetTimeBasedReply(c.Request.Context(), id)
	if err != nil && !errors.Is(err, gorm.ErrRecordNotFound) {
		response.InternalServerError(c, h.t(c, "error.timeBasedReply.getFailed"), err)
		return
	}
	if reply == nil {
		response.NotFoundError(c, h.t(c, "error.timeBasedReply.notFound"))
		return
	}
	if !ensureTenantAccess(c, reply.TenantID) {
		return
	}

	if err := h.service.DeleteTimeBasedReply(c.Request.Context(), id); err != nil {
		response.InternalServerError(c, h.t(c, "error.timeBasedReply.deleteFailed"), err)
		return
	}

	response.Ok(c)
}

// t translates a key using the locale from the context.
func (h *AdminCloudTimeBasedReplyHandler) t(c *gin.Context, key string) string {
	locale := c.GetString(string(middleware.LocaleContextKey))
	return h.translator.T(locale, key, nil)
}
