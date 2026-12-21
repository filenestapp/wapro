package services

import (
	"context"
	"crypto/sha256"
	"errors"
	"fmt"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/wa-plus/wa-plus-extension/server/internal/models"
	"github.com/wa-plus/wa-plus-extension/server/internal/repositories"
	"gorm.io/gorm"
)

type gatedCredentialTenantRepo struct {
	repositories.TenantRepository
	entered, proceed chan struct{}
}

func (r gatedCredentialTenantRepo) wait(ctx context.Context) error {
	close(r.entered)
	select {
	case <-r.proceed:
		return nil
	case <-ctx.Done():
		return ctx.Err()
	}
}

func (r gatedCredentialTenantRepo) FindByCode(ctx context.Context, code string) (*models.Tenant, error) {
	if err := r.wait(ctx); err != nil {
		return nil, err
	}
	return r.TenantRepository.FindByCode(ctx, code)
}

func (r gatedCredentialTenantRepo) FindByID(ctx context.Context, id uint) (*models.Tenant, error) {
	if err := r.wait(ctx); err != nil {
		return nil, err
	}
	return r.TenantRepository.FindByID(ctx, id)
}

func TestAuthenticatedBindCredentialRaceMySQL(t *testing.T) {
	for _, name := range []string{"reset_existing_seat", "claim_new_seat", "reset_tenant_move_gate_off", "claim_tenant_move_gate_on"} {
		t.Run(name, func(t *testing.T) {
			db := newSeatDatabase(t)
			ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
			defer cancel()
			if err := db.AutoMigrate(&models.AdminUser{}, &models.AdminSession{}, &models.AdminAPIKey{}, &models.EmailVerificationCode{}, &models.AccountEmailBudget{}); err != nil {
				t.Fatal(err)
			}
			from := models.Tenant{Code: "source", ExternalID: "source", IsActive: true}
			to := models.Tenant{Code: "target", ExternalID: "target", IsActive: true}
			createCredentialFixtures(t, db, &from, &to)
			owner := models.User{TenantID: from.ID, ExternalID: "acct:owner", Email: "owner@example.test", Role: "owner", Status: "active", Password: "synthetic-original"}
			caller := models.User{TenantID: from.ID, ExternalID: "caller@c.us", Status: "active"}
			seat := models.User{TenantID: from.ID, ExternalID: "target@c.us", Status: "active", DisplayName: "Original"}
			other := models.User{TenantID: to.ID, ExternalID: "unaffected@c.us", Status: "active"}
			createCredentialFixtures(t, db, &owner, &caller, &seat, &other)
			users := repositories.NewUserRepository(db)
			tenants := repositories.NewTenantRepository(db)
			identity := repositories.NewAuthIdentityRepository(db)
			s := NewAuthService(users, tenants, &authTestRoleRepo{}, uuid.NewString(), time.Hour, time.Hour, 0)
			callerToken, err := s.GenerateToken(caller.ID, from.ID)
			if err != nil {
				t.Fatal(err)
			}
			keepToken, err := s.GenerateToken(other.ID, to.ID)
			if err != nil {
				t.Fatal(err)
			}
			principal, _, err := s.AuthenticateToken(ctx, callerToken)
			if err != nil {
				t.Fatal(err)
			}

			gate := gatedCredentialTenantRepo{tenants, make(chan struct{}), make(chan struct{})}
			bind := NewAuthService(users, gate, &authTestRoleRepo{}, uuid.NewString(), time.Hour, time.Hour, 0)
			bind.SetRequireVerifiedEmail(name == "claim_tenant_move_gate_on")
			done := make(chan error, 1)
			go func() {
				var err error
				switch name {
				case "reset_existing_seat":
					_, err = bind.BindAuthenticatedWhatsAppAccount(ctx, principal, BindWhatsAppRequest{ExternalID: seat.ExternalID, DisplayName: "Stale"})
				case "claim_new_seat":
					_, err = bind.BindAuthenticatedWhatsAppAccount(ctx, principal, BindWhatsAppRequest{ExternalID: "new@c.us"})
				default:
					_, err = bind.BindAuthenticatedUserToTenant(ctx, principal, to.Code)
				}
				done <- err
			}()
			select {
			case <-gate.entered:
			case <-ctx.Done():
				t.Fatal(ctx.Err())
			}
			if name == "claim_new_seat" || name == "claim_tenant_move_gate_on" {
				_, err = identity.LinkGoogle(ctx, repositories.GoogleLink{UserID: owner.ID, TenantID: from.ID, Email: owner.Email, Subject: "synthetic-subject"})
			} else {
				proof := models.EmailVerificationCode{Email: owner.Email, Purpose: models.EmailCodePurposeResetPassword, CodeHash: "fixture", Issuance: "current", LastSentAt: time.Now(), ExpiresAt: time.Now().Add(time.Hour)}
				createCredentialFixtures(t, db, &proof)
				err = identity.ResetCredentials(ctx, repositories.CredentialReset{Email: owner.Email, PasswordHash: "synthetic-replacement",
					Code: repositories.CodeRef{ID: proof.ID, Issuance: proof.Issuance, MaxAttempts: 5}})
			}
			close(gate.proceed)
			if err != nil {
				t.Fatal(err)
			}
			select {
			case err := <-done:
				if !errors.Is(err, ErrInvalidToken) {
					t.Fatalf("stale bind returned %v", err)
				}
			case <-ctx.Done():
				t.Fatal(ctx.Err())
			}
			current, err := users.FindByID(ctx, caller.ID)
			if err != nil || current.TenantID != from.ID || current.CredentialVersion != caller.CredentialVersion+1 {
				t.Fatal("stale bind changed membership or version")
			}
			rebound, err := users.FindByID(ctx, seat.ID)
			if err != nil || rebound.DisplayName != seat.DisplayName {
				t.Fatal("stale bind changed the existing seat")
			}
			if count, err := users.CountBoundWhatsAppSeatsByTenant(ctx, from.ID); err != nil || count != 2 {
				t.Fatalf("stale bind changed seat usage: %d %v", count, err)
			}
			if _, _, err := s.AuthenticateToken(ctx, keepToken); err != nil {
				t.Fatalf("unaffected session: %v", err)
			}
			if _, _, err := s.AuthenticateToken(ctx, callerToken); !errors.Is(err, ErrInvalidToken) {
				t.Fatal("old session still worked")
			}
			if _, _, err := s.IssueWhatsAppLoginToken(ctx, principal); !errors.Is(err, ErrInvalidToken) {
				t.Fatalf("stale WhatsApp proof issued a token: %v", err)
			}
			if _, _, err := s.IssueWhatsAppLoginToken(ctx, current); err != nil {
				t.Fatalf("fresh WhatsApp proof could not issue a token: %v", err)
			}
		})
	}
}

