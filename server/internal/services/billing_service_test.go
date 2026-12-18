package services

import (
	"context"
	"errors"
	"fmt"
	"testing"
	"time"

	"github.com/golang-jwt/jwt/v5"
	"gorm.io/gorm"

	"github.com/wa-plus/wa-plus-extension/server/internal/config"
	"github.com/wa-plus/wa-plus-extension/server/internal/models"
	"github.com/wa-plus/wa-plus-extension/server/internal/repositories"
)

type fakeBillingRepo struct {
	plans         map[string]*models.Plan
	subsByTenant  map[uint]*models.Subscription
	usageByKey    map[string]*models.UsagePeriod
	events        map[string]bool
	tenantCustIDs map[uint]string
}

func newFakeBillingRepo() *fakeBillingRepo {
	return &fakeBillingRepo{
		plans:         make(map[string]*models.Plan),
		subsByTenant:  make(map[uint]*models.Subscription),
		usageByKey:    make(map[string]*models.UsagePeriod),
		events:        make(map[string]bool),
		tenantCustIDs: make(map[uint]string),
	}
}

func (r *fakeBillingRepo) ListActivePlans(ctx context.Context) ([]models.Plan, error) {
	var out []models.Plan
	for _, p := range r.plans {
		if p.IsActive {
			out = append(out, *p)
		}
	}
	return out, nil
}

func (r *fakeBillingRepo) FindPlanByCode(ctx context.Context, code string) (*models.Plan, error) {
	if p, ok := r.plans[code]; ok {
		cp := *p
		return &cp, nil
	}
	return nil, gorm.ErrRecordNotFound
}

func (r *fakeBillingRepo) FindPlanByStripePriceID(ctx context.Context, priceID string) (*models.Plan, error) {
	for _, p := range r.plans {
		if p.StripePriceIDMonthly == priceID || p.StripePriceIDYearly == priceID {
			cp := *p
			return &cp, nil
		}
	}
	return nil, gorm.ErrRecordNotFound
}

func (r *fakeBillingRepo) UpsertPlan(ctx context.Context, plan *models.Plan) error {
	if existing, ok := r.plans[plan.Code]; ok {
		plan.ID = existing.ID
	} else {
		plan.ID = uint(len(r.plans) + 1)
	}
	cp := *plan
	r.plans[plan.Code] = &cp
	return nil
}

func (r *fakeBillingRepo) FindSubscriptionByTenantID(ctx context.Context, tenantID uint) (*models.Subscription, error) {
	if s, ok := r.subsByTenant[tenantID]; ok {
		cp := *s
		return &cp, nil
	}
	return nil, gorm.ErrRecordNotFound
}

func (r *fakeBillingRepo) FindSubscriptionByStripeCustomerID(ctx context.Context, customerID string) (*models.Subscription, error) {
	for _, s := range r.subsByTenant {
		if s.StripeCustomerID == customerID {
			cp := *s
			return &cp, nil
		}
	}
	return nil, gorm.ErrRecordNotFound
}

func (r *fakeBillingRepo) FindSubscriptionByStripeSubscriptionID(ctx context.Context, subID string) (*models.Subscription, error) {
	for _, s := range r.subsByTenant {
		if s.StripeSubscriptionID == subID {
			cp := *s
			return &cp, nil
		}
	}
	return nil, gorm.ErrRecordNotFound
}

func (r *fakeBillingRepo) UpsertSubscription(ctx context.Context, sub *models.Subscription) error {
	cp := *sub
	if cp.ID == 0 {
		cp.ID = uint(len(r.subsByTenant) + 1)
	}
	r.subsByTenant[sub.TenantID] = &cp
	return nil
}

func (r *fakeBillingRepo) UpdateTenantStripeCustomerID(ctx context.Context, tenantID uint, customerID string) error {
	r.tenantCustIDs[tenantID] = customerID
	return nil
}

func (r *fakeBillingRepo) GetUsagePeriod(ctx context.Context, tenantID uint, periodKey string) (*models.UsagePeriod, error) {
	key := fmt.Sprintf("%d:%s", tenantID, periodKey)
	if u, ok := r.usageByKey[key]; ok {
		cp := *u
		return &cp, nil
	}
	return &models.UsagePeriod{TenantID: tenantID, PeriodKey: periodKey}, nil
}

