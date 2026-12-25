package services

import (
	"context"
	"errors"
	"testing"

	"github.com/wa-plus/wa-plus-extension/server/internal/models"
	"github.com/wa-plus/wa-plus-extension/server/internal/repositories"
)

// The Admin Portal sign-in with Google admits existing workspace admins only.
func TestAdminGoogleSignIn(t *testing.T) {
	const email = "boss@gmail.com"
	sub, other := "g-1", "g-2"
	owner := func(change func(*models.User)) *models.User {
		u := &models.User{BaseModel: models.BaseModel{ID: 1}, TenantID: 1, Email: email, EmailVerified: true, Status: "active", Role: "owner"}
		if change != nil {
			change(u)
		}
		return u
	}
	admin := func(change func(*models.AdminUser)) *models.AdminUser {
		a := &models.AdminUser{BaseModel: models.BaseModel{ID: 4}, Username: email, Email: email, TenantID: uintPtr(1), Role: "viewer", IsActive: true}
		if change != nil {
			change(a)
		}
		return a
	}
	google := &GoogleIdentity{Subject: sub, Email: email}
	// Another active workspace keeps tenant 1 known when no user is seeded in it.
	seat := &models.User{BaseModel: models.BaseModel{ID: 9}, TenantID: 1, Email: "seat@gmail.com", Status: "active"}

	for name, tc := range map[string]struct {
		identity *GoogleIdentity
		user     *models.User
		admin    *models.AdminUser
		inactive bool
		want     error
	}{
		"owner links on the first sign-in":          {google, owner(nil), admin(nil), false, nil},
		"linked owner":                              {google, owner(func(u *models.User) { u.GoogleSub = &sub }), admin(nil), false, nil},
		"added admin without a workspace user":      {google, nil, admin(nil), false, nil},
		"user with the email in another workspace":  {google, owner(func(u *models.User) { u.TenantID = 2 }), admin(nil), false, nil},
		"unknown account":                           {google, nil, nil, false, ErrNoAdminAccess},
		"member without portal access":              {google, owner(nil), nil, false, ErrNoAdminAccess},
		"only the username matches":                 {google, nil, admin(func(a *models.AdminUser) { a.Email = "else@gmail.com" }), false, ErrNoAdminAccess},
		"platform super admin":                      {google, nil, admin(func(a *models.AdminUser) { a.IsSuperAdmin = true }), false, ErrNoAdminAccess},
		"platform role":                             {google, nil, admin(func(a *models.AdminUser) { a.Role = "super_admin" }), false, ErrNoAdminAccess},
		"admin without a workspace":                 {google, nil, admin(func(a *models.AdminUser) { a.TenantID = nil }), false, ErrNoAdminAccess},
		"inactive admin":                            {google, owner(nil), admin(func(a *models.AdminUser) { a.IsActive = false }), false, ErrTenantInactive},
		"inactive user of the same person":          {google, owner(func(u *models.User) { u.Status = "inactive" }), admin(nil), false, ErrTenantInactive},
		"inactive linked user":                      {google, owner(func(u *models.User) { u.Status, u.GoogleSub = "inactive", &sub }), admin(nil), false, ErrTenantInactive},
		"inactive workspace":                        {google, owner(nil), admin(nil), true, ErrTenantInactive},
		"added admin in an inactive workspace":      {google, nil, admin(nil), true, ErrTenantInactive},
		"Google account linked to another user":     {google, owner(func(u *models.User) { u.Email, u.GoogleSub, u.TenantID = "moved@gmail.com", &sub, 2 }), admin(nil), false, nil},
		"user linked to another Google account":     {google, owner(func(u *models.User) { u.GoogleSub = &other }), admin(nil), false, ErrGoogleAccountConflict},
		"Google does not vouch for the address now": {&GoogleIdentity{Subject: sub, Email: "boss@corp.test"}, nil, admin(func(a *models.AdminUser) { a.Email = "boss@corp.test" }), false, ErrGoogleLinkRequiresLogin},
	} {
		t.Run(name, func(t *testing.T) {
			seed := []*models.User{seat}
			if tc.user != nil {
				seed = append(seed, tc.user)
			}
			f := newAuthFixture(t, true, seed...)
			if tc.admin != nil {
				f.identity.admins = []*models.AdminUser{tc.admin}
			}
			f.tenants.tenants[1].IsActive = !tc.inactive
			f.svc.SetGoogleAuth(&fakeGoogleVerifier{identities: map[string]*GoogleIdentity{"tok": tc.identity}}, nil)
			users, tenants := len(f.users.users), len(f.tenants.tenants)

			token, err := f.svc.SignInAdminWithGoogle(context.Background(), AdminGoogleSignInRequest{IDToken: "tok"}, AdminClient{})
			if !errors.Is(err, tc.want) || (err == nil) != (tc.want == nil) {
				t.Fatalf("error = %v, want %v", err, tc.want)
			}
			sessions := 0
			if tc.want == nil {
				sessions = 1
			}
			if (token != "") != (tc.want == nil) || len(f.identity.sessions) != sessions {
				t.Fatalf("token %q, sessions %v", token, f.identity.sessions)
			}
			if len(f.users.users) != users || len(f.tenants.tenants) != tenants {
				t.Fatal("a portal sign-in created an account")
			}
			if tc.want != nil && tc.user != nil && !tc.user.EmailVerified {
				t.Fatal("a refused sign-in changed the user")
			}
		})
	}
}

