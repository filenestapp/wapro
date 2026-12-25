package middleware

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"

	"github.com/wa-plus/wa-plus-extension/server/internal/models"
	"github.com/wa-plus/wa-plus-extension/server/internal/services"
)

type stubBillingService struct {
	featureErr error
	rem        int
	limit      int
	consumeErr error
}

func (s *stubBillingService) SeedDefaultPlans(ctx context.Context) error { return nil }
func (s *stubBillingService) ListPlans(ctx context.Context) ([]services.PlanDTO, error) {
	return nil, nil
}
func (s *stubBillingService) EnsureTenantSubscription(ctx context.Context, tenantID uint, startTrial bool) (*models.Subscription, error) {
	return nil, nil
}
func (s *stubBillingService) NewSubscription(ctx context.Context, startTrial bool) *models.Subscription {
	return nil
}
func (s *stubBillingService) GetSubscriptionSnapshot(ctx context.Context, tenantID uint) (*services.SubscriptionSnapshot, error) {
	return nil, nil
}
func (s *stubBillingService) GetUserSubscriptionSnapshot(ctx context.Context, user *models.User) (*services.SubscriptionSnapshot, error) {
	return nil, nil
}
func (s *stubBillingService) CheckUserFeature(ctx context.Context, user *models.User, featureKey string) error {
	return s.featureErr
}
func (s *stubBillingService) CheckFeature(ctx context.Context, tenantID uint, featureKey string) error {
	return s.featureErr
}
func (s *stubBillingService) ConsumeAICredits(ctx context.Context, tenantID, userID uint, feature string, credits int) (int, int, error) {
	return s.rem, s.limit, s.consumeErr
}
func (s *stubBillingService) CreateCheckoutSession(ctx context.Context, tenantID uint, req services.CheckoutSessionRequest) (string, error) {
	return "", nil
}
func (s *stubBillingService) CreatePortalSession(ctx context.Context, tenantID uint, returnURL string) (string, error) {
	return "", nil
}
func (s *stubBillingService) CreateSeatChangeSession(ctx context.Context, tenantID uint, req services.SeatChangeRequest) (string, error) {
	return "", nil
}
func (s *stubBillingService) HandleStripeWebhook(ctx context.Context, rawBody []byte, sigHeader string) error {
	return nil
}

func TestRequireFeatureBlocksFreeOrGuestUsers(t *testing.T) {
	gin.SetMode(gin.TestMode)

	// Guest (tenantID=0) gets 402
	r1 := gin.New()
	r1.Use(func(c *gin.Context) {
		c.Set(string(UserContextKey), &models.User{BaseModel: models.BaseModel{ID: 1}, TenantID: 0})
		c.Next()
	})
	r1.GET("/sync", RequireFeature(&stubBillingService{}, "cloud_sync"), func(c *gin.Context) { c.Status(http.StatusOK) })
	w1 := httptest.NewRecorder()
	r1.ServeHTTP(w1, httptest.NewRequest(http.MethodGet, "/sync", nil))
	if w1.Code != http.StatusPaymentRequired {
		t.Fatalf("expected 402 for tenant=0, got %d", w1.Code)
	}

	// Free tenant missing feature gets 402
	r2 := gin.New()
	r2.Use(func(c *gin.Context) {
		c.Set(string(UserContextKey), &models.User{BaseModel: models.BaseModel{ID: 2}, TenantID: 5})
		c.Next()
	})
	r2.GET("/sync", RequireFeature(&stubBillingService{featureErr: services.ErrUpgradeRequired}, "cloud_sync"), func(c *gin.Context) { c.Status(http.StatusOK) })
	w2 := httptest.NewRecorder()
	r2.ServeHTTP(w2, httptest.NewRequest(http.MethodGet, "/sync", nil))
	if w2.Code != http.StatusPaymentRequired {
		t.Fatalf("expected 402 for ErrUpgradeRequired, got %d", w2.Code)
	}
}