func (r *fakeBillingRepo) TryConsumeAICredits(ctx context.Context, tenantID uint, userID uint, periodKey, feature string, amount, limit int) (int, bool, error) {
	key := fmt.Sprintf("%d:%s", tenantID, periodKey)
	u, ok := r.usageByKey[key]
	if !ok {
		u = &models.UsagePeriod{TenantID: tenantID, PeriodKey: periodKey}
		r.usageByKey[key] = u
	}
	if u.AICreditsUsed+amount > limit {
		return u.AICreditsUsed, false, nil
	}
	u.AICreditsUsed += amount
	return u.AICreditsUsed, true, nil
}

func (r *fakeBillingRepo) RecordBillingEventIfNew(ctx context.Context, eventID, eventType string) (bool, error) {
	if r.events[eventID] {
		return false, nil
	}
	r.events[eventID] = true
	return true, nil
}

type fakeTenantRepo struct {
	tenants map[uint]*models.Tenant
}

func (r *fakeTenantRepo) FindByExternalID(ctx context.Context, externalID string) (*models.Tenant, error) {
	return nil, gorm.ErrRecordNotFound
}
func (r *fakeTenantRepo) FindByCode(ctx context.Context, code string) (*models.Tenant, error) {
	return nil, gorm.ErrRecordNotFound
}
func (r *fakeTenantRepo) FindByID(ctx context.Context, id uint) (*models.Tenant, error) {
	if t, ok := r.tenants[id]; ok {
		cp := *t
		return &cp, nil
	}
	return nil, gorm.ErrRecordNotFound
}
func (r *fakeTenantRepo) Create(ctx context.Context, tenant *models.Tenant) error {
	r.tenants[tenant.ID] = tenant
	return nil
}
func (r *fakeTenantRepo) Update(ctx context.Context, tenant *models.Tenant) error {
	r.tenants[tenant.ID] = tenant
	return nil
}

type fakeUserRepo struct {
	seatsByTenant map[uint]int64
}

func (r *fakeUserRepo) FindByExternalID(ctx context.Context, externalID string) (*models.User, error) {
	return nil, gorm.ErrRecordNotFound
}
func (r *fakeUserRepo) FindByExternalIDAndTenant(ctx context.Context, externalID string, tenantID uint) (*models.User, error) {
	return nil, gorm.ErrRecordNotFound
}
func (r *fakeUserRepo) FindByEmail(ctx context.Context, email string) (*models.User, error) {
	return nil, gorm.ErrRecordNotFound
}
func (r *fakeUserRepo) FindByID(ctx context.Context, id uint) (*models.User, error) {
	return nil, gorm.ErrRecordNotFound
}
func (r *fakeUserRepo) Create(ctx context.Context, user *models.User) error { return nil }
func (r *fakeUserRepo) Update(ctx context.Context, user *models.User) error { return nil }
func (r *fakeUserRepo) ListByTenant(ctx context.Context, tenantID uint) ([]*models.User, error) {
	return nil, nil
}
func (r *fakeUserRepo) CountBoundWhatsAppSeatsByTenant(ctx context.Context, tenantID uint) (int64, error) {
	return r.seatsByTenant[tenantID], nil
}

type fakeStripeClient struct {
	createdCustomerID string
	checkoutURL       string
	portalURL         string
	remoteSub         *StripeSubscriptionObject
}

func (f *fakeStripeClient) IsConfigured() bool { return true }
func (f *fakeStripeClient) CreateCustomer(ctx context.Context, email, name string, tenantID uint) (string, error) {
	return f.createdCustomerID, nil
}
func (f *fakeStripeClient) CreateCheckoutSession(ctx context.Context, req StripeCheckoutSessionRequest) (*StripeCheckoutSessionResponse, error) {
	return &StripeCheckoutSessionResponse{ID: "cs_test_1", URL: f.checkoutURL}, nil
}
func (f *fakeStripeClient) CreateBillingPortalSession(ctx context.Context, customerID, returnURL string) (*StripePortalSessionResponse, error) {
	return &StripePortalSessionResponse{ID: "bps_test_1", URL: f.portalURL}, nil
}
func (f *fakeStripeClient) GetSubscription(ctx context.Context, subscriptionID string) (*StripeSubscriptionObject, error) {
	return f.remoteSub, nil
}