// The first Google sign-in to an account whose email nobody proved follows the rules of the link.
func TestAdminGoogleSignInClaimsAnUnverifiedAccount(t *testing.T) {
	user := &models.User{BaseModel: models.BaseModel{ID: 1}, TenantID: 1, Email: "boss@gmail.com", Password: "someone-elses", Status: "active", Role: "owner"}
	f := newAuthFixture(t, true, user)
	portal := &models.AdminUser{BaseModel: models.BaseModel{ID: 4}, Email: "boss@gmail.com", TenantID: uintPtr(1), Role: "admin", IsActive: true, PasswordHash: "someone-elses"}
	f.identity.admins = []*models.AdminUser{portal}
	f.svc.SetGoogleAuth(&fakeGoogleVerifier{identities: map[string]*GoogleIdentity{"tok": {Subject: "g-1", Email: "boss@gmail.com"}}}, nil)
	if _, err := f.svc.SignInAdminWithGoogle(context.Background(), AdminGoogleSignInRequest{IDToken: "tok"}, AdminClient{}); err != nil {
		t.Fatal(err)
	}
	if stored := f.users.users[1]; !stored.EmailVerified || stored.Password != "" || portal.PasswordHash == "someone-elses" {
		t.Fatal("the earlier passwords still work")
	}
}

// The Google account is linked to a former address, and another user has this one now.
func TestAdminGoogleSignInRefusesASecondLink(t *testing.T) {
	sub := "g-1"
	moved := &models.User{BaseModel: models.BaseModel{ID: 1}, TenantID: 2, Email: "moved@gmail.com", GoogleSub: &sub, Status: "active"}
	owner := &models.User{BaseModel: models.BaseModel{ID: 2}, TenantID: 1, Email: "boss@gmail.com", EmailVerified: true, Status: "active", Role: "owner"}
	f := newAuthFixture(t, true, moved, owner)
	f.identity.admins = []*models.AdminUser{{BaseModel: models.BaseModel{ID: 4}, Email: "boss@gmail.com", TenantID: uintPtr(1), Role: "admin", IsActive: true}}
	f.svc.SetGoogleAuth(&fakeGoogleVerifier{identities: map[string]*GoogleIdentity{"tok": {Subject: sub, Email: "boss@gmail.com"}}}, nil)
	if _, err := f.svc.SignInAdminWithGoogle(context.Background(), AdminGoogleSignInRequest{IDToken: "tok"}, AdminClient{}); !errors.Is(err, ErrGoogleAccountConflict) {
		t.Fatalf("error = %v", err)
	}
	if f.users.users[2].GoogleSub != nil || len(f.identity.sessions) != 0 {
		t.Fatal("the refused sign-in changed something")
	}
}

