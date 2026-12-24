package services

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strconv"
	"strings"
	"time"

	"github.com/golang-jwt/jwt/v5"
	"gorm.io/gorm"

	"github.com/wa-plus/wa-plus-extension/server/internal/config"
	"github.com/wa-plus/wa-plus-extension/server/internal/models"
	"github.com/wa-plus/wa-plus-extension/server/internal/repositories"
)

var (
	ErrUpgradeRequired     = errors.New("upgrade required")
	ErrAIQuotaExceeded     = errors.New("ai credits quota exceeded")
	ErrSeatLimitReached    = errors.New("whatsapp seat limit reached")
	ErrInvalidSeatCount    = fmt.Errorf("choose a new total of at least 3 and at most %d seats", MaxBusinessSeats)
	ErrSeatChangeScheduled = errors.New("a change of this subscription is already scheduled")
	ErrStripeNotConfigured = errors.New("stripe billing is not configured")
	ErrPlanNotFound        = errors.New("billing plan not found")
	ErrNoStripeCustomer    = errors.New("no billing account exists for this workspace yet")
)

const (
	PlanCodeFree     = "free"
	PlanCodePro      = "pro"
	PlanCodeBusiness = "business"
)

// MaxBusinessSeats is the largest total that a customer can choose without contacting us.
const MaxBusinessSeats = 100

// PlanEntitlements captures both high-level backend features and client extension permissions.
type PlanEntitlements struct {
	Features   map[string]bool `json:"features"`
	Pages      map[string]bool `json:"pages"`
	Operations map[string]bool `json:"operations"`
}

// PlanDTO is the public pricing & capability payload returned by /api/billing/plans.
type PlanDTO struct {
	Code              string          `json:"code"`
	Name              string          `json:"name"`
	Description       string          `json:"description"`
	Currency          string          `json:"currency"`
	PriceMonthlyCents int64           `json:"priceMonthlyCents"`
	PriceYearlyCents  int64           `json:"priceYearlyCents"`
	SeatLimit         int             `json:"seatLimit"`
	AICreditsMonthly  int             `json:"aiCreditsMonthly"`
	StorageLimitMB    int             `json:"storageLimitMb"`
	Features          map[string]bool `json:"features"`
	StripeConfigured  bool            `json:"stripeConfigured"`
}

// SubscriptionSnapshot represents the live commercial state and signed entitlement lease for a tenant.
type SubscriptionSnapshot struct {
	TenantID             uint            `json:"tenantId"`
	PlanCode             string          `json:"planCode"`
	EffectivePlanCode    string          `json:"effectivePlanCode"`
	PlanName             string          `json:"planName"`
	Status               string          `json:"status"`
	BillingInterval      string          `json:"billingInterval"`
	SeatLimit            int             `json:"seatLimit"`
	SeatsUsed            int64           `json:"seatsUsed"`
	AICreditsLimit       int             `json:"aiCreditsLimit"`
	AICreditsUsed        int             `json:"aiCreditsUsed"`
	AICreditsRemaining   int             `json:"aiCreditsRemaining"`
	StorageLimitMB       int             `json:"storageLimitMb"`
	PeriodKey            string          `json:"periodKey"`
	TrialEndsAt          *time.Time      `json:"trialEndsAt,omitempty"`
	CurrentPeriodEnd     *time.Time      `json:"currentPeriodEnd,omitempty"`
	CancelAtPeriodEnd    bool            `json:"cancelAtPeriodEnd"`
	HasStripeCustomer    bool            `json:"hasStripeCustomer"`
	Features             map[string]bool `json:"features"`
	Pages                map[string]bool `json:"pages"`
	Operations           map[string]bool `json:"operations"`
	EntitlementToken     string          `json:"entitlementToken,omitempty"`
	EntitlementExpiresAt int64           `json:"entitlementExpiresAt,omitempty"`
	// EmailVerificationRequired: the workspace must verify its account email before it can use
	// these entitlements; Features/Pages/Operations are Free and no lease is issued (issue #64).
	EmailVerificationRequired bool `json:"emailVerificationRequired,omitempty"`
	// SeatOverLimit: more seats are in use than the plan includes, and this user is not among those
	// that keep the plan. Features/Pages/Operations are Free and no lease is issued.
	SeatOverLimit bool `json:"seatOverLimit,omitempty"`
}

type CheckoutSessionRequest struct {
	PlanCode string `json:"planCode" binding:"required"`
	Interval string `json:"interval"`
	// Quantity is the total number of seats of a Business plan. Pro always has one.
	Quantity   int    `json:"quantity"`
	SuccessURL string `json:"successUrl"`
	CancelURL  string `json:"cancelUrl"`
}

type EntitlementClaims struct {
	TenantID   uint            `json:"tenantId"`
	Plan       string          `json:"plan"`
	Status     string          `json:"status"`
	Features   map[string]bool `json:"features"`
	Pages      map[string]bool `json:"pages"`
	Operations map[string]bool `json:"operations"`
	jwt.RegisteredClaims
}

type BillingService interface {
	SeedDefaultPlans(ctx context.Context) error
	ListPlans(ctx context.Context) ([]PlanDTO, error)
	EnsureTenantSubscription(ctx context.Context, tenantID uint, startTrial bool) (*models.Subscription, error)
	// NewSubscription builds the first subscription of a workspace without storing it.
	NewSubscription(ctx context.Context, startTrial bool) *models.Subscription
	GetSubscriptionSnapshot(ctx context.Context, tenantID uint) (*SubscriptionSnapshot, error)
	CheckFeature(ctx context.Context, tenantID uint, featureKey string) error
	// The two methods for a user also apply the order of seats when too many are in use.
	GetUserSubscriptionSnapshot(ctx context.Context, user *models.User) (*SubscriptionSnapshot, error)
	CheckUserFeature(ctx context.Context, user *models.User, featureKey string) error
	ConsumeAICredits(ctx context.Context, tenantID, userID uint, feature string, credits int) (remaining int, limit int, err error)
	CreateCheckoutSession(ctx context.Context, tenantID uint, req CheckoutSessionRequest) (string, error)
	CreatePortalSession(ctx context.Context, tenantID uint, returnURL string) (string, error)
	// CreateSeatChangeSession returns the Stripe page that confirms a new total of Business seats.
	CreateSeatChangeSession(ctx context.Context, tenantID uint, seats int, returnURL string) (string, error)
	HandleStripeWebhook(ctx context.Context, rawBody []byte, sigHeader string) error
}

