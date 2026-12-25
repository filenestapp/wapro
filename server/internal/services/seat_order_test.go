package services

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/wa-plus/wa-plus-extension/server/internal/config"
	"github.com/wa-plus/wa-plus-extension/server/internal/models"
)

func seatFixture(t *testing.T, seats int, users ...*models.User) (*AuthService, BillingService, *multiSeatUserRepo) {
	t.Helper()
	tenants := &fakeTenantRepo{tenants: map[uint]*models.Tenant{3: {BaseModel: models.BaseModel{ID: 3}, IsActive: true}}}
	repo := newMultiSeatUserRepo(users...)
	plans := newFakeBillingRepo()
	end := time.Now().Add(24 * time.Hour)
	plans.subsByTenant[3] = &models.Subscription{TenantID: 3, PlanCode: PlanCodeBusiness, Status: "active", SeatLimit: seats, AICreditsLimit: 10000, StorageLimitMB: 10240, CurrentPeriodEnd: &end}
	billing := NewBillingService(plans, tenants, repo, nil, &config.Config{})
	if err := billing.SeedDefaultPlans(context.Background()); err != nil {
		t.Fatal(err)
	}
	auth := NewAuthService(repo, tenants, &authTestRoleRepo{}, t.Name(), time.Hour, time.Hour, 0)
	auth.SetBillingService(billing)
	return auth, billing, repo
}

func seatUser(id uint, externalID, role, email, status string) *models.User {
	return &models.User{BaseModel: models.BaseModel{ID: id}, TenantID: 3, ExternalID: externalID, Role: role, Email: email, EmailVerified: true, Status: status}
}

func TestSeatsOverTheLimitHaveTheFreePlan(t *testing.T) {
	ctx := context.Background()
	early := seatUser(1, "6580000001@c.us", "user", "", "active")
	member := seatUser(2, "6580000002@c.us", "user", "m@example.test", "active")
	late := seatUser(3, "6580000003@c.us", "user", "", "active")
	last := seatUser(4, "6580000004@c.us", "user", "", "active")
	owner := seatUser(5, "6580000005@c.us", "owner", "o@example.test", "active")
	auth, billing, repo := seatFixture(t, 3, early, member, late, last, owner)

	for _, u := range []*models.User{early, member, late, last, owner} {
		over := u == late || u == last
		snapshot, err := billing.GetUserSubscriptionSnapshot(ctx, u)
		if err != nil {
			t.Fatal(err)
		}
		if snapshot.SeatOverLimit != over || snapshot.PlanCode != PlanCodeBusiness || (snapshot.EffectivePlanCode == PlanCodeFree) != over ||
			(snapshot.EntitlementToken == "") != over || snapshot.Features["cloud_sync"] == over || !snapshot.Features["ai"] || snapshot.AICreditsLimit != 10000 {
			t.Errorf("seat %d: %+v", u.ID, snapshot)
		}
		if err := billing.CheckUserFeature(ctx, u, "plugins_webhooks"); errors.Is(err, ErrUpgradeRequired) != over {
			t.Errorf("seat %d: %v", u.ID, err)
		}
		_, fromAuth := auth.permissionsAndSubscription(ctx, u)
		if fromAuth == nil || fromAuth.SeatOverLimit != over {
			t.Errorf("seat %d: sign-in answers %+v", u.ID, fromAuth)
		}
	}

	// A freed seat goes to the next one in order.
	member.Status = "inactive"
	_ = repo.Update(ctx, member)
	for u, over := range map[*models.User]bool{late: false, last: true} {
		if snapshot, err := billing.GetUserSubscriptionSnapshot(ctx, u); err != nil || snapshot.SeatOverLimit != over {
			t.Errorf("seat %d after one was freed: %+v %v", u.ID, snapshot, err)
		}
	}
}

