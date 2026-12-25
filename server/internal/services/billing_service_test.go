package services

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"slices"
	"testing"
	"time"

	"github.com/golang-jwt/jwt/v5"
	"gorm.io/gorm"

	"github.com/wa-plus/wa-plus-extension/server/internal/config"
	"github.com/wa-plus/wa-plus-extension/server/internal/models"
	"github.com/wa-plus/wa-plus-extension/server/internal/repositories"
)

type fakeBillingRepo struct {
	updateErr     error
	priceErr      error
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
	if r.priceErr != nil {
		return nil, r.priceErr
	}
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
	if err := ctx.Err(); err != nil {
		return err
	}
	cp := *sub
	if cp.ID == 0 {
		cp.ID = uint(len(r.subsByTenant) + 1)
	}
	r.subsByTenant[sub.TenantID] = &cp
	return nil
}

func (r *fakeBillingRepo) UpdateUnchangedSubscription(ctx context.Context, sub *models.Subscription) (bool, error) {
	if r.updateErr != nil {
		return false, r.updateErr
	}
	if stored, ok := r.subsByTenant[sub.TenantID]; !ok || !stored.UpdatedAt.Equal(sub.UpdatedAt) {
		return false, nil
	}
	return true, r.UpsertSubscription(ctx, sub)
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
func (r *fakeUserRepo) FindForLogin(ctx context.Context, email string) (*models.User, error) {
	return r.FindByEmail(ctx, email)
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
func (r *fakeUserRepo) SeatHolderByExternalID(ctx context.Context, externalID string, tenantID uint) (*models.User, error) {
	return nil, gorm.ErrRecordNotFound
}
func (r *fakeUserRepo) CountSeatsBefore(ctx context.Context, user *models.User) (int64, error) {
	return 0, nil
}
func (r *fakeUserRepo) CountBoundWhatsAppSeatsByTenant(ctx context.Context, tenantID uint) (int64, error) {
	return r.seatsByTenant[tenantID], nil
}

type fakeStripeClient struct {
	createdCustomerID  string
	checkoutURL        string
	portalURL          string
	remoteSub          *StripeSubscriptionObject
	checkout           StripeCheckoutSessionRequest
	subscriptionUpdate StripeSubscriptionUpdateRequest
	// portalConfigurations are the settings of every page that was requested. refused is not accepted.
	portalConfigurations []string
	refused              string
	refusal              error
	listDeadline         time.Time
	readErr              error
	// subs are the subscriptions of the customer that have not ended.
	subs []StripeSubscriptionObject
	// open are the checkout pages that can still be paid. onExpire runs before one is closed.
	open     []StripeCheckoutSessionResponse
	expired  []string
	onExpire func(id string) error
	onList   func()
	onRead   func()
	// unpaid are the invoices of each subscription that can still be paid. onVoid runs before one
	// is voided.
	unpaid map[string][]StripeInvoice
	voided []string
	onVoid func(id string) error
	// remote are subscriptions that GetSubscription returns instead of remoteSub.
	remote map[string]*StripeSubscriptionObject
}

func (f *fakeStripeClient) IsConfigured() bool { return true }
func (f *fakeStripeClient) CreateCustomer(ctx context.Context, email, name string, tenantID uint) (string, error) {
	return f.createdCustomerID, nil
}
func (f *fakeStripeClient) CreateCheckoutSession(ctx context.Context, req StripeCheckoutSessionRequest) (*StripeCheckoutSessionResponse, error) {
	f.checkout = req
	session := StripeCheckoutSessionResponse{ID: "cs_test_1", URL: f.checkoutURL, Created: 100}
	f.open = append(f.open, session)
	return &session, nil
}
func (f *fakeStripeClient) ListSubscriptions(ctx context.Context, customerID string) ([]StripeSubscriptionObject, error) {
	f.listDeadline, _ = ctx.Deadline()
	return slices.Clone(f.subs), f.readErr
}
func (f *fakeStripeClient) ListOpenCheckoutSessions(ctx context.Context, customerID string) ([]StripeCheckoutSessionResponse, error) {
	if f.onList != nil {
		f.onList()
	}
	return slices.Clone(f.open), nil
}
func (f *fakeStripeClient) ExpireCheckoutSession(ctx context.Context, sessionID string) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	if f.onExpire != nil {
		if err := f.onExpire(sessionID); err != nil {
			return err
		}
	}
	f.expired = append(f.expired, sessionID)
	f.open = slices.DeleteFunc(f.open, func(s StripeCheckoutSessionResponse) bool { return s.ID == sessionID })
	return nil
}
func (f *fakeStripeClient) CreateSubscriptionUpdateSession(ctx context.Context, req StripeSubscriptionUpdateRequest) (*StripePortalSessionResponse, error) {
	f.subscriptionUpdate = req
	if err := f.openPage(req.Configuration); err != nil {
		return nil, err
	}
	return &StripePortalSessionResponse{ID: "bps_test_2", URL: f.portalURL}, nil
}
func (f *fakeStripeClient) openPage(configuration string) error {
	f.portalConfigurations = append(f.portalConfigurations, configuration)
	if configuration != "" && configuration == f.refused {
		return f.refusal
	}
	return nil
}
func (f *fakeStripeClient) CreateBillingPortalSession(ctx context.Context, customerID, returnURL, configuration string) (*StripePortalSessionResponse, error) {
	if err := f.openPage(configuration); err != nil {
		return nil, err
	}
	return &StripePortalSessionResponse{ID: "bps_test_1", URL: f.portalURL}, nil
}
func (f *fakeStripeClient) GetSubscription(ctx context.Context, subscriptionID string) (*StripeSubscriptionObject, error) {
	if f.onRead != nil {
		f.onRead()
	}
	if sub, ok := f.remote[subscriptionID]; ok {
		return sub, f.readErr
	}
	return f.remoteSub, f.readErr
}
func (f *fakeStripeClient) ListUnpaidInvoices(ctx context.Context, subscriptionID string) ([]StripeInvoice, error) {
	return slices.Clone(f.unpaid[subscriptionID]), f.readErr
}
func (f *fakeStripeClient) VoidInvoice(ctx context.Context, invoiceID string) error {
	if f.onVoid != nil {
		if err := f.onVoid(invoiceID); err != nil {
			return err
		}
	}
	if err := ctx.Err(); err != nil {
		return err
	}
	f.voided = append(f.voided, invoiceID)
	f.settle(invoiceID)
	return nil
}

// settle takes an invoice that was paid or voided out of the unpaid ones.
func (f *fakeStripeClient) settle(invoiceID string) {
	for id, invoices := range f.unpaid {
		f.unpaid[id] = slices.DeleteFunc(invoices, func(i StripeInvoice) bool { return i.ID == invoiceID })
	}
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
			ID:               "sub_test_7",
			Customer:         "cus_test_7",
			Status:           "active",
			CurrentPeriodEnd: time.Date(2027, 2, 1, 0, 0, 0, 0, time.UTC).Unix(),
			Metadata:         map[string]string{"tenant_id": "7", "plan_code": "business"},
		},
	}
	stripeClient.remoteSub.Items.Data = []StripeSubscriptionItem{{Quantity: 4}}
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

	// 5. Stripe webhook upgrades tenant to Business (4 seats) and is idempotent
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
	stripeClient.remoteSub.Status = "canceled"
	delPayload := []byte(`{"id":"evt_sub_del_1","type":"customer.subscription.deleted","data":{"object":{"id":"sub_test_7","customer":"cus_test_7","status":"canceled","metadata":{"tenant_id":"7"}}}}`)
	delSig := signStripePayloadForTest(delPayload, cfg.Billing.StripeWebhookSecret, now.Unix())
	if err := svc.HandleStripeWebhook(ctx, delPayload, delSig); err != nil {
		t.Fatalf("HandleStripeWebhook deletion failed: %v", err)
	}
	svc.nowFn = func() time.Time { return time.Date(2027, 2, 2, 0, 0, 0, 0, time.UTC) }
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

