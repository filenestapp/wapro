package services

import (
	"context"
	"errors"
	"fmt"
	"maps"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/wa-plus/wa-plus-extension/server/internal/config"
	"github.com/wa-plus/wa-plus-extension/server/internal/models"
	"github.com/wa-plus/wa-plus-extension/server/internal/repositories"
)

type signupFixture struct {
	*changeFixture
	before map[string]int64
}

// newSignupFixture wires signup as in production and adds the foreign keys of the real schema.
func newSignupFixture(t *testing.T) *signupFixture {
	t.Helper()
	return wireSignup(t, newChangeFixture(t), 14)
}

func wireSignup(t *testing.T, f *changeFixture, trialDays int) *signupFixture {
	t.Helper()
	ctx := mailboxTestContext(t)
	if err := f.db.AutoMigrate(&models.Plan{}, &models.Subscription{}); err != nil {
		t.Fatal(err)
	}
	for _, fk := range []string{
		"admin_users ADD FOREIGN KEY (tenant_id) REFERENCES tenants (id)",
		"admin_sessions ADD FOREIGN KEY (admin_user_id) REFERENCES admin_users (id)",
		"tenants ADD FOREIGN KEY (admin_user_id) REFERENCES admin_users (id)",
	} {
		if err := f.db.Exec("ALTER TABLE " + fk).Error; err != nil {
			t.Fatal(err)
		}
	}
	tenants := repositories.NewTenantRepository(f.db)
	cfg := &config.Config{}
	cfg.Billing.DefaultTrialDays = trialDays
	billing := NewBillingService(repositories.NewBillingRepository(f.db), tenants, repositories.NewUserRepository(f.db), nil, cfg)
	if err := billing.SeedDefaultPlans(ctx); err != nil {
		t.Fatal(err)
	}
	f.SetBillingService(WithVerifiedEmailEntitlements(billing, f.AuthService))
	f.SetAdminRepositories(repositories.NewAdminUserRepository(f.db), repositories.NewAdminSessionRepository(f.db))
	s := &signupFixture{changeFixture: f}
	s.before = s.counts(t)
	return s
}

func (f *signupFixture) counts(t *testing.T) map[string]int64 {
	t.Helper()
	out := map[string]int64{}
	for _, table := range []string{"tenants", "users", "admin_users", "admin_sessions", "subscriptions"} {
		var n int64
		if err := f.db.Table(table).Count(&n).Error; err != nil {
			t.Fatal(err)
		}
		out[table] = n
	}
	return out
}

func (f *signupFixture) registerCode(t *testing.T, email string) string {
	t.Helper()
	if err := f.SendEmailCode(mailboxTestContext(t), SendEmailCodeRequest{Email: email, Purpose: models.EmailCodePurposeRegister}); err != nil {
		t.Fatal(err)
	}
	return f.mail.lastCode(t)
}

func (f *signupFixture) exec(t *testing.T, sql string) {
	t.Helper()
	if err := f.db.Exec(sql).Error; err != nil {
		t.Fatal(err)
	}
}

func (f *signupFixture) assertUnchanged(t *testing.T) {
	t.Helper()
	if after := f.counts(t); !maps.Equal(after, f.before) {
		t.Fatalf("rows changed from %v to %v", f.before, after)
	}
}

// assertOneWorkspace checks the single new workspace and that its code is used up.
func (f *signupFixture) assertOneWorkspace(t *testing.T, email string, sessions int64) {
	t.Helper()
	want := maps.Clone(f.before)
	for table := range want {
		want[table]++
	}
	want["admin_sessions"] = f.before["admin_sessions"] + sessions
	if after := f.counts(t); !maps.Equal(after, want) {
		t.Fatalf("rows = %v, want %v", after, want)
	}
	var owner models.User
	var admin models.AdminUser
	var tenant models.Tenant
	var sub models.Subscription
	var code models.EmailVerificationCode
	for _, err := range []error{
		f.db.Where("email = ?", email).First(&owner).Error,
		f.db.Where("email = ?", email).First(&admin).Error,
		f.db.First(&tenant, owner.TenantID).Error,
		f.db.Where("tenant_id = ?", owner.TenantID).First(&sub).Error,
		f.db.Where("email = ? AND purpose = ?", email, models.EmailCodePurposeRegister).First(&code).Error,
	} {
		if err != nil {
			t.Fatal(err)
		}
	}
	if admin.TenantID == nil || *admin.TenantID != tenant.ID || tenant.AdminUserID == nil || *tenant.AdminUserID != admin.ID {
		t.Fatal("administrator is not linked to the workspace")
	}
	if sub.Status != "trialing" || sub.TrialEndsAt == nil || sub.PlanID == 0 {
		t.Fatalf("subscription = %s", sub.Status)
	}
	if code.ConsumedAt == nil || !owner.EmailVerified {
		t.Fatal("the code was not used up")
	}
}

