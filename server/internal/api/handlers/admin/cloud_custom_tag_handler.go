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

type AdminCloudCustomTagHandler struct {
	service    services.AdminCloudCustomTagService
	translator *i18n.Manager
}

func NewAdminCloudCustomTagHandler(service services.AdminCloudCustomTagService, translator *i18n.Manager) *AdminCloudCustomTagHandler {
	return &AdminCloudCustomTagHandler{
		service:    service,
		translator: translator,
	}
}

func (h *AdminCloudCustomTagHandler) ListCustomTags(c *gin.Context) {
	page, _ := strconv.Atoi(c.DefaultQuery("page", "1"))
	limit, _ := strconv.Atoi(c.DefaultQuery("limit", "10"))
	search := c.Query("search")
	tenantID, ok := resolveScopedTenantID(c, c.Query("tenantId"))
	if !ok {
		return
	}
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

	tags, total, err := h.service.ListCustomTags(c.Request.Context(), page, limit, search, tenantFilter, userID)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.customTag.listFailed"), err)
		return
	}

	response.SuccessWithPagination(c, tags, page, limit, total)
}

func (h *AdminCloudCustomTagHandler) GetCustomTag(c *gin.Context) {
	id := c.Param("id")

	tag, err := h.service.GetCustomTag(c.Request.Context(), id)
	if err != nil && !errors.Is(err, gorm.ErrRecordNotFound) {
		response.InternalServerError(c, h.t(c, "error.customTag.getFailed"), err)
		return
	}

	if tag == nil {
		response.NotFoundError(c, h.t(c, "error.customTag.notFound"))
		return
	}

	if !ensureTenantAccess(c, tag.TenantID) {
		return
	}

	response.Success(c, tag)
}

func (h *AdminCloudCustomTagHandler) DeleteCustomTag(c *gin.Context) {
	id := c.Param("id")

	tag, err := h.service.GetCustomTag(c.Request.Context(), id)
	if err != nil && !errors.Is(err, gorm.ErrRecordNotFound) {
		response.InternalServerError(c, h.t(c, "error.customTag.getFailed"), err)
		return
	}
	if tag == nil {
		response.NotFoundError(c, h.t(c, "error.customTag.notFound"))
		return
	}
	if !ensureTenantAccess(c, tag.TenantID) {
		return
	}

	if err := h.service.DeleteCustomTag(c.Request.Context(), id); err != nil {
		response.InternalServerError(c, h.t(c, "error.customTag.deleteFailed"), err)
		return
	}

	response.Ok(c)
}

// t translates a key using the locale from the context.
func (h *AdminCloudCustomTagHandler) t(c *gin.Context, key string) string {
	locale := c.GetString(string(middleware.LocaleContextKey))
	return h.translator.T(locale, key, nil)
}
