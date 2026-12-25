package services

import (
	"context"
	"reflect"
	"strings"
	"testing"
	"time"

	"golang.org/x/crypto/bcrypt"
	"gorm.io/gorm"

	"github.com/wa-plus/wa-plus-extension/server/internal/config"
	"github.com/wa-plus/wa-plus-extension/server/internal/models"
	"github.com/wa-plus/wa-plus-extension/server/internal/repositories"
)

type authTestUserRepo struct {
	user *models.User
}

func (r *authTestUserRepo) FindByExternalID(ctx context.Context, externalID string) (*models.User, error) {
	return r.user, nil
}

func (r *authTestUserRepo) FindByExternalIDAndTenant(ctx context.Context, externalID string, tenantID uint) (*models.User, error) {
	return r.user, nil
}

func (r *authTestUserRepo) FindByID(ctx context.Context, id uint) (*models.User, error) {
	return r.user, nil
}

func (r *authTestUserRepo) Create(ctx context.Context, user *models.User) error {
	r.user = user
	return nil
}

func (r *authTestUserRepo) Update(ctx context.Context, user *models.User) error {
	r.user = user
	return nil
}

func (r *authTestUserRepo) FindForLogin(ctx context.Context, email string) (*models.User, error) {
	return r.FindByEmail(ctx, email)
}

func (r *authTestUserRepo) FindByEmail(ctx context.Context, email string) (*models.User, error) {
	return r.user, nil
}

func (r *authTestUserRepo) ListByTenant(ctx context.Context, tenantID uint) ([]*models.User, error) {
	return []*models.User{r.user}, nil
}

func (r *authTestUserRepo) SeatHolderByExternalID(ctx context.Context, externalID string, tenantID uint) (*models.User, error) {
	return nil, gorm.ErrRecordNotFound
}

func (r *authTestUserRepo) CountSeatsBefore(ctx context.Context, user *models.User) (int64, error) {
	return 0, nil
}

func (r *authTestUserRepo) CountBoundWhatsAppSeatsByTenant(ctx context.Context, tenantID uint) (int64, error) {
	return 1, nil
}

type authTestRoleRepo struct{}

func (r *authTestRoleRepo) FindByID(ctx context.Context, tenantID, roleID uint) (*models.WhatsAppRole, error) {
	return nil, nil
}

func (r *authTestRoleRepo) FindAll(ctx context.Context, tenantID uint) ([]models.WhatsAppRole, error) {
	return nil, nil
}

func (r *authTestRoleRepo) FindByName(ctx context.Context, tenantID uint, name string) (*models.WhatsAppRole, error) {
	return nil, nil
}

func (r *authTestRoleRepo) FindDefault(ctx context.Context, tenantID uint) (*models.WhatsAppRole, error) {
	return nil, nil
}

func (r *authTestRoleRepo) Create(ctx context.Context, role *models.WhatsAppRole) error {
	return nil
}

func (r *authTestRoleRepo) Update(ctx context.Context, tenantID, roleID uint, changes repositories.WhatsAppRoleChanges) (*models.WhatsAppRole, error) {
	return nil, nil
}

func (r *authTestRoleRepo) Delete(ctx context.Context, tenantID, roleID uint) error {
	return nil
}

func (r *authTestRoleRepo) GetRolePermission(ctx context.Context, roleID uint) (*models.WhatsAppRolePermission, error) {
	return nil, nil
}

func (r *authTestRoleRepo) UpsertRolePermission(ctx context.Context, perm *models.WhatsAppRolePermission) error {
	return nil
}

func (r *authTestRoleRepo) GetRoleActions(ctx context.Context, roleID uint) ([]models.WhatsAppRoleAction, error) {
	return nil, nil
}

func (r *authTestRoleRepo) UpsertRoleActions(ctx context.Context, roleID uint, actionIDs []uint, checked []int) error {
	return nil
}

