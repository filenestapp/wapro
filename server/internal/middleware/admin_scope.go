package middleware

import (
	"errors"
	"net/http"
	"strconv"
	"strings"

	"github.com/gin-gonic/gin"
	"gorm.io/gorm"

	"github.com/wa-plus/wa-plus-extension/server/internal/models"
)

var (
	ErrAdminScopeRequired    = errors.New("admin scope required")
	ErrAdminTenantForbidden  = errors.New("tenant access denied")
	ErrAdminTenantIDInvalid  = errors.New("invalid tenant id")
	ErrAdminTenantIDRequired = errors.New("tenant id required")
)

type AdminScope struct {
	User         *models.AdminUser
	IsSuperAdmin bool
	TenantID     *uint
}

func GetAdminScope(c *gin.Context) (*AdminScope, bool) {
	user, exists := GetAdminUser(c)
	if !exists || user == nil {
		return nil, false
	}

	scope := &AdminScope{
		User:         user,
		IsSuperAdmin: IsAdminSuperAdmin(user),
	}

	if apiKey, exists := GetAdminAPIKey(c); exists && apiKey != nil {
		scope.IsSuperAdmin = IsAdminSuperAdmin(user) && apiKey.TenantID == nil
		if apiKey.TenantID != nil {
			scope.TenantID = apiKey.TenantID
		}
		return scope, true
	}

	if !scope.IsSuperAdmin && user.TenantID != nil {
		scope.TenantID = user.TenantID
	}
	return scope, true
}

// AdminRequireWorkspace refuses administrators and API keys that have neither
// a workspace nor platform rights. It runs after AdminAuthRequired.
func AdminRequireWorkspace(exemptRoutes ...string) gin.HandlerFunc {
	return func(c *gin.Context) {
		scope, ok := GetAdminScope(c)
		if (ok && (scope.IsSuperAdmin || scope.TenantID != nil)) || exempt(c, exemptRoutes) {
			c.Next()
			return
		}
		c.AbortWithStatusJSON(http.StatusForbidden, gin.H{
			"error":   "forbidden",
			"message": "This administrator has no workspace",
		})
	}
}

func IsAdminSuperAdmin(user *models.AdminUser) bool {
	return user != nil && (user.IsSuperAdmin || user.Role == "super_admin")
}

func ResolveAdminTenantScope(c *gin.Context, raw string) (*uint, error) {
	scope, ok := GetAdminScope(c)
	if !ok {
		return nil, ErrAdminScopeRequired
	}

	if scope.IsSuperAdmin {
		trimmed := strings.TrimSpace(raw)
		if trimmed == "" {
			return nil, nil
		}
		tenantID, err := parseTenantID(trimmed)
		if err != nil {
			return nil, err
		}
		return &tenantID, nil
	}

	if scope.TenantID == nil {
		return nil, ErrAdminTenantForbidden
	}

	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return scope.TenantID, nil
	}

	tenantID, err := parseTenantID(trimmed)
	if err != nil {
		return nil, err
	}
	if tenantID != *scope.TenantID {
		return nil, ErrAdminTenantForbidden
	}
	return scope.TenantID, nil
}

func RequireAdminTenantScope(c *gin.Context, raw string) (uint, error) {
	tenantID, err := ResolveAdminTenantScope(c, raw)
	if err != nil {
		return 0, err
	}
	if tenantID == nil {
		return 0, ErrAdminTenantIDRequired
	}
	return *tenantID, nil
}

func CanAdminAccessTenant(c *gin.Context, tenantID uint) bool {
	scope, ok := GetAdminScope(c)
	if !ok {
		return false
	}
	if scope.IsSuperAdmin {
		return true
	}
	return scope.TenantID != nil && *scope.TenantID == tenantID
}

func ApplyAdminTenantScope(c *gin.Context, query *gorm.DB, column string) *gorm.DB {
	scope, ok := GetAdminScope(c)
	if !ok {
		return query.Where("1 = 0")
	}
	if scope.IsSuperAdmin {
		return query
	}
	if scope.TenantID == nil {
		return query.Where("1 = 0")
	}
	return query.Where(column+" = ?", *scope.TenantID)
}

func parseTenantID(raw string) (uint, error) {
	id, err := strconv.ParseUint(strings.TrimSpace(raw), 10, 64)
	if err != nil || id == 0 {
		return 0, ErrAdminTenantIDInvalid
	}
	return uint(id), nil
}
