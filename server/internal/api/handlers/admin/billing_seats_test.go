package admin

import (
	"context"
	"errors"
	"fmt"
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
	req    services.SeatChangeRequest
}

func (s *seatPages) CreateSeatChangeSession(_ context.Context, tenantID uint, req services.SeatChangeRequest) (string, error) {
	s.tenant, s.req = tenantID, req
	return "https://confirm.example.test", s.err
}

func (s *seatPages) CreateCheckoutSession(context.Context, uint, services.CheckoutSessionRequest) (string, error) {
	return "https://pay.example.test", s.err
}

func (s *seatPages) CreatePortalSession(context.Context, uint, string) (string, error) {
	return "https://portal.example.test", s.err
}

const seatsBody = `{"seats":5,"current":{"seats":4,"interval":"month","periodEnd":"2027-01-14T08:00:00Z","cancelAtPeriodEnd":false}}`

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
		for path, body := range map[string]string{"/checkout": `{"planCode":"business"}`, "/portal": `{}`, "/seats": seatsBody} {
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
		{nil, seatsBody, http.StatusOK, `"portalUrl":"https://confirm.example.test"`},
		{nil, `{}`, http.StatusBadRequest, ""},
		{nil, `{"seats":5}`, http.StatusBadRequest, ""},
		{nil, `{"seats":5,"current":{}}`, http.StatusBadRequest, ""},
		{nil, `{"seats":5,"current":{"seats":4,"interval":"month"}}`, http.StatusBadRequest, ""},
		{services.ErrSubscriptionChanged, seatsBody, http.StatusConflict, `"code":"SUBSCRIPTION_CHANGED"`},
		{services.ErrRenewalCanceled, seatsBody, http.StatusConflict, `"code":"RENEWAL_CANCELED"`},
		{fmt.Errorf("%w: private detail", services.ErrStripeUnreadable), seatsBody, http.StatusServiceUnavailable, ""},
		{services.ErrInvalidSeatCount, strings.Replace(seatsBody, "5", "2", 1), http.StatusBadRequest, "at least"},
		{services.ErrUpgradeRequired, seatsBody, http.StatusPaymentRequired, `"code":"UPGRADE_REQUIRED","feature":"extra_seats"`},
		{services.ErrSeatChangeScheduled, seatsBody, http.StatusConflict, `"code":"SEAT_CHANGE_SCHEDULED"`},
		{services.ErrPaymentDue, seatsBody, http.StatusConflict, `"code":"SUBSCRIPTION_PAYMENT_DUE"`},
		{services.ErrStripeNotConfigured, seatsBody, http.StatusServiceUnavailable, ""},
		{errors.New("private detail"), seatsBody, http.StatusInternalServerError, ""},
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
		if test.status == http.StatusOK && (billing.tenant != 9 || billing.req.Seats != 5 || billing.req.Current.Seats != 4 || billing.req.Current.PeriodEnd.Unix() != 1799913600) {
			t.Errorf("asked for %+v of workspace %d", billing.req, billing.tenant)
		}
	}
}
