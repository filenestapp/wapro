package services

import (
	"context"
	"errors"
	"testing"

	"github.com/wa-plus/wa-plus-extension/server/internal/models"
	"github.com/wa-plus/wa-plus-extension/server/internal/repositories"
)

func (r *memIdentityRepo) AttachAccountOwner(ctx context.Context, ref repositories.CodeRef, owner *models.User, binder repositories.AttachBinder) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.attachHook != nil {
		r.attachHook()
	}
	for _, u := range r.users.users {
		if u.Email != "" && NormalizeEmail(u.Email) == NormalizeEmail(owner.Email) {
			return repositories.ErrEmailInUse
		}
	}
	var active []*models.User
	for _, u := range r.users.users {
		if u.TenantID != owner.TenantID {
			continue
		}
		if models.IsAccountOwner(u) {
			return repositories.ErrAccountOwnerExists
		}
		if u.Status == "active" {
			active = append(active, u)
		}
	}
	var binderAdmin *models.AdminUser
	switch {
	case binder.AdminUserID != 0:
		for _, a := range r.admins {
			if a.ID == binder.AdminUserID {
				binderAdmin = a
			}
		}
		if !r.attachAdminAllowedLocked(binderAdmin, owner.TenantID) {
			return repositories.ErrAttachNotAllowed
		}
	case binder.UserID != 0:
		caller := r.users.users[binder.UserID]
		if caller == nil || caller.TenantID != owner.TenantID || !repositories.AttachUserAllowed(caller, active) {
			return repositories.ErrAttachNotAllowed
		}
	default:
		return repositories.ErrAttachNotAllowed
	}
	for _, a := range r.admins {
		if (binderAdmin == nil || a.ID != binderAdmin.ID) &&
			(NormalizeEmail(a.Email) == owner.Email || NormalizeEmail(a.Username) == owner.Email) {
			return repositories.ErrEmailInUse
		}
	}
	row := r.consumable(ref)
	if row == nil {
		return repositories.ErrCodeNotConsumable
	}
	now := r.now()
	row.ConsumedAt = &now
	if err := r.users.Create(ctx, owner); err != nil {
		return err
	}
	if binderAdmin != nil && binderAdmin.Email == "" {
		binderAdmin.Email = owner.Email
	}
	return nil
}

func (r *memIdentityRepo) attachAdminAllowedLocked(a *models.AdminUser, tenantID uint) bool {
	if t := r.tenants.tenants[tenantID]; t == nil || !t.IsActive {
		return false
	}
	return a != nil && a.TenantID != nil && *a.TenantID == tenantID && repositories.AttachAdminRole(a) && !r.shadowAdminRole[tenantID]
}

func (r *memIdentityRepo) AttachAdminAllowed(ctx context.Context, adminUserID, tenantID uint) (bool, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	for _, a := range r.admins {
		if a.ID == adminUserID {
			return r.attachAdminAllowedLocked(a, tenantID), nil
		}
	}
	return false, nil
}

func (r *memIdentityRepo) AttachEmailTaken(ctx context.Context, email string, exceptAdminID uint) (bool, error) {
	r.lookups++
	for _, u := range r.users.users {
		if u.Email != "" && NormalizeEmail(u.Email) == NormalizeEmail(email) {
			return true, nil
		}
	}
	for _, a := range r.admins {
		if (exceptAdminID == 0 || a.ID != exceptAdminID) && (NormalizeEmail(a.Email) == NormalizeEmail(email) || NormalizeEmail(a.Username) == NormalizeEmail(email)) {
			return true, nil
		}
	}
	return false, nil
}

// A legacy WhatsApp-only workspace: tenant 20 with seats and no account owner.
func legacyWorkspace(t *testing.T, seats ...*models.User) *authFixture {
	t.Helper()
	f := newAuthFixture(t, false, seats...)
	f.tenants.tenants[20] = &models.Tenant{BaseModel: models.BaseModel{ID: 20}, Code: "legacy20", Name: "Legacy", IsActive: true, Locale: "zh"}
	return f
}