func TestPermissionsForUserWithoutWhatsAppRoleIgnoresLegacyPermissions(t *testing.T) {
	auth := NewAuthService(
		&authTestUserRepo{
			user: &models.User{
				BaseModel:   models.BaseModel{ID: 10},
				TenantID:    7,
				Role:        "user",
				Status:      "active",
				Permissions: `{"analytics":false,"users":false}`,
			},
		},
		nil,
		&authTestRoleRepo{},
		"test-secret",
		0,
		0,
		0,
	)

	// A known Pro plan permits reporting even without an assigned role.
	auth.SetBillingService(snapshotBilling{})
	permissions, err := auth.PermissionsForUser(context.Background(), 10)
	if err != nil {
		t.Fatalf("PermissionsForUser returned error: %v", err)
	}

	if !permissions.Pages["dashboard"] {
		t.Fatal("expected dashboard to remain allowed when no WhatsApp role is configured")
	}
	if !permissions.Pages["stats-history"] {
		t.Fatal("expected stats-history to remain allowed when no WhatsApp role is configured")
	}
	if !permissions.Pages["message-stats"] {
		t.Fatal("expected message-stats to remain allowed when no WhatsApp role is configured")
	}
	if allowed, exists := permissions.Pages["users"]; exists && !allowed {
		t.Fatal("expected legacy users permission not to leak into extension pages")
	}
}

type multiSeatUserRepo struct {
	nextID uint
	users  map[uint]*models.User
}

func newMultiSeatUserRepo(seed ...*models.User) *multiSeatUserRepo {
	repo := &multiSeatUserRepo{
		nextID: 1,
		users:  make(map[uint]*models.User),
	}
	for _, u := range seed {
		cp := *u
		if cp.ID == 0 {
			cp.ID = repo.nextID
		}
		if cp.ID >= repo.nextID {
			repo.nextID = cp.ID + 1
		}
		repo.users[cp.ID] = &cp
	}
	return repo
}

func (r *multiSeatUserRepo) FindByExternalID(ctx context.Context, externalID string) (*models.User, error) {
	for _, u := range r.users {
		if u.ExternalID == externalID && u.Status == "active" {
			cp := *u
			return &cp, nil
		}
	}
	return nil, gorm.ErrRecordNotFound
}

func (r *multiSeatUserRepo) FindByExternalIDAndTenant(ctx context.Context, externalID string, tenantID uint) (*models.User, error) {
	for _, u := range r.users {
		if u.ExternalID == externalID && u.TenantID == tenantID && u.Status == "active" {
			cp := *u
			return &cp, nil
		}
	}
	return nil, gorm.ErrRecordNotFound
}

func (r *multiSeatUserRepo) FindForLogin(ctx context.Context, email string) (*models.User, error) {
	return r.FindByEmail(ctx, email)
}

func (r *multiSeatUserRepo) FindByEmail(ctx context.Context, email string) (*models.User, error) {
	normalized := strings.ToLower(strings.TrimSpace(email))
	if normalized == "" {
		return nil, gorm.ErrRecordNotFound
	}
	for _, u := range r.users {
		if strings.ToLower(strings.TrimSpace(u.Email)) == normalized && u.Status == "active" {
			cp := *u
			return &cp, nil
		}
	}
	return nil, gorm.ErrRecordNotFound
}

func (r *multiSeatUserRepo) FindByID(ctx context.Context, id uint) (*models.User, error) {
	if u, ok := r.users[id]; ok && u.Status == "active" {
		cp := *u
		return &cp, nil
	}
	return nil, gorm.ErrRecordNotFound
}

func (r *multiSeatUserRepo) Create(ctx context.Context, user *models.User) error {
	// Reject empty-email duplicates if a strict unique email constraint were erroneously present;
	// simulate real uniqueness check only for non-empty emails within a tenant.
	if user.Email != "" {
		for _, existing := range r.users {
			if existing.TenantID == user.TenantID && strings.EqualFold(existing.Email, user.Email) {
				return gorm.ErrDuplicatedKey
			}
		}
	}
	if user.ID == 0 {
		user.ID = r.nextID
		r.nextID++
	}
	cp := *user
	r.users[cp.ID] = &cp
	return nil
}

