package extension

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"

	"github.com/wa-plus/wa-plus-extension/server/internal/middleware"
	"github.com/wa-plus/wa-plus-extension/server/internal/models"
	"github.com/wa-plus/wa-plus-extension/server/internal/repositories"
	"github.com/wa-plus/wa-plus-extension/server/internal/services"
)

type oneTenant struct{ repositories.TenantRepository }

func (oneTenant) FindByID(context.Context, uint) (*models.Tenant, error) {
	return &models.Tenant{IsActive: true}, nil
}

type refusedBinding struct {
	repositories.UserRepository
	err error
}

func (r refusedBinding) WithWhatsAppSeatLock(context.Context, *models.User, func(repositories.UserRepository, *models.User, bool) error) error {
	return r.err
}

func TestBindWhatsAppAsksForAFurtherSeat(t *testing.T) {
	limit := 5
	for _, tc := range []struct {
		err  error
		want string
	}{
		{&services.SeatConfirmationError{SeatsUsed: 2, SeatLimit: &limit}, `"seatLimit":5,"seatsUsed":2}`},
		{&services.SeatConfirmationError{SeatsUsed: 2}, `to continue.","seatsUsed":2}`},
	} {
		h := NewAuthHandler(services.NewAuthService(refusedBinding{err: tc.err}, oneTenant{}, nil, t.Name(), 0, 0, 0), nil)
		engine := gin.New()
		engine.Use(func(c *gin.Context) {
			c.Set(string(middleware.UserContextKey), &models.User{BaseModel: models.BaseModel{ID: 1}, TenantID: 1, Role: "owner"})
		})
		engine.POST("/bind", h.BindWhatsApp)
		w := httptest.NewRecorder()
		engine.ServeHTTP(w, httptest.NewRequest(http.MethodPost, "/bind", strings.NewReader(`{"externalId":"6580001111@c.us"}`)))
		if w.Code != http.StatusConflict || !strings.Contains(w.Body.String(), `"code":"SEAT_CONFIRMATION_REQUIRED"`) || !strings.Contains(w.Body.String(), tc.want) {
			t.Errorf("got %d %s", w.Code, w.Body)
		}
	}
}
