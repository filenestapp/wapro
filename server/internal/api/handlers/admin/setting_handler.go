package admin

import (
	"strconv"

	"github.com/gin-gonic/gin"

	"github.com/wa-plus/wa-plus-extension/server/internal/api/response"
	"github.com/wa-plus/wa-plus-extension/server/internal/i18n"
	"github.com/wa-plus/wa-plus-extension/server/internal/middleware"
	"github.com/wa-plus/wa-plus-extension/server/internal/services"
)

type AdminSettingHandler struct {
	service    services.AdminSettingService
	translator *i18n.Manager
}

func NewAdminSettingHandler(service services.AdminSettingService, translator *i18n.Manager) *AdminSettingHandler {
	return &AdminSettingHandler{
		service:    service,
		translator: translator,
	}
}

func (h *AdminSettingHandler) ListSettings(c *gin.Context) {
	page, _ := strconv.Atoi(c.DefaultQuery("page", "1"))
	pageSize, _ := strconv.Atoi(c.DefaultQuery("pageSize", "10"))
	search := c.Query("search")
	scopedTenantID, ok := resolveScopedTenantID(c, c.Query("tenantId"))
	if !ok {
		return
	}
	tenantID := ""
	if scopedTenantID != nil {
		tenantID = strconv.FormatUint(uint64(*scopedTenantID), 10)
	}

	if page < 1 {
		page = 1
	}
	if pageSize < 1 || pageSize > 100 {
		pageSize = 10
	}

	settings, total, err := h.service.ListSettings(c.Request.Context(), page, pageSize, search, tenantID)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.setting.listFailed"), err)
		return
	}

	response.SuccessWithPagination(c, settings, page, pageSize, total)
}

func (h *AdminSettingHandler) GetSetting(c *gin.Context) {
	key := c.Param("key")

	setting, err := h.service.GetSetting(c.Request.Context(), key)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.setting.getFailed"), err)
		return
	}

	if setting == nil {
		response.NotFoundError(c, h.t(c, "error.setting.notFound"))
		return
	}
	if !ensureTenantAccess(c, setting.TenantID) {
		return
	}

	response.Success(c, setting)
}

func (h *AdminSettingHandler) DeleteSetting(c *gin.Context) {
	key := c.Param("key")

	setting, err := h.service.GetSetting(c.Request.Context(), key)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.setting.getFailed"), err)
		return
	}
	if setting == nil {
		response.NotFoundError(c, h.t(c, "error.setting.notFound"))
		return
	}
	if !ensureTenantAccess(c, setting.TenantID) {
		return
	}

	if err := h.service.DeleteSetting(c.Request.Context(), key); err != nil {
		response.InternalServerError(c, h.t(c, "error.setting.deleteFailed"), err)
		return
	}

	response.Ok(c)
}

// t translates a key using the locale from the context.
func (h *AdminSettingHandler) t(c *gin.Context, key string) string {
	locale := c.GetString(string(middleware.LocaleContextKey))
	return h.translator.T(locale, key, nil)
}