type billingService struct {
	repo           repositories.BillingRepository
	tenantRepo     repositories.TenantRepository
	userRepo       repositories.UserRepository
	stripeClient   StripeClient
	cfg            *config.Config
	signingSecret  []byte
	nowFn          func() time.Time
}

func NewBillingService(
	repo repositories.BillingRepository,
	tenantRepo repositories.TenantRepository,
	userRepo repositories.UserRepository,
	stripeClient StripeClient,
	cfg *config.Config,
) BillingService {
	signingKey := ""
	if cfg != nil {
		signingKey = strings.TrimSpace(cfg.Billing.EntitlementSigningKey)
		if signingKey == "" {
			signingKey = strings.TrimSpace(cfg.Security.JWTSecret)
		}
	}
	if signingKey == "" {
		signingKey = "change-me"
	}
	return &billingService{
		repo:          repo,
		tenantRepo:    tenantRepo,
		userRepo:      userRepo,
		stripeClient:  stripeClient,
		cfg:           cfg,
		signingSecret: []byte(signingKey),
		nowFn:         func() time.Time { return time.Now().UTC() },
	}
}

func (s *billingService) SeedDefaultPlans(ctx context.Context) error {
	defaults := s.defaultPlanDefinitions()
	for i := range defaults {
		if err := s.repo.UpsertPlan(ctx, &defaults[i]); err != nil {
			return err
		}
	}
	return nil
}

func (s *billingService) ListPlans(ctx context.Context) ([]PlanDTO, error) {
	plans, err := s.repo.ListActivePlans(ctx)
	if err != nil {
		return nil, err
	}
	if len(plans) == 0 {
		plans = s.defaultPlanDefinitions()
	}

	dtos := make([]PlanDTO, 0, len(plans))
	for _, p := range plans {
		ent := entitlementsForPlanCode(p.Code)
		if strings.TrimSpace(p.EntitlementsJSON) != "" {
			var parsed PlanEntitlements
			if json.Unmarshal([]byte(p.EntitlementsJSON), &parsed) == nil && len(parsed.Features) > 0 {
				ent = parsed
			}
		}
		hasPrice := strings.TrimSpace(p.StripePriceIDMonthly) != "" || strings.TrimSpace(p.StripePriceIDYearly) != ""
		dtos = append(dtos, PlanDTO{
			Code:              p.Code,
			Name:              p.Name,
			Description:       p.Description,
			Currency:          p.Currency,
			PriceMonthlyCents: p.PriceMonthlyCents,
			PriceYearlyCents:  p.PriceYearlyCents,
			SeatLimit:         p.SeatLimit,
			AICreditsMonthly:  p.AICreditsMonthly,
			StorageLimitMB:    p.StorageLimitMB,
			Features:          ent.Features,
			StripeConfigured:  s.stripeClient != nil && s.stripeClient.IsConfigured() && hasPrice,
		})
	}
	return dtos, nil
}

func (s *billingService) EnsureTenantSubscription(ctx context.Context, tenantID uint, startTrial bool) (*models.Subscription, error) {
	if tenantID == 0 {
		return nil, errors.New("tenantID is required")
	}
	existing, err := s.repo.FindSubscriptionByTenantID(ctx, tenantID)
	if err == nil && existing != nil {
		return existing, nil
	}
	if err != nil && !errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, err
	}
	sub := s.NewSubscription(ctx, startTrial)
	sub.TenantID = tenantID
	if err := s.repo.UpsertSubscription(ctx, sub); err != nil {
		return nil, err
	}
	return sub, nil
}

func (s *billingService) NewSubscription(ctx context.Context, startTrial bool) *models.Subscription {
	now := s.nowFn()
	trialDays := 14
	if s.cfg != nil && s.cfg.Billing.DefaultTrialDays >= 0 {
		trialDays = s.cfg.Billing.DefaultTrialDays
	}

	targetCode := PlanCodeFree
	status := "free"
	var trialEndsAt *time.Time
	if startTrial && trialDays > 0 {
		targetCode = PlanCodePro
		status = "trialing"
		tEnd := now.Add(time.Duration(trialDays) * 24 * time.Hour)
		trialEndsAt = &tEnd
	}

	plan := s.findPlanOrDefault(ctx, targetCode)
	return &models.Subscription{
		PlanID:             plan.ID,
		PlanCode:           plan.Code,
		Status:             status,
		BillingInterval:    "month",
		SeatLimit:          plan.SeatLimit,
		AICreditsLimit:     plan.AICreditsMonthly,
		StorageLimitMB:     plan.StorageLimitMB,
		CurrentPeriodStart: &now,
		TrialEndsAt:        trialEndsAt,
	}
}

func (s *billingService) GetSubscriptionSnapshot(ctx context.Context, tenantID uint) (*SubscriptionSnapshot, error) {
	snapshot, _, err := s.readSubscription(ctx, tenantID)
	return snapshot, err
}

