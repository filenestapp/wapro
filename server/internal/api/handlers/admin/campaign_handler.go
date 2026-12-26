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

type AdminCampaignHandler struct {
	service    services.AdminCampaignService
	translator *i18n.Manager
}

func NewAdminCampaignHandler(service services.AdminCampaignService, translator *i18n.Manager) *AdminCampaignHandler {
	return &AdminCampaignHandler{
		service:    service,
		translator: translator,
	}
}

func (h *AdminCampaignHandler) ListCampaigns(c *gin.Context) {
	page, _ := strconv.Atoi(c.DefaultQuery("page", "1"))
	pageSize, _ := strconv.Atoi(c.DefaultQuery("pageSize", "10"))
	search := c.Query("search")
	tenantID, ok := resolveScopedTenantID(c, c.Query("tenantId"))
	if !ok {
		return
	}
	status := c.Query("status")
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

	campaigns, total, err := h.service.ListCampaigns(c.Request.Context(), page, pageSize, search, tenantFilter, status, userID)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.campaign.listFailed"), err)
		return
	}

	response.SuccessWithPagination(c, campaigns, page, pageSize, total)
}

func (h *AdminCampaignHandler) GetCampaign(c *gin.Context) {
	id := c.Param("id")

	campaign, err := h.service.GetCampaign(c.Request.Context(), id)
	if err != nil && !errors.Is(err, gorm.ErrRecordNotFound) {
		response.InternalServerError(c, h.t(c, "error.campaign.getFailed"), err)
		return
	}

	if campaign == nil {
		response.NotFoundError(c, h.t(c, "error.campaign.notFound"))
		return
	}

	if !ensureTenantAccess(c, campaign.TenantID) {
		return
	}

	response.Success(c, campaign)
}

func (h *AdminCampaignHandler) DeleteCampaign(c *gin.Context) {
	id := c.Param("id")

	campaign, err := h.service.GetCampaign(c.Request.Context(), id)
	if err != nil && !errors.Is(err, gorm.ErrRecordNotFound) {
		response.InternalServerError(c, h.t(c, "error.campaign.getFailed"), err)
		return
	}
	if campaign == nil {
		response.NotFoundError(c, h.t(c, "error.campaign.notFound"))
		return
	}
	if !ensureTenantAccess(c, campaign.TenantID) {
		return
	}

	if err := h.service.DeleteCampaign(c.Request.Context(), id, campaign.TenantID, campaign.UserID); err != nil {
		response.InternalServerError(c, h.t(c, "error.campaign.deleteFailed"), err)
		return
	}

	response.Ok(c)
}

// t translates a key using the locale from the context.
func (h *AdminCampaignHandler) t(c *gin.Context, key string) string {
	locale := c.GetString(string(middleware.LocaleContextKey))
	return h.translator.T(locale, key, nil)
}