func TestSoleSeatBindsAndVerifiesAnAccountEmail(t *testing.T) {
	ctx := context.Background()
	seat := &models.User{BaseModel: models.BaseModel{ID: 101}, TenantID: 20, ExternalID: "6581110000@c.us", Role: "user", Status: "active"}
	f := legacyWorkspace(t, seat)
	p := AttachPrincipal{TenantID: 20, UserID: seat.ID}

	if _, err := f.svc.AccountEmailStatus(ctx, 20); !errors.Is(err, ErrNoAccountEmail) {
		t.Fatalf("expected NO_ACCOUNT_EMAIL before binding, got %v", err)
	}
	if err := f.svc.SendAttachEmailCode(ctx, p, " Boss@WAPro.test ", "zh"); err != nil {
		t.Fatalf("SendAttachEmailCode: %v", err)
	}
	last := f.mailer.sent[len(f.mailer.sent)-1]
	if last.To != "boss@wapro.test" || last.Subject != "WAPro 邮箱验证码" {
		t.Fatalf("unexpected email: to=%q subject=%q", last.To, last.Subject)
	}
	text := last.Text
	code := text[indexAfter(t, text, "验证码："):][:6]

	if _, err := f.svc.AttachAccountEmail(ctx, p, "other@wapro.test", code); !errors.Is(err, ErrInvalidCode) {
		t.Fatalf("a code for one address must not bind another, got %v", err)
	}
	status, err := f.svc.AttachAccountEmail(ctx, p, "boss@wapro.test", code)
	if err != nil || !status.EmailVerified || status.EmailHint != "b***@wapro.test" {
		t.Fatalf("AttachAccountEmail: %+v %v", status, err)
	}
	if ok, _ := f.svc.TenantEmailVerified(ctx, 20); !ok {
		t.Fatal("the workspace counts as verified after binding")
	}
	owner, _ := f.identity.FindAccountOwner(ctx, 20)
	if owner == nil || owner.ID == seat.ID || owner.Role != "owner" || owner.Locale != "zh" {
		t.Fatalf("binding creates a separate owner account: %+v", owner)
	}
	// A later repeat finds the workspace bound (clients then reload the status); another address
	// is refused.
	if _, err := f.svc.AttachAccountEmail(ctx, p, "boss@wapro.test", code); !errors.Is(err, ErrAccountEmailExists) {
		t.Fatalf("repeated confirmation: %v", err)
	}
	if err := f.svc.SendAttachEmailCode(ctx, p, "second@wapro.test", "en"); !errors.Is(err, ErrAccountEmailExists) {
		t.Fatalf("expected ACCOUNT_EMAIL_EXISTS, got %v", err)
	}
}

func indexAfter(t *testing.T, s, marker string) int {
	t.Helper()
	for i := 0; i+len(marker) <= len(s); i++ {
		if s[i:i+len(marker)] == marker {
			return i + len(marker)
		}
	}
	t.Fatalf("marker %q not in %q", marker, s)
	return 0
}

func TestOnlyTheSoleSeatBindsInTheExtension(t *testing.T) {
	ctx := context.Background()
	member := &models.User{BaseModel: models.BaseModel{ID: 102}, TenantID: 20, ExternalID: "6581110001@c.us", Role: "user", Status: "active"}
	admin := &models.User{BaseModel: models.BaseModel{ID: 103}, TenantID: 20, ExternalID: "6581110002@c.us", Role: "admin", Status: "active"}
	f := legacyWorkspace(t, member, admin)
	if err := f.svc.SendAttachEmailCode(ctx, AttachPrincipal{TenantID: 20, UserID: member.ID}, "m@wapro.test", "en"); !errors.Is(err, ErrAttachRequiresAdmin) {
		t.Fatalf("a member of a shared workspace must not bind, got %v", err)
	}
	// A seat's role can come along from another workspace, so in a shared workspace even a seat
	// with role admin binds in the Admin Portal.
	if err := f.svc.SendAttachEmailCode(ctx, AttachPrincipal{TenantID: 20, UserID: admin.ID}, "a@wapro.test", "en"); !errors.Is(err, ErrAttachRequiresAdmin) {
		t.Fatalf("a seat with role admin in a shared workspace must not bind, got %v", err)
	}
	if err := f.svc.SendAttachEmailCode(ctx, AttachPrincipal{TenantID: 21, UserID: admin.ID}, "a@wapro.test", "en"); !errors.Is(err, ErrAttachRequiresAdmin) {
		t.Fatalf("a user of another workspace must not bind, got %v", err)
	}
	if err := f.svc.SendAttachEmailCode(ctx, AttachPrincipal{TenantID: 0, UserID: admin.ID}, "a@wapro.test", "en"); !errors.Is(err, ErrNoAccountEmail) {
		t.Fatalf("guests have no workspace to bind, got %v", err)
	}
}