// readSubscription also returns why the seats in use could not be counted. The snapshot then has 0.
func (s *billingService) readSubscription(ctx context.Context, tenantID uint) (_ *SubscriptionSnapshot, countErr, err error) {
	now := s.nowFn()
	periodKey := now.Format("2006-01")

	if tenantID == 0 {
		ent := guestEntitlements()
		return &SubscriptionSnapshot{
			TenantID:           0,
			PlanCode:           PlanCodeFree,
			EffectivePlanCode:  PlanCodeFree,
			PlanName:           "Free",
			Status:             "free",
			BillingInterval:    "month",
			SeatLimit:          1,
			SeatsUsed:          0,
			AICreditsLimit:     0,
			AICreditsUsed:      0,
			AICreditsRemaining: 0,
			StorageLimitMB:     0,
			PeriodKey:          periodKey,
			Features:           ent.Features,
			Pages:              ent.Pages,
			Operations:         ent.Operations,
		}, nil, nil
	}

	sub, err := s.repo.FindSubscriptionByTenantID(ctx, tenantID)
	if err != nil {
		if !errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, nil, err
		}
		freePlan := s.findPlanOrDefault(ctx, PlanCodeFree)
		sub = &models.Subscription{
			TenantID:        tenantID,
			PlanID:          freePlan.ID,
			PlanCode:        PlanCodeFree,
			Status:          "free",
			BillingInterval: "month",
			SeatLimit:       freePlan.SeatLimit,
			AICreditsLimit:  freePlan.AICreditsMonthly,
			StorageLimitMB:  freePlan.StorageLimitMB,
		}
	}

	effectivePlan := s.resolveEffectivePlanCode(sub, now)
	planDef := s.findPlanOrDefault(ctx, effectivePlan)

	seatLimit := sub.SeatLimit
	aiLimit := sub.AICreditsLimit
	storageLimit := sub.StorageLimitMB
	if effectivePlan == PlanCodeFree {
		seatLimit = planDef.SeatLimit
		aiLimit = planDef.AICreditsMonthly
		storageLimit = planDef.StorageLimitMB
	}
	if seatLimit <= 0 {
		seatLimit = planDef.SeatLimit
	}
	if aiLimit <= 0 {
		aiLimit = planDef.AICreditsMonthly
	}

	var seatsUsed int64
	if s.userRepo != nil {
		if seatsUsed, countErr = s.userRepo.CountBoundWhatsAppSeatsByTenant(ctx, tenantID); countErr != nil {
			seatsUsed = 0
		}
	}

	usage, err := s.repo.GetUsagePeriod(ctx, tenantID, periodKey)
	if err != nil {
		return nil, nil, err
	}
	remaining := aiLimit - usage.AICreditsUsed
	if remaining < 0 {
		remaining = 0
	}

	ent := entitlementsForPlanCode(effectivePlan)
	tokenStr, exp := s.signEntitlementToken(tenantID, effectivePlan, sub.Status, ent, now)

	return &SubscriptionSnapshot{
		TenantID:             tenantID,
		PlanCode:             sub.PlanCode,
		EffectivePlanCode:    effectivePlan,
		PlanName:             planDef.Name,
		Status:               sub.Status,
		BillingInterval:      sub.BillingInterval,
		SeatLimit:            seatLimit,
		SeatsUsed:            seatsUsed,
		AICreditsLimit:       aiLimit,
		AICreditsUsed:        usage.AICreditsUsed,
		AICreditsRemaining:   remaining,
		StorageLimitMB:       storageLimit,
		PeriodKey:            periodKey,
		TrialEndsAt:          sub.TrialEndsAt,
		CurrentPeriodEnd:     sub.CurrentPeriodEnd,
		CancelAtPeriodEnd:    sub.CancelAtPeriodEnd,
		HasStripeCustomer:    strings.TrimSpace(sub.StripeCustomerID) != "",
		Features:             ent.Features,
		Pages:                ent.Pages,
		Operations:           ent.Operations,
		EntitlementToken:     tokenStr,
		EntitlementExpiresAt: exp,
	}, countErr, nil
}

func (s *billingService) CheckFeature(ctx context.Context, tenantID uint, featureKey string) error {
	snapshot, err := s.GetSubscriptionSnapshot(ctx, tenantID)
	if err != nil {
		return err
	}
	if !snapshot.Features[featureKey] {
		return ErrUpgradeRequired
	}
	return nil
}

func (s *billingService) ConsumeAICredits(ctx context.Context, tenantID, userID uint, feature string, credits int) (int, int, error) {
	if tenantID == 0 {
		return 0, 0, ErrUpgradeRequired
	}
	snapshot, err := s.GetSubscriptionSnapshot(ctx, tenantID)
	if err != nil {
		return 0, 0, err
	}
	if !snapshot.Features["ai"] || snapshot.AICreditsLimit <= 0 {
		return 0, snapshot.AICreditsLimit, ErrAIQuotaExceeded
	}
	usedAfter, allowed, err := s.repo.TryConsumeAICredits(
		ctx,
		tenantID,
		userID,
		snapshot.PeriodKey,
		feature,
		credits,
		snapshot.AICreditsLimit,
	)
	if err != nil {
		return 0, snapshot.AICreditsLimit, err
	}
	remaining := snapshot.AICreditsLimit - usedAfter
	if remaining < 0 {
		remaining = 0
	}
	if !allowed {
		return remaining, snapshot.AICreditsLimit, ErrAIQuotaExceeded
	}
	return remaining, snapshot.AICreditsLimit, nil
}

