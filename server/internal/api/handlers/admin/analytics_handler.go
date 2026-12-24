package admin

import (
	"github.com/gin-gonic/gin"

	"github.com/wa-plus/wa-plus-extension/server/internal/api/response"
	"github.com/wa-plus/wa-plus-extension/server/internal/i18n"
	"github.com/wa-plus/wa-plus-extension/server/internal/middleware"
	"github.com/wa-plus/wa-plus-extension/server/internal/services"
)

type AdminAnalyticsHandler struct {
	analyticsService services.AnalyticsService
	translator       *i18n.Manager
}

func NewAdminAnalyticsHandler(analyticsService services.AnalyticsService, translator *i18n.Manager) *AdminAnalyticsHandler {
	return &AdminAnalyticsHandler{
		analyticsService: analyticsService,
		translator:       translator,
	}
}

// GetDashboardStats returns dashboard statistics
func (h *AdminAnalyticsHandler) GetDashboardStats(c *gin.Context) {
	tenantID, ok := resolveScopedTenantID(c, "")
	if !ok {
		return
	}
	stats, err := h.analyticsService.GetDashboardStats(c.Request.Context(), tenantID)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}
	response.Success(c, stats)
}

// GetTenantGrowth returns tenant growth over time
func (h *AdminAnalyticsHandler) GetTenantGrowth(c *gin.Context) {
	tenantID, ok := resolveScopedTenantID(c, "")
	if !ok {
		return
	}
	days := c.DefaultQuery("days", "30")
	growth, err := h.analyticsService.GetTenantGrowth(c.Request.Context(), days, tenantID)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}
	response.Success(c, growth)
}

// GetUserActivity returns user activity metrics
func (h *AdminAnalyticsHandler) GetUserActivity(c *gin.Context) {
	tenantID, ok := resolveScopedTenantID(c, "")
	if !ok {
		return
	}
	days := c.DefaultQuery("days", "7")
	activity, err := h.analyticsService.GetUserActivity(c.Request.Context(), days, tenantID)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}
	response.Success(c, activity)
}

// GetTopTenants returns top tenants by various metrics
func (h *AdminAnalyticsHandler) GetTopTenants(c *gin.Context) {
	tenantID, ok := resolveScopedTenantID(c, "")
	if !ok {
		return
	}
	limit := c.DefaultQuery("limit", "10")
	tenants, err := h.analyticsService.GetTopTenants(c.Request.Context(), limit, tenantID)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}
	response.Success(c, tenants)
}

// GetSystemHealth returns system health metrics
func (h *AdminAnalyticsHandler) GetSystemHealth(c *gin.Context) {
	tenantID, ok := resolveScopedTenantID(c, "")
	if !ok {
		return
	}
	health, err := h.analyticsService.GetSystemHealth(c.Request.Context(), tenantID)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}
	response.Success(c, health)
}

// GetRecentActivity returns recent system activity
func (h *AdminAnalyticsHandler) GetRecentActivity(c *gin.Context) {
	tenantID, ok := resolveScopedTenantID(c, "")
	if !ok {
		return
	}
	limit := c.DefaultQuery("limit", "50")
	activities, err := h.analyticsService.GetRecentActivity(c.Request.Context(), limit, tenantID)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}
	response.Success(c, activities)
}

func (h *AdminAnalyticsHandler) t(c *gin.Context, key string) string {
	locale := c.GetString(string(middleware.LocaleContextKey))
	return h.translator.T(locale, key, nil)
}
