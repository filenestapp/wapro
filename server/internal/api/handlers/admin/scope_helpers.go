package admin

import (
	"errors"

	"github.com/gin-gonic/gin"

	"github.com/wa-plus/wa-plus-extension/server/internal/api/response"
	"github.com/wa-plus/wa-plus-extension/server/internal/middleware"
)

func resolveScopedTenantID(c *gin.Context, raw string) (*uint, bool) {
	tenantID, err := middleware.ResolveAdminTenantScope(c, raw)
	if err == nil {
		return tenantID, true
	}
	handleScopeError(c, err)
	return nil, false
}

func requireScopedTenantID(c *gin.Context, raw string) (uint, bool) {
	tenantID, err := middleware.RequireAdminTenantScope(c, raw)
	if err == nil {
		return tenantID, true
	}
	handleScopeError(c, err)
	return 0, false
}

func ensureTenantAccess(c *gin.Context, tenantID uint) bool {
	if middleware.CanAdminAccessTenant(c, tenantID) {
		return true
	}
	response.Error(c, 403, 403, "Tenant access denied")
	return false
}

func handleScopeError(c *gin.Context, err error) {
	switch {
	case errors.Is(err, middleware.ErrAdminTenantForbidden):
		response.Error(c, 403, 403, "Tenant access denied")
	case errors.Is(err, middleware.ErrAdminTenantIDInvalid), errors.Is(err, middleware.ErrAdminTenantIDRequired):
		response.BadRequestError(c, err.Error())
	default:
		response.UnauthorizedError(c, "Admin authentication required")
	}
}