// Issue #122: Pro (active trial and paid) gains exactly the Flows and Auto-forward pages and their
// four operations. Every other Business-only entitlement stays Business-only.
var (
	proAutomationPages      = []string{"workflow", "message-forwarding"}
	proAutomationOperations = []string{"workflow:create", "workflow:update", "workflow:delete", "message-forwarding:update"}
	// Business integrations that must remain unavailable on Pro.
	businessOnlyFeatures   = []string{"plugins_webhooks", "team_portal"}
	businessOnlyPages      = []string{"credentials", "plugins"}
	businessOnlyOperations = []string{"credentials:update", "plugins:create", "plugins:update", "plugins:delete"}
)

func trueKeys(m map[string]bool) map[string]bool {
	out := make(map[string]bool)
	for k, v := range m {
		if v {
			out[k] = true
		}
	}
	return out
}

func setOf(keys ...[]string) map[string]bool {
	out := make(map[string]bool)
	for _, list := range keys {
		for _, k := range list {
			out[k] = true
		}
	}
	return out
}

// assertGrantDiff checks that got grants exactly base plus added, with no other key changing.
func assertGrantDiff(t *testing.T, label string, base, got map[string]bool, added map[string]bool) {
	t.Helper()
	want := trueKeys(base)
	for k := range added {
		want[k] = true
	}
	have := trueKeys(got)
	for k := range want {
		if !have[k] {
			t.Errorf("%s: expected %q to be granted", label, k)
		}
	}
	for k := range have {
		if !want[k] {
			t.Errorf("%s: unexpected grant %q", label, k)
		}
	}
}