func (r *multiSeatUserRepo) Update(ctx context.Context, user *models.User) error {
	cp := *user
	r.users[cp.ID] = &cp
	return nil
}

func (r *multiSeatUserRepo) ListByTenant(ctx context.Context, tenantID uint) ([]*models.User, error) {
	var out []*models.User
	for _, u := range r.users {
		if u.TenantID == tenantID && u.Status == "active" {
			cp := *u
			out = append(out, &cp)
		}
	}
	return out, nil
}

func (r *multiSeatUserRepo) SeatHolderByExternalID(ctx context.Context, externalID string, tenantID uint) (*models.User, error) {
	for _, u := range r.users {
		if u.ExternalID == externalID && u.TenantID == tenantID {
			cp := *u
			return &cp, nil
		}
	}
	return nil, gorm.ErrRecordNotFound
}

func (r *multiSeatUserRepo) CountSeatsBefore(ctx context.Context, user *models.User) (int64, error) {
	var count int64
	for _, u := range r.users {
		if u.TenantID == user.TenantID && u.ID != user.ID && repositories.TakesWhatsAppSeat(u) &&
			!models.IsAccountOwner(user) && (u.ID < user.ID || models.IsAccountOwner(u)) {
			count++
		}
	}
	return count, nil
}

func (r *multiSeatUserRepo) CountBoundWhatsAppSeatsByTenant(ctx context.Context, tenantID uint) (int64, error) {
	var count int64
	for _, u := range r.users {
		if u.TenantID == tenantID && u.Status == "active" && u.ExternalID != "" && !strings.HasPrefix(u.ExternalID, "acct:") {
			count++
		}
	}
	return count, nil
}

func TestUserEmailGormTagAllowsMultiSeatEmptyEmail(t *testing.T) {
	field, ok := reflect.TypeOf(models.User{}).FieldByName("Email")
	if !ok {
		t.Fatal("models.User missing Email field")
	}
	gormTag := field.Tag.Get("gorm")
	if strings.Contains(gormTag, "uniqueIndex:idx_user_email_tenant") {
		t.Fatalf("expected Email gorm tag not to enforce uniqueIndex:idx_user_email_tenant, got %q", gormTag)
	}
	if !strings.Contains(gormTag, "index:idx_users_email") {
		t.Fatalf("expected Email gorm tag to contain index:idx_users_email, got %q", gormTag)
	}
}

