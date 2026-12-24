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
		{services.ErrStripeNotConfigured, `{"seats":5}`, http.StatusServiceUnavailable, ""},
		{errors.New("private detail"), `{"seats":5}`, http.StatusInternalServerError, ""},
	} {
		billing := &seatPages{err: test.err}
		engine := gin.New()
		tenantID := uint(9)
		engine.Use(func(c *gin.Context) {
			c.Set(string(middleware.AdminUserContextKey), &models.AdminUser{TenantID: &tenantID})
		})
		engine.POST("/seats", NewAdminBillingHandler(nil, billing, nil).ChangeSeats)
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
