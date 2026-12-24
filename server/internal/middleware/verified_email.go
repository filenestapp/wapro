package middleware

import (
	"context"
	"net/http"
	"strings"

	"github.com/gin-gonic/gin"

	"github.com/wa-plus/wa-plus-extension/server/internal/models"
	"github.com/wa-plus/wa-plus-extension/server/internal/services"
)

// VerifiedEmailChecker decides whether a workspace may use features that need a verified
// account email (issue #64). *services.AuthService implements it.
type VerifiedEmailChecker interface {
	RequireVerifiedEmail() bool
	TenantEmailVerified(ctx context.Context, tenantID uint) (bool, error)
}

func abortEmailVerificationRequired(c *gin.Context) {
	status, code, message, _, _ := services.AuthErrorPayload(services.ErrEmailVerificationRequired)
	c.AbortWithStatusJSON(status, gin.H{"code": code, "message": message})
}

// exempt reports whether the matched route is listed: an entry ending in "/*" matches the
// routes below it, any other entry only that exact route. Unmatched requests (404) have an
// empty FullPath and are never exempt.
func exempt(c *gin.Context, routes []string) bool {
	return VerifiedEmailExempt(c.FullPath(), routes)
}

// VerifiedEmailExempt reports whether the route pattern path is covered by routes.
func VerifiedEmailExempt(path string, routes []string) bool {
	for _, r := range routes {
		if prefix, ok := strings.CutSuffix(r, "/*"); ok {
			if strings.HasPrefix(path, prefix+"/") {
				return true
			}
		} else if path == r {
			return true
		}
	}
	return false
}

// RouteExempt is VerifiedEmailExempt for routes that may start with an HTTP method, for example
// "DELETE /admin/users/:id". Such an entry covers only requests with that method.
func RouteExempt(method, path string, routes []string) bool {
	for _, r := range routes {
		if m, pattern, ok := strings.Cut(r, " "); ok {
			if m != method {
				continue
			}
			r = pattern
		}
		if VerifiedEmailExempt(path, []string{r}) {
			return true
		}
	}
	return false
}

// RequireVerifiedEmail refuses extension JWT requests from workspaces whose account email is
// not verified, while the server enforces verification. It runs after AuthResolver. Guests
// (tenant 0) pass through to the existing entitlement checks (402 UPGRADE_REQUIRED). Exempt
// routes (for example the auth and billing routes a client needs in order to verify) are always
// allowed.
func RequireVerifiedEmail(checker VerifiedEmailChecker, exemptRoutes ...string) gin.HandlerFunc {
	return func(c *gin.Context) {
		if checker == nil || !checker.RequireVerifiedEmail() || exempt(c, exemptRoutes) {
			c.Next()
			return
		}
		userVal, _ := c.Get(string(UserContextKey))
		user, _ := userVal.(*models.User)
		if user == nil || user.TenantID == 0 {
			c.Next()
			return
		}
		verified, err := checker.TenantEmailVerified(c.Request.Context(), user.TenantID)
		if err != nil {
			c.AbortWithStatusJSON(http.StatusInternalServerError, gin.H{
				"code":    http.StatusInternalServerError,
				"message": "Failed to check email verification",
			})
			return
		}
		if !verified {
			abortEmailVerificationRequired(c)
			return
		}
		c.Next()
	}
}

// AdminRequireVerifiedEmail is the Admin Portal counterpart: it runs after AdminAuthRequired
// and refuses sessions and API keys scoped to a workspace whose account email is not verified.
// Platform super admins and admins without a workspace are not affected.
func AdminRequireVerifiedEmail(checker VerifiedEmailChecker, exemptRoutes ...string) gin.HandlerFunc {
	return func(c *gin.Context) {
		if checker == nil || !checker.RequireVerifiedEmail() || exempt(c, exemptRoutes) {
			c.Next()
			return
		}
		scope, ok := GetAdminScope(c)
		if !ok || scope.IsSuperAdmin || scope.TenantID == nil || *scope.TenantID == 0 {
			c.Next()
			return
		}
		verified, err := checker.TenantEmailVerified(c.Request.Context(), *scope.TenantID)
		if err != nil {
			c.AbortWithStatusJSON(http.StatusInternalServerError, gin.H{
				"error":   "internal_error",
				"message": "Failed to check email verification",
			})
			return
		}
		if !verified {
			abortEmailVerificationRequired(c)
			return
		}
		c.Next()
	}
}

// RequireWorkspaceWhenVerifying refuses guests (tenant 0) while verification is enforced: routes
// such as the wapro-app command bridge are for a signed-in, verified account only, and guests
// otherwise pass RequireVerifiedEmail. Guests get the usual 402 UPGRADE_REQUIRED.
func RequireWorkspaceWhenVerifying(checker VerifiedEmailChecker) gin.HandlerFunc {
	return func(c *gin.Context) {
		if checker == nil || !checker.RequireVerifiedEmail() {
			c.Next()
			return
		}
		userVal, _ := c.Get(string(UserContextKey))
		if user, _ := userVal.(*models.User); user == nil || user.TenantID == 0 {
			c.AbortWithStatusJSON(http.StatusPaymentRequired, gin.H{
				"code":    "UPGRADE_REQUIRED",
				"message": "Please sign in to use this feature",
			})
			return
		}
		c.Next()
	}
}