func createCredentialFixtures(t *testing.T, db *gorm.DB, rows ...any) {
	t.Helper()
	for _, row := range rows {
		if err := db.Create(row).Error; err != nil {
			t.Fatal(err)
		}
	}
}

func TestAdminCredentialLifecycleMySQL(t *testing.T) {
	db := newSeatDatabase(t)
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	if err := db.AutoMigrate(&models.AdminRole{}, &models.AdminUser{}, &models.AdminSession{}, &models.AdminAPIKey{}); err != nil {
		t.Fatal(err)
	}
	tenant := models.Tenant{Code: "workspace", IsActive: true}
	createCredentialFixtures(t, db, &tenant)
	admin := models.AdminUser{Username: "workspace-admin", Email: "staff@example.test", TenantID: &tenant.ID, Role: "admin", IsActive: true}
	other := models.AdminUser{Username: "operator", Email: "operator@example.test", Role: "super_admin", IsActive: true}
	createCredentialFixtures(t, db, &admin, &other)
	session := models.AdminSession{AdminUserID: admin.ID, Token: uuid.NewString(), IsActive: true, ExpiresAt: time.Now().Add(time.Hour)}
	keep := models.AdminSession{AdminUserID: other.ID, Token: uuid.NewString(), IsActive: true, ExpiresAt: time.Now().Add(time.Hour)}
	createCredentialFixtures(t, db, &session, &keep)

	users := repositories.NewAdminUserRepository(db)
	keys := repositories.NewAdminAPIKeyRepository(db)
	s := NewAdminAuthService(users, repositories.NewAdminRoleRepository(db), repositories.NewAdminSessionRepository(db),
		repositories.NewTenantRepository(db), keys)
	current, err := s.ValidateSession(ctx, session.Token)
	if err != nil {
		t.Fatal(err)
	}
	actor := repositories.AdminWriteCredential{User: current, SessionToken: session.Token}
	request := CreateAdminAPIKeyRequest{Name: "Scoped", Permissions: []string{"api_keys:create", "users:list"}}
	issued, err := s.CreateAPIKey(ctx, actor, request)
	if err != nil {
		t.Fatal(err)
	}
	keyUser, authenticatedKey, err := s.ValidateAPIKey(ctx, issued.Key)
	if err != nil {
		t.Fatal(err)
	}
	keyActor := repositories.AdminWriteCredential{User: keyUser, APIKey: authenticatedKey}
	before, err := keys.FindByIDInScope(ctx, issued.APIKey.ID, &tenant.ID, false)
	if err != nil {
		t.Fatal(err)
	}
	platform, err := s.ValidateSession(ctx, keep.Token)
	if err != nil {
		t.Fatal(err)
	}
	operator := repositories.AdminWriteCredential{User: platform, SessionToken: keep.Token}

	// A display edit preserves both the current session and permission to use an existing key.
	profile := *current
	profile.DisplayName = "Renamed"
	if err := users.ApplyAdminEdit(ctx, *current, &profile, operator); err != nil {
		t.Fatal(err)
	}
	if _, err := s.ValidateSession(ctx, session.Token); err != nil {
		t.Fatal(err)
	}
	if _, _, err := s.ValidateAPIKey(ctx, issued.Key); err != nil {
		t.Fatal(err)
	}

	// Narrow an issuing key after authentication. The in-flight caller must
	// lose its ability to issue another key, and a stale edit cannot restore its grants.
	narrow := []string{"users:list"}
	if _, err := s.UpdateAPIKey(ctx, operator, before.ID, UpdateAdminAPIKeyRequest{Permissions: &narrow}); err != nil {
		t.Fatal(err)
	}
	if _, err := s.CreateAPIKey(ctx, keyActor, request); !errors.Is(err, repositories.ErrLinkIdentityChanged) {
		t.Fatalf("stale key issued a credential: %v", err)
	}
	if err := keys.WithAdminCredentialWrite(ctx, operator, nil, before, func(*gorm.DB, *models.AdminAPIKey) error {
		t.Error("stale target reached the write")
		return nil
	}); !errors.Is(err, repositories.ErrLinkIdentityChanged) {
		t.Fatalf("stale key edit: %v", err)
	}
	currentKey, err := keys.FindByIDInScope(ctx, before.ID, &tenant.ID, false)
	if err != nil || currentKey.Permissions != `["users:list"]` {
		t.Fatal("stale grants restored")
	}

	// Change the administrator's authority after authentication but before a
	// key creation. Revocation and the role edit must leave consistent rows.
	fresh, err := users.FindByID(ctx, current.ID)
	if err != nil {
		t.Fatal(err)
	}
	viewer := *fresh
	viewer.Role = "viewer"
	if err := users.ApplyAdminEdit(ctx, *fresh, &viewer, operator); err != nil {
		t.Fatal(err)
	}
	if _, err := s.CreateAPIKey(ctx, actor, request); !errors.Is(err, repositories.ErrLinkIdentityChanged) {
		t.Fatalf("stale admin issued a credential: %v", err)
	}
	if _, err := s.ValidateSession(ctx, session.Token); !errors.Is(err, ErrInvalidSession) {
		t.Fatal("affected session was accepted")
	}
	if _, _, err := s.ValidateAPIKey(ctx, issued.Key); !errors.Is(err, ErrInvalidAPIKey) {
		t.Fatal("revoked key was accepted")
	}
	if _, err := s.ValidateSession(ctx, keep.Token); err != nil {
		t.Fatalf("unaffected admin session: %v", err)
	}
	var count int64
	if err := db.Model(&models.AdminAPIKey{}).Count(&count).Error; err != nil || count != 1 {
		t.Fatal("unexpected key write")
	}
}

