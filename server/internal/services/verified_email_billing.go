package services

import (
	"context"

	"github.com/wa-plus/wa-plus-extension/server/internal/models"
)

// verifiedEmailBilling withholds paid entitlements from a workspace whose account email is not
// verified while the server enforces verification (issue #64). The routes that report a
// subscription (/api/billing/subscription, the sign-in responses, permissions) stay reachable so
// that the client can show the plan and the verify prompt, but they report Free entitlements and
// issue no entitlement lease, so a trial or paid plan cannot be used offline before verifying.
// The subscription itself (plan, status, trial end) is reported unchanged.
type verifiedEmailBilling struct {
	BillingService
	auth *AuthService
}

// WithVerifiedEmailEntitlements wraps billing so that its subscription snapshots follow the
// verification gate. Use the result everywhere the server reports a subscription.
func WithVerifiedEmailEntitlements(billing BillingService, auth *AuthService) BillingService {
	if billing == nil {
		return nil
	}
	return &verifiedEmailBilling{BillingService: billing, auth: auth}
}

func (b *verifiedEmailBilling) GetSubscriptionSnapshot(ctx context.Context, tenantID uint) (*SubscriptionSnapshot, error) {
	snapshot, err := b.BillingService.GetSubscriptionSnapshot(ctx, tenantID)
	return b.restrict(ctx, tenantID, snapshot, err)
}

func (b *verifiedEmailBilling) GetUserSubscriptionSnapshot(ctx context.Context, user *models.User) (*SubscriptionSnapshot, error) {
	snapshot, err := b.BillingService.GetUserSubscriptionSnapshot(ctx, user)
	return b.restrict(ctx, user.TenantID, snapshot, err)
}

func (b *verifiedEmailBilling) restrict(ctx context.Context, tenantID uint, snapshot *SubscriptionSnapshot, err error) (*SubscriptionSnapshot, error) {
	if tenantID == 0 || !b.auth.RequireVerifiedEmail() {
		return snapshot, err
	}
	verified, verr := b.auth.TenantEmailVerified(ctx, tenantID)
	if verr == nil && verified {
		return snapshot, err
	}
	// Unverified, or the state could not be read: fail closed. Without a snapshot (billing read
	// failed) report Free rather than an error, so callers do not fall back to role defaults.
	restricted := SubscriptionSnapshot{TenantID: tenantID, PlanCode: PlanCodeFree, Status: "free"}
	if err == nil && snapshot != nil {
		restricted = *snapshot
	}
	restricted.withholdPlan()
	restricted.SeatOverLimit = false // Every seat has the Free functions now.
	// Unlike a seat over the limit, an unverified workspace has no bulk send access at all.
	free := guestEntitlements()
	restricted.Pages = free.Pages
	restricted.Operations = free.Operations
	restricted.EmailVerificationRequired = true
	return &restricted, nil
}