func TestBindWhatsAppAccountMultiSeatAndIdempotentRebind(t *testing.T) {
	ctx := context.Background()
	tenant := &models.Tenant{BaseModel: models.BaseModel{ID: 3}, Code: "biz3", Name: "Business Demo", IsActive: true}
	owner := &models.User{
		BaseModel:  models.BaseModel{ID: 10},
		TenantID:   tenant.ID,
		ExternalID: "6580001111@c.us",
		Email:      "team@wapro.local",
		Role:       "owner",
		Status:     "active",
	}

	userRepo := newMultiSeatUserRepo(owner)
	tenantRepo := &fakeTenantRepo{tenants: map[uint]*models.Tenant{tenant.ID: tenant}}
	billingRepo := newFakeBillingRepo()

	cfg := &config.Config{}
	cfg.Security.JWTSecret = "test-jwt-secret-123456"
	cfg.Billing.EntitlementSigningKey = "test-entitlement-secret-123456"
	billing := NewBillingService(billingRepo, tenantRepo, userRepo, &fakeStripeClient{}, cfg)
	if err := billing.SeedDefaultPlans(ctx); err != nil {
		t.Fatalf("SeedDefaultPlans failed: %v", err)
	}
	now := time.Now().UTC()
	if err := billingRepo.UpsertSubscription(ctx, &models.Subscription{
		TenantID:           tenant.ID,
		PlanCode:           "business",
		Status:             "active",
		SeatLimit:          3,
		AICreditsLimit:     10000,
		StorageLimitMB:     10240,
		CurrentPeriodStart: &now,
	}); err != nil {
		t.Fatalf("UpsertSubscription failed: %v", err)
	}

	auth := NewAuthService(userRepo, tenantRepo, &authTestRoleRepo{}, cfg.Security.JWTSecret, 0, 0, 0)
	auth.SetBillingService(billing)

	// Bind seat #2 (empty Email)
	res2, err := auth.BindAuthenticatedWhatsAppAccount(ctx, owner, BindWhatsAppRequest{
		ExternalID:     "6586424504@c.us",
		DisplayName:    "Seat Two",
		ConfirmNewSeat: true,
		Phone:          "6586424504",
	})
	if err != nil {
		t.Fatalf("expected seat #2 bind to succeed, got %v", err)
	}
	if res2.User.Email != "" {
		t.Fatalf("expected WhatsApp seat #2 email to remain empty, got %q", res2.User.Email)
	}
	if res2.Subscription == nil || res2.Subscription.SeatsUsed != 2 {
		t.Fatalf("expected seatsUsed=2 after binding seat #2, got %+v", res2.Subscription)
	}

	// Idempotent re-bind of seat #2 by workspace owner should NOT increment seatsUsed
	res2Repeat, err := auth.BindAuthenticatedWhatsAppAccount(ctx, owner, BindWhatsAppRequest{
		ExternalID:  "6586424504@c.us",
		DisplayName: "Seat Two Updated",
	})
	if err != nil {
		t.Fatalf("expected idempotent re-bind of seat #2 to succeed, got %v", err)
	}
	if res2Repeat.User.ID != res2.User.ID || res2Repeat.Subscription.SeatsUsed != 2 {
		t.Fatalf("expected same seat user id=%d and seatsUsed=2, got id=%d seats=%d", res2.User.ID, res2Repeat.User.ID, res2Repeat.Subscription.SeatsUsed)
	}

	// Bind seat #3 (second empty-email seat in the same tenant)
	res3, err := auth.BindAuthenticatedWhatsAppAccount(ctx, owner, BindWhatsAppRequest{
		ExternalID:     "6599990003@c.us",
		DisplayName:    "Seat Three",
		ConfirmNewSeat: true,
		Phone:          "6599990003",
	})
	if err != nil {
		t.Fatalf("expected seat #3 with empty email to succeed without collision, got %v", err)
	}
	if res3.Subscription == nil || res3.Subscription.SeatsUsed != 3 {
		t.Fatalf("expected seatsUsed=3 after binding seat #3, got %+v", res3.Subscription)
	}

	// Seat #4 must be rejected with ErrSeatLimitReached
	_, err = auth.BindAuthenticatedWhatsAppAccount(ctx, owner, BindWhatsAppRequest{
		ExternalID: "6599990004@c.us",
	})
	if err != ErrSeatLimitReached {
		t.Fatalf("expected ErrSeatLimitReached on seat #4, got %v", err)
	}
}

func (r *authTestUserRepo) UpdateWhatsAppProfile(ctx context.Context, expected *models.User, patch repositories.WhatsAppProfileUpdate) (*models.User, error) {
	patch.ApplyTo(r.user)
	return r.user, nil
}

func (r *multiSeatUserRepo) UpdateWhatsAppProfile(ctx context.Context, expected *models.User, patch repositories.WhatsAppProfileUpdate) (*models.User, error) {
	u, err := r.FindByID(ctx, expected.ID)
	if err != nil || u.TenantID != expected.TenantID || u.ExternalID != expected.ExternalID || u.CredentialVersion != expected.CredentialVersion {
		return nil, gorm.ErrRecordNotFound
	}
	patch.ApplyTo(u)
	return u, r.Update(ctx, u)
}