func (s *billingService) CreateCheckoutSession(ctx context.Context, tenantID uint, req CheckoutSessionRequest) (string, error) {
	if s.stripeClient == nil || !s.stripeClient.IsConfigured() {
		return "", ErrStripeNotConfigured
	}
	if tenantID == 0 {
		return "", errors.New("tenantID is required")
	}

	planCode := strings.ToLower(strings.TrimSpace(req.PlanCode))
	if planCode != PlanCodePro && planCode != PlanCodeBusiness {
		return "", ErrPlanNotFound
	}
	if planCode == PlanCodeBusiness && req.Quantity > MaxBusinessSeats {
		return "", ErrInvalidSeatCount
	}
	interval := strings.ToLower(strings.TrimSpace(req.Interval))
	if interval == "" {
		interval = "month"
	}
	if interval != "month" && interval != "year" {
		return "", errors.New("interval must be 'month' or 'year'")
	}

	plan, err := s.repo.FindPlanByCode(ctx, planCode)
	if err != nil {
		return "", ErrPlanNotFound
	}
	priceID := strings.TrimSpace(plan.StripePriceIDMonthly)
	if interval == "year" {
		priceID = strings.TrimSpace(plan.StripePriceIDYearly)
	}
	if priceID == "" {
		return "", fmt.Errorf("stripe price ID is not configured for %s (%s)", planCode, interval)
	}

	tenant, err := s.tenantRepo.FindByID(ctx, tenantID)
	if err != nil {
		return "", err
	}
	sub, err := s.EnsureTenantSubscription(ctx, tenantID, false)
	if err != nil {
		return "", err
	}

	customerID := strings.TrimSpace(sub.StripeCustomerID)
	if customerID == "" {
		customerID = strings.TrimSpace(tenant.StripeCustomerID)
	}
	if customerID == "" {
		customerID, err = s.stripeClient.CreateCustomer(ctx, tenant.BillingEmail, tenant.Name, tenant.ID)
		if err != nil {
			return "", err
		}
		_ = s.repo.UpdateTenantStripeCustomerID(ctx, tenant.ID, customerID)
		sub.StripeCustomerID = customerID
		_ = s.repo.UpsertSubscription(ctx, sub)
	}

	successURL := strings.TrimSpace(req.SuccessURL)
	if successURL == "" && s.cfg != nil {
		successURL = s.cfg.Billing.StripeSuccessURL
	}
	cancelURL := strings.TrimSpace(req.CancelURL)
	if cancelURL == "" && s.cfg != nil {
		cancelURL = s.cfg.Billing.StripeCancelURL
	}

	trialDays := 0
	if planCode == PlanCodePro && sub.StripeSubscriptionID == "" && sub.Status == "free" && s.cfg != nil && s.cfg.Billing.DefaultTrialDays > 0 {
		trialDays = s.cfg.Billing.DefaultTrialDays
	}

	session, err := s.stripeClient.CreateCheckoutSession(ctx, StripeCheckoutSessionRequest{
		CustomerID:        customerID,
		ClientReferenceID: strconv.FormatUint(uint64(tenantID), 10),
		PriceID:           priceID,
		Quantity:          seatsForQuantity(*plan, req.Quantity),
		SuccessURL:        successURL,
		CancelURL:         cancelURL,
		TrialPeriodDays:   trialDays,
		Metadata: map[string]string{
			"tenant_id": strconv.FormatUint(uint64(tenantID), 10),
			"plan_code": planCode,
			"interval":  interval,
		},
	})
	if err != nil {
		return "", err
	}
	return session.URL, nil
}

func (s *billingService) CreatePortalSession(ctx context.Context, tenantID uint, returnURL string) (string, error) {
	if s.stripeClient == nil || !s.stripeClient.IsConfigured() {
		return "", ErrStripeNotConfigured
	}
	sub, err := s.repo.FindSubscriptionByTenantID(ctx, tenantID)
	if err != nil && !errors.Is(err, gorm.ErrRecordNotFound) {
		return "", err
	}
	customerID := ""
	if sub != nil {
		customerID = strings.TrimSpace(sub.StripeCustomerID)
	}
	if customerID == "" {
		tenant, tErr := s.tenantRepo.FindByID(ctx, tenantID)
		if tErr == nil && tenant != nil {
			customerID = strings.TrimSpace(tenant.StripeCustomerID)
		}
	}
	if customerID == "" {
		return "", ErrNoStripeCustomer
	}
	effectiveReturnURL := strings.TrimSpace(returnURL)
	if effectiveReturnURL == "" && s.cfg != nil {
		effectiveReturnURL = s.cfg.Billing.StripePortalReturnURL
	}
	session, err := s.stripeClient.CreateBillingPortalSession(ctx, customerID, effectiveReturnURL)
	if err != nil {
		return "", err
	}
	return session.URL, nil
}

func (s *billingService) CreateSeatChangeSession(ctx context.Context, tenantID uint, seats int, returnURL string) (string, error) {
	if s.stripeClient == nil || !s.stripeClient.IsConfigured() {
		return "", ErrStripeNotConfigured
	}
	sub, err := s.repo.FindSubscriptionByTenantID(ctx, tenantID)
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return "", ErrUpgradeRequired
	}
	if err != nil {
		return "", err
	}
	if s.resolveEffectivePlanCode(sub, s.nowFn()) != PlanCodeBusiness || sub.StripeSubscriptionID == "" {
		return "", ErrUpgradeRequired
	}
	if seats < s.findPlanOrDefault(ctx, PlanCodeBusiness).SeatLimit || seats > MaxBusinessSeats {
		return "", ErrInvalidSeatCount
	}

	// Stripe holds the current quantity, and the change names its subscription item.
	remote, err := s.stripeClient.GetSubscription(ctx, sub.StripeSubscriptionID)
	if err != nil {
		return "", err
	}
	if remote.Schedule != "" {
		return "", ErrSeatChangeScheduled
	}
	if len(remote.Items.Data) != 1 {
		return "", fmt.Errorf("expected one item in the stripe subscription, got %d", len(remote.Items.Data))
	}
	item := remote.Items.Data[0]
	// The plan can have changed in Stripe before its event arrives here.
	plan, err := s.repo.FindPlanByStripePriceID(ctx, item.Price.ID)
	if err != nil {
		return "", fmt.Errorf("find the plan of stripe price %q: %w", item.Price.ID, err)
	}
	if plan.Code != PlanCodeBusiness {
		return "", ErrUpgradeRequired
	}
	if item.Quantity == seats {
		return "", ErrInvalidSeatCount
	}

	returnURL = strings.TrimSpace(returnURL)
	if returnURL == "" && s.cfg != nil {
		returnURL = s.cfg.Billing.StripePortalReturnURL
	}
	session, err := s.stripeClient.CreateSeatUpdateSession(ctx, StripeSeatUpdateRequest{
		CustomerID:     remote.Customer,
		SubscriptionID: remote.ID,
		ItemID:         item.ID,
		Quantity:       seats,
		ReturnURL:      returnURL,
	})
	if err != nil {
		return "", err
	}
	return session.URL, nil
}