// changeBeforeSessionRepo runs change between the checks of a sign-in and its session.
type changeBeforeSessionRepo struct {
	repositories.AuthIdentityRepository
	change func()
}

func (r changeBeforeSessionRepo) CreateAdminSessionFor(ctx context.Context, grant repositories.AdminSessionGrant, session *models.AdminSession) (bool, error) {
	r.change()
	return r.AuthIdentityRepository.CreateAdminSessionFor(ctx, grant, session)
}

func TestAdminGoogleSignInWithoutUserMySQL(t *testing.T) {
	f := newChangeFixture(t)
	ctx := mailboxTestContext(t)
	const email = "staff@gmail.com"
	repo := repositories.NewAuthIdentityRepository(f.db)
	f.SetGoogleAuth(&fakeGoogleVerifier{identities: map[string]*GoogleIdentity{"tok": {Subject: "g-staff", Email: email}}}, nil)
	staff := &models.AdminUser{TenantID: &f.workspace.ID, Username: "staff", Email: email, Role: "viewer", IsActive: true, PasswordHash: "x"}
	createCredentialFixtures(t, f.db, staff)
	set := func(model any, active bool) {
		t.Helper()
		if err := f.db.Model(model).Update("is_active", active).Error; err != nil {
			t.Fatal(err)
		}
	}
	sessions := func() (n int64) {
		t.Helper()
		if err := f.db.Model(&models.AdminSession{}).Count(&n).Error; err != nil {
			t.Fatal(err)
		}
		return n
	}
	signIn := func() error {
		_, err := f.SignInAdminWithGoogle(ctx, AdminGoogleSignInRequest{IDToken: "tok"}, AdminClient{})
		return err
	}

	// The transaction itself refuses what changed after the checks, and the answer says why.
	for name, model := range map[string]any{"admin": staff, "workspace": f.workspace} {
		f.SetIdentityRepository(changeBeforeSessionRepo{repo, func() { set(model, false) }})
		if err := signIn(); !errors.Is(err, ErrTenantInactive) || sessions() != 0 {
			t.Fatalf("%s deactivated during the sign-in: error %v, %d sessions", name, err, sessions())
		}
		f.SetIdentityRepository(repo)
		if err := signIn(); !errors.Is(err, ErrTenantInactive) || sessions() != 0 {
			t.Fatalf("inactive %s: error %v, %d sessions", name, err, sessions())
		}
		set(model, true)
	}

	// A grant names its user, or says that there is none.
	grant := func(change func(*repositories.AdminSessionGrant)) repositories.AdminSessionGrant {
		g := repositories.AdminSessionGrant{AdminOnly: true, AdminUserID: staff.ID, TenantID: f.workspace.ID, Email: email}
		change(&g)
		return g
	}
	for name, g := range map[string]repositories.AdminSessionGrant{
		"no user and not said so":      grant(func(g *repositories.AdminSessionGrant) { g.AdminOnly = false }),
		"a Google subject, no user":    grant(func(g *repositories.AdminSessionGrant) { g.Subject = "g-staff" }),
		"a credential version only":    grant(func(g *repositories.AdminSessionGrant) { g.CredentialVersion = 1 }),
		"a user in an admin-only case": grant(func(g *repositories.AdminSessionGrant) { g.UserID = f.owner.ID }),
		"another email":                grant(func(g *repositories.AdminSessionGrant) { g.Email = "else@gmail.com" }),
		"another workspace":            grant(func(g *repositories.AdminSessionGrant) { g.TenantID++ }),
	} {
		if created, err := repo.CreateAdminSessionFor(ctx, g, &models.AdminSession{Token: name}); created || err != nil {
			t.Fatalf("%s: created %v, error %v", name, created, err)
		}
	}

	if err := signIn(); err != nil || sessions() != 1 {
		t.Fatalf("sign-in: error %v, %d sessions", err, sessions())
	}
}
