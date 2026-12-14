package admin

import (
	"strconv"

	"github.com/gin-gonic/gin"

	"github.com/wa-plus/wa-plus-extension/server/internal/api/response"
	"github.com/wa-plus/wa-plus-extension/server/internal/i18n"
	"github.com/wa-plus/wa-plus-extension/server/internal/middleware"
	"github.com/wa-plus/wa-plus-extension/server/internal/services"
)

type AdminTimeBasedReplyHandler struct {
	service    services.AdminTimeBasedReplyService
	translator *i18n.Manager
}

func NewAdminTimeBasedReplyHandler(service services.AdminTimeBasedReplyService, translator *i18n.Manager) *AdminTimeBasedReplyHandler {
	return &AdminTimeBasedReplyHandler{
		service:    service,
		translator: translator,
	}
}

func (h *AdminTimeBasedReplyHandler) ListTimeBasedReplies(c *gin.Context) {
	page, _ := strconv.Atoi(c.DefaultQuery("page", "1"))
	limit, _ := strconv.Atoi(c.DefaultQuery("limit", "10"))
	search := c.Query("search")
	tenantID := c.Query("tenantId")
	enabled := c.Query("enabled")
	userID := c.Query("userId")

	if page < 1 {
		page = 1
	}
	if limit < 1 || limit > 100 {
		limit = 10
	}

	replies, total, err := h.service.ListTimeBasedReplies(c.Request.Context(), page, limit, search, tenantID, enabled, userID)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.timeBasedReply.listFailed"), err)
		return
	}

	response.SuccessWithPagination(c, replies, page, limit, total)
}

func (h *AdminTimeBasedReplyHandler) GetTimeBasedReply(c *gin.Context) {
	id := c.Param("id")

	reply, err := h.service.GetTimeBasedReply(c.Request.Context(), id)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.timeBasedReply.getFailed"), err)
		return
	}

	if reply == nil {
		response.NotFoundError(c, h.t(c, "error.timeBasedReply.notFound"))
		return
	}

	response.Success(c, reply)
}

func (h *AdminTimeBasedReplyHandler) DeleteTimeBasedReply(c *gin.Context) {
	id := c.Param("id")

	if err := h.service.DeleteTimeBasedReply(c.Request.Context(), id); err != nil {
		response.InternalServerError(c, h.t(c, "error.timeBasedReply.deleteFailed"), err)
		return
	}

	response.Ok(c)
}

// t translates a key using the locale from the context.
func (h *AdminTimeBasedReplyHandler) t(c *gin.Context, key string) string {
	locale := c.GetString(string(middleware.LocaleContextKey))
	return h.translator.T(locale, key, nil)
}
