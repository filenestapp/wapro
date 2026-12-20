package extension

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"github.com/wa-plus/wa-plus-extension/server/internal/middleware"
	"github.com/wa-plus/wa-plus-extension/server/internal/models"
	"github.com/wa-plus/wa-plus-extension/server/internal/repositories"

	"github.com/wa-plus/wa-plus-extension/server/internal/services"
)

func TestIdentifyReturnsRestrictedGuestFreeModeWhenLegacyDisabled(t *testing.T) {
	gin.SetMode(gin.TestMode)
	authSvc := services.NewAuthService(nil, nil, nil, "secret", time.Hour, time.Hour, time.Minute)
	authSvc.SetAllowLegacyIdentify(false)

	h := NewAuthHandler(authSvc, nil)
	r := gin.New()
	r.POST("/api/auth/identify", h.Identify)

	w := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodPost, "/api/auth/identify", strings.NewReader(`{"user":{"id":"6580001111@c.us","name":"Tester"}}`))
	req.Header.Set("Content-Type", "application/json")
	r.ServeHTTP(w, req)

	if w.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d (%s)", w.Code, w.Body.String())
	}

	var parsed struct {
		Data struct {
			Guest        bool   `json:"guest"`
			RequiresAuth bool   `json:"requiresAuth"`
			Token        string `json:"token"`
			Permissions  struct {
				Pages map[string]bool `json:"pages"`
			} `json:"permissions"`
		} `json:"data"`
	}
	if err := json.Unmarshal(w.Body.Bytes(), &parsed); err != nil {
		t.Fatalf("failed to unmarshal response: %v", err)
	}
	if !parsed.Data.Guest || !parsed.Data.RequiresAuth {
		t.Fatalf("expected guest=true and requiresAuth=true, got %+v", parsed.Data)
	}
	if parsed.Data.Token != "" {
		t.Fatalf("expected empty token in guest mode, got %q", parsed.Data.Token)
	}
	if parsed.Data.Permissions.Pages["bulk-message"] {
		t.Fatalf("expected bulk-message to be locked in free guest mode")
	}
}

type joinTenantFixture struct{ repositories.TenantRepository }

func (joinTenantFixture) FindByCode(context.Context, string) (*models.Tenant, error) {
	return &models.Tenant{BaseModel: models.BaseModel{ID: 2}, IsActive: true}, nil
}

type joinUserFixture struct{ repositories.UserRepository }

func (joinUserFixture) FindByID(context.Context, uint) (*models.User, error) {
	return &models.User{BaseModel: models.BaseModel{ID: 7}, TenantID: 1, Status: "active", ExternalID: "7@c.us", CredentialVersion: 3}, nil
}

type fullDestination struct {
	repositories.AuthIdentityRepository
	t *testing.T
}

func (f fullDestination) MoveUserToTenant(_ context.Context, id, from, to uint, policy *repositories.SeatMovePolicy) (bool, error) {
	if id != 7 || from != 1 || to != 2 || policy == nil || policy.VerifiedLimit != 1 || policy.CredentialVersion != 3 {
		f.t.Fatal("wrong allocation policy")
	}
	return false, repositories.ErrDestinationFull
}

func TestDestinationSeatRefusal(t *testing.T) {
	auth := services.NewAuthService(joinUserFixture{}, joinTenantFixture{}, nil, uuid.NewString(), 0, 0, 0)
	auth.SetIdentityRepository(fullDestination{t: t})
	auth.SetRequireVerifiedEmail(true)
	w := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(w)
	c.Set(string(middleware.UserContextKey), &models.User{BaseModel: models.BaseModel{ID: 7}})
	c.Request = httptest.NewRequest(http.MethodPost, "/api/auth/bind-tenant", strings.NewReader(`{"tenantCode":"test"}`))
	c.Request.Header.Set("Content-Type", "application/json")
	NewAuthHandler(auth, nil).BindToTenant(c)
	var payload map[string]any
	if w.Code != http.StatusPaymentRequired || json.Unmarshal(w.Body.Bytes(), &payload) != nil || payload["code"] != "SEAT_LIMIT_REACHED" || payload["data"] != nil {
		t.Fatal("missing seat limit response", w.Code)
	}
}