// seatsForQuantity returns the seats that a Stripe quantity stands for. Only Business sells
// extra seats, and its price covers the included seats at any lower quantity.
func seatsForQuantity(plan models.Plan, quantity int) int {
	if plan.Code == PlanCodeBusiness && quantity > plan.SeatLimit {
		return quantity
	}
	return plan.SeatLimit
}

func (s *billingService) HandleStripeWebhook(ctx context.Context, rawBody []byte, sigHeader string) error {
	secret := ""
	if s.cfg != nil {
		secret = s.cfg.Billing.StripeWebhookSecret
	}
	if err := VerifyStripeWebhookSignature(rawBody, sigHeader, secret, s.nowFn()); err != nil {
		return err
	}

	var event struct {
		ID   string `json:"id"`
		Type string `json:"type"`
		Data struct {
			Object json.RawMessage `json:"object"`
		} `json:"data"`
	}
	if err := json.Unmarshal(rawBody, &event); err != nil {
		return fmt.Errorf("invalid stripe webhook payload: %w", err)
	}
	if event.ID == "" || event.Type == "" {
		return errors.New("missing stripe event id or type")
	}

	// Read before the event is recorded, so that Stripe sends it again when this fails.
	var subscription *StripeSubscriptionObject
	if strings.HasPrefix(event.Type, "customer.subscription.") {
		var err error
		if subscription, err = s.latestSubscription(ctx, event.Data.Object); err != nil {
			return err
		}
	}

	isNew, err := s.repo.RecordBillingEventIfNew(ctx, event.ID, event.Type)
	if err != nil {
		return err
	}
	if !isNew {
		return nil // Idempotent replay
	}

	switch event.Type {
	case "checkout.session.completed":
		return s.handleCheckoutCompleted(ctx, event.Data.Object)
	case "customer.subscription.created", "customer.subscription.updated":
		return s.handleSubscriptionUpdated(ctx, subscription, false)
	case "customer.subscription.deleted":
		return s.handleSubscriptionUpdated(ctx, subscription, true)
	case "invoice.paid":
		return s.handleInvoiceEvent(ctx, event.Data.Object, "active")
	case "invoice.payment_failed":
		return s.handleInvoiceEvent(ctx, event.Data.Object, "past_due")
	default:
		return nil
	}
}

func (s *billingService) handleCheckoutCompleted(ctx context.Context, rawObj json.RawMessage) error {
	var session struct {
		Customer          string            `json:"customer"`
		Subscription      string            `json:"subscription"`
		ClientReferenceID string            `json:"client_reference_id"`
		Metadata          map[string]string `json:"metadata"`
	}
	if err := json.Unmarshal(rawObj, &session); err != nil {
		return err
	}

	tenantID := parseTenantIDFromMetadata(session.Metadata, session.ClientReferenceID)
	if tenantID == 0 && session.Customer != "" {
		if existing, err := s.repo.FindSubscriptionByStripeCustomerID(ctx, session.Customer); err == nil {
			tenantID = existing.TenantID
		}
	}
	if tenantID == 0 {
		return nil
	}

	if session.Customer != "" {
		_ = s.repo.UpdateTenantStripeCustomerID(ctx, tenantID, session.Customer)
	}
	sub, err := s.EnsureTenantSubscription(ctx, tenantID, false)
	if err != nil {
		return err
	}
	if session.Customer != "" {
		sub.StripeCustomerID = session.Customer
	}
	if session.Subscription != "" {
		sub.StripeSubscriptionID = session.Subscription
	}
	if planCode := strings.ToLower(strings.TrimSpace(session.Metadata["plan_code"])); planCode == PlanCodePro || planCode == PlanCodeBusiness {
		plan := s.findPlanOrDefault(ctx, planCode)
		sub.PlanID = plan.ID
		sub.PlanCode = plan.Code
		sub.SeatLimit = plan.SeatLimit
		sub.AICreditsLimit = plan.AICreditsMonthly
		sub.StorageLimitMB = plan.StorageLimitMB
		sub.Status = "active"
	}
	if interval := strings.ToLower(strings.TrimSpace(session.Metadata["interval"])); interval == "month" || interval == "year" {
		sub.BillingInterval = interval
	}
	if err := s.repo.UpsertSubscription(ctx, sub); err != nil {
		return err
	}

	if session.Subscription != "" && s.stripeClient != nil && s.stripeClient.IsConfigured() {
		if remoteSub, err := s.stripeClient.GetSubscription(ctx, session.Subscription); err == nil && remoteSub != nil {
			return s.applyStripeSubscriptionObject(ctx, tenantID, remoteSub, false)
		}
	}
	return nil
}