func assertProAutomation(t *testing.T, label string, pages, ops map[string]bool, want bool) {
	t.Helper()
	for _, k := range proAutomationPages {
		if pages[k] != want {
			t.Errorf("%s: page %q = %v, want %v", label, k, pages[k], want)
		}
	}
	for _, k := range proAutomationOperations {
		if ops[k] != want {
			t.Errorf("%s: operation %q = %v, want %v", label, k, ops[k], want)
		}
	}
}

func assertBusinessOnlyDenied(t *testing.T, label string, features, pages, ops map[string]bool) {
	t.Helper()
	for _, k := range businessOnlyFeatures {
		if features[k] {
			t.Errorf("%s: feature %q must stay Business-only", label, k)
		}
	}
	for _, k := range businessOnlyPages {
		if pages[k] {
			t.Errorf("%s: page %q must stay Business-only", label, k)
		}
	}
	for _, k := range businessOnlyOperations {
		if ops[k] {
			t.Errorf("%s: operation %q must stay Business-only", label, k)
		}
	}
}

// preIssue122Pro reconstructs the Pro grants before #122: Business minus the automation and
// integration keys. Used to prove the change adds exactly two pages and four operations.
func preIssue122Pro() PlanEntitlements {
	biz := entitlementsForPlanCode(PlanCodeBusiness)
	withheldPages := setOf(proAutomationPages, businessOnlyPages)
	withheldOps := setOf(proAutomationOperations, businessOnlyOperations)
	withheldFeatures := setOf(businessOnlyFeatures)
	out := PlanEntitlements{Features: map[string]bool{}, Pages: map[string]bool{}, Operations: map[string]bool{}}
	for k, v := range biz.Features {
		out.Features[k] = v && !withheldFeatures[k]
	}
	for k, v := range biz.Pages {
		out.Pages[k] = v && !withheldPages[k]
	}
	for k, v := range biz.Operations {
		out.Operations[k] = v && !withheldOps[k]
	}
	return out
}

func TestProPlanAddsOnlyFlowsAndAutoForward(t *testing.T) {
	pro := entitlementsForPlanCode(PlanCodePro)
	biz := entitlementsForPlanCode(PlanCodeBusiness)
	free := entitlementsForPlanCode(PlanCodeFree)
	before := preIssue122Pro()

	// Same key universe across plans, so no grant can hide behind a missing key.
	for _, plan := range []struct {
		name string
		ent  PlanEntitlements
	}{{"pro", pro}, {"free", free}} {
		if len(plan.ent.Features) != len(biz.Features) || len(plan.ent.Pages) != len(biz.Pages) || len(plan.ent.Operations) != len(biz.Operations) {
			t.Fatalf("%s key sets differ from business", plan.name)
		}
	}

	assertGrantDiff(t, "pro features", before.Features, pro.Features, nil)
	assertGrantDiff(t, "pro pages", before.Pages, pro.Pages, setOf(proAutomationPages))
	assertGrantDiff(t, "pro operations", before.Operations, pro.Operations, setOf(proAutomationOperations))
	if got := len(trueKeys(pro.Pages)) - len(trueKeys(before.Pages)); got != 2 {
		t.Errorf("expected exactly 2 new Pro page grants, got %d", got)
	}
	if got := len(trueKeys(pro.Operations)) - len(trueKeys(before.Operations)); got != 4 {
		t.Errorf("expected exactly 4 new Pro operation grants, got %d", got)
	}
	assertBusinessOnlyDenied(t, "pro", pro.Features, pro.Pages, pro.Operations)

	// Business keeps every grant, Free gains nothing.
	for k, v := range biz.Pages {
		if !v {
			t.Errorf("business page %q must stay granted", k)
		}
	}
	for k, v := range biz.Operations {
		if !v {
			t.Errorf("business operation %q must stay granted", k)
		}
	}
	if !biz.Features["plugins_webhooks"] {
		t.Error("business must keep plugins_webhooks")
	}
	assertProAutomation(t, "free", free.Pages, free.Operations, false)
	assertBusinessOnlyDenied(t, "free", free.Features, free.Pages, free.Operations)
	guest := FreeGuestPermissionSet()
	assertProAutomation(t, "guest", guest.Pages, guest.Operations, false)
}

