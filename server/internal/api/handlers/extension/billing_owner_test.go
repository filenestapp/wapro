package extension

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"

	"github.com/wa-plus/wa-plus-extension/server/internal/i18n"
	"github.com/wa-plus/wa-plus-extension/server/internal/middleware"
	"github.com/wa-plus/wa-plus-extension/server/internal/models"
	"github.com/wa-plus/wa-plus-extension/server/internal/services"
)

type paymentPages struct{ services.BillingService }

func (paymentPages) CreateCheckoutSession(context.Context, uint, services.CheckoutSessionRequest) (string, error) {
	return "https://pay.example.test", nil
}

func (paymentPages) CreatePortalSession(context.Context, uint, string) (string, error) {
	return "https://pay.example.test", nil
}

func TestOnlyTheOwnerOpensPaymentPages(t *testing.T) {
	h := NewBillingHandler(paymentPages{}, nil, i18n.NewManager("en"))
	for role, status := range map[string]int{"owner": http.StatusOK, "owner without email": http.StatusForbidden, "user": http.StatusForbidden, "admin": http.StatusForbidden, "": http.StatusForbidden} {
		email := "a@example.test"
		userRole, noEmail := strings.CutSuffix(role, " without email")
		if noEmail {
			email = ""
		}
		engine := gin.New()
		engine.Use(func(c *gin.Context) {
			c.Set(string(middleware.UserContextKey), &models.User{BaseModel: models.BaseModel{ID: 1}, TenantID: 2, Role: userRole, Email: email})
		})
		engine.POST("/checkout-session", h.CreateCheckoutSession)
		engine.POST("/portal-session", h.CreatePortalSession)
		for _, path := range []string{"/checkout-session", "/portal-session"} {
			w := httptest.NewRecorder()
			engine.ServeHTTP(w, httptest.NewRequest("POST", path, strings.NewReader(`{"planCode":"pro","interval":"month"}`)))
			if w.Code != status || (status == http.StatusForbidden) != strings.Contains(w.Body.String(), `"code":"OWNER_REQUIRED"`) {
				t.Errorf("%s as %q: got %d %s", path, role, w.Code, w.Body.String())
			}
		}
	}
}

type refusedCheckout struct {
	services.BillingService
	err error
}

func (s refusedCheckout) CreateCheckoutSession(context.Context, uint, services.CheckoutSessionRequest) (string, error) {
	return "", s.err
}

func TestCheckoutErrors(t *testing.T) {
	for _, test := range []struct {
		err      error
		status   int
		contains string
	}{
		{services.ErrPlanUnchanged, http.StatusBadRequest, "already has this plan"},
		{services.ErrYearlyPlanOnly, http.StatusBadRequest, "yearly"},
		{services.ErrSeatChangeScheduled, http.StatusConflict, `"code":"SEAT_CHANGE_SCHEDULED"`},
		{services.ErrPaymentDue, http.StatusConflict, `"code":"SUBSCRIPTION_PAYMENT_DUE"`},
		{services.ErrBusinessPlanActive, http.StatusConflict, `"code":"BUSINESS_PLAN_ACTIVE"`},
		{errors.New("private detail"), http.StatusInternalServerError, ""},
	} {
		engine := gin.New()
		engine.Use(func(c *gin.Context) {
			c.Set(string(middleware.UserContextKey), &models.User{BaseModel: models.BaseModel{ID: 1}, TenantID: 2, Role: "owner", Email: "a@example.test"})
		})
		engine.POST("/", NewBillingHandler(refusedCheckout{err: test.err}, nil, i18n.NewManager("en")).CreateCheckoutSession)
		w := httptest.NewRecorder()
		engine.ServeHTTP(w, httptest.NewRequest("POST", "/", strings.NewReader(`{"planCode":"business"}`)))
		if w.Code != test.status || !strings.Contains(w.Body.String(), test.contains) || strings.Contains(w.Body.String(), "private detail") {
			t.Errorf("%v: got %d %s", test.err, w.Code, w.Body.String())
		}
	}
}
