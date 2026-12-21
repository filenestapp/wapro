package middleware

import (
	"net/http"
	"strings"

	"github.com/gin-gonic/gin"

	"github.com/wa-plus/wa-plus-extension/server/internal/api/response"
	"github.com/wa-plus/wa-plus-extension/server/internal/services"
)

// AuthResolver ensures each request is associated with an authenticated user/tenant pair.
func AuthResolver(authService *services.AuthService) gin.HandlerFunc {
	return func(c *gin.Context) {
		token := RequestAuthToken(c)

		if token == "" {
			response.UnauthorizedError(c, "error.auth.missingToken")
			return
		}

		user, tenant, err := authService.AuthenticateToken(c.Request.Context(), token)
		if err != nil {
			status := http.StatusUnauthorized
			if err != services.ErrInvalidToken {
				status = http.StatusInternalServerError
			}
			response.Error(c, status, http.StatusUnauthorized, "error.auth.invalidToken")
			return
		}

		c.Set(string(UserContextKey), user)
		c.Set(string(TenantContextKey), tenant)
		c.Next()
	}
}

// RequestAuthToken uses the same header precedence for HTTP and WebSocket upgrades.
func RequestAuthToken(c *gin.Context) string {
	if token := extractBearerToken(c.GetHeader("Authorization")); token != "" {
		return token
	}
	return c.Query("token")
}

func extractBearerToken(header string) string {
	value := strings.TrimSpace(header)
	if value == "" {
		return ""
	}
	parts := strings.SplitN(value, " ", 2)
	if len(parts) == 2 && strings.EqualFold(parts[0], "Bearer") {
		return strings.TrimSpace(parts[1])
	}
	return value
}