func newIssue122Billing(t *testing.T, now time.Time) (*billingService, *fakeBillingRepo, *config.Config) {
	t.Helper()
	cfg := &config.Config{}
	cfg.Security.JWTSecret = "test-jwt-secret-122"
	cfg.Billing.EntitlementSigningKey = "test-entitlement-secret-122"
	cfg.Billing.DefaultTrialDays = 14
	repo := newFakeBillingRepo()
	svc := NewBillingService(repo, &fakeTenantRepo{tenants: map[uint]*models.Tenant{}}, &fakeUserRepo{seatsByTenant: map[uint]int64{}}, nil, cfg).(*billingService)
	svc.nowFn = func() time.Time { return now }
	return svc, repo, cfg
}

func parseLease(t *testing.T, token string, cfg *config.Config, now time.Time) *EntitlementClaims {
	t.Helper()
	claims := &EntitlementClaims{}
	parsed, err := jwt.ParseWithClaims(token, claims, func(*jwt.Token) (any, error) {
		return []byte(cfg.Billing.EntitlementSigningKey), nil
	}, jwt.WithTimeFunc(func() time.Time { return now }))
	if err != nil || !parsed.Valid {
		t.Fatalf("invalid entitlement lease: %v", err)
	}
	return claims
}

func TestProSubscriptionsGrantFlowsAndAutoForward(t *testing.T) {
	ctx := context.Background()
	now := time.Date(2026, 12, 19, 12, 0, 0, 0, time.UTC)
	future := now.Add(10 * 24 * time.Hour)
	past := now.Add(-time.Hour)

	cases := []struct {
		name      string
		sub       *models.Subscription // nil: no stored subscription
		wantPlan  string
		wantGrant bool
	}{
		{"active trial", &models.Subscription{PlanCode: PlanCodePro, Status: "trialing", TrialEndsAt: &future}, PlanCodePro, true},
		{"paid pro", &models.Subscription{PlanCode: PlanCodePro, Status: "active", CurrentPeriodEnd: &future}, PlanCodePro, true},
		{"paid pro past_due grace", &models.Subscription{PlanCode: PlanCodePro, Status: "past_due", CurrentPeriodEnd: &future}, PlanCodePro, true},
		{"paid pro past_due after the period", &models.Subscription{PlanCode: PlanCodePro, Status: "past_due", CurrentPeriodEnd: &past}, PlanCodeFree, false},
		{"paid pro unpaid", &models.Subscription{PlanCode: PlanCodePro, Status: "unpaid", CurrentPeriodEnd: &future}, PlanCodePro, true},
		{"past_due that was never paid", &models.Subscription{PlanCode: PlanCodePro, Status: "past_due"}, PlanCodeFree, false},
		{"incomplete", &models.Subscription{PlanCode: PlanCodePro, Status: "incomplete", CurrentPeriodEnd: &future}, PlanCodeFree, false},
		{"incomplete_expired", &models.Subscription{PlanCode: PlanCodePro, Status: "incomplete_expired", CurrentPeriodEnd: &future}, PlanCodeFree, false},
		{"expired trial", &models.Subscription{PlanCode: PlanCodePro, Status: "trialing", TrialEndsAt: &past}, PlanCodeFree, false},
		{"canceled after period", &models.Subscription{PlanCode: PlanCodePro, Status: "canceled", CurrentPeriodEnd: &past}, PlanCodeFree, false},
		{"free", &models.Subscription{PlanCode: PlanCodeFree, Status: "free"}, PlanCodeFree, false},
		{"no subscription row", nil, PlanCodeFree, false},
		{"business", &models.Subscription{PlanCode: PlanCodeBusiness, Status: "active", CurrentPeriodEnd: &future}, PlanCodeBusiness, true},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			svc, repo, cfg := newIssue122Billing(t, now)
			if err := svc.SeedDefaultPlans(ctx); err != nil {
				t.Fatalf("seed: %v", err)
			}
			if tc.sub != nil {
				tc.sub.TenantID = 9
				repo.subsByTenant[9] = tc.sub
			}
			snap, err := svc.GetSubscriptionSnapshot(ctx, 9)
			if err != nil {
				t.Fatalf("snapshot: %v", err)
			}
			if snap.EffectivePlanCode != tc.wantPlan {
				t.Fatalf("effective plan = %s, want %s", snap.EffectivePlanCode, tc.wantPlan)
			}
			assertProAutomation(t, "snapshot", snap.Pages, snap.Operations, tc.wantGrant)
			lease := parseLease(t, snap.EntitlementToken, cfg, now)
			assertProAutomation(t, "lease", lease.Pages, lease.Operations, tc.wantGrant)
			if tc.wantPlan != PlanCodeBusiness {
				assertBusinessOnlyDenied(t, "snapshot", snap.Features, snap.Pages, snap.Operations)
				assertBusinessOnlyDenied(t, "lease", lease.Features, lease.Pages, lease.Operations)
				if err := svc.CheckFeature(ctx, 9, "plugins_webhooks"); !errors.Is(err, ErrUpgradeRequired) {
					t.Fatalf("plugins_webhooks must require Business, got %v", err)
				}
			}
		})
	}

	t.Run("guest tenant", func(t *testing.T) {
		svc, _, _ := newIssue122Billing(t, now)
		snap, err := svc.GetSubscriptionSnapshot(ctx, 0)
		if err != nil {
			t.Fatalf("snapshot: %v", err)
		}
		assertProAutomation(t, "guest", snap.Pages, snap.Operations, false)
		if snap.EntitlementToken != "" {
			t.Fatal("guest must not receive a lease")
		}
	})
}