func TestBindingRefusesAddressesInUseAndInvalidOnes(t *testing.T) {
	ctx := context.Background()
	seat := &models.User{BaseModel: models.BaseModel{ID: 104}, TenantID: 20, ExternalID: "6581110003@c.us", Role: "user", Status: "active"}
	f := legacyWorkspace(t, seat)
	other := registerUnverified(t, f, "taken@wapro.test")
	_ = other
	p := AttachPrincipal{TenantID: 20, UserID: seat.ID}
	if err := f.svc.SendAttachEmailCode(ctx, p, "Taken@wapro.test", "en"); !errors.Is(err, ErrAttachEmailInUse) {
		t.Fatalf("expected EMAIL_IN_USE, got %v", err)
	}
	for _, bad := range []string{"nope", "a@b", "Name <x@y.co>", "x@y.co,z@w.co"} {
		if err := f.svc.SendAttachEmailCode(ctx, p, bad, "en"); !errors.Is(err, ErrInvalidEmail) {
			t.Fatalf("%q: expected INVALID_EMAIL, got %v", bad, err)
		}
	}
	// The address is taken between send and confirm.
	if err := f.svc.SendAttachEmailCode(ctx, p, "race@wapro.test", "en"); err != nil {
		t.Fatalf("send: %v", err)
	}
	code := f.mailer.lastCode(t)
	registerUnverified(t, f, "race@wapro.test")
	if _, err := f.svc.AttachAccountEmail(ctx, p, "race@wapro.test", code); !errors.Is(err, ErrAttachEmailInUse) {
		t.Fatalf("expected EMAIL_IN_USE at confirm, got %v", err)
	}
}

func TestAdminBindGivesTheAdminTheAddress(t *testing.T) {
	ctx := context.Background()
	f := legacyWorkspace(t)
	tenant := uint(20)
	admin := &models.AdminUser{TenantID: &tenant, Username: "legacy-admin", Role: "admin", IsActive: true}
	admin.ID = 501
	f.identity.admins = append(f.identity.admins, admin)
	p := AttachPrincipal{TenantID: 20, AdminUserID: admin.ID}
	if err := f.svc.SendAttachEmailCode(ctx, p, "admin@wapro.test", "en"); err != nil {
		t.Fatalf("send: %v", err)
	}
	if _, err := f.svc.AttachAccountEmail(ctx, p, "admin@wapro.test", f.mailer.lastCode(t)); err != nil {
		t.Fatalf("confirm: %v", err)
	}
	if admin.Email != "admin@wapro.test" {
		t.Fatalf("the binding admin without an email gets the address so a password reset recovers it, got %q", admin.Email)
	}
}

func TestAttachRechecksTheBinderAtConfirm(t *testing.T) {
	ctx := context.Background()
	seat := &models.User{BaseModel: models.BaseModel{ID: 201}, TenantID: 20, ExternalID: "6581110201@c.us", Role: "user", Status: "active"}
	f := legacyWorkspace(t, seat)
	p := AttachPrincipal{TenantID: 20, UserID: seat.ID}
	if err := f.svc.SendAttachEmailCode(ctx, p, "solo@wapro.test", "en"); err != nil {
		t.Fatalf("send: %v", err)
	}
	code := f.mailer.lastCode(t)
	// A second seat joins between the service check and the transaction.
	f.identity.attachHook = func() {
		f.users.users[202] = &models.User{BaseModel: models.BaseModel{ID: 202}, TenantID: 20, ExternalID: "6581110202@c.us", Role: "user", Status: "active"}
	}
	if _, err := f.svc.AttachAccountEmail(ctx, p, "solo@wapro.test", code); !errors.Is(err, ErrAttachRequiresAdmin) {
		t.Fatalf("expected ATTACH_REQUIRES_ADMIN when the seat is no longer alone, got %v", err)
	}
	f.identity.attachHook = nil
	if owner, _ := f.identity.FindAccountOwner(ctx, 20); owner != nil {
		t.Fatalf("nothing is bound: %+v", owner)
	}
}

func TestConfirmRevealsNothingWithoutAValidCode(t *testing.T) {
	ctx := context.Background()
	seat := &models.User{BaseModel: models.BaseModel{ID: 301}, TenantID: 20, ExternalID: "6581110301@c.us", Role: "user", Status: "active"}
	f := legacyWorkspace(t, seat)
	p := AttachPrincipal{TenantID: 20, UserID: seat.ID}
	if err := f.svc.SendAttachEmailCode(ctx, p, "taken-later@wapro.test", "en"); err != nil {
		t.Fatalf("send: %v", err)
	}
	registerUnverified(t, f, "elsewhere@wapro.test")
	// Without the code, an address in use is not reported.
	if _, err := f.svc.AttachAccountEmail(ctx, p, "elsewhere@wapro.test", "000000"); !errors.Is(err, ErrInvalidCode) {
		t.Fatalf("expected INVALID_CODE before any address check, got %v", err)
	}
}

