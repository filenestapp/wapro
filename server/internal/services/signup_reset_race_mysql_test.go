package services

import (
	"context"
	"errors"
	"fmt"
	"testing"
	"time"

	"github.com/google/uuid"
	"golang.org/x/crypto/bcrypt"

	"github.com/wa-plus/wa-plus-extension/server/internal/models"
	"github.com/wa-plus/wa-plus-extension/server/internal/repositories"
)

// armRaceCode makes a six-digit code usable for an address without mail or cooldown. One row
// exists per address and purpose, so a spent or replaced issuance is re-armed in place.
func armRaceCode(t *testing.T, f *changeFixture, email, purpose, code string) {
	t.Helper()
	now := time.Now()
	row := models.EmailVerificationCode{
		Email: email, Purpose: purpose, CodeHash: f.emailCodes.hash(email, purpose, code),
		Issuance: uuid.NewString(), ExpiresAt: now.Add(time.Minute), LastSentAt: now.Add(-time.Minute),
	}
	const issued = "email = ? AND purpose = ?"
	var spent int64
	if err := f.db.Model(&models.EmailVerificationCode{}).Where(issued, email, purpose).Count(&spent).Error; err != nil {
		t.Fatal(err)
	}
	if spent == 0 {
		if err := f.db.Create(&row).Error; err != nil {
			t.Fatal(err)
		}
		return
	}
	if err := f.db.Model(&models.EmailVerificationCode{}).Where(issued, email, purpose).Updates(map[string]any{
		"code_hash": row.CodeHash, "issuance": row.Issuance, "expires_at": row.ExpiresAt,
		"attempts": 0, "consumed_at": nil, "last_sent_at": row.LastSentAt,
	}).Error; err != nil {
		t.Fatal(err)
	}
}

// raceIdentities returns the one owner and the one admin that use the address.
func raceIdentities(t *testing.T, f *changeFixture, email string) (*models.User, *models.AdminUser) {
	t.Helper()
	var owners []models.User
	if err := f.db.Where("LOWER(email) = ?", email).Find(&owners).Error; err != nil || len(owners) != 1 {
		t.Fatalf("owners for the address: %d, err %v", len(owners), err)
	}
	var admins []models.AdminUser
	if err := f.db.Where("email = ? OR username = ?", email, email).Find(&admins).Error; err != nil || len(admins) != 1 {
		t.Fatalf("admins for the address: %d, err %v", len(admins), err)
	}
	owner, admin := &owners[0], &admins[0]
	if owner.Role != "owner" || !owner.EmailVerified || owner.TenantID == 0 || admin.Role != "admin" || !admin.IsActive {
		t.Fatalf("unexpected identities: owner %+v, admin %+v", owner, admin)
	}
	return owner, admin
}

// raceSamePassword requires both stored hashes to be the same password, namely want.
func raceSamePassword(t *testing.T, ownerHash, adminHash, want string) {
	t.Helper()
	if bcrypt.CompareHashAndPassword([]byte(ownerHash), []byte(want)) != nil || bcrypt.CompareHashAndPassword([]byte(adminHash), []byte(want)) != nil {
		t.Fatal("the owner and the admin do not both hold the expected password")
	}
}

// raceSessionGate runs a step once, after the signup has committed its owner and admin and right
// before it asks for the admin session.
type raceSessionGate struct {
	repositories.AuthIdentityRepository
	step func()
}

func (g *raceSessionGate) CreateAdminSessionFor(ctx context.Context, grant repositories.AdminSessionGrant, session *models.AdminSession) (bool, error) {
	if step := g.step; step != nil {
		g.step = nil
		step()
	}
	return g.AuthIdentityRepository.CreateAdminSessionFor(ctx, grant, session)
}

type raceOutcome struct {
	res *SelfServeAuthResult
	err error
}