func TestFreshTrialLeaseRefreshAndExpiry(t *testing.T) {
	ctx := context.Background()
	now := time.Date(2026, 12, 19, 12, 0, 0, 0, time.UTC)
	svc, _, cfg := newIssue122Billing(t, now)
	if err := svc.SeedDefaultPlans(ctx); err != nil {
		t.Fatalf("seed: %v", err)
	}
	if _, err := svc.EnsureTenantSubscription(ctx, 11, true); err != nil {
		t.Fatalf("EnsureTenantSubscription: %v", err)
	}
	snap, err := svc.GetSubscriptionSnapshot(ctx, 11)
	if err != nil || snap.Status != "trialing" {
		t.Fatalf("fresh trial snapshot: %+v %v", snap, err)
	}
	assertProAutomation(t, "fresh trial", snap.Pages, snap.Operations, true)
	assertProAutomation(t, "fresh trial lease", parseLease(t, snap.EntitlementToken, cfg, now).Pages,
		parseLease(t, snap.EntitlementToken, cfg, now).Operations, true)

	// A lease refreshed later in the trial keeps the grants.
	later := now.Add(13 * 24 * time.Hour)
	svc.nowFn = func() time.Time { return later }
	refreshed, err := svc.GetSubscriptionSnapshot(ctx, 11)
	if err != nil {
		t.Fatalf("refresh: %v", err)
	}
	claims := parseLease(t, refreshed.EntitlementToken, cfg, later)
	assertProAutomation(t, "refreshed lease", claims.Pages, claims.Operations, true)

	// After the trial ends, a refreshed lease withdraws them.
	expired := now.Add(15 * 24 * time.Hour)
	svc.nowFn = func() time.Time { return expired }
	afterTrial, err := svc.GetSubscriptionSnapshot(ctx, 11)
	if err != nil {
		t.Fatalf("after trial: %v", err)
	}
	claims = parseLease(t, afterTrial.EntitlementToken, cfg, expired)
	assertProAutomation(t, "expired lease", claims.Pages, claims.Operations, false)

	// A free signup without a trial gets none.
	if _, err := svc.EnsureTenantSubscription(ctx, 12, false); err != nil {
		t.Fatalf("EnsureTenantSubscription free: %v", err)
	}
	freeSnap, _ := svc.GetSubscriptionSnapshot(ctx, 12)
	assertProAutomation(t, "free signup", freeSnap.Pages, freeSnap.Operations, false)
}

