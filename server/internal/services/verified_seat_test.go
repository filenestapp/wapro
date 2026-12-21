package services

import (
	"context"
	"errors"
	"testing"

	"github.com/wa-plus/wa-plus-extension/server/internal/config"
	"github.com/wa-plus/wa-plus-extension/server/internal/models"
	"github.com/wa-plus/wa-plus-extension/server/internal/repositories"
)

func TestVerifiedSeatAllowance(t *testing.T) {
	for _, tc := range []struct {
		name                    string
		gate, verified, blocked bool
	}{
		{"gate off", false, false, false},
		{"verified paid workspace", true, true, false},
		{"pending verification", true, false, true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			ctx := context.Background()
			owner := &models.User{BaseModel: models.BaseModel{ID: 10}, TenantID: 3, ExternalID: "1000@c.us", Email: "owner@example.test", Role: "owner", Status: "active", EmailVerified: tc.verified}
			f := newAuthFixture(t, false, owner)
			store := newFakeBillingRepo()
			billing := NewBillingService(store, f.tenants, f.users, &fakeStripeClient{}, &config.Config{})
			if err := billing.SeedDefaultPlans(ctx); err != nil {
				t.Fatal(err)
			}
			if err := store.UpsertSubscription(ctx, &models.Subscription{TenantID: owner.TenantID, PlanCode: PlanCodeBusiness, Status: "active", SeatLimit: 3}); err != nil {
				t.Fatal(err)
			}
			f.svc.SetRequireVerifiedEmail(tc.gate)
			effective := WithVerifiedEmailEntitlements(billing, f.svc)
			f.svc.SetBillingService(effective)
			snapshot, err := effective.GetSubscriptionSnapshot(ctx, owner.TenantID)
			if err != nil || snapshot.SeatLimit != 3 || snapshot.SeatsUsed != 1 || snapshot.EmailVerificationRequired != tc.blocked {
				t.Fatalf("incorrect informational snapshot: %+v, %v", snapshot, err)
			}
			_, err = f.svc.BindAuthenticatedWhatsAppAccount(ctx, owner, BindWhatsAppRequest{ExternalID: "2000@c.us"})
			if tc.blocked {
				if !errors.Is(err, ErrSeatLimitReached) {
					t.Fatalf("second seat must be refused, got %v", err)
				}
				if len(f.users.users) != 1 {
					t.Fatal("unexpected seat creation")
				}
			} else if err != nil || len(f.users.users) != 2 {
				t.Fatalf("paid seat denied: %v", err)
			}
		})
	}
}

func TestVerifiedSeatFirstClaimAndRefreshDuringBillingFailure(t *testing.T) {
	for _, verified := range []bool{false, true} {
		testFirstClaimDuringBillingFailure(t, verified)
	}
}

func testFirstClaimDuringBillingFailure(t *testing.T, verified bool) {
	t.Helper()
	ctx := context.Background()
	owner := &models.User{BaseModel: models.BaseModel{ID: 7}, TenantID: 3, ExternalID: "acct:7", EmailVerified: verified, Email: "owner@example.test", Role: "owner", Status: "active"}
	f := newAuthFixture(t, false, owner)
	f.svc.SetRequireVerifiedEmail(true)
	f.svc.SetBillingService(WithVerifiedEmailEntitlements(failingSnapshotBilling{}, f.svc))
	req := BindWhatsAppRequest{ExternalID: "1000@c.us"}
	if _, err := f.svc.BindAuthenticatedWhatsAppAccount(ctx, owner, req); err != nil {
		t.Fatalf("first Free seat: %v", err)
	}
	req.DisplayName = "Rebound"
	if _, err := f.svc.BindAuthenticatedWhatsAppAccount(ctx, owner, req); err != nil {
		t.Fatalf("refresh: %v", err)
	}
	if f.users.users[owner.ID].DisplayName != "Rebound" {
		t.Fatal("profile not refreshed")
	}
	_, err := f.svc.BindAuthenticatedWhatsAppAccount(ctx, owner, BindWhatsAppRequest{ExternalID: "2000@c.us"})
	if !errors.Is(err, ErrSeatLimitReached) || len(f.users.users) != 1 {
		t.Fatalf("unexpected second seat: %v", err)
	}
}

func (r *multiSeatUserRepo) WithWhatsAppSeatLock(ctx context.Context, expected *models.User, allocate func(repositories.UserRepository, *models.User, bool) error) error {
	owner, err := (&memIdentityRepo{users: r}).FindAccountOwner(ctx, expected.TenantID)
	if err != nil {
		return err
	}
	current, err := r.FindByID(ctx, expected.ID)
	if err != nil {
		return err
	}
	if current.TenantID != expected.TenantID || current.CredentialVersion != expected.CredentialVersion {
		return repositories.ErrStaleUserCredential
	}
	return allocate(r, current, owner != nil && owner.EmailVerified)
}

func (r *authTestUserRepo) WithWhatsAppSeatLock(_ context.Context, _ *models.User, _ func(repositories.UserRepository, *models.User, bool) error) error {
	return errors.New("unexpected seat allocation")
}

func (r *fakeUserRepo) WithWhatsAppSeatLock(_ context.Context, _ *models.User, _ func(repositories.UserRepository, *models.User, bool) error) error {
	return errors.New("unexpected seat allocation")
}

func TestVerifiedSeatRechecksOwnerAndKeepsExistingSeats(t *testing.T) {
	ctx := context.Background()
	owner := &models.User{BaseModel: models.BaseModel{ID: 1}, TenantID: 3, ExternalID: "1000@c.us", Email: "owner@example.test", Role: "owner", Status: "active"}
	member := &models.User{BaseModel: models.BaseModel{ID: 2}, TenantID: 3, ExternalID: "2000@c.us", EmailVerified: true, Role: "user", Status: "active"}
	f := newAuthFixture(t, false, owner, member)
	f.svc.SetRequireVerifiedEmail(true)
	// A paid snapshot without a marker cannot override the locked owner state.
	f.svc.SetBillingService(seatTestPlan{})
	for _, email := range []string{owner.Email, ""} {
		f.users.users[owner.ID].Email = email
		_, err := f.svc.BindAuthenticatedWhatsAppAccount(ctx, member, BindWhatsAppRequest{ExternalID: "3000@c.us"})
		if !errors.Is(err, ErrSeatLimitReached) {
			t.Fatalf("new seat should be blocked for unverified or missing owner: %v", err)
		}
	}
	_, err := f.svc.BindAuthenticatedWhatsAppAccount(ctx, owner, BindWhatsAppRequest{ExternalID: member.ExternalID, DisplayName: "Existing"})
	if err != nil || len(f.users.users) != 2 || f.users.users[member.ID].DisplayName != "Existing" {
		t.Fatalf("existing seat refresh over the Free allowance failed: %v", err)
	}
}

func (r *multiSeatUserRepo) MoveAuthenticatedUser(ctx context.Context, expected *models.User, tenantID uint, _ int) (*models.User, error) {
	current, err := r.FindByID(ctx, expected.ID)
	if err != nil || current.TenantID != expected.TenantID || current.CredentialVersion != expected.CredentialVersion {
		return nil, repositories.ErrStaleUserCredential
	}
	if current.TenantID != tenantID {
		if models.IsAccountOwner(current) {
			return nil, repositories.ErrOwnerMove
		}
		current.TenantID = tenantID
		current.CredentialVersion++
	}
	return current, r.Update(ctx, current)
}
