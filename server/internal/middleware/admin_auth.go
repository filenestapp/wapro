package middleware

import (
	"errors"
	"net/http"
	"strings"

	"github.com/gin-gonic/gin"

	"github.com/wa-plus/wa-plus-extension/server/internal/api/response"
	"github.com/wa-plus/wa-plus-extension/server/internal/models"
	"github.com/wa-plus/wa-plus-extension/server/internal/services"
)

type AdminContextKey string

const (
	AdminUserContextKey   AdminContextKey = "admin_user"
	AdminAPIKeyContextKey AdminContextKey = "admin_api_key"
)

// AdminAuthRequired middleware for admin authentication
func AdminAuthRequired(adminService *services.AdminAuthService) gin.HandlerFunc {
	return func(c *gin.Context) {
		if apiKeyValue := extractAdminAPIKey(c); apiKeyValue != "" {
			user, apiKey, err := adminService.ValidateAPIKey(c.Request.Context(), apiKeyValue)
			if errors.Is(err, services.ErrInvalidAPIKey) {
				c.AbortWithStatusJSON(http.StatusUnauthorized, gin.H{
					"error":   "unauthorized",
					"message": "Invalid or expired API key",
				})
				return
			}
			if err != nil {
				response.InternalServerError(c, "Something went wrong. Please try again later.", err)
				return
			}

			if apiKey.TenantID != nil {
				scopedUser := *user
				scopedUser.TenantID = apiKey.TenantID
				scopedUser.Tenant = apiKey.Tenant
				scopedUser.IsSuperAdmin = false
				if scopedUser.Role == "super_admin" {
					scopedUser.Role = "admin"
				}
				user = &scopedUser
			}

			c.Set(string(AdminUserContextKey), user)
			c.Set(string(AdminAPIKeyContextKey), apiKey)
			c.Next()
			return
		}

		token := extractAdminBearerToken(c.GetHeader("Authorization"))
		if token == "" {
			c.AbortWithStatusJSON(http.StatusUnauthorized, gin.H{
				"error":   "unauthorized",
				"message": "Missing authorization token",
			})
			return
		}

		user, err := adminService.ValidateSession(c.Request.Context(), token)
		if errors.Is(err, services.ErrInvalidSession) {
			c.AbortWithStatusJSON(http.StatusUnauthorized, gin.H{
				"error":   "unauthorized",
				"message": "Invalid or expired token",
			})
			return
		}
		if err != nil {
			// The Admin Portal ends the session on 401.
			response.InternalServerError(c, "Something went wrong. Please try again later.", err)
			return
		}

		if !user.IsActive {
			c.AbortWithStatusJSON(http.StatusUnauthorized, gin.H{
				"error":   "unauthorized",
				"message": "User account is disabled",
			})
			return
		}

		c.Set(string(AdminUserContextKey), user)
		c.Next()
	}
}

// AdminPermissionRequired middleware for checking specific permissions
func AdminPermissionRequired(adminService *services.AdminAuthService, permission string) gin.HandlerFunc {
	return func(c *gin.Context) {
		userInterface, exists := c.Get(string(AdminUserContextKey))
		if !exists {
			c.AbortWithStatusJSON(http.StatusUnauthorized, gin.H{
				"error":   "unauthorized",
				"message": "Admin authentication required",
			})
			return
		}

		user, ok := userInterface.(*models.AdminUser)
		if !ok {
			c.AbortWithStatusJSON(http.StatusInternalServerError, gin.H{
				"error":   "internal_error",
				"message": "Invalid user context",
			})
			return
		}

		hasPermission, err := adminService.CheckPermission(c.Request.Context(), user.ID, permission)
		if apiKey, ok := GetAdminAPIKey(c); ok {
			hasPermission, err = adminService.CheckAPIKeyPermission(apiKey, permission)
		}
		if err != nil {
			c.AbortWithStatusJSON(http.StatusInternalServerError, gin.H{
				"error":   "internal_error",
				"message": "Failed to check permissions",
			})
			return
		}

		if !hasPermission {
			c.AbortWithStatusJSON(http.StatusForbidden, gin.H{
				"error":   "forbidden",
				"message": "Insufficient permissions",
			})
			return
		}

		c.Next()
	}
}

// AdminRoleRequired middleware for checking specific roles
func AdminRoleRequired(roles ...string) gin.HandlerFunc {
	return func(c *gin.Context) {
		scope, exists := GetAdminScope(c)
		if !exists || scope.User == nil {
			c.AbortWithStatusJSON(http.StatusUnauthorized, gin.H{
				"error":   "unauthorized",
				"message": "Admin authentication required",
			})
			return
		}

		// Check if user has any of the required roles
		hasRole := false
		for _, role := range roles {
			if role == "super_admin" {
				hasRole = scope.IsSuperAdmin
			} else if scope.User.Role == role {
				hasRole = true
			}
			if hasRole {
				break
			}
		}

		if !hasRole {
			c.AbortWithStatusJSON(http.StatusForbidden, gin.H{
				"error":   "forbidden",
				"message": "Insufficient role permissions",
			})
			return
		}

		c.Next()
	}
}

// GetAdminUser helper to get admin user from context
func GetAdminUser(c *gin.Context) (*models.AdminUser, bool) {
	userInterface, exists := c.Get(string(AdminUserContextKey))
	if !exists {
		return nil, false
	}

	user, ok := userInterface.(*models.AdminUser)
	return user, ok
}

func GetAdminAPIKey(c *gin.Context) (*models.AdminAPIKey, bool) {
	apiKeyInterface, exists := c.Get(string(AdminAPIKeyContextKey))
	if !exists {
		return nil, false
	}

	apiKey, ok := apiKeyInterface.(*models.AdminAPIKey)
	return apiKey, ok
}

// extractBearerToken extracts token from Authorization header
func extractAdminBearerToken(authHeader string) string {
	if authHeader == "" {
		return ""
	}

	parts := strings.SplitN(authHeader, " ", 2)
	if len(parts) != 2 || !strings.EqualFold(parts[0], "bearer") {
		return ""
	}

	return parts[1]
}

func extractAdminAPIKey(c *gin.Context) string {
	if apiKey := strings.TrimSpace(c.GetHeader("X-Admin-API-Key")); apiKey != "" {
		return apiKey
	}

	authHeader := c.GetHeader("Authorization")
	if authHeader == "" {
		return ""
	}

	parts := strings.SplitN(authHeader, " ", 2)
	if len(parts) != 2 {
		return ""
	}
	scheme := strings.TrimSpace(parts[0])
	value := strings.TrimSpace(parts[1])
	if strings.EqualFold(scheme, "apikey") {
		return value
	}
	if strings.EqualFold(scheme, "bearer") && strings.HasPrefix(value, "wak_") {
		return value
	}
	return ""
}