// latestSubscription reads the subscription of an event from Stripe. Events can arrive late or
// in another order, so the copy in the event may be older than what is stored.
func (s *billingService) latestSubscription(ctx context.Context, rawObj json.RawMessage) (*StripeSubscriptionObject, error) {
	var sent StripeSubscriptionObject
	if err := json.Unmarshal(rawObj, &sent); err != nil {
		return nil, err
	}
	if sent.ID == "" || s.stripeClient == nil || !s.stripeClient.IsConfigured() {
		return &sent, nil
	}
	latest, err := s.stripeClient.GetSubscription(ctx, sent.ID)
	if err != nil {
		return nil, fmt.Errorf("read the subscription of the event: %w", err)
	}
	return latest, nil
}

func (s *billingService) handleSubscriptionUpdated(ctx context.Context, subObj *StripeSubscriptionObject, deleted bool) error {
	tenantID := parseTenantIDFromMetadata(subObj.Metadata, "")
	if tenantID == 0 && subObj.ID != "" {
		if existing, err := s.repo.FindSubscriptionByStripeSubscriptionID(ctx, subObj.ID); err == nil {
			tenantID = existing.TenantID
		}
	}
	if tenantID == 0 && subObj.Customer != "" {
		if existing, err := s.repo.FindSubscriptionByStripeCustomerID(ctx, subObj.Customer); err == nil {
			tenantID = existing.TenantID
		}
	}
	if tenantID == 0 {
		return nil
	}
	return s.applyStripeSubscriptionObject(ctx, tenantID, subObj, deleted)
}

func (s *billingService) applyStripeSubscriptionObject(ctx context.Context, tenantID uint, obj *StripeSubscriptionObject, deleted bool) error {
	sub, err := s.EnsureTenantSubscription(ctx, tenantID, false)
	if err != nil {
		return err
	}
	if obj.Customer != "" {
		sub.StripeCustomerID = obj.Customer
		_ = s.repo.UpdateTenantStripeCustomerID(ctx, tenantID, obj.Customer)
	}
	if obj.ID != "" {
		sub.StripeSubscriptionID = obj.ID
	}

	status := strings.ToLower(strings.TrimSpace(obj.Status))
	if deleted {
		status = "canceled"
	}
	if status == "" {
		status = "active"
	}
	sub.Status = status
	sub.CancelAtPeriodEnd = obj.CancelAtPeriodEnd

	periodStart, periodEnd := obj.CurrentPeriodStart, obj.CurrentPeriodEnd
	if len(obj.Items.Data) > 0 {
		if periodStart == 0 {
			periodStart = obj.Items.Data[0].CurrentPeriodStart
		}
		if periodEnd == 0 {
			periodEnd = obj.Items.Data[0].CurrentPeriodEnd
		}
	}
	if periodStart > 0 {
		t := time.Unix(periodStart, 0).UTC()
		sub.CurrentPeriodStart = &t
	}
	if periodEnd > 0 {
		t := time.Unix(periodEnd, 0).UTC()
		sub.CurrentPeriodEnd = &t
	}
	if obj.TrialEnd != nil && *obj.TrialEnd > 0 {
		t := time.Unix(*obj.TrialEnd, 0).UTC()
		sub.TrialEndsAt = &t
	}

	var resolvedPlan *models.Plan
	var qty int
	if len(obj.Items.Data) > 0 {
		item := obj.Items.Data[0]
		qty = item.Quantity
		if item.Price.Recurring.Interval != "" {
			sub.BillingInterval = item.Price.Recurring.Interval
		}
		if item.Price.ID != "" {
			if p, findErr := s.repo.FindPlanByStripePriceID(ctx, item.Price.ID); findErr == nil {
				resolvedPlan = p
			}
		}
	}
	if resolvedPlan == nil {
		if metaCode := strings.ToLower(strings.TrimSpace(obj.Metadata["plan_code"])); metaCode != "" {
			p := s.findPlanOrDefault(ctx, metaCode)
			resolvedPlan = &p
		}
	}
	if resolvedPlan != nil {
		sub.PlanID = resolvedPlan.ID
		sub.PlanCode = resolvedPlan.Code
		sub.SeatLimit = seatsForQuantity(*resolvedPlan, qty)
		sub.AICreditsLimit = resolvedPlan.AICreditsMonthly
		sub.StorageLimitMB = resolvedPlan.StorageLimitMB
	}

	return s.repo.UpsertSubscription(ctx, sub)
}

func (s *billingService) handleInvoiceEvent(ctx context.Context, rawObj json.RawMessage, targetStatus string) error {
	var invoice struct {
		Customer     string `json:"customer"`
		Subscription string `json:"subscription"`
	}
	if err := json.Unmarshal(rawObj, &invoice); err != nil {
		return err
	}
	var sub *models.Subscription
	if invoice.Subscription != "" {
		sub, _ = s.repo.FindSubscriptionByStripeSubscriptionID(ctx, invoice.Subscription)
	}
	if sub == nil && invoice.Customer != "" {
		sub, _ = s.repo.FindSubscriptionByStripeCustomerID(ctx, invoice.Customer)
	}
	if sub == nil {
		return nil
	}
	sub.Status = targetStatus
	return s.repo.UpsertSubscription(ctx, sub)
}

func (s *billingService) resolveEffectivePlanCode(sub *models.Subscription, now time.Time) string {
	if sub == nil {
		return PlanCodeFree
	}
	code := strings.ToLower(strings.TrimSpace(sub.PlanCode))
	if code == "" || code == PlanCodeFree {
		return PlanCodeFree
	}
	switch strings.ToLower(strings.TrimSpace(sub.Status)) {
	case "active":
		return code
	case "trialing":
		if sub.TrialEndsAt != nil && sub.TrialEndsAt.Before(now) {
			return PlanCodeFree
		}
		return code
	case "past_due":
		// Grace period until current period ends
		if sub.CurrentPeriodEnd != nil && sub.CurrentPeriodEnd.After(now) {
			return code
		}
		return PlanCodeFree
	case "canceled", "unpaid", "incomplete", "incomplete_expired":
		if sub.CurrentPeriodEnd != nil && sub.CurrentPeriodEnd.After(now) {
			return code
		}
		return PlanCodeFree
	default:
		return PlanCodeFree
	}
}

