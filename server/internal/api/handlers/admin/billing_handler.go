package admin

import (
	"errors"
	"log"
	"net/http"

	"github.com/gin-gonic/gin"

	"github.com/wa-plus/wa-plus-extension/server/internal/api/response"
	"github.com/wa-plus/wa-plus-extension/server/internal/i18n"
	"github.com/wa-plus/wa-plus-extension/server/internal/middleware"
	"github.com/wa-plus/wa-plus-extension/server/internal/services"
)

type AdminBillingHandler struct {
	authService    *services.AuthService
	billingService services.BillingService
	files          services.FileUploadService
	translator     *i18n.Manager
}

func NewAdminBillingHandler(
	authService *services.AuthService,
	billingService services.BillingService,
	files services.FileUploadService,
	translator *i18n.Manager,
) *AdminBillingHandler {
	return &AdminBillingHandler{
		authService:    authService,
		billingService: billingService,
		files:          files,
		translator:     translator,
	}
}

func (h *AdminBillingHandler) Register(c *gin.Context) {
	if h.authService == nil {
		response.Error(c, http.StatusServiceUnavailable, http.StatusServiceUnavailable, "Registration unavailable")
		return
	}

	var req services.SelfServeRegisterRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequestError(c, err.Error())
		return
	}

	res, err := h.authService.RegisterSelfServe(c.Request.Context(), req)
	if err != nil {
		if status, code, message, _, ok := services.AuthErrorPayload(err); ok {
			c.AbortWithStatusJSON(status, gin.H{"code": code, "message": message})
			return
		}
		switch {
		case errors.Is(err, services.ErrEmailExists):
			response.Error(c, http.StatusConflict, http.StatusConflict, "Email is already registered")
		case errors.Is(err, services.ErrWeakPassword):
			response.BadRequestError(c, err.Error())
		default:
			response.InternalServerError(c, "Failed to register workspace", err)
		}
		return
	}

	token := res.AdminToken
	if token == "" {
		// The workspace exists, but its credentials changed before an admin session could be
		// issued (for example a concurrent password reset): never hand out the extension JWT as an
		// Admin Portal session.
		c.AbortWithStatusJSON(http.StatusConflict, gin.H{"code": "SIGN_IN_REQUIRED", "message": "Your workspace was created. Sign in to continue."})
		return
	}
	response.Success(c, gin.H{
		"token":        token,
		"extensionJwt": res.Token,
		"tenant":       res.Tenant,
		"user": gin.H{
			"id":          res.User.ID,
			"email":       res.User.Email,
			"displayName": res.User.DisplayName,
			"role":        "admin",
			"tenantId":    res.Tenant.ID,
			"tenantCode":  res.Tenant.Code,
			"tenantName":  res.Tenant.Name,
		},
		"subscription": res.Subscription,
	})
}

func (h *AdminBillingHandler) GetSubscription(c *gin.Context) {
	if h.billingService == nil {
		response.Error(c, http.StatusServiceUnavailable, http.StatusServiceUnavailable, "Billing service unavailable")
		return
	}
	tenantID, ok := requireScopedTenantID(c, c.Query("tenantId"))
	if !ok {
		return
	}

	snapshot, err := h.billingService.GetSubscriptionSnapshot(c.Request.Context(), tenantID)
	if err == nil {
		snapshot, err = services.WithStorageUsed(c.Request.Context(), snapshot, h.files)
	}
	if err != nil {
		response.InternalServerError(c, "Failed to load subscription", err)
		return
	}
	response.Success(c, snapshot)
}

// payingTenantID returns the workspace whose plan the administrator may change. The Stripe pages can
// charge the saved card of the workspace, so nobody opens them for another one.
func payingTenantID(c *gin.Context) (uint, bool) {
	tenantID, ok := requireScopedTenantID(c, c.Query("tenantId"))
	if !ok {
		return 0, false
	}
	admin, _ := middleware.GetAdminUser(c)
	if middleware.IsAdminSuperAdmin(admin) && (admin.TenantID == nil || *admin.TenantID != tenantID) {
		response.Error(c, http.StatusForbidden, http.StatusForbidden, "Only an administrator of the workspace can change its plan")
		return 0, false
	}
	return tenantID, true
}

