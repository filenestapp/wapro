package services

import (
	"context"
	"errors"
	"testing"

	"golang.org/x/crypto/bcrypt"

	"github.com/wa-plus/wa-plus-extension/server/internal/models"
	"github.com/wa-plus/wa-plus-extension/server/internal/repositories"
)

var errLookup = errors.New("connection refused")

// failingLookups says which reads answer an error.
type failingLookups struct {
	tenantFails, loginFails bool
	usersBefore             int // user reads that still succeed, -1 for all
}

type lookupTenants struct {
	repositories.TenantRepository
	f *failingLookups
}

func (r lookupTenants) FindByID(ctx context.Context, id uint) (*models.Tenant, error) {
	if r.f.tenantFails {
		return nil, errLookup
	}
	return r.TenantRepository.FindByID(ctx, id)
}

type lookupUsers struct {
	repositories.UserRepository
	f *failingLookups
}

func (r lookupUsers) FindForLogin(ctx context.Context, email string) (*models.User, error) {
	if r.f.loginFails {
		return nil, errLookup
	}
	return r.UserRepository.FindForLogin(ctx, email)
}

func (r lookupUsers) FindByID(ctx context.Context, id uint) (*models.User, error) {
	if r.f.usersBefore == 0 {
		return nil, errLookup
	}
	r.f.usersBefore--
	return r.UserRepository.FindByID(ctx, id)
}

func TestSignInTellsAFailedLookupFromAnInactiveWorkspace(t *testing.T) {
	hash, err := bcrypt.GenerateFromPassword([]byte("password1"), bcrypt.MinCost)
	if err != nil {
		t.Fatal(err)
	}
	ctx := context.Background()
	calls := []struct {
		name     string
		inactive error // the answer for a missing or inactive workspace
		gone     error // the answer when the account is missing
		run      func(*AuthService, *models.User, string) error
	}{
		{"login", ErrTenantInactive, ErrInvalidCredentials, func(s *AuthService, _ *models.User, _ string) error {
			_, err := s.LoginWithEmail(ctx, "owner@example.test", "password1")
			return err
		}},
		{"bind", ErrTenantInactive, ErrUserNotFound, func(s *AuthService, u *models.User, _ string) error {
			_, err := s.BindWhatsAppAccount(ctx, u.ID, BindWhatsAppRequest{ExternalID: "1000@c.us"})
			return err
		}},
		{"refresh", ErrInvalidToken, ErrInvalidToken, func(s *AuthService, _ *models.User, token string) error {
			_, _, _, err := s.RefreshToken(token)
			return err
		}},
		{"WhatsApp login", ErrInvalidToken, ErrInvalidToken, func(s *AuthService, u *models.User, _ string) error {
			_, _, err := s.IssueWhatsAppLoginToken(ctx, u)
			return err
		}},
	}
	for _, call := range calls {
		for _, tc := range []struct {
			name string
			set  func(*authFixture, *failingLookups)
			want error
		}{
			{"works", func(*authFixture, *failingLookups) {}, nil},
			{"workspace lookup fails", func(_ *authFixture, l *failingLookups) { l.tenantFails = true }, errLookup},
			{"account lookup fails", func(_ *authFixture, l *failingLookups) { l.loginFails, l.usersBefore = true, 0 }, errLookup},
			{"workspace inactive", func(f *authFixture, _ *failingLookups) { f.tenants.tenants[3].IsActive = false }, call.inactive},
			{"workspace missing", func(f *authFixture, _ *failingLookups) { delete(f.tenants.tenants, 3) }, call.inactive},
			{"account missing", func(f *authFixture, _ *failingLookups) { delete(f.users.users, 7) }, call.gone},
		} {
			t.Run(call.name+"/"+tc.name, func(t *testing.T) {
				user := &models.User{BaseModel: models.BaseModel{ID: 7}, TenantID: 3, ExternalID: "1000@c.us", Email: "owner@example.test",
					Password: string(hash), Role: "owner", Status: "active"}
				f := newAuthFixture(t, false, user)
				token, _, err := f.svc.signAccessToken(7, 3, 0)
				if err != nil {
					t.Fatal(err)
				}
				lookups := &failingLookups{usersBefore: -1}
				f.svc.tenantRepo = lookupTenants{f.svc.tenantRepo, lookups}
				f.svc.userRepo = lookupUsers{f.svc.userRepo, lookups}
				tc.set(f, lookups)
				if err := call.run(f.svc, user, token); !errors.Is(err, tc.want) {
					t.Fatalf("got %v, want %v", err, tc.want)
				}
			})
		}
	}
}

// The account is read once more before the tokens are handed out.
func TestSignInResultTellsAFailedLookupFromAMissingAccount(t *testing.T) {
	user := &models.User{BaseModel: models.BaseModel{ID: 7}, TenantID: 3, ExternalID: "1000@c.us", Role: "owner", Status: "active"}
	tenant := &models.Tenant{BaseModel: models.BaseModel{ID: 3}, IsActive: true}
	f := newAuthFixture(t, false, user)
	users := f.svc.userRepo
	f.svc.userRepo = lookupUsers{users, &failingLookups{usersBefore: 0}}
	if _, err := f.svc.buildSelfServeAuthResult(context.Background(), user, tenant); !errors.Is(err, errLookup) {
		t.Fatalf("failed lookup: %v", err)
	}
	f.svc.userRepo = users
	delete(f.users.users, 7)
	if _, err := f.svc.buildSelfServeAuthResult(context.Background(), user, tenant); !errors.Is(err, ErrUserNotFound) {
		t.Fatalf("missing account: %v", err)
	}
}
