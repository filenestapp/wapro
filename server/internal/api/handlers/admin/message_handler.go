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

type AdminMessageHandler struct {
	service    services.AdminMessageService
	translator *i18n.Manager
}

func NewAdminMessageHandler(service services.AdminMessageService, translator *i18n.Manager) *AdminMessageHandler {
	return &AdminMessageHandler{
		service:    service,
		translator: translator,
	}
}

func (h *AdminMessageHandler) ListMessages(c *gin.Context) {
	page, _ := strconv.Atoi(c.DefaultQuery("page", "1"))
	pageSize, _ := strconv.Atoi(c.DefaultQuery("pageSize", "10"))
	search := c.Query("search")
	tenantID, ok := resolveScopedTenantID(c, c.Query("tenantId"))
	if !ok {
		return
	}
	userID := c.Query("userId")

	if page < 1 {
		page = 1
	}
	if pageSize < 1 || pageSize > 100 {
		pageSize = 10
	}

	tenantFilter := ""
	if tenantID != nil {
		tenantFilter = strconv.FormatUint(uint64(*tenantID), 10)
	}

	messages, total, err := h.service.ListMessages(c.Request.Context(), page, pageSize, search, tenantFilter, userID)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.message.listFailed"), err)
		return
	}

	response.SuccessWithPagination(c, messages, page, pageSize, total)
}

func (h *AdminMessageHandler) GetMessage(c *gin.Context) {
	id := c.Param("id")

	message, err := h.service.GetMessage(c.Request.Context(), id)
	if err != nil && !errors.Is(err, gorm.ErrRecordNotFound) {
		response.InternalServerError(c, h.t(c, "error.message.getFailed"), err)
		return
	}

	if message == nil {
		response.NotFoundError(c, h.t(c, "error.message.notFound"))
		return
	}

	if !ensureTenantAccess(c, message.TenantID) {
		return
	}

	response.Success(c, message)
}

func (h *AdminMessageHandler) DeleteMessage(c *gin.Context) {
	id := c.Param("id")

	message, err := h.service.GetMessage(c.Request.Context(), id)
	if err != nil && !errors.Is(err, gorm.ErrRecordNotFound) {
		response.InternalServerError(c, h.t(c, "error.message.getFailed"), err)
		return
	}
	if message == nil {
		response.NotFoundError(c, h.t(c, "error.message.notFound"))
		return
	}
	if !ensureTenantAccess(c, message.TenantID) {
		return
	}

	if err := h.service.DeleteMessage(c.Request.Context(), id); err != nil {
		response.InternalServerError(c, h.t(c, "error.message.deleteFailed"), err)
		return
	}

	response.Ok(c)
}

// t translates a key using the locale from the context.
func (h *AdminMessageHandler) t(c *gin.Context, key string) string {
	locale := c.GetString(string(middleware.LocaleContextKey))
	return h.translator.T(locale, key, nil)
}