func TestConcurrentConfirmOfTheSameBindingSucceeds(t *testing.T) {
	ctx := context.Background()
	seat := &models.User{BaseModel: models.BaseModel{ID: 401}, TenantID: 20, ExternalID: "6581110401@c.us", Role: "user", Status: "active"}
	f := legacyWorkspace(t, seat)
	p := AttachPrincipal{TenantID: 20, UserID: seat.ID}
	if err := f.svc.SendAttachEmailCode(ctx, p, "pair@wapro.test", "en"); err != nil {
		t.Fatalf("send: %v", err)
	}
	code := f.mailer.lastCode(t)
	// The other confirmation commits between this one's checks and its transaction.
	var first *AccountEmailStatus
	f.identity.attachHook = func() {
		f.identity.attachHook = nil
		f.identity.mu.Unlock()
		defer f.identity.mu.Lock()
		var err error
		if first, err = f.svc.AttachAccountEmail(ctx, p, "pair@wapro.test", code); err != nil {
			t.Errorf("winner: %v", err)
		}
	}
	status, err := f.svc.AttachAccountEmail(ctx, p, "pair@wapro.test", code)
	if err != nil || !status.EmailVerified || first == nil {
		t.Fatalf("loser reconciles to the committed binding: %+v %v", status, err)
	}
}

func TestShadowedAdminRoleAndInactiveWorkspaceCannotBind(t *testing.T) {
	ctx := context.Background()
	f := legacyWorkspace(t)
	tenant := uint(20)
	admin := &models.AdminUser{TenantID: &tenant, Username: "boss", Role: "admin", IsActive: true}
	admin.ID = 701
	f.identity.admins = append(f.identity.admins, admin)
	p := AttachPrincipal{TenantID: 20, AdminUserID: admin.ID}
	f.identity.shadowAdminRole = map[uint]bool{20: true}
	if err := f.svc.SendAttachEmailCode(ctx, p, "boss@wapro.test", "en"); !errors.Is(err, ErrAttachRequiresAdmin) {
		t.Fatalf("a workspace role named admin is not the built-in role, got %v", err)
	}
	f.identity.shadowAdminRole = nil
	f.tenants.tenants[20].IsActive = false
	if err := f.svc.SendAttachEmailCode(ctx, p, "boss@wapro.test", "en"); !errors.Is(err, ErrAttachRequiresAdmin) {
		t.Fatalf("an inactive workspace cannot bind, got %v", err)
	}
}

func TestAdminMayBindItsOwnAddressButNotAnotherAdmins(t *testing.T) {
	ctx := context.Background()
	f := legacyWorkspace(t)
	tenant := uint(20)
	admin := &models.AdminUser{TenantID: &tenant, Username: "own@wapro.test", Email: "own@wapro.test", Role: "admin", IsActive: true}
	admin.ID = 601
	other := &models.AdminUser{TenantID: &tenant, Username: "other@wapro.test", Email: "other@wapro.test", Role: "admin", IsActive: true}
	other.ID = 602
	viewer := &models.AdminUser{TenantID: &tenant, Username: "viewer", Role: "viewer", IsActive: true}
	viewer.ID = 603
	f.identity.admins = append(f.identity.admins, admin, other, viewer)
	p := AttachPrincipal{TenantID: 20, AdminUserID: admin.ID}
	if err := f.svc.SendAttachEmailCode(ctx, p, "other@wapro.test", "en"); !errors.Is(err, ErrAttachEmailInUse) {
		t.Fatalf("another admin's address is in use, got %v", err)
	}
	if err := f.svc.SendAttachEmailCode(ctx, p, "own@wapro.test", "en"); err != nil {
		t.Fatalf("the binding admin may bind its own address: %v", err)
	}
	if _, err := f.svc.AttachAccountEmail(ctx, p, "own@wapro.test", f.mailer.lastCode(t)); err != nil {
		t.Fatalf("confirm: %v", err)
	}
	// A viewer is refused even if a handler let it through.
	f2 := legacyWorkspace(t)
	f2.identity.admins = append(f2.identity.admins, viewer)
	pv := AttachPrincipal{TenantID: 20, AdminUserID: viewer.ID}
	if err := f2.svc.SendAttachEmailCode(ctx, pv, "v@wapro.test", "en"); !errors.Is(err, ErrAttachRequiresAdmin) {
		t.Fatalf("expected ATTACH_REQUIRES_ADMIN for a viewer, got %v", err)
	}
}

func TestAttachEmailValidationMatchesSignIn(t *testing.T) {
	for _, bad := range []string{"a@-bad-.com", "a@b..com", "a b@c.com", ""} {
		if _, err := normalizeAttachEmail(bad); !errors.Is(err, ErrInvalidEmail) {
			t.Fatalf("%q: expected INVALID_EMAIL, got %v", bad, err)
		}
	}
	if got, err := normalizeAttachEmail(" Boss@Example.COM "); err != nil || got != "boss@example.com" {
		t.Fatalf("normalize: %q %v", got, err)
	}
}
