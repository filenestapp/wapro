package middleware

import (
	"context"
	"net/http"
	"net/http/httptest"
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
func (s *stubBillingService) CreateSeatChangeSession(ctx context.Context, tenantID uint, seats int, returnURL string) (string, error) {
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
