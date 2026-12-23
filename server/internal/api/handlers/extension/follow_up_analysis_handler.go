package extension

import (
	"context"
	"errors"
	"io"
	"net/http"
	"strconv"
	"sync"
	"time"

	"github.com/gin-gonic/gin"

	"github.com/wa-plus/wa-plus-extension/server/internal/api/response"
	"github.com/wa-plus/wa-plus-extension/server/internal/logger"
	"github.com/wa-plus/wa-plus-extension/server/internal/middleware"
	"github.com/wa-plus/wa-plus-extension/server/internal/models"
	"github.com/wa-plus/wa-plus-extension/server/internal/services"
)

const (
	followUpFeature = "ai.follow_up"
	// followUpCredits is the price of one successful batch.
	followUpCredits = 2
	// FollowUpBudget covers reading the body, two AI calls and the deduction. The proxy closes after 60 seconds.
	FollowUpBudget = 55 * time.Second
	// FollowUpMaxBody is about twice the largest valid body.
	FollowUpMaxBody = 512 << 10

	followUpRequestsPerMinute = 20
)

// FollowUpAnalysisHandler deducts credits only after a successful analysis, unlike MeterAICredits.
type FollowUpAnalysisHandler struct {
	service services.FollowUpAnalysisService
	billing services.BillingService

	mu      sync.Mutex
	windows map[string]*followUpWindow
}

type followUpWindow struct {
	count int
	ends  time.Time
}

func NewFollowUpAnalysisHandler(service services.FollowUpAnalysisService, billing services.BillingService) *FollowUpAnalysisHandler {
	return &FollowUpAnalysisHandler{service: service, billing: billing, windows: map[string]*followUpWindow{}}
}

// Limit allows 20 requests per minute and IP address. Unlike the shared limiter it tells the client how long to wait.
func (h *FollowUpAnalysisHandler) Limit(c *gin.Context) {
	wait := h.wait(c.ClientIP(), time.Now())
	if wait == 0 {
		c.Next()
		return
	}
	c.Header("Retry-After", strconv.Itoa(wait))
	c.AbortWithStatusJSON(http.StatusTooManyRequests, gin.H{
		"code":              http.StatusTooManyRequests,
		"data":              nil,
		"message":           "Too many requests",
		"retryAfterSeconds": wait,
	})
}

// wait counts a request and returns the seconds until the next one is allowed, or 0.
func (h *FollowUpAnalysisHandler) wait(ip string, now time.Time) int {
	h.mu.Lock()
	defer h.mu.Unlock()
	if len(h.windows) > 1024 {
		for key, window := range h.windows {
			if !now.Before(window.ends) {
				delete(h.windows, key)
			}
		}
	}
	window := h.windows[ip]
	if window == nil || !now.Before(window.ends) {
		window = &followUpWindow{ends: now.Add(time.Minute)}
		h.windows[ip] = window
	}
	if window.count >= followUpRequestsPerMinute {
		return int((window.ends.Sub(now) + time.Second - 1) / time.Second)
	}
	window.count++
	return 0
}

func followUpQuota(c *gin.Context, remaining, limit int) {
	c.AbortWithStatusJSON(http.StatusTooManyRequests, gin.H{
		"code":      "AI_QUOTA_EXCEEDED",
		"feature":   followUpFeature,
		"remaining": remaining,
		"limit":     limit,
		"message":   "Monthly AI credits limit reached. Please upgrade your plan.",
	})
}

// Analyze handles POST /user/ai/follow-up/analyze.
func (h *FollowUpAnalysisHandler) Analyze(c *gin.Context) {
	value, _ := c.Get(string(middleware.UserContextKey))
	user, _ := value.(*models.User)
	if user == nil {
		response.UnauthorizedError(c, "Authentication required")
		return
	}
	// A client that leaves after sending the body does not stop the analysis or its deduction.
	ctx, cancel := context.WithTimeout(context.WithoutCancel(c.Request.Context()), FollowUpBudget)
	defer cancel()

	body, err := io.ReadAll(c.Request.Body)
	var req services.FollowUpRequest
	if err == nil {
		req, err = services.ParseFollowUpRequest(body, time.Now())
	}
	if err != nil {
		response.BadRequestError(c, "Invalid follow-up analysis request")
		return
	}

	if user.TenantID == 0 {
		c.AbortWithStatusJSON(http.StatusPaymentRequired, gin.H{
			"code":    "UPGRADE_REQUIRED",
			"feature": followUpFeature,
			"message": "Please sign in to a workspace to use AI features",
		})
		return
	}
	if h.billing == nil || h.service == nil {
		response.Error(c, http.StatusInternalServerError, http.StatusInternalServerError, "Failed to verify AI credits quota")
		return
	}
	snapshot, err := h.billing.GetSubscriptionSnapshot(ctx, user.TenantID)
	if err != nil {
		logger.Error("Follow-up analysis: credits could not be read", map[string]interface{}{"error": logger.SafeErrorText(err)})
		response.Error(c, http.StatusInternalServerError, http.StatusInternalServerError, "Failed to verify AI credits quota")
		return
	}
	if !snapshot.Features["ai"] {
		followUpQuota(c, 0, snapshot.AICreditsLimit)
		return
	}
	if snapshot.AICreditsRemaining < followUpCredits {
		followUpQuota(c, snapshot.AICreditsRemaining, snapshot.AICreditsLimit)
		return
	}

	chats, err := h.service.Analyze(ctx, req)
	if err != nil {
		c.AbortWithStatusJSON(http.StatusBadGateway, gin.H{
			"code":    "FOLLOW_UP_ANALYSIS_FAILED",
			"message": services.AIErrorMessage(err),
		})
		return
	}

	remaining, limit, err := h.billing.ConsumeAICredits(ctx, user.TenantID, user.ID, followUpFeature, followUpCredits)
	if errors.Is(err, services.ErrAIQuotaExceeded) || errors.Is(err, services.ErrUpgradeRequired) {
		// Other requests used the balance during the analysis. This one stays unbilled.
		followUpQuota(c, remaining, limit)
		return
	}
	if err != nil {
		logger.Error("Follow-up analysis: credits could not be deducted", map[string]interface{}{"error": logger.SafeErrorText(err)})
		response.Error(c, http.StatusInternalServerError, http.StatusInternalServerError, "Failed to deduct AI credits")
		return
	}
	c.Header("X-AI-Credits-Remaining", strconv.Itoa(remaining))
	c.Header("X-AI-Credits-Limit", strconv.Itoa(limit))
	response.Success(c, gin.H{"creditsCharged": followUpCredits, "chats": chats})
}