func (s *billingService) findPlanOrDefault(ctx context.Context, code string) models.Plan {
	if s.repo != nil {
		if p, err := s.repo.FindPlanByCode(ctx, code); err == nil && p != nil {
			return *p
		}
	}
	for _, p := range s.defaultPlanDefinitions() {
		if p.Code == code {
			return p
		}
	}
	return s.defaultPlanDefinitions()[0]
}

func (s *billingService) defaultPlanDefinitions() []models.Plan {
	proMonthly, proYearly := "", ""
	bizMonthly, bizYearly := "", ""
	if s.cfg != nil {
		proMonthly = s.cfg.Billing.StripePriceProMonthly
		proYearly = s.cfg.Billing.StripePriceProYearly
		bizMonthly = s.cfg.Billing.StripePriceBusinessMonthly
		bizYearly = s.cfg.Billing.StripePriceBusinessYearly
	}

	marshalEnt := func(code string) string {
		b, _ := json.Marshal(entitlementsForPlanCode(code))
		return string(b)
	}

	return []models.Plan{
		{
			Code:              PlanCodeFree,
			Name:              "Free",
			Description:       "Essential local WhatsApp productivity tools and starter AI credits.",
			Currency:          "usd",
			PriceMonthlyCents: 0,
			PriceYearlyCents:  0,
			SeatLimit:         1,
			AICreditsMonthly:  50,
			StorageLimitMB:    100,
			EntitlementsJSON:  marshalEnt(PlanCodeFree),
			IsActive:          true,
		},
		{
			Code:                 PlanCodePro,
			Name:                 "Pro",
			Description:          "Cloud sync, bulk campaigns, AI assistant & translation, analytics, Flows and Auto-forward for power sellers.",
			Currency:             "usd",
			PriceMonthlyCents:    1900,
			PriceYearlyCents:     18200,
			StripePriceIDMonthly: proMonthly,
			StripePriceIDYearly:  proYearly,
			SeatLimit:            1,
			AICreditsMonthly:     2000,
			StorageLimitMB:       2048,
			EntitlementsJSON:     marshalEnt(PlanCodePro),
			IsActive:             true,
		},
		{
			Code:                 PlanCodeBusiness,
			Name:                 "Business",
			Description:          "Everything in Pro plus a multi-seat team workspace, webhooks, plugins, Flow integrations, and shared admin portal.",
			Currency:             "usd",
			PriceMonthlyCents:    4900,
			PriceYearlyCents:     47000,
			StripePriceIDMonthly: bizMonthly,
			StripePriceIDYearly:  bizYearly,
			SeatLimit:            3,
			AICreditsMonthly:     10000,
			StorageLimitMB:       10240,
			EntitlementsJSON:     marshalEnt(PlanCodeBusiness),
			IsActive:             true,
		},
	}
}

func (s *billingService) signEntitlementToken(tenantID uint, planCode, status string, ent PlanEntitlements, now time.Time) (string, int64) {
	exp := now.Add(24 * time.Hour)
	claims := EntitlementClaims{
		TenantID:   tenantID,
		Plan:       planCode,
		Status:     status,
		Features:   ent.Features,
		Pages:      ent.Pages,
		Operations: ent.Operations,
		RegisteredClaims: jwt.RegisteredClaims{
			ExpiresAt: jwt.NewNumericDate(exp),
			IssuedAt:  jwt.NewNumericDate(now),
			Subject:   strconv.FormatUint(uint64(tenantID), 10),
		},
	}
	token := jwt.NewWithClaims(jwt.SigningMethodHS256, claims)
	signed, err := token.SignedString(s.signingSecret)
	if err != nil {
		return "", 0
	}
	return signed, exp.Unix()
}

func parseTenantIDFromMetadata(metadata map[string]string, fallback string) uint {
	raw := ""
	if metadata != nil {
		raw = strings.TrimSpace(metadata["tenant_id"])
	}
	if raw == "" {
		raw = strings.TrimSpace(fallback)
	}
	if raw == "" {
		return 0
	}
	id, err := strconv.ParseUint(raw, 10, 64)
	if err != nil {
		return 0
	}
	return uint(id)
}

// guestEntitlements is Free without the bulk send access of a signed-in Free workspace. It is for
// guests, whose own allowance the clients add, and for workspaces with an unverified email.
func guestEntitlements() PlanEntitlements {
	ent := entitlementsForPlanCode(PlanCodeFree)
	ent.Pages["bulk-message"] = false
	ent.Operations["bulk-message:send"] = false
	ent.Operations["bulk-message:create"] = false
	return ent
}

// FreeGuestPermissionSet returns the fail-closed permission set for unauthenticated clients.
func FreeGuestPermissionSet() ExtensionPermissionSet {
	ent := guestEntitlements()
	return ExtensionPermissionSet{
		Pages:      ent.Pages,
		Operations: ent.Operations,
	}
}