// Existing workspaces: plan rows persisted before #122 still carry the old Pro entitlements
// JSON. Snapshots and leases are computed from code, so a stored Pro subscription gains the
// grants without a data change; SeedDefaultPlans at startup rewrites the stored plan JSON that
// ListPlans reports.
func TestExistingWorkspaceWithStoredPreIssue122ProPlan(t *testing.T) {
	ctx := context.Background()
	now := time.Date(2026, 12, 19, 12, 0, 0, 0, time.UTC)
	future := now.Add(30 * 24 * time.Hour)
	svc, repo, cfg := newIssue122Billing(t, now)

	stale, err := json.Marshal(preIssue122Pro())
	if err != nil {
		t.Fatal(err)
	}
	repo.plans[PlanCodePro] = &models.Plan{BaseModel: models.BaseModel{ID: 2}, Code: PlanCodePro, Name: "Pro",
		Description: "old", PriceMonthlyCents: 1900, PriceYearlyCents: 18200, SeatLimit: 1, AICreditsMonthly: 2000,
		StorageLimitMB: 2048, EntitlementsJSON: string(stale), IsActive: true}
	repo.subsByTenant[21] = &models.Subscription{TenantID: 21, PlanID: 2, PlanCode: PlanCodePro, Status: "active",
		SeatLimit: 1, AICreditsLimit: 2000, CurrentPeriodEnd: &future}

	// Before the startup seed runs, the snapshot already follows the code-defined entitlements.
	snap, err := svc.GetSubscriptionSnapshot(ctx, 21)
	if err != nil {
		t.Fatalf("snapshot: %v", err)
	}
	assertProAutomation(t, "stored pro snapshot", snap.Pages, snap.Operations, true)
	claims := parseLease(t, snap.EntitlementToken, cfg, now)
	assertProAutomation(t, "stored pro lease", claims.Pages, claims.Operations, true)

	// The plan catalog still shows the stale stored JSON until the seed rewrites it.
	plans, err := svc.ListPlans(ctx)
	if err != nil {
		t.Fatalf("ListPlans: %v", err)
	}
	for _, p := range plans {
		if p.Code == PlanCodePro && p.Features["plugins_webhooks"] {
			t.Fatal("stale Pro catalog must not report plugins_webhooks")
		}
	}

	if err := svc.SeedDefaultPlans(ctx); err != nil {
		t.Fatalf("seed: %v", err)
	}
	var stored PlanEntitlements
	if err := json.Unmarshal([]byte(repo.plans[PlanCodePro].EntitlementsJSON), &stored); err != nil {
		t.Fatalf("stored entitlements: %v", err)
	}
	assertProAutomation(t, "seeded pro plan", stored.Pages, stored.Operations, true)
	assertBusinessOnlyDenied(t, "seeded pro plan", stored.Features, stored.Pages, stored.Operations)
	// Stripe price ID preservation is a property of the GORM repository, not this fake.
	if p := repo.plans[PlanCodePro]; p.PriceMonthlyCents != 1900 || p.PriceYearlyCents != 18200 ||
		p.AICreditsMonthly != 2000 || p.SeatLimit != 1 || p.StorageLimitMB != 2048 {
		t.Fatalf("seed must not change Pro prices or limits: %+v", p)
	}
	if sub := repo.subsByTenant[21]; sub.PlanCode != PlanCodePro || sub.Status != "active" {
		t.Fatalf("stored subscription must be untouched: %+v", sub)
	}
}

type issue122RoleRepo struct {
	authTestRoleRepo
	perm *models.WhatsAppRolePermission
}

func (r *issue122RoleRepo) GetRolePermission(ctx context.Context, roleID uint) (*models.WhatsAppRolePermission, error) {
	return r.perm, nil
}

