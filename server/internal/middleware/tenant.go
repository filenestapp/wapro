package middleware

import (
	"errors"
	"strings"

	"github.com/gin-gonic/gin"

	"github.com/wa-plus/wa-plus-extension/server/internal/api/response"
	"github.com/wa-plus/wa-plus-extension/server/internal/services"
)

// websocketUpgrades are the WebSocket upgrade routes. A browser socket cannot
// set an Authorization header, so only these also take the token from the
// query string.
var websocketUpgrades = map[string]bool{
	"/api/ws": true,
	"/ws":     true,
}

// AuthResolver ensures each request is associated with an authenticated user/tenant pair.
// The token comes from the Authorization header; only a WebSocket upgrade may send it in
// the query string.
func AuthResolver(authService *services.AuthService) gin.HandlerFunc {
	return func(c *gin.Context) {
		requestToken := RequestAuthToken
		if websocketUpgrades[c.FullPath()] {
			requestToken = RequestWebSocketAuthToken
		}

		token := requestToken(c)

		if token == "" {
			response.UnauthorizedError(c, "error.auth.missingToken")
			return
		}

		user, tenant, err := authService.AuthenticateToken(c.Request.Context(), token)
		if errors.Is(err, services.ErrInvalidToken) {
			response.UnauthorizedError(c, "error.auth.invalidToken")
			return
		}
		if err != nil {
			// Clients end the sign-in on 401 and on the message of an invalid token.
			response.InternalServerError(c, "Something went wrong. Please try again later.", err)
			return
		}

		c.Set(string(UserContextKey), user)
		c.Set(string(TenantContextKey), tenant)
		c.Next()
	}
}

// RequestAuthToken reads the token of an ordinary HTTP request. Only the
// Authorization header is accepted: a query token sits in URLs, which logs,
// proxies and browser history keep.
func RequestAuthToken(c *gin.Context) string {
	return extractBearerToken(c.GetHeader("Authorization"))
}

// RequestWebSocketAuthToken reads the token of a WebSocket upgrade. The
// Authorization header wins when present; otherwise the token query is used.
func RequestWebSocketAuthToken(c *gin.Context) string {
	if token := RequestAuthToken(c); token != "" {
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
