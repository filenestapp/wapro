package extension

import (
	"errors"
	"io"
	"net/http"

	"github.com/gin-gonic/gin"

	"github.com/wa-plus/wa-plus-extension/server/internal/api/response"
	"github.com/wa-plus/wa-plus-extension/server/internal/i18n"
	"github.com/wa-plus/wa-plus-extension/server/internal/models"
	"github.com/wa-plus/wa-plus-extension/server/internal/services"
)

type BillingHandler struct {
	billing    services.BillingService
	files      services.FileUploadService
	translator *i18n.Manager
	AbstractHandler
}

func NewBillingHandler(billing services.BillingService, files services.FileUploadService, translator *i18n.Manager) *BillingHandler {
	return &BillingHandler{
		billing:         billing,
		files:           files,
		translator:      translator,
		AbstractHandler: *NewAbstractHandler(translator),
	}
}

func (h *BillingHandler) ListPlans(c *gin.Context) {
	if h.billing == nil {
		response.Success(c, []services.PlanDTO{})
		return
	}
	plans, err := h.billing.ListPlans(c.Request.Context())
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}
	response.Success(c, plans)
}

func (h *BillingHandler) GetSubscription(c *gin.Context) {
	user := h.mustUser(c)
	if user == nil {
		return
	}
	if h.billing == nil {
		response.Error(c, http.StatusServiceUnavailable, http.StatusServiceUnavailable, "Billing service unavailable")
		return
	}
	snapshot, err := h.billing.GetUserSubscriptionSnapshot(c.Request.Context(), user)
	if err == nil {
		snapshot, err = services.WithStorageUsed(c.Request.Context(), snapshot, h.files)
	}
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}
	response.Success(c, snapshot)
}

// ownerOnly refuses everyone except the workspace owner, who pays for the plan.
func (h *BillingHandler) ownerOnly(c *gin.Context, user *models.User) bool {
	if models.IsAccountOwner(user) {
		return true
	}
	c.JSON(http.StatusForbidden, gin.H{
		"code":    "OWNER_REQUIRED",
		"message": "Only the workspace owner can manage billing. Please contact your administrator.",
	})
	return false
}

func (h *BillingHandler) CreateCheckoutSession(c *gin.Context) {
	user := h.mustUser(c)
	if user == nil {
		return
	}
	if h.billing == nil {
		response.Error(c, http.StatusServiceUnavailable, http.StatusServiceUnavailable, "Billing service unavailable")
		return
	}
	if user.TenantID == 0 {
		response.Error(c, http.StatusBadRequest, http.StatusBadRequest, "Please sign in to a workspace before subscribing")
		return
	}
	if !h.ownerOnly(c, user) {
		return
	}

	var req services.CheckoutSessionRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequestError(c, err.Error())
		return
	}

	checkoutURL, err := h.billing.CreateCheckoutSession(c.Request.Context(), user.TenantID, req)
	if err != nil {
		switch {
		case errors.Is(err, services.ErrStripeNotConfigured):
			response.Error(c, http.StatusServiceUnavailable, http.StatusServiceUnavailable, err.Error())
		case errors.Is(err, services.ErrPlanNotFound), errors.Is(err, services.ErrInvalidSeatCount),
			errors.Is(err, services.ErrPlanUnchanged), errors.Is(err, services.ErrYearlyPlanOnly):
			response.BadRequestError(c, err.Error())
		case errors.Is(err, services.ErrSeatChangeScheduled):
			c.AbortWithStatusJSON(http.StatusConflict, gin.H{"code": "SEAT_CHANGE_SCHEDULED",
				"message": "A change of your plan is already scheduled. Remove it in the billing portal first."})
		case errors.Is(err, services.ErrBusinessPlanActive):
			c.AbortWithStatusJSON(http.StatusConflict, gin.H{"code": "BUSINESS_PLAN_ACTIVE",
				"message": "Your Business plan is still running. You can choose Pro or Business again after it has ended. To end it, cancel the renewal in the billing portal."})
		case errors.Is(err, services.ErrPaymentDue):
			c.AbortWithStatusJSON(http.StatusConflict, gin.H{"code": "SUBSCRIPTION_PAYMENT_DUE",
				"message": "Your last payment is not complete. If it is still being processed, try again later. If not, pay it in the billing portal first."})
		default:
			response.InternalServerError(c, "Failed to create checkout session", err)
		}
		return
	}

	response.Success(c, gin.H{
		"checkoutUrl": checkoutURL,
	})
}

func (h *BillingHandler) CreatePortalSession(c *gin.Context) {
	user := h.mustUser(c)
	if user == nil {
		return
	}
	if h.billing == nil {
		response.Error(c, http.StatusServiceUnavailable, http.StatusServiceUnavailable, "Billing service unavailable")
		return
	}
	if user.TenantID == 0 {
		response.BadRequestError(c, "Workspace account is required")
		return
	}
	if !h.ownerOnly(c, user) {
		return
	}

	var req struct {
		ReturnURL string `json:"returnUrl"`
	}
	_ = c.ShouldBindJSON(&req)

	portalURL, err := h.billing.CreatePortalSession(c.Request.Context(), user.TenantID, req.ReturnURL)
	if err != nil {
		switch {
		case errors.Is(err, services.ErrStripeNotConfigured):
			response.Error(c, http.StatusServiceUnavailable, http.StatusServiceUnavailable, err.Error())
		case errors.Is(err, services.ErrNoStripeCustomer):
			response.BadRequestError(c, err.Error())
		default:
			response.InternalServerError(c, "Failed to create billing portal session", err)
		}
		return
	}

	response.Success(c, gin.H{
		"portalUrl": portalURL,
	})
}

func (h *BillingHandler) HandleStripeWebhook(c *gin.Context) {
	if h.billing == nil {
		response.Error(c, http.StatusServiceUnavailable, http.StatusServiceUnavailable, "Billing service unavailable")
		return
	}

	rawBody, err := io.ReadAll(io.LimitReader(c.Request.Body, 1<<20))
	if err != nil {
		response.BadRequestError(c, "Failed to read webhook body")
		return
	}

	sigHeader := c.GetHeader("Stripe-Signature")
	if err := h.billing.HandleStripeWebhook(c.Request.Context(), rawBody, sigHeader); err != nil {
		response.BadRequestError(c, err.Error())
		return
	}

	c.JSON(http.StatusOK, gin.H{"received": true})
}