func TestProAutomationIntersectsWithRoles(t *testing.T) {
	ctx := context.Background()
	now := time.Date(2026, 12, 19, 12, 0, 0, 0, time.UTC)
	future := now.Add(10 * 24 * time.Hour)
	billing, repo, _ := newIssue122Billing(t, now)
	repo.subsByTenant[31] = &models.Subscription{TenantID: 31, PlanCode: PlanCodePro, Status: "trialing", TrialEndsAt: &future}

	roleID := uint(5)
	allPages, _ := json.Marshal(entitlementsForPlanCode(PlanCodeBusiness).Pages)
	allOps, _ := json.Marshal(entitlementsForPlanCode(PlanCodeBusiness).Operations)
	restrictedPages := entitlementsForPlanCode(PlanCodeBusiness).Pages
	restrictedOps := entitlementsForPlanCode(PlanCodeBusiness).Operations
	for _, k := range proAutomationPages {
		restrictedPages[k] = false
	}
	for _, k := range proAutomationOperations {
		restrictedOps[k] = false
	}
	rPages, _ := json.Marshal(restrictedPages)
	rOps, _ := json.Marshal(restrictedOps)

	cases := []struct {
		name      string
		roleID    *uint
		perm      *models.WhatsAppRolePermission
		wantGrant bool
	}{
		{"no role", nil, nil, true},
		{"full role", &roleID, &models.WhatsAppRolePermission{RoleID: roleID, PagesJSON: string(allPages), OperationsJSON: string(allOps)}, true},
		{"restricted role", &roleID, &models.WhatsAppRolePermission{RoleID: roleID, PagesJSON: string(rPages), OperationsJSON: string(rOps)}, false},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			auth := NewAuthService(
				&authTestUserRepo{user: &models.User{BaseModel: models.BaseModel{ID: 40}, TenantID: 31, Role: "user", Status: "active", WhatsAppRoleID: tc.roleID}},
				nil, &issue122RoleRepo{perm: tc.perm}, "test-secret", 0, 0, 0,
			)
			auth.SetBillingService(billing)
			perms, err := auth.PermissionsForUser(ctx, 40)
			if err != nil {
				t.Fatalf("PermissionsForUser: %v", err)
			}
			assertProAutomation(t, tc.name, perms.Pages, perms.Operations, tc.wantGrant)
			// A role can never lift Business-only integrations on Pro.
			assertBusinessOnlyDenied(t, tc.name, nil, perms.Pages, perms.Operations)
		})
	}
}

func TestUnverifiedProWorkspaceGetsNoAutomationWhileEnforced(t *testing.T) {
	ctx := context.Background()
	now := time.Date(2026, 12, 19, 12, 0, 0, 0, time.UTC)
	future := now.Add(10 * 24 * time.Hour)
	f := newAuthFixture(t, false)
	res := registerUnverified(t, f, "flows@wapro.test")
	billing, repo, _ := newIssue122Billing(t, now)
	repo.subsByTenant[res.Tenant.ID] = &models.Subscription{TenantID: res.Tenant.ID, PlanCode: PlanCodePro, Status: "trialing", TrialEndsAt: &future}
	gated := WithVerifiedEmailEntitlements(billing, f.svc)

	snap, err := gated.GetSubscriptionSnapshot(ctx, res.Tenant.ID)
	if err != nil {
		t.Fatalf("snapshot: %v", err)
	}
	assertProAutomation(t, "enforcement off", snap.Pages, snap.Operations, true)

	f.svc.SetRequireVerifiedEmail(true)
	snap, err = gated.GetSubscriptionSnapshot(ctx, res.Tenant.ID)
	if err != nil {
		t.Fatalf("snapshot: %v", err)
	}
	assertProAutomation(t, "unverified enforced", snap.Pages, snap.Operations, false)
	if snap.EntitlementToken != "" {
		t.Fatal("unverified enforced workspace must not receive a lease")
	}

	f.users.users[res.User.ID].EmailVerified = true
	snap, _ = gated.GetSubscriptionSnapshot(ctx, res.Tenant.ID)
	assertProAutomation(t, "verified enforced", snap.Pages, snap.Operations, true)
	assertBusinessOnlyDenied(t, "verified enforced", snap.Features, snap.Pages, snap.Operations)
}
