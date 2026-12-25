package services

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"net/http"
	"slices"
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
	ErrSubscriptionChanged = errors.New("the subscription is not the one that the customer saw")
	ErrRenewalCanceled     = errors.New("the subscription is set to end and does not renew")
	ErrStripeUnreadable    = errors.New("the subscription could not be read from stripe")
	ErrPlanUnchanged       = errors.New("the workspace already has this plan, interval and number of seats")
	ErrYearlyPlanOnly      = errors.New("a yearly Pro plan can only change to a yearly Business plan")
	ErrBusinessPlanActive  = errors.New("a Business plan can only change to Pro after it has ended")
	ErrPaymentDue          = errors.New("the subscription has an unpaid invoice")
	ErrStripeNotConfigured = errors.New("stripe billing is not configured")
	ErrPlanNotFound        = errors.New("billing plan not found")
	ErrNoStripeCustomer    = errors.New("no billing account exists for this workspace yet")
)

const closePagesTimeout = 10 * time.Second

const (
	PlanCodeFree     = "free"
	PlanCodePro      = "pro"
	PlanCodeBusiness = "business"
)

// MaxBusinessSeats is the largest total that a customer can choose without contacting us.
const MaxBusinessSeats = 100

// What each Business seat above the included ones adds to the shared limits of the workspace.
const (
	extraSeatAICredits = 2000
	extraSeatStorageMB = 2048
)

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
	StorageUsedBytes     *int64          `json:"storageUsedBytes,omitempty"` // only from WithStorageUsed
	PeriodKey            string          `json:"periodKey"`
	TrialEndsAt          *time.Time      `json:"trialEndsAt,omitempty"`
	CurrentPeriodStart   *time.Time      `json:"currentPeriodStart,omitempty"`
	CurrentPeriodEnd     *time.Time      `json:"currentPeriodEnd,omitempty"`
	CancelAtPeriodEnd    bool            `json:"cancelAtPeriodEnd"`
	HasStripeCustomer    bool            `json:"hasStripeCustomer"`
	// HasStripeSubscription: Stripe has a subscription that has not ended. A customer who opened a
	// checkout without paying has none.
	HasStripeSubscription bool            `json:"hasStripeSubscription"`
	// HasOpenInvoice: the customer still has to pay for the period or for a change.
	HasOpenInvoice       bool            `json:"hasOpenInvoice"`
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

// SeatChangeRequest asks for a new total of Business seats.
type SeatChangeRequest struct {
	Seats     int               `json:"seats" binding:"required"`
	Current   *SeenSubscription `json:"current" binding:"required"`
	ReturnURL string            `json:"returnUrl"`
}

// SeenSubscription is what the customer saw when choosing the new total of seats.
type SeenSubscription struct {
	Seats    int    `json:"seats" binding:"required"`
	Interval string `json:"interval" binding:"required"`
	// PeriodEnd is nil when the customer saw no such date.
	PeriodEnd         *time.Time `json:"periodEnd"`
	CancelAtPeriodEnd *bool      `json:"cancelAtPeriodEnd" binding:"required"`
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
	// CreateCheckoutSession returns the Stripe page that starts a subscription or, when the
	// workspace has one, the page that confirms its change.
	CreateCheckoutSession(ctx context.Context, tenantID uint, req CheckoutSessionRequest) (string, error)
	CreatePortalSession(ctx context.Context, tenantID uint, returnURL string) (string, error)
	// CreateSeatChangeSession returns the Stripe page that confirms a new total of Business seats.
	CreateSeatChangeSession(ctx context.Context, tenantID uint, req SeatChangeRequest) (string, error)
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

	sub := &models.Subscription{
		Status:             status,
		BillingInterval:    "month",
		CurrentPeriodStart: &now,
		TrialEndsAt:        trialEndsAt,
	}
	setPlan(sub, s.findPlanOrDefault(ctx, targetCode), 1)
	return sub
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
	if storageLimit <= 0 {
		storageLimit = planDef.StorageLimitMB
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
		CurrentPeriodStart:   paidPeriodStart(sub),
		CurrentPeriodEnd:     sub.CurrentPeriodEnd,
		CancelAtPeriodEnd:    sub.CancelAtPeriodEnd,
		HasStripeCustomer:    strings.TrimSpace(sub.StripeCustomerID) != "",
		HasOpenInvoice:       sub.HasOpenInvoice,
		HasStripeSubscription: sub.StripeSubscriptionID != "" && slices.Contains([]string{"active", "trialing", "past_due", "unpaid", "paused"}, sub.Status),
		Features:             ent.Features,
		Pages:                ent.Pages,
		Operations:           ent.Operations,
		EntitlementToken:     tokenStr,
		EntitlementExpiresAt: exp,
	}, countErr, nil
}