func (h *AdminBillingHandler) CreateCheckoutSession(c *gin.Context) {
	if h.billingService == nil {
		response.Error(c, http.StatusServiceUnavailable, http.StatusServiceUnavailable, "Billing service unavailable")
		return
	}
	tenantID, ok := payingTenantID(c)
	if !ok {
		return
	}

	var req services.CheckoutSessionRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequestError(c, err.Error())
		return
	}

	checkoutURL, err := h.billingService.CreateCheckoutSession(c.Request.Context(), tenantID, req)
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
	response.Success(c, gin.H{"checkoutUrl": checkoutURL})
}

func (h *AdminBillingHandler) CreatePortalSession(c *gin.Context) {
	if h.billingService == nil {
		response.Error(c, http.StatusServiceUnavailable, http.StatusServiceUnavailable, "Billing service unavailable")
		return
	}
	tenantID, ok := payingTenantID(c)
	if !ok {
		return
	}

	var req struct {
		ReturnURL string `json:"returnUrl"`
	}
	_ = c.ShouldBindJSON(&req)

	portalURL, err := h.billingService.CreatePortalSession(c.Request.Context(), tenantID, req.ReturnURL)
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
	response.Success(c, gin.H{"portalUrl": portalURL})
}

// ChangeSeats answers with the Stripe page that confirms a new total of Business seats.
func (h *AdminBillingHandler) ChangeSeats(c *gin.Context) {
	if h.billingService == nil {
		response.Error(c, http.StatusServiceUnavailable, http.StatusServiceUnavailable, "Billing service unavailable")
		return
	}
	tenantID, ok := payingTenantID(c)
	if !ok {
		return
	}

	var req services.SeatChangeRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequestError(c, err.Error())
		return
	}

	portalURL, err := h.billingService.CreateSeatChangeSession(c.Request.Context(), tenantID, req)
	if err != nil {
		switch {
		case errors.Is(err, services.ErrStripeNotConfigured):
			response.Error(c, http.StatusServiceUnavailable, http.StatusServiceUnavailable, err.Error())
		case errors.Is(err, services.ErrStripeUnreadable):
			log.Printf("ERROR billing: seats of tenant %d: %v", tenantID, err)
			response.Error(c, http.StatusServiceUnavailable, http.StatusServiceUnavailable, "Stripe could not be reached. Try again later.")
		case errors.Is(err, services.ErrInvalidSeatCount):
			response.BadRequestError(c, err.Error())
		case errors.Is(err, services.ErrUpgradeRequired):
			c.AbortWithStatusJSON(http.StatusPaymentRequired, gin.H{"code": "UPGRADE_REQUIRED", "feature": "extra_seats",
				"message": "Extra seats need a paid Business plan."})
		case errors.Is(err, services.ErrSeatChangeScheduled):
			c.AbortWithStatusJSON(http.StatusConflict, gin.H{"code": "SEAT_CHANGE_SCHEDULED",
				"message": "A change of your plan is already scheduled. Remove it in the billing portal first."})
		case errors.Is(err, services.ErrSubscriptionChanged):
			c.AbortWithStatusJSON(http.StatusConflict, gin.H{"code": "SUBSCRIPTION_CHANGED",
				"message": "Your plan has changed. Check the new number of seats and the price, then try again."})
		case errors.Is(err, services.ErrRenewalCanceled):
			c.AbortWithStatusJSON(http.StatusConflict, gin.H{"code": "RENEWAL_CANCELED",
				"message": "Your plan is set to end and does not renew. Resume the renewal in the billing portal before you change the seats."})
		case errors.Is(err, services.ErrPaymentDue):
			c.AbortWithStatusJSON(http.StatusConflict, gin.H{"code": "SUBSCRIPTION_PAYMENT_DUE",
				"message": "Your last payment is not complete. If it is still being processed, try again later. If not, pay it in the billing portal first."})
		default:
			response.InternalServerError(c, "Failed to open the seat confirmation page", err)
		}
		return
	}
	response.Success(c, gin.H{"portalUrl": portalURL})
}

func (h *AdminBillingHandler) t(c *gin.Context, key string) string {
	if h.translator == nil {
		return key
	}
	locale := c.GetString(string(middleware.LocaleContextKey))
	return h.translator.T(locale, key, nil)
}