const injectFailure = " FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'injected'"

// Each write of a signup fails once. Nothing may remain, and the same code must then work.
func TestWorkspaceCreationIsAtomicMySQL(t *testing.T) {
	for name, trigger := range map[string]string{
		"workspace":    "BEFORE INSERT ON tenants",
		"owner":        "BEFORE INSERT ON users",
		"admin":        "BEFORE INSERT ON admin_users",
		"admin link":   "BEFORE UPDATE ON tenants",
		"trial":        "BEFORE INSERT ON subscriptions",
		"code consume": "BEFORE UPDATE ON email_verification_codes",
	} {
		t.Run(name, func(t *testing.T) {
			f := newSignupFixture(t)
			ctx := mailboxTestContext(t)
			const email = "signup@example.test"
			req := SelfServeRegisterRequest{Email: email, Password: "example-pass", Code: f.registerCode(t, email)}
			f.exec(t, "CREATE TRIGGER fail_signup "+trigger+injectFailure)
			if _, err := f.RegisterSelfServe(ctx, req); err == nil || !strings.Contains(err.Error(), "injected") {
				t.Fatalf("expected the injected failure, got %v", err)
			}
			f.assertUnchanged(t)
			f.exec(t, "DROP TRIGGER fail_signup")
			if _, err := f.RegisterSelfServe(ctx, req); err != nil {
				t.Fatalf("retry with the same code: %v", err)
			}
			f.assertOneWorkspace(t, email, 1)
			if _, err := f.RegisterSelfServe(ctx, req); !errors.Is(err, ErrEmailExists) {
				t.Fatalf("second signup: %v", err)
			}
		})
	}
}

func TestGoogleWorkspaceCreationIsAtomicMySQL(t *testing.T) {
	f := newSignupFixture(t)
	ctx := mailboxTestContext(t)
	const email = "google@example.test" // not vouched for by Google, so it needs a code
	f.SetGoogleAuth(&fakeGoogleVerifier{identities: map[string]*GoogleIdentity{"tok": {Subject: "g-180", Email: email}}}, nil)
	req := GoogleSignInRequest{IDToken: "tok", EmailCode: f.registerCode(t, email)}
	f.exec(t, "CREATE TRIGGER fail_signup BEFORE INSERT ON subscriptions"+injectFailure)
	if _, err := f.SignInWithGoogle(ctx, req); err == nil || !strings.Contains(err.Error(), "injected") {
		t.Fatalf("expected the injected failure, got %v", err)
	}
	f.assertUnchanged(t)
	f.exec(t, "DROP TRIGGER fail_signup")
	if _, err := f.SignInWithGoogle(ctx, req); err != nil {
		t.Fatalf("retry with the same code: %v", err)
	}
	f.assertOneWorkspace(t, email, 1)
}