// paidPeriodStart returns nil without an end: Free starts at some time, but it is no paid period.
func paidPeriodStart(sub *models.Subscription) *time.Time {
	if sub.CurrentPeriodEnd == nil {
		return nil
	}
	return sub.CurrentPeriodStart
}

// WithStorageUsed adds what the files of the workspace take. It is read only where a client asks for its plan, because
// a snapshot is also taken for every request that a plan limits.
func WithStorageUsed(ctx context.Context, snapshot *SubscriptionSnapshot, files FileUploadService) (*SubscriptionSnapshot, error) {
	if files == nil || snapshot.TenantID == 0 {
		return snapshot, nil
	}
	used, err := files.StorageUsed(ctx, snapshot.TenantID)
	if err != nil {
		return nil, err
	}
	result := *snapshot
	result.StorageUsedBytes = &used
	return &result, nil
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

	successURL := strings.TrimSpace(req.SuccessURL)
	if successURL == "" && s.cfg != nil {
		successURL = s.cfg.Billing.StripeSuccessURL
	}
	cancelURL := strings.TrimSpace(req.CancelURL)
	if cancelURL == "" && s.cfg != nil {
		cancelURL = s.cfg.Billing.StripeCancelURL
	}
	quantity := seatsForQuantity(*plan, req.Quantity)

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

	// A second subscription would charge the customer twice, so an existing one is changed. Stripe
	// knows it before its event arrives here.
	changeExisting := func(existing *StripeSubscriptionObject) (string, error) {
		if existing.paymentDue() || existing.stillUnpaid(sub) {
			return "", ErrPaymentDue
		}
		if err := s.refuseUnpaidChange(ctx, sub, existing); err != nil {
			return "", err
		}
		if planCode == PlanCodePro {
			business, err := s.runsBusiness(ctx, sub, existing)
			if err != nil {
				return "", err
			}
			if business {
				return "", ErrBusinessPlanActive
			}
		}
		return s.confirmPlanChange(ctx, existing, *plan, StripeSubscriptionUpdateRequest{
			PriceID:      priceID,
			Quantity:     quantity,
			ReturnURL:    cancelURL,
			CompletedURL: successURL,
		})
	}
	existing, err := s.existingSubscription(ctx, customerID, sub.StripeSubscriptionID)
	if err != nil {
		return "", err
	}
	if existing != nil {
		return changeExisting(existing)
	}
	// Stripe has ended the subscription, but the workspace keeps Business until the paid period is over.
	// Buying Business again before that would charge twice for the same time.
	// Its event may not have arrived yet.
	ended := *sub
	if ended.StripeSubscriptionID != "" {
		ended.Status = "canceled"
	}
	if (planCode == PlanCodePro || ended.StripeSubscriptionID != "") && s.resolveEffectivePlanCode(&ended, s.nowFn()) == PlanCodeBusiness {
		return "", ErrBusinessPlanActive
	}

	trialDays := 0
	if planCode == PlanCodePro && sub.StripeSubscriptionID == "" && sub.Status == "free" && s.cfg != nil && s.cfg.Billing.DefaultTrialDays > 0 {
		trialDays = s.cfg.Billing.DefaultTrialDays
	}

	session, err := s.stripeClient.CreateCheckoutSession(ctx, StripeCheckoutSessionRequest{
		CustomerID:        customerID,
		ClientReferenceID: strconv.FormatUint(uint64(tenantID), 10),
		PriceID:           priceID,
		Quantity:          quantity,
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

	// The customer may have paid on an earlier page before it was closed.
	session, err = s.keepNewestCheckout(ctx, customerID, session)
	if err != nil {
		return "", err
	}
	existing, err = s.existingSubscription(ctx, customerID, sub.StripeSubscriptionID)
	if err != nil && !errors.Is(err, ErrPaymentDue) {
		return "", err
	}
	if existing != nil || err != nil {
		if closeErr := s.closeCheckouts(ctx, customerID, nil); closeErr != nil {
			return "", closeErr
		}
		if err != nil {
			return "", err
		}
		return changeExisting(existing)
	}
	return session.URL, nil
}

// keepNewestCheckout closes every other open checkout page of the customer, because paying on two
// of them would start two subscriptions. Requests at the same time agree on the page that stays.
func (s *billingService) keepNewestCheckout(ctx context.Context, customerID string, created *StripeCheckoutSessionResponse) (*StripeCheckoutSessionResponse, error) {
	open, err := s.stripeClient.ListOpenCheckoutSessions(ctx, customerID)
	if err != nil {
		return nil, err
	}
	newest := created
	for i := range open {
		if olderCheckout(*newest, open[i]) {
			newest = &open[i]
		}
	}
	return newest, s.closeCheckouts(ctx, customerID, newest)
}

func olderCheckout(a, b StripeCheckoutSessionResponse) bool {
	return a.Created < b.Created || a.Created == b.Created && a.ID < b.ID
}

// closeCheckouts closes the open checkout pages of the customer that are older than newest, or all
// of them without it. A newer page belongs to another request, which closes this one.
func (s *billingService) closeCheckouts(ctx context.Context, customerID string, newest *StripeCheckoutSessionResponse) error {
	var failed error
	for range 2 {
		open, err := s.stripeClient.ListOpenCheckoutSessions(ctx, customerID)
		if err != nil {
			return err
		}
		failed = nil
		for _, session := range open {
			if newest == nil || olderCheckout(session, *newest) {
				if err := s.stripeClient.ExpireCheckoutSession(ctx, session.ID); err != nil {
					failed = fmt.Errorf("close an earlier checkout: %w", err)
				}
			}
		}
		if failed == nil {
			return nil
		}
		// A page that was just paid or closed cannot expire. It is not in the list the next time.
	}
	return failed
}

// existingSubscription returns the running subscription of the customer, or nil. With several, the
// stored one comes first, then the oldest. The error is ErrPaymentDue when there is none, but the
// first payment of one is still being processed.
func (s *billingService) existingSubscription(ctx context.Context, customerID, storedID string) (*StripeSubscriptionObject, error) {
	subs, err := s.stripeClient.ListSubscriptions(ctx, customerID)
	if err != nil {
		return nil, err
	}
	// One that waits for its first payment is no plan of the customer yet.
	started := slices.DeleteFunc(slices.Clone(subs), func(sub StripeSubscriptionObject) bool { return sub.neverPaid() })
	if len(started) == 0 && len(subs) > 0 {
		return nil, ErrPaymentDue
	}
	if len(started) == 0 {
		return nil, nil
	}
	subs = started
	found := &subs[0]
	for i := range subs {
		if found.ID != storedID && (subs[i].ID == storedID || subs[i].Created < found.Created) {
			found = &subs[i]
		}
	}
	if len(subs) > 1 {
		log.Printf("ERROR billing: stripe customer %s pays for %d subscriptions, the workspace uses %s; cancel and refund the others in Stripe", customerID, len(subs), found.ID)
	}
	return found, nil
}

// confirmPlanChange returns the Stripe page that confirms a change of an existing subscription.
func (s *billingService) confirmPlanChange(ctx context.Context, remote *StripeSubscriptionObject, plan models.Plan, change StripeSubscriptionUpdateRequest) (string, error) {
	item, err := changeableItem(remote)
	if err != nil {
		return "", err
	}
	if item.Price.ID == change.PriceID && seatsForQuantity(plan, item.Quantity) == change.Quantity {
		return "", ErrPlanUnchanged
	}
	// Stripe would apply it at the end of the paid year, so the upgrade would seem to do nothing.
	if plan.Code == PlanCodeBusiness && change.PriceID == plan.StripePriceIDMonthly &&
		item.Price.Recurring.Interval == "year" && item.Price.ID != plan.StripePriceIDYearly {
		return "", ErrYearlyPlanOnly
	}
	change.CustomerID, change.SubscriptionID, change.ItemID = remote.Customer, remote.ID, item.ID
	configuration := ""
	if plan.Code == PlanCodePro {
		configuration = s.proPortalConfiguration()
	}
	return openPortal(configuration, func(configuration string) (*StripePortalSessionResponse, error) {
		change.Configuration = configuration
		return s.stripeClient.CreateSubscriptionUpdateSession(ctx, change)
	})
}

// planOfPrices names the plan whose current prices a subscription has. It is empty for a price that is
// no longer sold.
func (s *billingService) planOfPrices(ctx context.Context, remote *StripeSubscriptionObject) (string, error) {
	code, unknown := "", false
	for _, item := range remote.Items.Data {
		plan, err := s.planOfPrice(ctx, item.Price.ID)
		if err != nil {
			return "", err
		}
		switch {
		case plan == nil:
			unknown = true
		case plan.Code == PlanCodeBusiness:
			return PlanCodeBusiness, nil
		default:
			code = plan.Code
		}
	}
	if unknown {
		return "", nil
	}
	return code, nil
}

// planOfPrice returns the plan that is sold at a price, or nil.
func (s *billingService) planOfPrice(ctx context.Context, priceID string) (*models.Plan, error) {
	if priceID == "" {
		return nil, nil
	}
	plan, err := s.repo.FindPlanByStripePriceID(ctx, priceID)
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, nil
	}
	if err != nil {
		return nil, fmt.Errorf("read the plan of a stripe price: %w", err)
	}
	return plan, nil
}

// runsBusiness tells whether a running subscription is a Business plan. The stored plan decides when
// the price is no longer sold.
func (s *billingService) runsBusiness(ctx context.Context, stored *models.Subscription, remote *StripeSubscriptionObject) (bool, error) {
	code, err := s.planOfPrices(ctx, remote)
	if err != nil {
		return false, err
	}
	if code == "" {
		code = stored.PlanCode
	}
	return code == PlanCodeBusiness, nil
}

// refuseUnpaidChange stops a further change when Stripe holds a plan, seats or an interval that the
// workspace never got, because the invoice of that change was voided.
// A person checks it in Stripe. A paid change whose event is still on its way passes.
func (s *billingService) refuseUnpaidChange(ctx context.Context, stored *models.Subscription, remote *StripeSubscriptionObject) error {
	if remote.LatestInvoice == nil || remote.LatestInvoice.Status != "void" || len(remote.Items.Data) == 0 {
		return nil
	}
	code, err := s.planOfPrices(ctx, remote)
	if err != nil {
		return err
	}
	item := remote.Items.Data[0]
	interval := item.Price.Recurring.Interval
	if (code == "" || code == stored.PlanCode) && item.Quantity <= stored.SeatLimit &&
		(interval == "" || stored.BillingInterval == "" || interval == stored.BillingInterval) {
		return nil
	}
	log.Printf("ERROR billing: stripe subscription %s of tenant %d holds a change whose invoice was voided; check its invoices in Stripe, and set it back if the change was not paid", remote.ID, stored.TenantID)
	return ErrPaymentDue
}

// portalConfigurationTimeout keeps the billing page quick when Stripe is slow.
const portalConfigurationTimeout = 3 * time.Second

// proPortalConfiguration names the Stripe portal settings that offer the prices of Pro. The default
// settings offer only Business, so that nobody can leave a running Business plan for Pro there.
func (s *billingService) proPortalConfiguration() string {
	if s.cfg == nil {
		return ""
	}
	return strings.TrimSpace(s.cfg.Billing.StripePortalConfigurationPro)
}

// portalConfiguration returns the portal settings for a customer. Stripe is asked, because the stored
// plan can be older. Only a customer who has nothing but Pro gets the settings with the Pro prices.
func (s *billingService) portalConfiguration(ctx context.Context, sub *models.Subscription, customerID string) string {
	configuration := s.proPortalConfiguration()
	if configuration == "" || sub == nil || sub.PlanCode != PlanCodePro {
		return ""
	}
	ctx, cancel := context.WithTimeout(ctx, portalConfigurationTimeout)
	defer cancel()
	subs, err := s.stripeClient.ListSubscriptions(ctx, customerID)
	if err != nil {
		log.Printf("ERROR billing: subscriptions of stripe customer %s: %v; the billing page opens with the default settings", customerID, err)
		return ""
	}
	for i := range subs {
		code, err := s.planOfPrices(ctx, &subs[i])
		if err != nil {
			log.Printf("ERROR billing: %v; the billing page opens with the default settings", err)
			return ""
		}
		if code == "" && subs[i].ID == sub.StripeSubscriptionID {
			code = sub.PlanCode
		}
		if code != PlanCodePro {
			return ""
		}
	}
	if len(subs) == 0 {
		return ""
	}
	return configuration
}

// openPortal creates a Stripe page with the given portal settings. When Stripe refuses them, for
// example because of a wrong ID, the default settings are tried.
func openPortal(configuration string, create func(configuration string) (*StripePortalSessionResponse, error)) (string, error) {
	session, err := create(configuration)
	var refused *StripeError
	if configuration != "" && errors.As(err, &refused) && (refused.Status == http.StatusBadRequest || refused.Status == http.StatusNotFound) {
		log.Printf("ERROR billing: stripe refused a page with the portal configuration %s: %v; trying the default one", configuration, err)
		session, err = create("")
	}
	if err != nil {
		return "", err
	}
	return session.URL, nil
}

// changeableItem returns the item of a subscription that Stripe lets the customer change.
func changeableItem(remote *StripeSubscriptionObject) (*StripeSubscriptionItem, error) {
	if remote.Schedule != "" {
		return nil, ErrSeatChangeScheduled
	}
	if len(remote.Items.Data) != 1 {
		return nil, fmt.Errorf("expected one item in the stripe subscription, got %d", len(remote.Items.Data))
	}
	return &remote.Items.Data[0], nil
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
	return openPortal(s.portalConfiguration(ctx, sub, customerID), func(configuration string) (*StripePortalSessionResponse, error) {
		return s.stripeClient.CreateBillingPortalSession(ctx, customerID, effectiveReturnURL, configuration)
	})
}

func (s *billingService) CreateSeatChangeSession(ctx context.Context, tenantID uint, req SeatChangeRequest) (string, error) {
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
	if req.Seats < s.findPlanOrDefault(ctx, PlanCodeBusiness).SeatLimit || req.Seats > MaxBusinessSeats {
		return "", ErrInvalidSeatCount
	}

	// Stripe holds the current quantity, and the change names its subscription item.
	remote, err := s.stripeClient.GetSubscription(ctx, sub.StripeSubscriptionID)
	if err != nil {
		return "", fmt.Errorf("%w: %w", ErrStripeUnreadable, err)
	}
	if remote.paymentDue() || remote.renewing() || remote.stillUnpaid(sub) {
		return "", ErrPaymentDue
	}
	if err := s.refuseUnpaidChange(ctx, sub, remote); err != nil {
		return "", err
	}
	item, err := changeableItem(remote)
	if err != nil {
		return "", err
	}
	// The plan can have changed in Stripe before its event arrives here.
	plan, err := s.repo.FindPlanByStripePriceID(ctx, item.Price.ID)
	if err != nil {
		return "", fmt.Errorf("find the plan of stripe price %q: %w", item.Price.ID, err)
	}
	if plan.Code != PlanCodeBusiness {
		return "", ErrUpgradeRequired
	}
	currentSeats := seatsForQuantity(*plan, item.Quantity)
	if !req.Current.matches(remote, item, currentSeats) {
		// The event of a change can still be on its way. What Stripe says now is stored like an event,
		// so that the customer sees it when the page reads the plan again. An event that was stored since
		// this request read the workspace is newer and stays.
		err := s.storeStripeSubscription(ctx, sub, remote, false, func(changed *models.Subscription) error {
			_, err := s.repo.UpdateUnchangedSubscription(ctx, changed)
			return err
		})
		if err != nil {
			log.Printf("ERROR billing: store the changed stripe subscription %s of tenant %d: %v", remote.ID, tenantID, err)
		}
		return "", ErrSubscriptionChanged
	}
	// Stripe resumes the renewal when the customer confirms a change, and says so only in small print.
	if remote.CancelAtPeriodEnd {
		return "", ErrRenewalCanceled
	}
	if req.Seats == currentSeats {
		return "", ErrInvalidSeatCount
	}

	returnURL := strings.TrimSpace(req.ReturnURL)
	if returnURL == "" && s.cfg != nil {
		returnURL = s.cfg.Billing.StripePortalReturnURL
	}
	session, err := s.stripeClient.CreateSubscriptionUpdateSession(ctx, StripeSubscriptionUpdateRequest{
		CustomerID:     remote.Customer,
		SubscriptionID: remote.ID,
		ItemID:         item.ID,
		Quantity:       req.Seats,
		ReturnURL:      returnURL,
	})
	if err != nil {
		return "", err
	}
	return session.URL, nil
}

// matches tells whether Stripe still has the subscription that the customer saw.
func (c *SeenSubscription) matches(remote *StripeSubscriptionObject, item *StripeSubscriptionItem, seats int) bool {
	if c == nil || c.CancelAtPeriodEnd == nil || c.Seats != seats || *c.CancelAtPeriodEnd != remote.CancelAtPeriodEnd {
		return false
	}
	if interval := item.Price.Recurring.Interval; interval != "" && c.Interval != interval {
		return false
	}
	periodEnd := remote.CurrentPeriodEnd
	if periodEnd == 0 {
		periodEnd = item.CurrentPeriodEnd
	}
	return c.PeriodEnd == nil || c.PeriodEnd.Unix() == periodEnd
}

// seatsForQuantity returns the seats that a Stripe quantity stands for. Only Business sells
// extra seats, and its price covers the included seats at any lower quantity.
func seatsForQuantity(plan models.Plan, quantity int) int {
	if plan.Code == PlanCodeBusiness && quantity > plan.SeatLimit {
		return quantity
	}
	return plan.SeatLimit
}

// setPlan stores a plan with its limits. All seats of a workspace share the AI credits and the
// storage, and each seat above the included ones adds to them.
func setPlan(sub *models.Subscription, plan models.Plan, quantity int) {
	sub.PlanID = plan.ID
	sub.PlanCode = plan.Code
	sub.SeatLimit = seatsForQuantity(plan, quantity)
	extra := sub.SeatLimit - plan.SeatLimit
	sub.AICreditsLimit = plan.AICreditsMonthly + extra*extraSeatAICredits
	sub.StorageLimitMB = plan.StorageLimitMB + extra*extraSeatStorageMB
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
	if strings.HasPrefix(event.Type, "customer.subscription.") || event.Type == "checkout.session.completed" ||
		event.Type == "invoice.paid" || event.Type == "invoice.payment_failed" || event.Type == "invoice.voided" ||
		event.Type == "invoice.marked_uncollectible" {
		var err error
		if subscription, err = s.subscriptionOfEvent(ctx, event.Type, event.Data.Object); err != nil {
			return err
		}
	}
	ended, err := s.endedSubscriptionOfEvent(ctx, event.Type, event.Data.Object, subscription)
	if err != nil {
		return err
	}
	if ended != nil && event.Type != "invoice.paid" {
		// Voiding can take long, and other events change the workspace meanwhile. So the end of the
		// subscription is stored first. The event is recorded last, so that Stripe sends it again
		// when an invoice is not voided.
		if err := s.applyStripeEvent(ctx, event.Type, event.Data.Object, subscription); err != nil {
			return err
		}
		if err := s.voidUnpaidInvoices(ctx, ended.ID); err != nil {
			log.Printf("ERROR billing: stripe subscription %s ended: %v", ended.ID, err)
			return err
		}
		_, err := s.repo.RecordBillingEventIfNew(ctx, event.ID, event.Type)
		return err
	}

	// Once the event is recorded, Stripe does not get another chance to send it.
	if subscription != nil {
		if _, err := s.planOfPrices(ctx, subscription); err != nil {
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
	if strings.HasPrefix(event.Type, "customer.subscription.") {
		s.logLeftBusiness(ctx, event.Data.Object, subscription)
	}
	if ended != nil && event.Type == "invoice.paid" {
		logPaymentAfterEnd(event.Data.Object, ended)
	}
	return s.applyStripeEvent(ctx, event.Type, event.Data.Object, subscription)
}

func (s *billingService) applyStripeEvent(ctx context.Context, eventType string, rawObj json.RawMessage, subscription *StripeSubscriptionObject) error {
	switch eventType {
	case "checkout.session.completed":
		return s.handleCheckoutCompleted(ctx, rawObj, subscription)
	// Stripe drops a change that stays unpaid, and then voids its invoice.
	case "customer.subscription.created", "customer.subscription.updated", "customer.subscription.pending_update_applied",
		"customer.subscription.pending_update_expired", "invoice.paid", "invoice.payment_failed", "invoice.voided",
		"invoice.marked_uncollectible":
		return s.handleSubscriptionUpdated(ctx, subscription, false)
	case "customer.subscription.deleted":
		// The customer can have another subscription, which then takes over.
		return s.handleSubscriptionUpdated(ctx, subscription, subscription.ID == eventObjectID(rawObj))
	default:
		return nil
	}
}

// subscriptionOfEvent returns the subscription that the workspace uses after the event. That is not
// always the one in the event, because a customer can have a second or an ended one.
func (s *billingService) subscriptionOfEvent(ctx context.Context, eventType string, rawObj json.RawMessage) (*StripeSubscriptionObject, error) {
	var sent StripeSubscriptionObject
	if strings.HasPrefix(eventType, "customer.subscription.") {
		if err := json.Unmarshal(rawObj, &sent); err != nil {
			return nil, err
		}
	} else {
		var err error
		if sent.ID, sent.Customer, err = eventSubscription(rawObj); err != nil {
			return nil, err
		}
		// Only Stripe can tell what was paid.
		if sent.ID == "" || s.stripeClient == nil || !s.stripeClient.IsConfigured() {
			return nil, nil
		}
	}
	if sent.ID == "" || s.stripeClient == nil || !s.stripeClient.IsConfigured() {
		return &sent, nil
	}
	if sent.Customer != "" {
		storedID := ""
		if stored, err := s.repo.FindSubscriptionByStripeCustomerID(ctx, sent.Customer); err == nil {
			storedID = stored.StripeSubscriptionID
		} else if !errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, err
		}
		existing, err := s.existingSubscription(ctx, sent.Customer, storedID)
		if err != nil && !errors.Is(err, ErrPaymentDue) {
			return nil, fmt.Errorf("read the subscriptions of the customer: %w", err)
		}
		if existing != nil {
			return existing, nil
		}
	}
	// Events can arrive late or in another order, so the copy in the event may be older than what
	// is stored.
	latest, err := s.stripeClient.GetSubscription(ctx, sent.ID)
	if err != nil {
		return nil, fmt.Errorf("read the subscription of the event: %w", err)
	}
	return latest, nil
}

// eventSubscription returns the IDs of the subscription and the customer that a checkout or an
// invoice names.
func eventSubscription(rawObj json.RawMessage) (subscriptionID, customerID string, err error) {
	var object struct {
		Customer     string `json:"customer"`
		Subscription string `json:"subscription"`
		// Invoices of newer Stripe API versions name the subscription here only.
		Parent struct {
			SubscriptionDetails struct {
				Subscription string `json:"subscription"`
			} `json:"subscription_details"`
		} `json:"parent"`
	}
	if err := json.Unmarshal(rawObj, &object); err != nil {
		return "", "", err
	}
	if object.Subscription == "" {
		object.Subscription = object.Parent.SubscriptionDetails.Subscription
	}
	return object.Subscription, object.Customer, nil
}

// logLeftBusiness reports a subscription that was Business when Stripe sent the event and is Pro now.
// The workspace may never have stored Business.
func (s *billingService) logLeftBusiness(ctx context.Context, rawObj json.RawMessage, latest *StripeSubscriptionObject) {
	var sent StripeSubscriptionObject
	if latest == nil || json.Unmarshal(rawObj, &sent) != nil || sent.ID != latest.ID {
		return
	}
	before, err := s.planOfPrices(ctx, &sent)
	if err != nil || before != PlanCodeBusiness {
		return
	}
	if now, err := s.planOfPrices(ctx, latest); err == nil && now == PlanCodePro {
		log.Printf("ERROR billing: stripe subscription %s changed from Business to Pro; check it in Stripe", latest.ID)
	}
}

// endedSubscriptionOfEvent returns the subscription that the event itself is about when it has
// ended, or nil. used is the subscription that the workspace uses after the event.
func (s *billingService) endedSubscriptionOfEvent(ctx context.Context, eventType string, rawObj json.RawMessage, used *StripeSubscriptionObject) (*StripeSubscriptionObject, error) {
	if s.stripeClient == nil || !s.stripeClient.IsConfigured() {
		return nil, nil
	}
	var subject StripeSubscriptionObject
	switch eventType {
	case "customer.subscription.deleted":
		if err := json.Unmarshal(rawObj, &subject); err != nil {
			return nil, err
		}
	case "invoice.paid", "invoice.payment_failed":
		id, _, err := eventSubscription(rawObj)
		if err != nil || id == "" {
			return nil, err
		}
		if used == nil || used.ID != id {
			if used, err = s.stripeClient.GetSubscription(ctx, id); err != nil {
				return nil, fmt.Errorf("read the subscription of the invoice: %w", err)
			}
		}
		if used.Status != "canceled" {
			return nil, nil
		}
		subject = *used
	}
	if subject.ID == "" {
		return nil, nil
	}
	// The Stripe account can hold customers that belong to no workspace.
	if parseTenantIDFromMetadata(subject.Metadata, "") == 0 {
		if _, err := s.repo.FindSubscriptionByStripeCustomerID(ctx, subject.Customer); errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, nil
		} else if err != nil {
			return nil, err
		}
	}
	return &subject, nil
}

// voidUnpaidInvoices voids the invoices of an ended subscription, because Stripe keeps them payable:
// https://docs.stripe.com/billing/subscriptions/overview#subscription-statuses
func (s *billingService) voidUnpaidInvoices(ctx context.Context, subscriptionID string) error {
	var failed error
	for range 2 {
		unpaid, err := s.stripeClient.ListUnpaidInvoices(ctx, subscriptionID)
		if err != nil {
			return fmt.Errorf("read the unpaid invoices of an ended subscription: %w", err)
		}
		failed = nil
		for _, invoice := range unpaid {
			// Its invoice.paid or invoice.payment_failed event is still to come.
			if invoice.PaymentIntent.Status == "processing" {
				continue
			}
			if err := s.stripeClient.VoidInvoice(ctx, invoice.ID); err != nil {
				failed = errors.Join(failed, fmt.Errorf("void invoice %s of an ended subscription: %w", invoice.ID, err))
			}
		}
		if failed == nil {
			return nil
		}
		// An invoice that was just paid cannot be voided. It is not in the list the next time.
	}
	return failed
}

// logPaymentAfterEnd reports an invoice that was paid after its subscription ended. An earlier
// payment can have a late event.
func logPaymentAfterEnd(rawObj json.RawMessage, ended *StripeSubscriptionObject) {
	var invoice struct {
		ID                string `json:"id"`
		AmountPaid        int64  `json:"amount_paid"`
		StatusTransitions struct {
			PaidAt int64 `json:"paid_at"`
		} `json:"status_transitions"`
	}
	_ = json.Unmarshal(rawObj, &invoice)
	if invoice.AmountPaid > 0 && invoice.StatusTransitions.PaidAt >= ended.EndedAt {
		log.Printf("ERROR billing: stripe customer %s paid invoice %s after subscription %s ended; refund it in Stripe", ended.Customer, invoice.ID, ended.ID)
	}
}

func eventObjectID(rawObj json.RawMessage) string {
	var object struct {
		ID string `json:"id"`
	}
	_ = json.Unmarshal(rawObj, &object)
	return object.ID
}

func (s *billingService) handleCheckoutCompleted(ctx context.Context, rawObj json.RawMessage, subscription *StripeSubscriptionObject) error {
	var session struct {
		Customer          string            `json:"customer"`
		ClientReferenceID string            `json:"client_reference_id"`
		Metadata          map[string]string `json:"metadata"`
	}
	if err := json.Unmarshal(rawObj, &session); err != nil {
		return err
	}
	if subscription == nil {
		return nil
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
	return s.applyStripeSubscriptionObject(ctx, tenantID, subscription, false)
}

func (s *billingService) handleSubscriptionUpdated(ctx context.Context, subObj *StripeSubscriptionObject, deleted bool) error {
	if subObj == nil {
		return nil
	}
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

// applyStripeSubscriptionObject stores the plan, limits and period that the customer has paid for.
// Until a payment succeeds the workspace keeps what it had.
func (s *billingService) applyStripeSubscriptionObject(ctx context.Context, tenantID uint, obj *StripeSubscriptionObject, deleted bool) error {
	sub, err := s.EnsureTenantSubscription(ctx, tenantID, false)
	if err != nil {
		return err
	}
	return s.storeStripeSubscription(ctx, sub, obj, deleted, func(changed *models.Subscription) error {
		return s.repo.UpsertSubscription(ctx, changed)
	})
}

// storeStripeSubscription changes the stored subscription to what the customer has paid for and stores it.
func (s *billingService) storeStripeSubscription(ctx context.Context, sub *models.Subscription, obj *StripeSubscriptionObject, deleted bool, store func(*models.Subscription) error) error {
	tenantID := sub.TenantID
	paid := obj.paid() && !deleted
	if !paid && (obj.ID == "" || obj.ID != sub.StripeSubscriptionID) {
		return nil
	}
	if obj.Customer != "" {
		sub.StripeCustomerID = obj.Customer
		_ = s.repo.UpdateTenantStripeCustomerID(ctx, tenantID, obj.Customer)
	}
	stillUnpaid := obj.stillUnpaid(sub)
	now := s.nowFn()
	runningBusiness := s.resolveEffectivePlanCode(sub, now) == PlanCodeBusiness && sub.CurrentPeriodEnd != nil && sub.CurrentPeriodEnd.After(now)
	started := obj.ID != "" && obj.ID != sub.StripeSubscriptionID
	if started {
		sub.StripeSubscriptionID = obj.ID
	}

	status := strings.ToLower(strings.TrimSpace(obj.Status))
	if deleted {
		status = "canceled"
	}
	if status == "" {
		status = "active"
	}
	if !deleted && stillUnpaid {
		status = "unpaid"
	}
	sub.Status = status
	sub.CancelAtPeriodEnd = obj.CancelAtPeriodEnd
	sub.HasOpenInvoice = status != "canceled" && obj.LatestInvoice != nil && obj.LatestInvoice.Status == "open"
	if !paid {
		return store(sub)
	}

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

	var err error
	var resolvedPlan *models.Plan
	var qty int
	if len(obj.Items.Data) > 0 {
		item := obj.Items.Data[0]
		qty = item.Quantity
		if item.Price.Recurring.Interval != "" {
			sub.BillingInterval = item.Price.Recurring.Interval
		}
		if resolvedPlan, err = s.planOfPrice(ctx, item.Price.ID); err != nil {
			return err
		}
	}
	// The price is no longer sold. A subscription that is stored already keeps its plan, because its
	// metadata still names the plan of its first checkout.
	if resolvedPlan == nil && !started && (sub.PlanCode == PlanCodePro || sub.PlanCode == PlanCodeBusiness) {
		p := s.findPlanOrDefault(ctx, sub.PlanCode)
		resolvedPlan = &p
	}
	if resolvedPlan == nil {
		if metaCode := strings.ToLower(strings.TrimSpace(obj.Metadata["plan_code"])); metaCode != "" {
			p := s.findPlanOrDefault(ctx, metaCode)
			resolvedPlan = &p
		}
	}
	if resolvedPlan != nil {
		// Only a new subscription may be Pro, and only after the paid period of Business.
		if resolvedPlan.Code == PlanCodePro && (runningBusiness || !started && sub.PlanCode == PlanCodeBusiness) {
			log.Printf("ERROR billing: tenant %d changed from Business to Pro with stripe subscription %s; check it in Stripe", tenantID, obj.ID)
		}
		setPlan(sub, *resolvedPlan, qty)
	}

	if err := store(sub); err != nil {
		return err
	}
	if started {
		s.closePagesAfterPayment(ctx, obj.Customer)
	}
	return nil
}

// stillUnpaid tells that Stripe calls the subscription active, although the customer has not paid
// since an invoice was given up. The invoice of the next period changes nothing until it is paid.
func (s *StripeSubscriptionObject) stillUnpaid(stored *models.Subscription) bool {
	return s.givenUp() || s.Status == "active" && !s.paid() && stored.StripeSubscriptionID == s.ID && stored.Status == "unpaid"
}

// closePagesAfterPayment closes the checkout pages that are still open when a subscription starts,
// because the customer can have paid an earlier invoice meanwhile. The subscription is stored
// already, so a failure only leaves a page open.
func (s *billingService) closePagesAfterPayment(ctx context.Context, customerID string) {
	if customerID == "" || s.stripeClient == nil || !s.stripeClient.IsConfigured() {
		return
	}
	ctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), closePagesTimeout)
	defer cancel()
	if err := s.closeCheckouts(ctx, customerID, nil); err != nil {
		log.Printf("ERROR billing: open checkout pages of stripe customer %s: %v", customerID, err)
	}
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
	case "past_due", "unpaid", "canceled":
		// The stored period is the last one that was paid.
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
