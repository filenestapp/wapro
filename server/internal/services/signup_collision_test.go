package services

import (
	"context"
	"errors"
	"fmt"
	"testing"
	"time"

	"gorm.io/gorm"

	"github.com/wa-plus/wa-plus-extension/server/internal/models"
)

// Use a different spelling that collides only under the database collation.
// The address must remain reserved when the older account is disabled or reactivated.
func TestSignupCollisionMySQL(t *testing.T) {
	f := newChangeFixture(t)
	ctx := context.Background()
	const email = "rene@example.test"
	const stored = "rené@example.test"
	if err := f.db.Exec("ALTER TABLE users MODIFY email VARCHAR(191) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci").Error; err != nil {
		t.Fatal(err)
	}
	req := SendEmailCodeRequest{Email: email, Purpose: models.EmailCodePurposeRegister}
	now := time.Now()
	f.emailCodes.now = func() time.Time { return now }
	if err := f.SendEmailCode(ctx, req); err != nil {
		t.Fatal(err)
	}
	code := f.mail.lastCode(t)
	user := &models.User{Email: stored, TenantID: f.workspace.ID, ExternalID: "reserved", Status: "inactive"}
	if err := f.db.Create(user).Error; err != nil {
		t.Fatal(err)
	}
	exact, err := f.identityRepo.FindUsersByEmail(ctx, email)
	if err != nil || len(exact) != 0 {
		t.Fatalf("expected no exact matches, count=%d err=%v", len(exact), err)
	}
	f.SetGoogleAuth(&fakeGoogleVerifier{identities: map[string]*GoogleIdentity{"fixture": {Subject: "new-subject", Email: email}}}, &fakeExchanger{idToken: "fixture"})
	for _, status := range []string{"inactive", "active"} {
		t.Run(status, func(t *testing.T) {
			if err := f.db.Model(user).Update("status", status).Error; err != nil {
				t.Fatal(err)
			}
			if taken, err := f.registrationBlocked(ctx, email); err != nil || !taken {
				t.Errorf("reservation=%v err=%v", taken, err)
			}
			if _, err := f.RegisterSelfServe(ctx, SelfServeRegisterRequest{Email: email, Password: "example-pass", Code: code}); !errors.Is(err, ErrEmailExists) {
				t.Errorf("registration: %v", err)
			}
			if _, err := f.SignInWithGoogle(ctx, GoogleSignInRequest{IDToken: "fixture", EmailCode: code}); !errors.Is(err, ErrEmailExists) {
				t.Errorf("Google: %v", err)
			}
			if _, err := f.ExchangeGoogleCode(ctx, GoogleExchangeRequest{Code: "fixture", EmailCode: code, CodeVerifier: "verifier", RedirectURI: "http://localhost:53682/callback"}); !errors.Is(err, ErrEmailExists) {
				t.Errorf("exchange: %v", err)
			}
		})
	}
	if err := f.db.Model(user).Update("status", "inactive").Error; err != nil {
		t.Fatal(err)
	}
	if _, err := f.emailCodes.Check(ctx, email, req.Purpose, code); err != nil {
		t.Fatalf("collision consumed registration proof: %v", err)
	}
	now = now.Add(2 * time.Minute)
	if err := f.SendEmailCode(ctx, req); err != nil {
		t.Fatal(err)
	}
	if len(f.mail.sent) != 1 {
		t.Fatal("sent a registration code to a reserved address")
	}
	if err := f.db.First(user, user.ID).Error; err != nil || user.GoogleSub != nil {
		t.Fatalf("unexpected identity change: %v", err)
	}
}

func TestSignupCollisionLookupErrorsMySQL(t *testing.T) {
	f := newChangeFixture(t)
	ctx := context.Background()
	var lookupErr error
	if err := f.db.Callback().Query().Before("gorm:query").Register("test:signup_lookup", func(tx *gorm.DB) {
		if tx.Statement.Table == "users" {
			tx.AddError(lookupErr)
		}
	}); err != nil {
		t.Fatal(err)
	}
	lookupErr = fmt.Errorf("query: %w", gorm.ErrRecordNotFound)
	if blocked, err := f.registrationBlocked(ctx, "unused@example.test"); err != nil || blocked {
		t.Fatalf("wrapped not found: blocked=%v err=%v", blocked, err)
	}
	if blocked, err := f.registrationBlocked(ctx, f.operator.Email); err != nil || !blocked {
		t.Fatalf("admin still reserves address: blocked=%v err=%v", blocked, err)
	}
	lookupErr = errors.New("unavailable")
	if _, err := f.RegisterSelfServe(ctx, SelfServeRegisterRequest{Email: "free@example.test", Password: "example-pass"}); !errors.Is(err, lookupErr) {
		t.Fatalf("lookup failure: %v", err)
	}
	if err := f.SendEmailCode(ctx, SendEmailCodeRequest{Email: "free@example.test", Purpose: models.EmailCodePurposeRegister}); err != nil || len(f.mail.sent) != 0 {
		t.Fatalf("unexpected delivery after lookup failure: %v", err)
	}
}