func TestMeterAICreditsEnforcesQuotaAndSetsHeaders(t *testing.T) {
	gin.SetMode(gin.TestMode)

	// Success case sets headers
	r1 := gin.New()
	r1.Use(func(c *gin.Context) {
		c.Set(string(UserContextKey), &models.User{BaseModel: models.BaseModel{ID: 2}, TenantID: 5})
		c.Next()
	})
	r1.POST("/ai", MeterAICredits(&stubBillingService{rem: 49, limit: 50}, "ai.translator", 1), func(c *gin.Context) {
		c.Status(http.StatusOK)
	})
	w1 := httptest.NewRecorder()
	r1.ServeHTTP(w1, httptest.NewRequest(http.MethodPost, "/ai", nil))
	if w1.Code != http.StatusOK || w1.Header().Get("X-AI-Credits-Remaining") != "49" {
		t.Fatalf("expected 200 and remaining=49 header, got code=%d rem=%q", w1.Code, w1.Header().Get("X-AI-Credits-Remaining"))
	}

	// Quota exceeded returns 429
	r2 := gin.New()
	r2.Use(func(c *gin.Context) {
		c.Set(string(UserContextKey), &models.User{BaseModel: models.BaseModel{ID: 2}, TenantID: 5})
		c.Next()
	})
	r2.POST("/ai", MeterAICredits(&stubBillingService{rem: 0, limit: 50, consumeErr: services.ErrAIQuotaExceeded}, "ai.translator", 1), func(c *gin.Context) {
		c.Status(http.StatusOK)
	})
	w2 := httptest.NewRecorder()
	r2.ServeHTTP(w2, httptest.NewRequest(http.MethodPost, "/ai", nil))
	if w2.Code != http.StatusTooManyRequests {
		t.Fatalf("expected 429 for AI quota exceeded, got %d", w2.Code)
	}
}

func TestAdminRequireFeatureByScope(t *testing.T) {
	gin.SetMode(gin.TestMode)
	tenant := uint(5)
	owner := &models.AdminUser{TenantID: &tenant, Role: "admin"}
	super := &models.AdminUser{IsSuperAdmin: true}
	for _, tc := range []struct {
		name string
		user *models.AdminUser
		key  *models.AdminAPIKey
		err  error
		path string
		want int
	}{
		{"open method", owner, nil, services.ErrUpgradeRequired, "/admin/users", http.StatusOK},
		{"plan with the feature", owner, nil, nil, "/admin/contacts", http.StatusOK},
		{"plan without it", owner, nil, services.ErrUpgradeRequired, "/admin/contacts", http.StatusPaymentRequired},
		{"billing stays open", owner, nil, services.ErrUpgradeRequired, "/admin/billing/subscription", http.StatusOK},
		{"super admin", super, nil, services.ErrUpgradeRequired, "/admin/contacts", http.StatusOK},
		{"workspace key of a super admin", super, &models.AdminAPIKey{TenantID: &tenant}, services.ErrUpgradeRequired, "/admin/contacts", http.StatusPaymentRequired},
		{"plan cannot be read", owner, nil, errors.New("down"), "/admin/contacts", http.StatusInternalServerError},
	} {
		r := gin.New()
		r.Use(func(c *gin.Context) {
			c.Set(string(AdminUserContextKey), tc.user)
			if tc.key != nil {
				c.Set(string(AdminAPIKeyContextKey), tc.key)
			}
		}, AdminRequireFeature(&stubBillingService{featureErr: tc.err}, "team_portal", "/admin/billing/*", "GET /admin/users"))
		ok := func(c *gin.Context) { c.Status(http.StatusOK) }
		r.GET("/admin/contacts", ok)
		r.GET("/admin/users", ok)
		r.POST("/admin/users", ok)
		r.GET("/admin/billing/subscription", ok)
		w := httptest.NewRecorder()
		r.ServeHTTP(w, httptest.NewRequest(http.MethodGet, tc.path, nil))
		if w.Code != tc.want {
			t.Errorf("%s: got %d, want %d", tc.name, w.Code, tc.want)
		}
		if w.Code == http.StatusPaymentRequired && !strings.Contains(w.Body.String(), `"feature":"team_portal"`) {
			t.Errorf("%s: body %s", tc.name, w.Body.String())
		}
		if tc.err == services.ErrUpgradeRequired && tc.user != super {
			w = httptest.NewRecorder()
			r.ServeHTTP(w, httptest.NewRequest(http.MethodPost, "/admin/users", nil))
			if w.Code != http.StatusPaymentRequired {
				t.Errorf("%s: another method got %d", tc.name, w.Code)
			}
		}
	}
}
