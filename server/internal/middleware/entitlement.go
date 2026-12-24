package middleware

import (
	"errors"
	"net/http"
	"strconv"

	"github.com/gin-gonic/gin"

	"github.com/wa-plus/wa-plus-extension/server/internal/models"
	"github.com/wa-plus/wa-plus-extension/server/internal/services"
)

// RequireFeature enforces that the plan of the workspace includes the requested feature for this user.
func RequireFeature(billing services.BillingService, featureKey string) gin.HandlerFunc {
	return func(c *gin.Context) {
		if billing == nil || featureKey == "" {
			c.Next()
			return
		}

		userVal, exists := c.Get(string(UserContextKey))
		if !exists {
			c.AbortWithStatusJSON(http.StatusUnauthorized, gin.H{
				"code":    http.StatusUnauthorized,
				"message": "Authentication required",
			})
			return
		}

		user, ok := userVal.(*models.User)
		if !ok || user == nil {
			c.AbortWithStatusJSON(http.StatusUnauthorized, gin.H{
				"code":    http.StatusUnauthorized,
				"message": "Invalid user context",
			})
			return
		}

		if user.TenantID == 0 {
			c.AbortWithStatusJSON(http.StatusPaymentRequired, gin.H{
				"code":    "UPGRADE_REQUIRED",
				"feature": featureKey,
				"message": "Please sign in and upgrade your plan to use this feature",
			})
			return
		}

		err := billing.CheckUserFeature(c.Request.Context(), user, featureKey)
		if err != nil {
			if errors.Is(err, services.ErrUpgradeRequired) {
				c.AbortWithStatusJSON(http.StatusPaymentRequired, gin.H{
					"code":    "UPGRADE_REQUIRED",
					"feature": featureKey,
					"message": "This feature requires a paid plan upgrade",
				})
				return
			}
			c.AbortWithStatusJSON(http.StatusInternalServerError, gin.H{
				"code":    http.StatusInternalServerError,
				"message": "Failed to verify plan entitlement",
			})
			return
		}

		c.Next()
	}
}

// AdminRequireFeature is the Admin Portal counterpart of RequireFeature: it runs after
// AdminAuthRequired and refuses sessions and API keys of a workspace whose plan does not include
// the feature. Platform super admins and exempt routes (see RouteExempt) are not affected.
func AdminRequireFeature(billing services.BillingService, featureKey string, exemptRoutes ...string) gin.HandlerFunc {
	return func(c *gin.Context) {
		scope, ok := GetAdminScope(c)
		if billing == nil || RouteExempt(c.Request.Method, c.FullPath(), exemptRoutes) || !ok || scope.IsSuperAdmin || scope.TenantID == nil || *scope.TenantID == 0 {
			c.Next()
			return
		}
		if err := billing.CheckFeature(c.Request.Context(), *scope.TenantID, featureKey); err != nil {
			if errors.Is(err, services.ErrUpgradeRequired) {
				c.AbortWithStatusJSON(http.StatusPaymentRequired, gin.H{
					"code":    "UPGRADE_REQUIRED",
					"feature": featureKey,
					"message": "This feature requires a paid plan upgrade",
				})
				return
			}
			c.AbortWithStatusJSON(http.StatusInternalServerError, gin.H{
				"code":    http.StatusInternalServerError,
				"message": "Failed to verify plan entitlement",
			})
			return
		}
		c.Next()
	}
}

// ExceptMethod runs the handler for every request that does not use the given HTTP method.
func ExceptMethod(method string, handler gin.HandlerFunc) gin.HandlerFunc {
	return func(c *gin.Context) {
		if c.Request.Method == method {
			c.Next()
			return
		}
		handler(c)
	}
}

// MeterAICredits checks and atomically deducts monthly AI credits before executing an AI endpoint.
func MeterAICredits(billing services.BillingService, feature string, cost int) gin.HandlerFunc {
	return func(c *gin.Context) {
		if billing == nil || cost <= 0 {
			c.Next()
			return
		}

		userVal, exists := c.Get(string(UserContextKey))
		if !exists {
			c.AbortWithStatusJSON(http.StatusUnauthorized, gin.H{
				"code":    http.StatusUnauthorized,
				"message": "Authentication required",
			})
			return
		}

		user, ok := userVal.(*models.User)
		if !ok || user == nil {
			c.AbortWithStatusJSON(http.StatusUnauthorized, gin.H{
				"code":    http.StatusUnauthorized,
				"message": "Invalid user context",
			})
			return
		}

		if user.TenantID == 0 {
			c.AbortWithStatusJSON(http.StatusPaymentRequired, gin.H{
				"code":    "UPGRADE_REQUIRED",
				"feature": feature,
				"message": "Please sign in to a workspace to use AI features",
			})
			return
		}

		remaining, limit, err := billing.ConsumeAICredits(c.Request.Context(), user.TenantID, user.ID, feature, cost)
		if err != nil {
			if errors.Is(err, services.ErrAIQuotaExceeded) || errors.Is(err, services.ErrUpgradeRequired) {
				c.AbortWithStatusJSON(http.StatusTooManyRequests, gin.H{
					"code":      "AI_QUOTA_EXCEEDED",
					"feature":   feature,
					"remaining": remaining,
					"limit":     limit,
					"message":   "Monthly AI credits limit reached. Please upgrade your plan.",
				})
				return
			}
			c.AbortWithStatusJSON(http.StatusInternalServerError, gin.H{
				"code":    http.StatusInternalServerError,
				"message": "Failed to verify AI credits quota",
			})
			return
		}

		c.Header("X-AI-Credits-Remaining", strconv.Itoa(remaining))
		c.Header("X-AI-Credits-Limit", strconv.Itoa(limit))
		c.Next()
	}
}