// A deadlock on the last write makes the transaction run again with the same models.
func TestWorkspaceCreationRetriesDeadlockMySQL(t *testing.T) {
	f := newSignupFixture(t)
	const email = "deadlock@example.test"
	req := SelfServeRegisterRequest{Email: email, Password: "example-pass", Code: f.registerCode(t, email)}
	// MyISAM keeps the count when the transaction rolls back.
	f.exec(t, "CREATE TABLE attempts (n INT) ENGINE=MyISAM")
	f.exec(t, "INSERT INTO attempts VALUES (0)")
	f.exec(t, `CREATE TRIGGER deadlock_once BEFORE INSERT ON subscriptions FOR EACH ROW BEGIN
		UPDATE attempts SET n = n + 1;
		IF (SELECT n FROM attempts) = 1 THEN
			SIGNAL SQLSTATE '40001' SET MYSQL_ERRNO = 1213, MESSAGE_TEXT = 'injected deadlock';
		END IF;
	END`)
	if _, err := f.RegisterSelfServe(mailboxTestContext(t), req); err != nil {
		t.Fatal(err)
	}
	var attempts int
	if err := f.db.Raw("SELECT n FROM attempts").Scan(&attempts).Error; err != nil || attempts != 2 {
		t.Fatalf("attempts = %d: %v", attempts, err)
	}
	f.assertOneWorkspace(t, email, 1)
}

// After the commit the account exists. A failed session is recovered by signing in.
func TestSignupSessionFailureKeepsWorkspaceMySQL(t *testing.T) {
	f := newSignupFixture(t)
	ctx := mailboxTestContext(t)
	const email = "session@example.test"
	req := SelfServeRegisterRequest{Email: email, Password: "example-pass", Code: f.registerCode(t, email)}
	f.exec(t, "CREATE TRIGGER fail_session BEFORE INSERT ON admin_sessions"+injectFailure)
	if _, err := f.RegisterSelfServe(ctx, req); err == nil || !strings.Contains(err.Error(), "injected") {
		t.Fatalf("expected the injected failure, got %v", err)
	}
	f.assertOneWorkspace(t, email, 0)
	f.exec(t, "DROP TRIGGER fail_session")
	if _, err := f.LoginWithEmail(ctx, email, req.Password); err != nil {
		t.Fatalf("sign in after the failure: %v", err)
	}
}

// A Google account whose first session failed signs in again without a new code.
func TestGoogleSignupSessionFailureKeepsWorkspaceMySQL(t *testing.T) {
	f := newSignupFixture(t)
	ctx := mailboxTestContext(t)
	const email = "google-session@example.test"
	f.SetGoogleAuth(&fakeGoogleVerifier{identities: map[string]*GoogleIdentity{"tok": {Subject: "g-session", Email: email}}}, nil)
	code := f.registerCode(t, email)
	f.exec(t, "CREATE TRIGGER fail_session BEFORE INSERT ON admin_sessions"+injectFailure)
	if _, err := f.SignInWithGoogle(ctx, GoogleSignInRequest{IDToken: "tok", EmailCode: code}); err == nil || !strings.Contains(err.Error(), "injected") {
		t.Fatalf("expected the injected failure, got %v", err)
	}
	f.assertOneWorkspace(t, email, 0)
	f.exec(t, "DROP TRIGGER fail_session")
	res, err := f.SignInWithGoogle(ctx, GoogleSignInRequest{IDToken: "tok"})
	if err != nil || res.AdminToken == "" {
		t.Fatalf("sign in after the failure: %v", err)
	}
	f.assertOneWorkspace(t, email, 1)
}

func TestSignupWithoutTrialStartsFreeMySQL(t *testing.T) {
	f := wireSignup(t, newChangeFixture(t), 0)
	const email = "free@example.test"
	res, err := f.RegisterSelfServe(mailboxTestContext(t), SelfServeRegisterRequest{Email: email, Password: "example-pass", Code: f.registerCode(t, email)})
	if err != nil {
		t.Fatal(err)
	}
	var subs []models.Subscription
	if err := f.db.Where("tenant_id = ?", res.Tenant.ID).Find(&subs).Error; err != nil {
		t.Fatal(err)
	}
	var free models.Plan
	if err := f.db.Where("code = ?", PlanCodeFree).Take(&free).Error; err != nil {
		t.Fatal(err)
	}
	if len(subs) != 1 || subs[0].Status != "free" || subs[0].PlanCode != PlanCodeFree || subs[0].PlanID != free.ID || subs[0].TrialEndsAt != nil {
		t.Fatalf("subscriptions = %+v", subs)
	}
}

// signupBarrier holds every signup after its own checks until all of them have passed theirs.
type signupBarrier struct {
	repositories.AuthIdentityRepository
	waiting atomic.Int32
	open    chan struct{}
}

