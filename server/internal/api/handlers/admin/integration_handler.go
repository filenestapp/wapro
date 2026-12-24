package admin

import (
	"errors"
	"net/http"

	"github.com/gin-gonic/gin"

	"github.com/wa-plus/wa-plus-extension/server/internal/api/response"
	"github.com/wa-plus/wa-plus-extension/server/internal/services"
	"github.com/wa-plus/wa-plus-extension/server/internal/services/integrations"
)

const integrationFeature = "plugins_webhooks"

// IntegrationHandler shows administrators the team actions of a workspace (contract section 5).
type IntegrationHandler struct {
	service *integrations.Service
	billing services.BillingService
}

func NewIntegrationHandler(service *integrations.Service, billing services.BillingService) *IntegrationHandler {
	return &IntegrationHandler{service: service, billing: billing}
}

// ListActions lists the team actions that shared Flows and plugins can name.
func (h *IntegrationHandler) ListActions(c *gin.Context) {
	tenantID, ok := requireScopedTenantID(c, c.Query("tenantId"))
	if !ok {
		return
	}
	if err := h.billing.CheckFeature(c.Request.Context(), tenantID, integrationFeature); err != nil {
		adminIntegrationFailure(c, err)
		return
	}
	actions, err := h.service.TeamActions(c.Request.Context(), tenantID)
	if err != nil {
		adminIntegrationFailure(c, err)
		return
	}
	response.Success(c, actions)
}

func adminIntegrationFailure(c *gin.Context, err error) {
	var input *integrations.InputError
	switch {
	case errors.As(err, &input):
		response.BadRequestError(c, input.Error())
	case errors.Is(err, services.ErrUpgradeRequired):
		c.AbortWithStatusJSON(http.StatusPaymentRequired, gin.H{"code": "UPGRADE_REQUIRED", "feature": integrationFeature,
			"message": "This feature requires a paid plan upgrade"})
	case errors.Is(err, integrations.ErrUnavailable):
		c.AbortWithStatusJSON(http.StatusServiceUnavailable, gin.H{"code": "INTEGRATION_UNAVAILABLE",
			"message": "Integrations are not set up on this server", "data": nil})
	default:
		response.InternalServerError(c, "The team actions could not be read", err)
	}
}