func TestBindNumbersOfAWorkspace(t *testing.T) {
	ctx := context.Background()
	const (
		ownNumber   = "6580000001@c.us"
		ownerNumber = "6580000005@c.us"
		extraNumber = "6580000006@c.us"
		taken       = "6580000002@c.us"
		disabled    = "6580000003@c.us"
		free        = "6580000004@c.us"
	)
	users := func() (owner, member, joined, extra *models.User, all []*models.User) {
		owner = seatUser(1, "acct:1", "owner", "o@example.test", "active")
		member = seatUser(2, ownNumber, "user", "m@example.test", "active")
		joined = seatUser(3, "acct:3", "user", "j@example.test", "active")
		extra = seatUser(4, taken, "user", "", "active")
		return owner, member, joined, extra, []*models.User{owner, member, joined, extra, seatUser(5, disabled, "user", "", "inactive"), seatUser(6, extraNumber, "user", "", "active")}
	}
	for _, tc := range []struct {
		name   string
		who    string // the owner with a number is "bound owner"
		number string
		want   error
		seat   uint // the user that has the number afterwards
	}{
		{"member, own number", "member", ownNumber, nil, 2},
		{"member, second number", "member", free, ErrWhatsAppMismatch, 0},
		{"member, number of another seat", "member", taken, ErrWhatsAppMismatch, 4},
		{"member, number of an inactive seat", "member", disabled, ErrWhatsAppMismatch, 0},
		{"new member, first number", "joined", free, nil, 3},
		{"new member, number of another seat", "joined", taken, ErrWhatsAppMismatch, 4},
		{"new member, number of an inactive seat", "joined", disabled, ErrSeatDisabled, 0},
		{"owner, number of an extra seat", "bound owner", taken, nil, 4},
		{"owner, another number", "bound owner", free, nil, 7},
		{"owner, first number", "owner", free, nil, 1},
		{"owner, own number", "bound owner", ownerNumber, nil, 1},
		{"owner, number of an inactive seat", "owner", disabled, ErrSeatDisabled, 0},
		{"owner, number of a member", "bound owner", ownNumber, ErrWhatsAppMismatch, 2},
		{"owner without a number, number of a member", "owner", ownNumber, ErrWhatsAppMismatch, 2},
		{"extra seat, another number", "extra", free, nil, 7},
		{"extra seat, own number", "extra", taken, nil, 4},
		{"extra seat, another extra number", "extra", extraNumber, nil, 6},
		{"extra seat, number of a member", "extra", ownNumber, ErrWhatsAppMismatch, 2},
		{"extra seat, number of the owner", "extra", ownerNumber, ErrWhatsAppMismatch, 1},
	} {
		t.Run(tc.name, func(t *testing.T) {
			owner, member, joined, extra, all := users()
			if tc.who != "owner" {
				owner.ExternalID = ownerNumber
			}
			auth, _, repo := seatFixture(t, 10, all...)
			who := map[string]*models.User{"bound owner": owner, "owner": owner, "member": member, "joined": joined, "extra": extra}[tc.who]
			_, err := auth.BindAuthenticatedWhatsAppAccount(ctx, who, BindWhatsAppRequest{ExternalID: tc.number, ConfirmNewSeat: true})
			if !errors.Is(err, tc.want) {
				t.Fatalf("got %v, want %v", err, tc.want)
			}
			holder, _ := repo.FindByExternalIDAndTenant(ctx, tc.number, 3)
			if id := holderID(holder); id != tc.seat {
				t.Fatalf("user %d has the number, want %d", id, tc.seat)
			}
			if tc.want != nil && len(repo.users) != len(all) {
				t.Fatal("a refused binding added a user")
			}
		})
	}
}

