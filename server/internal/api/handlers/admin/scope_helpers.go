package admin

import (
	"errors"
	"strconv"

	"github.com/gin-gonic/gin"

	"github.com/wa-plus/wa-plus-extension/server/internal/api/response"
	"github.com/wa-plus/wa-plus-extension/server/internal/middleware"
	"github.com/wa-plus/wa-plus-extension/server/internal/services"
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

// userInTenant reports whether the user belongs to the workspace.
// Without a workspace, a platform administrator can choose any user.
func userInTenant(c *gin.Context, contacts services.AdminContactService, userID uint, tenantID *uint) (bool, error) {
	if tenantID == nil {
		return true, nil
	}
	return contacts.WhatsAppUserBelongsToTenant(c.Request.Context(), userID, *tenantID)
}

// idParam reads the numeric ID of the path.
func idParam(c *gin.Context, message string) (uint, bool) {
	id, err := strconv.ParseUint(c.Param("id"), 10, 32)
	if err != nil || id == 0 {
		response.BadRequestError(c, message)
		return 0, false
	}
	return uint(id), true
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