// The first signup of an address runs against a password reset of the same address. The mailbox
// transaction serializes the two, so whichever commits first decides the outcome. Three runs
// force one order each, including a reset between the new accounts and their admin session; the
// concurrent runs accept either order. No check depends on timing.
func TestFirstSignupRacingPasswordResetMySQL(t *testing.T) {
	testMailboxIsolation(t, func(t *testing.T, f *changeFixture) {
		// The fixture service issues tokens that expire at once and has no admin repositories.
		svc := NewAuthService(repositories.NewUserRepository(f.db), repositories.NewTenantRepository(f.db), &authTestRoleRepo{}, uuid.NewString(), time.Hour, time.Hour, time.Minute)
		gate := &raceSessionGate{AuthIdentityRepository: f.identityRepo}
		svc.SetIdentityRepository(gate)
		svc.SetEmailCodeService(f.emailCodes, true)
		admins, sessions := repositories.NewAdminUserRepository(f.db), repositories.NewAdminSessionRepository(f.db)
		svc.SetAdminRepositories(admins, sessions)
		portal := NewAdminAuthService(admins, repositories.NewAdminRoleRepository(f.db), sessions, repositories.NewTenantRepository(f.db), repositories.NewAdminAPIKeyRepository(f.db))
		const (
			signupPassword = "signup-passphrase"
			resetPassword  = "reset-passphrase"
			finalPassword  = "final-passphrase"
			registerCode   = "135790"
			resetCode      = "246813"
			finalCode      = "112233"
		)
		for i, mode := range []string{"signup-first", "reset-first", "reset-before-session", "concurrent", "concurrent", "concurrent", "concurrent"} {
			t.Run(fmt.Sprintf("%s-%d", mode, i), func(t *testing.T) {
				// Longer than mailboxTestContext: each run hashes about ten passwords, which is slow under -race.
				ctx, cancel := context.WithTimeout(context.Background(), 45*time.Second)
				defer cancel()
				email := fmt.Sprintf("race-%d@example.test", i)
				armRaceCode(t, f, email, models.EmailCodePurposeRegister, registerCode)
				armRaceCode(t, f, email, models.EmailCodePurposeResetPassword, resetCode)
				signup := func() raceOutcome {
					res, err := svc.RegisterSelfServe(ctx, SelfServeRegisterRequest{Email: email, Password: signupPassword, Code: registerCode})
					return raceOutcome{res, err}
				}
				reset := func() error {
					return svc.ResetPassword(ctx, ResetPasswordRequest{Email: email, Code: resetCode, NewPassword: resetPassword})
				}
				var (
					won      raceOutcome
					resetErr error
				)
				switch mode {
				case "signup-first":
					won, resetErr = signup(), reset()
				case "reset-first":
					resetErr, won = reset(), signup()
				case "reset-before-session":
					gate.step = func() { resetErr = reset() }
					won = signup()
					if gate.step != nil {
						t.Fatal("the signup never asked for an admin session")
					}
				default:
					start := make(chan struct{})
					signupDone, resetDone := make(chan raceOutcome, 1), make(chan error, 1)
					// Alternate which side is started first.
					if i%2 == 0 {
						go func() { <-start; signupDone <- signup() }()
						go func() { <-start; resetDone <- reset() }()
					} else {
						go func() { <-start; resetDone <- reset() }()
						go func() { <-start; signupDone <- signup() }()
					}
					close(start)
					won, resetErr = mailboxResult(t, ctx, signupDone), mailboxResult(t, ctx, resetDone)
				}
				if won.err != nil || won.res == nil {
					t.Fatalf("signup: %v", won.err)
				}
				// A reset that finds no account yet fails and keeps its code.
				resetWon := resetErr == nil
				if !resetWon && !errors.Is(resetErr, ErrInvalidCode) {
					t.Fatalf("reset: %v", resetErr)
				}
				if (mode == "signup-first" || mode == "reset-before-session") && !resetWon || mode == "reset-first" && resetWon {
					t.Fatalf("%s: unexpected reset result: %v", mode, resetErr)
				}
				var issued models.EmailVerificationCode
				if err := f.db.Where("email = ? AND purpose = ?", email, models.EmailCodePurposeResetPassword).Take(&issued).Error; err != nil || (issued.ConsumedAt != nil) != resetWon {
					t.Fatalf("reset code spent %t, reset committed %t, err %v", issued.ConsumedAt != nil, resetWon, err)
				}
				owner, admin := raceIdentities(t, f, email)
				if owner.TenantID != won.res.Tenant.ID || admin.TenantID == nil || *admin.TenantID != owner.TenantID {
					t.Fatal("the owner and the admin are not the signup's workspace pair")
				}
				// Both identities always hold one and the same password: the reset's when it
				// committed, otherwise the signup's.
				wantPassword, wantVersion := signupPassword, uint(0)
				if resetWon {
					wantPassword, wantVersion = resetPassword, 1
				}
				raceSamePassword(t, owner.Password, admin.PasswordHash, wantPassword)
				if owner.CredentialVersion != wantVersion {
					t.Fatalf("owner credential version %d, want %d", owner.CredentialVersion, wantVersion)
				}
				var active int64
				if err := f.db.Model(&models.AdminSession{}).Where("admin_user_id = ? AND is_active = ?", admin.ID, true).Count(&active).Error; err != nil {
					t.Fatal(err)
				}
				// After a reset no session is live: the one issued before it was revoked and a
				// later one is refused by the credential version check.
				if resetWon && active != 0 {
					t.Fatal("an admin session survived the reset")
				}
				if mode == "reset-before-session" && won.res.AdminToken != "" {
					t.Fatal("a signup overtaken by a reset still received an admin session")
				}
				if !resetWon && (won.res.AdminToken == "" || active != 1) {
					t.Fatal("the signup did not issue its admin session")
				}
				// The signup signs the version it created, never a later one, so a reset that
				// committed meanwhile has already closed all of its credentials.
				claims, err := svc.ValidateToken(won.res.Token)
				if err != nil || claims.CredentialVersion != 0 {
					t.Fatalf("signup token: %+v, err %v", claims, err)
				}
				_, _, authErr := svc.AuthenticateToken(ctx, won.res.Token)
				if resetWon {
					if !errors.Is(authErr, ErrInvalidToken) {
						t.Fatalf("access token after the raced reset: %v", authErr)
					}
					if _, _, _, err := svc.RefreshToken(won.res.RefreshToken); !errors.Is(err, ErrInvalidToken) {
						t.Fatalf("refresh token after the raced reset: %v", err)
					}
					if won.res.AdminToken != "" {
						if _, err := portal.ValidateSession(ctx, won.res.AdminToken); !errors.Is(err, ErrInvalidSession) {
							t.Fatalf("admin session after the raced reset: %v", err)
						}
					}
				} else if authErr != nil {
					t.Fatalf("access token without a reset: %v", authErr)
				}

				// A reset that certainly succeeds afterwards must close everything issued before it.
				armRaceCode(t, f, email, models.EmailCodePurposeResetPassword, finalCode)
				if err := svc.ResetPassword(ctx, ResetPasswordRequest{Email: email, Code: finalCode, NewPassword: finalPassword}); err != nil {
					t.Fatalf("reset after the signup: %v", err)
				}
				if _, _, err := svc.AuthenticateToken(ctx, won.res.Token); !errors.Is(err, ErrInvalidToken) {
					t.Fatalf("access token from before the reset: %v", err)
				}
				if _, _, _, err := svc.RefreshToken(won.res.RefreshToken); !errors.Is(err, ErrInvalidToken) {
					t.Fatalf("refresh token from before the reset: %v", err)
				}
				if won.res.AdminToken != "" {
					if _, err := portal.ValidateSession(ctx, won.res.AdminToken); !errors.Is(err, ErrInvalidSession) {
						t.Fatalf("admin session from before the reset: %v", err)
					}
				}
				if err := f.db.Model(&models.AdminSession{}).Where("admin_user_id = ? AND is_active = ?", admin.ID, true).Count(&active).Error; err != nil || active != 0 {
					t.Fatalf("live admin sessions after the reset: %d, err %v", active, err)
				}
				// Both identities take the final password; no earlier one works any more.
				if _, err := svc.LoginWithEmail(ctx, email, finalPassword); err != nil {
					t.Fatalf("login with the final password: %v", err)
				}
				for _, earlier := range []string{signupPassword, resetPassword} {
					if _, err := svc.LoginWithEmail(ctx, email, earlier); !errors.Is(err, ErrInvalidCredentials) {
						t.Fatalf("login with an earlier password: %v", err)
					}
				}
				login, err := portal.Login(ctx, LoginRequest{Username: email, Password: finalPassword}, "", "test")
				if err != nil || login.Token == "" {
					t.Fatalf("admin login with the final password: %v", err)
				}
				if _, err := portal.ValidateSession(ctx, login.Token); err != nil {
					t.Fatalf("the new admin session: %v", err)
				}
				owner, admin = raceIdentities(t, f, email)
				raceSamePassword(t, owner.Password, admin.PasswordHash, finalPassword)
			})
		}
	})
}