func entitlementsForPlanCode(code string) PlanEntitlements {
	switch strings.ToLower(strings.TrimSpace(code)) {
	case PlanCodeBusiness:
		return PlanEntitlements{
			Features: map[string]bool{
				"cloud_sync":       true,
				"cloud_media":      true,
				"bulk_campaigns":   true,
				"ai":               true,
				"plugins_webhooks": true,
				"team_portal":      true,
			},
			Pages: map[string]bool{
				"dashboard":          true,
				"contacts":           true,
				"bulk-message":       true,
				"message-templates":  true,
				"message-forwarding": true,
				"media-library":      true,
				"call-logs":          true,
				"stats-history":      true,
				"message-stats":      true,
				"knowledge-base":     true,
				"todolist":           true,
				"workflow":           true,
				"ai-analysis":        true,
				"credentials":        true,
				"plugins":            true,
				"settings":           true,
			},
			Operations: map[string]bool{
				"contacts:sync":             true,
				"contacts:create":           true,
				"contacts:update":           true,
				"contacts:delete":           true,
				"bulk-message:send":         true,
				"bulk-message:create":       true,
				"message-templates:create":  true,
				"message-templates:update":  true,
				"message-templates:delete":  true,
				"message-forwarding:update": true,
				"media-library:upload":      true,
				"media-library:delete":      true,
				"call-logs:delete":          true,
				"analytics:export":          true,
				"knowledge-base:create":     true,
				"knowledge-base:update":     true,
				"knowledge-base:delete":     true,
				"todolist:create":           true,
				"todolist:update":           true,
				"todolist:delete":           true,
				"workflow:create":           true,
				"workflow:update":           true,
				"workflow:delete":           true,
				"ai-analysis:run":           true,
				"settings:update":           true,
				"credentials:update":        true,
				"plugins:create":            true,
				"plugins:update":            true,
				"plugins:delete":            true,
				"smartReply":                true,
				"translate":                 true,
				"screenshot":                true,
				"quickReply":                true,
				"contactSettings":           true,
				"email":                     true,
				"messageFunctions":          true,
			},
		}
	case PlanCodePro:
		// Pro (active trial or paid) includes ordinary Flows (workflow) and Auto-forward
		// (message-forwarding). Business integrations stay Business-only: plugins_webhooks,
		// credentials, plugins and team_portal remain false, so plugins and
		// Flow steps that run an integration action are still unavailable on Pro.
		return PlanEntitlements{
			Features: map[string]bool{
				"cloud_sync":       true,
				"cloud_media":      true,
				"bulk_campaigns":   true,
				"ai":               true,
				"plugins_webhooks": false,
				"team_portal":      false,
			},
			Pages: map[string]bool{
				"dashboard":          true,
				"contacts":           true,
				"bulk-message":       true,
				"message-templates":  true,
				"message-forwarding": true,
				"media-library":      true,
				"call-logs":          true,
				"stats-history":      true,
				"message-stats":      true,
				"knowledge-base":     true,
				"todolist":           true,
				"workflow":           true,
				"ai-analysis":        true,
				"credentials":        false,
				"plugins":            false,
				"settings":           true,
			},
			Operations: map[string]bool{
				"contacts:sync":             true,
				"contacts:create":           true,
				"contacts:update":           true,
				"contacts:delete":           true,
				"bulk-message:send":         true,
				"bulk-message:create":       true,
				"message-templates:create":  true,
				"message-templates:update":  true,
				"message-templates:delete":  true,
				"message-forwarding:update": true,
				"media-library:upload":      true,
				"media-library:delete":      true,
				"call-logs:delete":          true,
				"analytics:export":          true,
				"knowledge-base:create":     true,
				"knowledge-base:update":     true,
				"knowledge-base:delete":     true,
				"todolist:create":           true,
				"todolist:update":           true,
				"todolist:delete":           true,
				"workflow:create":           true,
				"workflow:update":           true,
				"workflow:delete":           true,
				"ai-analysis:run":           true,
				"settings:update":           true,
				"credentials:update":        false,
				"plugins:create":            false,
				"plugins:update":            false,
				"plugins:delete":            false,
				"smartReply":                true,
				"translate":                 true,
				"screenshot":                true,
				"quickReply":                true,
				"contactSettings":           true,
				"email":                     true,
				"messageFunctions":          true,
			},
		}
	default:
		return PlanEntitlements{
			Features: map[string]bool{
				"cloud_sync":       false,
				"cloud_media":      false,
				// Free may send within the limits of contract §4.1.2, which clients enforce.
				"bulk_campaigns":   false,
				"ai":               true,
				"plugins_webhooks": false,
				"team_portal":      false,
			},
			Pages: map[string]bool{
				"dashboard":          true,
				"contacts":           true,
				"bulk-message":       true,
				"message-templates":  true,
				"message-forwarding": false,
				"media-library":      false,
				"call-logs":          false,
				"stats-history":      false,
				"message-stats":      false,
				"knowledge-base":     false,
				"todolist":           false,
				"workflow":           false,
				"ai-analysis":        false,
				"credentials":        false,
				"plugins":            false,
				"settings":           true,
			},
			Operations: map[string]bool{
				"contacts:sync":             false,
				"contacts:create":           true,
				"contacts:update":           true,
				"contacts:delete":           true,
				"bulk-message:send":         true,
				"bulk-message:create":       true,
				"message-templates:create":  true,
				"message-templates:update":  true,
				"message-templates:delete":  true,
				"message-forwarding:update": false,
				"media-library:upload":      false,
				"media-library:delete":      false,
				"call-logs:delete":          false,
				"analytics:export":          false,
				"knowledge-base:create":     false,
				"knowledge-base:update":     false,
				"knowledge-base:delete":     false,
				"todolist:create":           false,
				"todolist:update":           false,
				"todolist:delete":           false,
				"workflow:create":           false,
				"workflow:update":           false,
				"workflow:delete":           false,
				"ai-analysis:run":           false,
				"settings:update":           true,
				"credentials:update":        false,
				"plugins:create":            false,
				"plugins:update":            false,
				"plugins:delete":            false,
				"smartReply":                true,
				"translate":                 true,
				"screenshot":                true,
				"quickReply":                true,
				"contactSettings":           true,
				"email":                     false,
				"messageFunctions":          false,
			},
		}
	}
}
