package admin

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"

	"github.com/wa-plus/wa-plus-extension/server/internal/middleware"
	"github.com/wa-plus/wa-plus-extension/server/internal/models"
	"github.com/wa-plus/wa-plus-extension/server/internal/services"
)

type seatPages struct {
	services.BillingService
	err    error
	tenant uint
	seats  int
}

func (s *seatPages) CreateSeatChangeSession(_ context.Context, tenantID uint, seats int, _ string) (string, error) {
	s.tenant, s.seats = tenantID, seats
	return "https://confirm.example.test", s.err
}

func (s *seatPages) CreateCheckoutSession(context.Context, uint, services.CheckoutSessionRequest) (string, error) {
	return "https://pay.example.test", s.err
}

func (s *seatPages) CreatePortalSession(context.Context, uint, string) (string, error) {
	return "https://portal.example.test", s.err
}

// The Stripe pages can charge the saved card, so a platform administrator opens them only for the
// own workspace.
func TestStripePagesOfAnotherWorkspace(t *testing.T) {
	own, other := uint(9), uint(3)
	platformKey, otherKey := &models.AdminAPIKey{}, &models.AdminAPIKey{TenantID: &other}
	for _, test := range []struct {
		name   string
		admin  *models.AdminUser
		key    *models.AdminAPIKey
		query  string
		status int
	}{
		{"platform admin, other workspace", &models.AdminUser{IsSuperAdmin: true}, nil, "?tenantId=3", http.StatusForbidden},
		{"platform role, other workspace", &models.AdminUser{Role: "super_admin", TenantID: &own}, nil, "?tenantId=3", http.StatusForbidden},
		{"platform admin, own workspace", &models.AdminUser{IsSuperAdmin: true, TenantID: &own}, nil, "?tenantId=9", http.StatusOK},
		{"platform admin, no workspace named", &models.AdminUser{IsSuperAdmin: true, TenantID: &own}, nil, "", http.StatusBadRequest},
		{"platform key", &models.AdminUser{IsSuperAdmin: true}, platformKey, "?tenantId=3", http.StatusForbidden},
		{"key of another workspace", &models.AdminUser{IsSuperAdmin: true, TenantID: &own}, otherKey, "", http.StatusForbidden},
		{"workspace admin", &models.AdminUser{TenantID: &own}, nil, "", http.StatusOK},
		{"workspace admin, other workspace", &models.AdminUser{TenantID: &own}, nil, "?tenantId=3", http.StatusForbidden},
	} {
		engine := gin.New()
		engine.Use(func(c *gin.Context) {
			c.Set(string(middleware.AdminUserContextKey), test.admin)
			if test.key != nil {
				c.Set(string(middleware.AdminAPIKeyContextKey), test.key)
			}
		})
		handler := NewAdminBillingHandler(nil, &seatPages{}, nil, nil)
		engine.POST("/checkout", handler.CreateCheckoutSession)
		engine.POST("/portal", handler.CreatePortalSession)
		engine.POST("/seats", handler.ChangeSeats)
		for path, body := range map[string]string{"/checkout": `{"planCode":"business"}`, "/portal": `{}`, "/seats": `{"seats":5}`} {
			w := httptest.NewRecorder()
			engine.ServeHTTP(w, httptest.NewRequest("POST", path+test.query, strings.NewReader(body)))
			if w.Code != test.status || (test.status != http.StatusOK && strings.Contains(w.Body.String(), "example.test")) {
				t.Errorf("%s %s: got %d %s", test.name, path, w.Code, w.Body.String())
			}
		}
	}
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
	} {
		tenantID := uint(9)
		engine := gin.New()
		engine.Use(func(c *gin.Context) {
			c.Set(string(middleware.AdminUserContextKey), &models.AdminUser{TenantID: &tenantID})
		})
		engine.POST("/", NewAdminBillingHandler(nil, &seatPages{err: test.err}, nil, nil).CreateCheckoutSession)
		w := httptest.NewRecorder()
		engine.ServeHTTP(w, httptest.NewRequest("POST", "/", strings.NewReader(`{"planCode":"business"}`)))
		if w.Code != test.status || !strings.Contains(w.Body.String(), test.contains) {
			t.Errorf("%v: got %d %s", test.err, w.Code, w.Body.String())
		}
	}
}

func TestChangeSeatsAnswers(t *testing.T) {
	for _, test := range []struct {
		err      error
		body     string
		status   int
		contains string
	}{
		{nil, `{"seats":5}`, http.StatusOK, `"portalUrl":"https://confirm.example.test"`},
		{nil, `{}`, http.StatusBadRequest, ""},
		{services.ErrInvalidSeatCount, `{"seats":2}`, http.StatusBadRequest, "at least"},
		{services.ErrUpgradeRequired, `{"seats":5}`, http.StatusPaymentRequired, `"code":"UPGRADE_REQUIRED","feature":"extra_seats"`},
		{services.ErrSeatChangeScheduled, `{"seats":5}`, http.StatusConflict, `"code":"SEAT_CHANGE_SCHEDULED"`},
		{services.ErrPaymentDue, `{"seats":5}`, http.StatusConflict, `"code":"SUBSCRIPTION_PAYMENT_DUE"`},
		{services.ErrStripeNotConfigured, `{"seats":5}`, http.StatusServiceUnavailable, ""},
		{errors.New("private detail"), `{"seats":5}`, http.StatusInternalServerError, ""},
	} {
		billing := &seatPages{err: test.err}
		engine := gin.New()
		tenantID := uint(9)
		engine.Use(func(c *gin.Context) {
			c.Set(string(middleware.AdminUserContextKey), &models.AdminUser{TenantID: &tenantID})
		})
		engine.POST("/seats", NewAdminBillingHandler(nil, billing, nil, nil).ChangeSeats)
		w := httptest.NewRecorder()
		engine.ServeHTTP(w, httptest.NewRequest("POST", "/seats", strings.NewReader(test.body)))
		if w.Code != test.status || !strings.Contains(w.Body.String(), test.contains) || strings.Contains(w.Body.String(), "private detail") {
			t.Errorf("%s with %v: got %d %s", test.body, test.err, w.Code, w.Body.String())
		}
		if test.status == http.StatusOK && (billing.tenant != 9 || billing.seats != 5) {
			t.Errorf("asked for %d seats of workspace %d", billing.seats, billing.tenant)
		}
	}
}