func TestBindAsksBeforeAFurtherSeat(t *testing.T) {
	ctx := context.Background()
	const ownNumber, extraNumber, disabled, free = "6580000001@c.us", "6580000002@c.us", "6580000003@c.us", "6580000004@c.us"
	for _, tc := range []struct {
		name   string
		who    int // index of the signed-in user
		number string
		limit  int
		want   error // nil when the answer is not the question
		asked  bool
	}{
		{"owner, further number", 0, free, 3, nil, true},
		{"extra seat, further number", 1, free, 3, nil, true},
		{"owner, further number, no free seat", 0, free, 2, ErrSeatLimitReached, false},
		{"owner, own number", 0, ownNumber, 3, nil, false},
		{"owner, number of an extra seat", 0, extraNumber, 3, nil, false},
		{"owner, number of an inactive seat", 0, disabled, 3, ErrSeatDisabled, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			all := []*models.User{seatUser(1, ownNumber, "owner", "o@example.test", "active"),
				seatUser(2, extraNumber, "user", "", "active"), seatUser(3, disabled, "user", "", "inactive")}
			auth, _, repo := seatFixture(t, tc.limit, all...)
			_, err := auth.BindAuthenticatedWhatsAppAccount(ctx, all[tc.who], BindWhatsAppRequest{ExternalID: tc.number, DisplayName: "Changed"})
			var question *SeatConfirmationError
			if errors.As(err, &question) != tc.asked || (!tc.asked && !errors.Is(err, tc.want)) {
				t.Fatalf("got %v", err)
			}
			if tc.asked && (question.SeatsUsed != 2 || question.SeatLimit == nil || *question.SeatLimit != 3) {
				t.Fatalf("got %+v", question)
			}
			if len(repo.users) != len(all) {
				t.Fatal("a seat was added without a confirmation")
			}
			if tc.asked && all[tc.who].DisplayName == "Changed" {
				t.Fatal("the question changed the profile")
			}
		})
	}

	t.Run("member, second number", func(t *testing.T) {
		member := seatUser(2, extraNumber, "user", "m@example.test", "active")
		auth, _, _ := seatFixture(t, 3, seatUser(1, ownNumber, "owner", "o@example.test", "active"), member)
		if _, err := auth.BindAuthenticatedWhatsAppAccount(ctx, member, BindWhatsAppRequest{ExternalID: free}); !errors.Is(err, ErrWhatsAppMismatch) {
			t.Fatalf("a member was asked about a seat: %v", err)
		}
	})

	t.Run("plan cannot be read", func(t *testing.T) {
		owner := seatUser(1, ownNumber, "owner", "o@example.test", "active")
		auth, _, _ := seatFixture(t, 3, owner)
		auth.SetBillingService(failingSnapshotBilling{})
		_, err := auth.BindAuthenticatedWhatsAppAccount(ctx, owner, BindWhatsAppRequest{ExternalID: free})
		var question *SeatConfirmationError
		if !errors.As(err, &question) || question.SeatLimit != nil || question.SeatsUsed != 1 {
			t.Fatalf("got %+v, %v", question, err)
		}
	})
}

func holderID(u *models.User) uint {
	if u == nil {
		return 0
	}
	return u.ID
}

type uncountedSeats struct{ *multiSeatUserRepo }

func (uncountedSeats) CountBoundWhatsAppSeatsByTenant(context.Context, uint) (int64, error) {
	return 0, errors.New("the seats cannot be counted")
}

func TestUncountedSeatsAreNotGivenThePlan(t *testing.T) {
	ctx := context.Background()
	seat := seatUser(1, "6580000001@c.us", "user", "", "active")
	auth, billing, repo := seatFixture(t, 3, seat)
	billing.(*billingService).userRepo = uncountedSeats{repo}
	if snapshot, err := billing.GetUserSubscriptionSnapshot(ctx, seat); err == nil {
		t.Fatalf("answered %+v", snapshot)
	}
	if err := billing.CheckUserFeature(ctx, seat, "cloud_sync"); err == nil || errors.Is(err, ErrUpgradeRequired) {
		t.Fatal(err)
	}
	if _, snapshot := auth.permissionsAndSubscription(ctx, seat); snapshot != nil && snapshot.EntitlementToken != "" {
		t.Fatalf("sign-in answers %+v", snapshot)
	}
	// The workspace itself stays readable, for example for its billing page.
	if snapshot, err := billing.GetSubscriptionSnapshot(ctx, 3); err != nil || snapshot.EffectivePlanCode != PlanCodeBusiness {
		t.Fatal(snapshot, err)
	}
}

func TestUnverifiedWorkspaceHasNoSeatOverTheLimit(t *testing.T) {
	ctx := context.Background()
	first := seatUser(1, "6580000001@c.us", "owner", "", "active")
	last := seatUser(2, "6580000002@c.us", "user", "", "active")
	auth, billing, _ := seatFixture(t, 1, first, last)
	billing = WithVerifiedEmailEntitlements(billing, auth)
	for _, required := range []bool{false, true} {
		auth.SetRequireVerifiedEmail(required)
		got, err := billing.GetUserSubscriptionSnapshot(ctx, last)
		if err != nil || got.EffectivePlanCode != PlanCodeFree || got.SeatOverLimit == required || got.EmailVerificationRequired != required {
			t.Fatalf("verification required %t: %+v %v", required, got, err)
		}
	}
}