func TestBillingServiceTrialExpiryAndQuotaAndWebhooks(t *testing.T) {
	ctx := context.Background()
	cfg := &config.Config{}
	cfg.Security.JWTSecret = "test-jwt-secret-123456"
	cfg.Billing.EntitlementSigningKey = "test-entitlement-secret-123456"
	cfg.Billing.StripeWebhookSecret = "whsec_test_123"
	cfg.Billing.StripePriceProMonthly = "price_pro_mo"
	cfg.Billing.StripePriceBusinessYearly = "price_biz_yr"
	cfg.Billing.DefaultTrialDays = 14

	repo := newFakeBillingRepo()
	tenantRepo := &fakeTenantRepo{
		tenants: map[uint]*models.Tenant{
			7: {BaseModel: models.BaseModel{ID: 7}, Name: "Acme", BillingEmail: "owner@acme.test", IsActive: true},
		},
	}
	userRepo := &fakeUserRepo{seatsByTenant: map[uint]int64{7: 1}}
	stripeClient := &fakeStripeClient{
		createdCustomerID: "cus_test_7",
		checkoutURL:       "https://checkout.stripe.com/c/pay/cs_test_1",
		portalURL:         "https://billing.stripe.com/p/session/bps_test_1",
		remoteSub: &StripeSubscriptionObject{
			ID:                "sub_test_7",
			Customer:          "cus_test_7",
			Status:            "active",
			CurrentPeriodEnd:  time.Date(2027, 2, 1, 0, 0, 0, 0, time.UTC).Unix(),
			Metadata:          map[string]string{"tenant_id": "7", "plan_code": "business"},
		},
	}
	stripeClient.remoteSub.Items.Data = append(stripeClient.remoteSub.Items.Data, struct {
		Quantity int `json:"quantity"`
		Price    struct {
			ID        string `json:"id"`
			Recurring struct {
				Interval string `json:"interval"`
			} `json:"recurring"`
		} `json:"price"`
	}{
		Quantity: 2,
	})
	stripeClient.remoteSub.Items.Data[0].Price.ID = "price_biz_yr"
	stripeClient.remoteSub.Items.Data[0].Price.Recurring.Interval = "year"

	svc := NewBillingService(repo, tenantRepo, userRepo, stripeClient, cfg).(*billingService)
	now := time.Date(2026, 12, 16, 10, 0, 0, 0, time.UTC)
	svc.nowFn = func() time.Time { return now }

	if err := svc.SeedDefaultPlans(ctx); err != nil {
		t.Fatalf("SeedDefaultPlans failed: %v", err)
	}

	// 1. Trial subscription grants Pro features & signed entitlement token
	if _, err := svc.EnsureTenantSubscription(ctx, 7, true); err != nil {
		t.Fatalf("EnsureTenantSubscription failed: %v", err)
	}
	snap, err := svc.GetSubscriptionSnapshot(ctx, 7)
	if err != nil {
		t.Fatalf("GetSubscriptionSnapshot failed: %v", err)
	}
	if snap.EffectivePlanCode != PlanCodePro || snap.Status != "trialing" {
		t.Fatalf("expected trialing pro, got plan=%s status=%s", snap.EffectivePlanCode, snap.Status)
	}
	if !snap.Features["cloud_sync"] || snap.Features["plugins_webhooks"] {
		t.Fatalf("unexpected Pro feature flags: %#v", snap.Features)
	}
	parsedToken, err := jwt.ParseWithClaims(snap.EntitlementToken, &EntitlementClaims{}, func(token *jwt.Token) (any, error) {
		return []byte(cfg.Billing.EntitlementSigningKey), nil
	}, jwt.WithTimeFunc(func() time.Time { return now })) // validate exp against the pinned clock, not the wall clock
	if err != nil || !parsedToken.Valid {
		t.Fatalf("expected valid signed entitlement token, err=%v", err)
	}

	// 2. Trial expiry drops tenant back to Free
	svc.nowFn = func() time.Time { return now.Add(15 * 24 * time.Hour) }
	expiredSnap, err := svc.GetSubscriptionSnapshot(ctx, 7)
	if err != nil {
		t.Fatalf("GetSubscriptionSnapshot after expiry failed: %v", err)
	}
	if expiredSnap.EffectivePlanCode != PlanCodeFree {
		t.Fatalf("expected expired trial to fall back to free, got %s", expiredSnap.EffectivePlanCode)
	}
	if err := svc.CheckFeature(ctx, 7, "cloud_sync"); !errors.Is(err, ErrUpgradeRequired) {
		t.Fatalf("expected ErrUpgradeRequired after trial expiry, got %v", err)
	}

	// 3. AI credits metering enforces Free monthly cap (50)
	svc.nowFn = func() time.Time { return now }
	repo.subsByTenant[7].PlanCode = PlanCodeFree
	repo.subsByTenant[7].Status = "free"
	if rem, limit, err := svc.ConsumeAICredits(ctx, 7, 1, "ai.translator", 50); err != nil || rem != 0 || limit != 50 {
		t.Fatalf("expected 50 credits consumed cleanly, rem=%d limit=%d err=%v", rem, limit, err)
	}
	if _, _, err := svc.ConsumeAICredits(ctx, 7, 1, "ai.translator", 1); !errors.Is(err, ErrAIQuotaExceeded) {
		t.Fatalf("expected ErrAIQuotaExceeded on 51st credit, got %v", err)
	}

	// 4. Checkout & Portal sessions
	checkoutURL, err := svc.CreateCheckoutSession(ctx, 7, CheckoutSessionRequest{PlanCode: "pro", Interval: "month"})
	if err != nil || checkoutURL != stripeClient.checkoutURL {
		t.Fatalf("unexpected checkout result: url=%q err=%v", checkoutURL, err)
	}
	portalURL, err := svc.CreatePortalSession(ctx, 7, "")
	if err != nil || portalURL != stripeClient.portalURL {
		t.Fatalf("unexpected portal result: url=%q err=%v", portalURL, err)
	}

	// 5. Stripe webhook upgrades tenant to Business (4 seats = 3 base + 1 extra) and is idempotent
	webhookPayload := []byte(`{"id":"evt_checkout_1","type":"checkout.session.completed","data":{"object":{"customer":"cus_test_7","subscription":"sub_test_7","client_reference_id":"7","metadata":{"tenant_id":"7","plan_code":"business","interval":"year"}}}}`)
	sig := signStripePayloadForTest(webhookPayload, cfg.Billing.StripeWebhookSecret, now.Unix())
	if err := svc.HandleStripeWebhook(ctx, webhookPayload, sig); err != nil {
		t.Fatalf("HandleStripeWebhook failed: %v", err)
	}
	// Replay same event ID -> no error, idempotent
	if err := svc.HandleStripeWebhook(ctx, webhookPayload, sig); err != nil {
		t.Fatalf("HandleStripeWebhook replay failed: %v", err)
	}
	bizSnap, err := svc.GetSubscriptionSnapshot(ctx, 7)
	if err != nil {
		t.Fatalf("GetSubscriptionSnapshot after webhook failed: %v", err)
	}
	if bizSnap.EffectivePlanCode != PlanCodeBusiness || bizSnap.SeatLimit != 4 || !bizSnap.Features["plugins_webhooks"] {
		t.Fatalf("expected upgraded Business plan with 4 seats, got %#v", bizSnap)
	}

	// 6. Subscription deletion cancels after period end -> falls back to Free
	delPayload := []byte(`{"id":"evt_sub_del_1","type":"customer.subscription.deleted","data":{"object":{"id":"sub_test_7","customer":"cus_test_7","status":"canceled","current_period_end":1700000000,"metadata":{"tenant_id":"7"}}}}`)
	delSig := signStripePayloadForTest(delPayload, cfg.Billing.StripeWebhookSecret, now.Unix())
	if err := svc.HandleStripeWebhook(ctx, delPayload, delSig); err != nil {
		t.Fatalf("HandleStripeWebhook deletion failed: %v", err)
	}
	canceledSnap, err := svc.GetSubscriptionSnapshot(ctx, 7)
	if err != nil {
		t.Fatalf("GetSubscriptionSnapshot after delete failed: %v", err)
	}
	if canceledSnap.EffectivePlanCode != PlanCodeFree {
		t.Fatalf("expected canceled expired subscription to revert to free, got %s", canceledSnap.EffectivePlanCode)
	}
}

func (r *fakeUserRepo) UpdateWhatsAppProfile(context.Context, *models.User, repositories.WhatsAppProfileUpdate) (*models.User, error) {
	return nil, gorm.ErrRecordNotFound
}