func TestAdminMailboxEditLocksMySQL(t *testing.T) {
	db := newSeatDatabase(t)
	if err := db.AutoMigrate(&models.AdminUser{}, &models.AdminAPIKey{}, &models.AdminSession{}, &models.AccountEmailBudget{}); err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 8*time.Second)
	defer cancel()
	tenant := models.Tenant{Code: "admin-edit", IsActive: true}
	createCredentialFixtures(t, db, &tenant)
	before := models.AdminUser{TenantID: &tenant.ID, Username: "Login@Example.test", Email: "Old@Example.test", Role: "admin", IsActive: true}
	key := func(email string) string { return fmt.Sprintf("%x", sha256.Sum256([]byte(email))) }
	budget := models.AccountEmailBudget{MailboxKey: key("old@example.test"), SentAt: "[123]"}
	createCredentialFixtures(t, db, &before, &budget)
	after := before
	after.Email = "New@Example.test"
	after.Username = "New@Example.test"
	users := repositories.NewAdminUserRepository(db)
	if err := users.ApplyAdminEdit(ctx, before, &after); err != nil {
		t.Fatal(err)
	}
	for email, want := range map[string]string{"old@example.test": "[123]", "login@example.test": "[]", "new@example.test": "[]"} {
		var row models.AccountEmailBudget
		if err := db.Where("mailbox_key = ?", key(email)).Take(&row).Error; err != nil || row.SentAt != want {
			t.Fatalf("unexpected mailbox budget for %s: %v, %q", email, err, row.SentAt)
		}
	}
	if err := users.ApplyAdminEdit(ctx, before, &before); !errors.Is(err, repositories.ErrLinkIdentityChanged) {
		t.Fatalf("stale address restored: %v", err)
	}
}