func TestBindFirstSeatAndRepeatKeepOmittedValues(t *testing.T) {
	tenant := &models.Tenant{BaseModel: models.BaseModel{ID: 3}, IsActive: true}
	owner := &models.User{BaseModel: models.BaseModel{ID: 9}, TenantID: 3, ExternalID: "acct:9", Email: "owner@example.test", EmailVerified: true, Status: "active", Phone: "keep", Role: "owner", Locale: "en"}
	users := newMultiSeatUserRepo(owner)
	service := NewAuthService(users, &fakeTenantRepo{tenants: map[uint]*models.Tenant{3: tenant}}, &authTestRoleRepo{}, t.Name(), time.Hour, time.Hour, 0)
	for _, req := range []BindWhatsAppRequest{
		{ExternalID: " seat ", DisplayName: " Person ", Phone: " ", ProfileImage: "image"},
		{ExternalID: "seat", DisplayName: " "},
	} {
		got, err := service.BindAuthenticatedWhatsAppAccount(context.Background(), owner, req)
		if err != nil {
			t.Fatal(err)
		}
		u := got.User
		if u.ID != owner.ID || u.ExternalID != "seat" || u.Phone != "keep" || u.DisplayName != "Person" || u.Locale != "en" || u.ProfileImage != "image" || u.Email != owner.Email || !u.EmailVerified || len(users.users) != 1 {
			t.Fatal("binding must retain the same account, identity and omitted profile fields")
		}
	}
}

func TestIdentifyRefreshIsScopedToUnboundProfile(t *testing.T) {
	bound := &models.User{BaseModel: models.BaseModel{ID: 9}, TenantID: 3, ExternalID: "seat", Status: "active", DisplayName: "Bound"}
	users := newMultiSeatUserRepo(bound)
	service := NewAuthService(users, nil, nil, t.Name(), time.Hour, time.Hour, 0)
	first, err := service.IdentifyUser(context.Background(), IdentifyUserRequest{ExternalID: "seat", ProfileImage: "image"})
	if err != nil {
		t.Fatal(err)
	}
	if first.User.TenantID != 0 || first.User.ProfileImage != "image" || first.User.ID == bound.ID {
		t.Fatal("expected an independent unbound profile")
	}
	second, err := service.IdentifyUser(context.Background(), IdentifyUserRequest{ExternalID: "seat", DisplayName: "Changed"})
	if err != nil {
		t.Fatal(err)
	}
	if second.User.ID != first.User.ID || second.User.ProfileImage != "" || second.User.DisplayName != "Changed" || users.users[bound.ID].DisplayName != "Bound" {
		t.Fatal("explicit legacy clears must only affect the unbound profile")
	}
}

func TestAuthBillingOutageLoginAndSeatRebind(t *testing.T) {
	ctx := context.Background()
	password := []byte("synthetic-password")
	hash, err := bcrypt.GenerateFromPassword(password, bcrypt.MinCost)
	if err != nil {
		t.Fatal(err)
	}
	for _, verified := range []bool{true, false} {
		for _, enforce := range []bool{false, true} {
			owner := &models.User{BaseModel: models.BaseModel{ID: 18}, TenantID: 6, Role: "owner", Status: "active",
				Email: "owner@example.invalid", Password: string(hash), ExternalID: "seat@c.us", EmailVerified: verified}
			f := newAuthFixture(t, false, owner)
			f.svc.SetRequireVerifiedEmail(enforce)
			f.svc.SetBillingService(WithVerifiedEmailEntitlements(failingSnapshotBilling{}, f.svc))
			check := func(r *SelfServeAuthResult, err error) {
				t.Helper()
				if err != nil || r == nil || r.Permissions == nil || !reflect.DeepEqual(*r.Permissions, FreeGuestPermissionSet()) {
					t.Fatalf("verified=%t enforcement=%t: expected a successful Free-only response, error %v", verified, enforce, err)
				}
				if r.Subscription != nil && (r.Subscription.EffectivePlanCode != PlanCodeFree || r.Subscription.EntitlementToken != "") {
					t.Fatal("unexpected entitlement during an outage")
				}
			}
			check(f.svc.LoginWithEmail(ctx, owner.Email, string(password)))
			check(f.svc.BindAuthenticatedWhatsAppAccount(ctx, owner, BindWhatsAppRequest{ExternalID: owner.ExternalID}))
		}
	}
}
