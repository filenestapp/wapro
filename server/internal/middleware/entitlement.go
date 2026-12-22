package middleware

import (
	"errors"
	"net/http"
	"strconv"

	"github.com/gin-gonic/gin"

	"github.com/wa-plus/wa-plus-extension/server/internal/models"
	"github.com/wa-plus/wa-plus-extension/server/internal/services"
)

// RequireFeature enforces that the authenticated user's tenant plan includes the requested feature.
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

		err := billing.CheckFeature(c.Request.Context(), user.TenantID, featureKey)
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