func (b *signupBarrier) CreateWorkspace(ctx context.Context, w repositories.NewWorkspace) error {
	if b.waiting.Add(-1) == 0 {
		close(b.open)
	}
	select {
	case <-b.open:
	case <-ctx.Done():
		return ctx.Err()
	}
	return b.AuthIdentityRepository.CreateWorkspace(ctx, w)
}

// Two signups of one address both pass the checks before either stores anything. One workspace
// appears, and the other request learns that the address is taken.
func TestCompetingSignupsCreateOneWorkspaceMySQL(t *testing.T) {
	testMailboxIsolation(t, func(t *testing.T, change *changeFixture) {
		f := wireSignup(t, change, 14)
		barrier := &signupBarrier{AuthIdentityRepository: f.identityRepo}
		f.SetIdentityRepository(barrier)
		google := &fakeGoogleVerifier{identities: map[string]*GoogleIdentity{}}
		f.SetGoogleAuth(google, nil)
		for _, method := range []string{"password", "google"} {
			email := method + "@example.test"
			f.before = f.counts(t)
			google.identities[method] = &GoogleIdentity{Subject: "g-" + method, Email: email}
			code := f.registerCode(t, email)
			ctx := mailboxTestContext(t)
			register := func() error {
				_, err := f.RegisterSelfServe(ctx, SelfServeRegisterRequest{Email: email, Password: "example-pass", Code: code})
				return err
			}
			other := register
			if method == "google" {
				other = func() error {
					_, err := f.SignInWithGoogle(ctx, GoogleSignInRequest{IDToken: method, EmailCode: code})
					return err
				}
			}
			barrier.waiting.Store(2)
			barrier.open = make(chan struct{})
			results := make(chan error, 2)
			for _, signup := range []func() error{register, other} {
				go func() { results <- signup() }()
			}
			// Both end with ctx at the latest, so neither outlives the database.
			first, second := <-results, <-results
			if first != nil {
				first, second = second, first
			}
			if first != nil || !errors.Is(second, ErrEmailExists) {
				t.Fatalf("%s: results = %v and %v", method, first, second)
			}
			f.assertOneWorkspace(t, email, 1)
		}
	})
}

func TestPurgeExpiredEmailStateMySQL(t *testing.T) {
	f := newChangeFixture(t)
	ctx := mailboxTestContext(t)
	now := time.Now().UTC()
	var codes []models.EmailVerificationCode
	add := func(email string, expires time.Time) {
		codes = append(codes, models.EmailVerificationCode{Email: email, Purpose: models.EmailCodePurposeRegister, CodeHash: "x", Issuance: "x", LastSentAt: expires, ExpiresAt: expires})
	}
	for i := range 2*500 + 1 { // more than two batches
		add(fmt.Sprintf("old%d", i), now.Add(-25*time.Hour))
	}
	add("yesterday", now.Add(-23*time.Hour))
	add("valid", now.Add(5*time.Minute))
	if err := f.db.Create(&codes).Error; err != nil {
		t.Fatal(err)
	}
	budgets := []models.AccountEmailBudget{
		{MailboxKey: strings.Repeat("a", 64), SentAt: "[]", UpdatedAt: now.Add(-49 * time.Hour)},
		{MailboxKey: strings.Repeat("b", 64), SentAt: "[1]", UpdatedAt: now.Add(-47 * time.Hour)},
	}
	if err := f.db.Create(&budgets).Error; err != nil {
		t.Fatal(err)
	}
	if err := repositories.PurgeExpiredEmailState(ctx, f.db, now); err != nil {
		t.Fatal(err)
	}
	var emails, keys []string
	if err := f.db.Model(&models.EmailVerificationCode{}).Order("email").Pluck("email", &emails).Error; err != nil {
		t.Fatal(err)
	}
	if err := f.db.Model(&models.AccountEmailBudget{}).Pluck("mailbox_key", &keys).Error; err != nil {
		t.Fatal(err)
	}
	if strings.Join(emails, ",") != "valid,yesterday" || len(keys) != 1 || keys[0] != budgets[1].MailboxKey {
		t.Fatalf("kept codes %v and %d budgets", emails, len(keys))
	}
}
