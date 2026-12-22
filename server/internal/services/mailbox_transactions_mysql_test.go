package services

import (
	"context"
	"crypto/sha256"
	"errors"
	"fmt"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"

	"github.com/wa-plus/wa-plus-extension/server/internal/models"
	"github.com/wa-plus/wa-plus-extension/server/internal/repositories"
)

func testMailboxIsolation(t *testing.T, run func(*testing.T, *changeFixture)) {
	t.Helper()
	for _, isolation := range []string{"REPEATABLE-READ", "READ-COMMITTED"} {
		t.Run(isolation, func(t *testing.T) {
			setting := ""
			if isolation == "READ-COMMITTED" {
				setting = isolation
			}
			f := newChangeFixtureWithIsolation(t, setting)
			var actual string
			if err := f.db.Raw("SELECT @@transaction_isolation").Scan(&actual).Error; err != nil || actual != isolation {
				t.Fatalf("isolation = %q, want %q: %v", actual, isolation, err)
			}
			run(t, f)
		})
	}
}

func mailboxTestContext(t *testing.T) context.Context {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	t.Cleanup(cancel)
	return ctx
}

func mailboxResult[T any](t *testing.T, ctx context.Context, result <-chan T) T {
	t.Helper()
	select {
	case value := <-result:
		return value
	case <-ctx.Done():
		t.Fatal(ctx.Err())
		var zero T
		return zero
	}
}

func waitForMailboxRowLock(t *testing.T, ctx context.Context, db *gorm.DB, table string) {
	t.Helper()
	tick := time.NewTicker(10 * time.Millisecond)
	defer tick.Stop()
	for {
		var waiting bool
		err := db.WithContext(ctx).Raw(`SELECT EXISTS (
			SELECT 1 FROM performance_schema.data_lock_waits w
			JOIN performance_schema.data_locks l ON l.ENGINE_LOCK_ID = w.REQUESTING_ENGINE_LOCK_ID
			WHERE l.OBJECT_SCHEMA = DATABASE() AND l.OBJECT_NAME = ?
		)`, table).Scan(&waiting).Error
		if err != nil {
			t.Fatal(err)
		}
		if waiting {
			return
		}
		select {
		case <-ctx.Done():
			t.Fatalf("no lock wait on %s: %v", table, ctx.Err())
		case <-tick.C:
		}
	}
}

func TestPublicMailboxCooldownAcrossPurposesMySQL(t *testing.T) {
	testMailboxIsolation(t, func(t *testing.T, f *changeFixture) {
		ctx := mailboxTestContext(t)
		jobs := make(chan func(), 8)
		f.emailCodes.dispatch = func(job func()) { jobs <- job }
		for _, email := range []string{"available@example.test", f.owner.Email} {
			start := make(chan struct{})
			type outcome struct {
				purpose string
				err     error
			}
			results := make(chan outcome, 2)
			for _, purpose := range []string{models.EmailCodePurposeRegister, models.EmailCodePurposeResetPassword} {
				go func() {
					<-start
					raw := email
					if purpose == models.EmailCodePurposeResetPassword {
						raw = " " + strings.ToUpper(raw) + " "
					}
					results <- outcome{purpose, f.SendEmailCode(ctx, SendEmailCodeRequest{Email: raw, Purpose: purpose})}
				}()
			}
			close(start)
			accepted, throttled := 0, 0
			var winner string
			for range 2 {
				res := mailboxResult(t, ctx, results)
				if res.err == nil {
					accepted++
					winner = res.purpose
					continue
				}
				status, code, _, wait, ok := AuthErrorPayload(res.err)
				if !ok || status != 429 || code != "RESEND_COOLDOWN" || wait < 59 || wait > 60 {
					t.Fatalf("unexpected issuance outcome: %v (%d, %q, %ds)", res.err, status, code, wait)
				}
				throttled++
			}
			if accepted != 1 || throttled != 1 || len(jobs) != 1 {
				t.Fatalf("accepted=%d throttled=%d queued=%d", accepted, throttled, len(jobs))
			}
			var codes []models.EmailVerificationCode
			if err := f.db.Where("email = ?", email).Find(&codes).Error; err != nil || len(codes) != 1 || codes[0].Purpose != winner {
				t.Fatalf("unexpected committed public issuance: %v", err)
			}
			before := len(f.mail.sent)
			(<-jobs)()
			wantDelivery := (email == f.owner.Email) == (winner == models.EmailCodePurposeResetPassword)
			if (len(f.mail.sent) == before+1) != wantDelivery {
				t.Fatal("asynchronous delivery decision did not match eligibility")
			}
		}
		// An authenticated issuance is still available immediately. Its charge
		// does not enter the public cooldown when the public window rolls over.
		if _, err := f.SendAccountVerificationCode(ctx, f.workspace.ID, "en"); err != nil {
			t.Fatal(err)
		}
		(<-jobs)()
		if err := f.db.Model(&models.EmailVerificationCode{}).Where("email = ?", f.owner.Email).
			UpdateColumn("last_sent_at", time.Now().Add(-time.Minute-time.Second)).Error; err != nil {
			t.Fatal(err)
		}
		setPublicBudget(t, f, f.owner.Email, time.Minute+time.Second)
		if err := f.SendEmailCode(ctx, SendEmailCodeRequest{Email: f.owner.Email, Purpose: models.EmailCodePurposeResetPassword}); err != nil {
			t.Fatalf("authenticated charge affected public cooldown: %v", err)
		}
		(<-jobs)()
	})
}

func publicBudgetKey(email string) string {
	return fmt.Sprintf("%x", sha256.Sum256([]byte("public\x00"+email)))
}

// setPublicBudget replaces the public delivery history of an address. ages run from old to new.
func setPublicBudget(t *testing.T, f *changeFixture, email string, ages ...time.Duration) {
	t.Helper()
	now := time.Now()
	stamps := make([]string, len(ages))
	for i, age := range ages {
		stamps[i] = fmt.Sprint(now.Add(-age).UnixMilli())
	}
	row := models.AccountEmailBudget{MailboxKey: publicBudgetKey(email), SentAt: "[" + strings.Join(stamps, ",") + "]"}
	if err := f.db.Save(&row).Error; err != nil {
		t.Fatal(err)
	}
}

func TestPublicMailboxLongLimitsMySQL(t *testing.T) {
	f := newChangeFixture(t)
	ctx := mailboxTestContext(t)
	f.emailCodes.dispatch = func(func()) { f.emailCodes.messages.Done() }
	send := func(email, purpose string) error {
		return f.SendEmailCode(ctx, SendEmailCodeRequest{Email: email, Purpose: purpose})
	}
	code := func(email string) (row models.EmailVerificationCode) {
		t.Helper()
		if err := f.db.Where("email = ?", email).Take(&row).Error; err != nil {
			t.Fatal(err)
		}
		return row
	}
	history := func(email string) string {
		t.Helper()
		var row models.AccountEmailBudget
		if err := f.db.Where("mailbox_key = ?", publicBudgetKey(email)).Take(&row).Error; err != nil {
			t.Fatal(err)
		}
		return row.SentAt
	}
	hourly := []time.Duration{50 * time.Minute, 40 * time.Minute, 30 * time.Minute, 20 * time.Minute, 10 * time.Minute}
	var daily []time.Duration
	for i := range 10 {
		daily = append(daily, time.Duration(20-i)*time.Hour)
	}
	// The answer is the same with and without an account.
	for _, email := range []string{"nobody@example.test", f.owner.Email} {
		if err := send(email, models.EmailCodePurposeRegister); err != nil {
			t.Fatal(err)
		}
		if err := f.db.Model(&models.EmailVerificationCode{}).Where("email = ?", email).
			UpdateColumn("last_sent_at", time.Now().Add(-10*time.Minute)).Error; err != nil {
			t.Fatal(err)
		}
		kept := code(email)
		for _, limit := range []struct {
			ages []time.Duration
			wait int
		}{{hourly, 600}, {daily, 4 * 3600}} {
			setPublicBudget(t, f, email, limit.ages...)
			before := history(email)
			// Both purposes share the limit, and letter case does not matter.
			for _, purpose := range []string{models.EmailCodePurposeRegister, models.EmailCodePurposeResetPassword} {
				status, name, _, wait, ok := AuthErrorPayload(send(strings.ToUpper(email), purpose))
				if !ok || status != 429 || name != "RESEND_COOLDOWN" || wait > limit.wait || wait < limit.wait-10 {
					t.Fatalf("%s %s: status %d %s, wait %d, want about %d", email, purpose, status, name, wait, limit.wait)
				}
			}
			if now := code(email); now.Issuance != kept.Issuance {
				t.Fatal("a refused request replaced the code")
			}
			if history(email) != before {
				t.Fatal("a refused request was counted")
			}
		}
		setPublicBudget(t, f, email, append([]time.Duration{61 * time.Minute}, hourly[1:]...)...)
		if err := send(email, models.EmailCodePurposeRegister); err != nil {
			t.Fatalf("the oldest message left the window: %v", err)
		}
	}
	// Public requests never use up the budget of a signed-in request.
	setPublicBudget(t, f, f.owner.Email, daily...)
	if _, err := f.SendAccountVerificationCode(ctx, f.workspace.ID, "en"); err != nil {
		t.Fatalf("public limit reached a signed-in request: %v", err)
	}
}

func seedMailboxResetCode(t *testing.T, f *changeFixture) repositories.CodeRef {
	t.Helper()
	code := models.EmailVerificationCode{
		Email: f.owner.Email, Purpose: models.EmailCodePurposeResetPassword,
		CodeHash: f.emailCodes.hash(f.owner.Email, models.EmailCodePurposeResetPassword, "123456"),
		Issuance: uuid.NewString(), LastSentAt: time.Now().Add(-time.Minute), ExpiresAt: time.Now().Add(time.Minute),
	}
	if err := f.db.Create(&code).Error; err != nil {
		t.Fatal(err)
	}
	return repositories.CodeRef{ID: code.ID, Issuance: code.Issuance, MaxAttempts: emailCodeMaxAttempts}
}

func TestMailboxResetLeavesUnrelatedRowsWritableMySQL(t *testing.T) {
	testMailboxIsolation(t, func(t *testing.T, f *changeFixture) {
		ctx := mailboxTestContext(t)
		other := models.Tenant{Code: "unrelated", ExternalID: "unrelated", IsActive: true}
		if err := f.db.Create(&other).Error; err != nil {
			t.Fatal(err)
		}
		users := make([]models.User, 512)
		admins := make([]models.AdminUser, len(users))
		for i := range users {
			address := fmt.Sprintf("unrelated-%03d@example.test", i)
			users[i] = models.User{TenantID: other.ID, ExternalID: address, Email: address, Status: "active"}
			admins[i] = models.AdminUser{TenantID: &other.ID, Username: address, Email: address, PasswordHash: "synthetic"}
		}
		if err := f.db.Create(&users).Error; err != nil {
			t.Fatal(err)
		}
		if err := f.db.Create(&admins).Error; err != nil {
			t.Fatal(err)
		}
		ref := seedMailboxResetCode(t, f)
		hold := f.db.WithContext(ctx).Begin()
		defer hold.Rollback()
		var proof models.EmailVerificationCode
		if err := hold.Clauses(clause.Locking{Strength: "UPDATE"}).First(&proof, ref.ID).Error; err != nil {
			t.Fatal(err)
		}
		result := make(chan error, 1)
		go func() {
			result <- f.identityRepo.ResetCredentials(ctx, repositories.CredentialReset{
				Email: f.owner.Email, Code: ref, PasswordHash: "replacement",
			})
		}()
		// Reset has acquired its user and admin locks by the time it waits for proof.
		waitForMailboxRowLock(t, ctx, f.db, "email_verification_codes")
		for _, row := range []any{&users[256], &admins[256]} {
			err := f.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
				if err := tx.Clauses(clause.Locking{Strength: "UPDATE", Options: "NOWAIT"}).First(row).Error; err != nil {
					return err
				}
				return tx.Model(row).UpdateColumn("display_name", "concurrent edit").Error
			})
			if err != nil {
				t.Errorf("unrelated %T was not writable: %v", row, err)
			}
		}
		if err := hold.Commit().Error; err != nil {
			t.Fatal(err)
		}
		if err := mailboxResult(t, ctx, result); err != nil {
			t.Fatalf("reset failed: %v", err)
		}
	})
}

func TestMailboxResetCompetitionAndRollbackMySQL(t *testing.T) {
	testMailboxIsolation(t, func(t *testing.T, f *changeFixture) {
		ctx := mailboxTestContext(t)
		second := models.Tenant{Code: "other", ExternalID: "other", IsActive: true}
		if err := f.db.Create(&second).Error; err != nil {
			t.Fatal(err)
		}
		other := models.User{TenantID: second.ID, ExternalID: "acct:second", Email: strings.ToUpper(f.owner.Email), Role: "owner", Status: "inactive", Password: "original"}
		seat1 := models.User{TenantID: f.workspace.ID, ExternalID: "seat1", Status: "active"}
		seat2 := models.User{TenantID: second.ID, ExternalID: "seat2", Status: "active"}
		session := models.AdminSession{AdminUserID: f.operator.ID, Token: uuid.NewString(), IsActive: true, ExpiresAt: time.Now().Add(time.Hour)}
		key := models.AdminAPIKey{AdminUserID: f.operator.ID, KeyHash: uuid.NewString(), IsActive: true}
		for _, row := range []any{&other, &seat1, &seat2, &session, &key} {
			if err := f.db.Create(row).Error; err != nil {
				t.Fatal(err)
			}
		}
		ref := seedMailboxResetCode(t, f)
		reset := func(hash string) error {
			return f.identityRepo.ResetCredentials(ctx, repositories.CredentialReset{Email: f.owner.Email, Code: ref, PasswordHash: hash})
		}
		if err := f.db.Exec("CREATE TRIGGER fail_key_update BEFORE UPDATE ON admin_api_keys FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='synthetic failure'").Error; err != nil {
			t.Fatal(err)
		}
		if err := reset("rolled-back"); err == nil {
			t.Fatal("expected a rollback after credential writes")
		}
		assertReset := func(winner string) {
			t.Helper()
			var users []models.User
			if err := f.db.Order("id").Find(&users).Error; err != nil || len(users) != 4 {
				t.Fatalf("read users: %v", err)
			}
			for _, u := range users {
				if winner == "" {
					if u.CredentialVersion != 0 || u.EmailVerified || u.Password == "rolled-back" {
						t.Fatalf("partial reset of user %d", u.ID)
					}
					continue
				}
				if u.CredentialVersion != 1 || (u.Email != "" && (!u.EmailVerified || u.Password != winner)) {
					t.Fatalf("unexpected committed state for user %d", u.ID)
				}
			}
			var admin models.AdminUser
			var actualSession models.AdminSession
			var actualKey models.AdminAPIKey
			var proof models.EmailVerificationCode
			for _, read := range []struct {
				row any
				id  uint
			}{{&admin, f.operator.ID}, {&actualSession, session.ID}, {&actualKey, key.ID}, {&proof, ref.ID}} {
				if err := f.db.First(read.row, read.id).Error; err != nil {
					t.Fatal(err)
				}
			}
			active := winner == ""
			if actualSession.IsActive != active || actualKey.IsActive != active || (proof.ConsumedAt == nil) != active ||
				(active && admin.PasswordHash != f.operator.PasswordHash) || (!active && admin.PasswordHash != winner) {
				t.Fatal("proof and admin credentials did not move together")
			}
		}
		assertReset("")
		if err := f.db.Exec("DROP TRIGGER fail_key_update").Error; err != nil {
			t.Fatal(err)
		}
		start := make(chan struct{})
		type outcome struct {
			hash string
			err  error
		}
		results := make(chan outcome, 2)
		for _, hash := range []string{"first", "second"} {
			go func() {
				<-start
				results <- outcome{hash, reset(hash)}
			}()
		}
		close(start)
		winner := ""
		conflicts := 0
		for range 2 {
			res := mailboxResult(t, ctx, results)
			switch {
			case res.err == nil:
				winner = res.hash
			case errors.Is(res.err, repositories.ErrCodeNotConsumable):
				conflicts++
			default:
				t.Fatal(res.err)
			}
		}
		if winner == "" || conflicts != 1 {
			t.Fatalf("expected one winning reset and one spent proof, conflicts=%d", conflicts)
		}
		assertReset(winner)
	})
}

func TestMailboxProofAfterWaitMySQL(t *testing.T) {
	testMailboxIsolation(t, func(t *testing.T, f *changeFixture) {
		ctx := mailboxTestContext(t)
		ref := seedMailboxResetCode(t, f)
		for _, scenario := range []struct {
			name   string
			change map[string]any
			want   error
		}{
			{"replaced", map[string]any{"issuance": uuid.NewString(), "expires_at": time.Now().Add(-time.Minute)}, repositories.ErrCodeNotConsumable},
			{"consumed", map[string]any{"consumed_at": time.Now(), "expires_at": time.Now().Add(-time.Minute)}, repositories.ErrCodeNotConsumable},
			{"expired", nil, repositories.ErrCodeExpired},
		} {
			t.Run(scenario.name, func(t *testing.T) {
				expiry := time.Now().Add(time.Minute)
				if scenario.change == nil {
					expiry = time.Now().Add(750 * time.Millisecond)
				}
				if err := f.db.Model(&models.EmailVerificationCode{}).Where("id = ?", ref.ID).UpdateColumns(map[string]any{
					"issuance": ref.Issuance, "expires_at": expiry, "consumed_at": nil,
				}).Error; err != nil {
					t.Fatal(err)
				}
				hold := f.db.WithContext(ctx).Begin()
				defer hold.Rollback()
				var locked models.EmailVerificationCode
				if err := hold.Clauses(clause.Locking{Strength: "UPDATE"}).First(&locked, ref.ID).Error; err != nil {
					t.Fatal(err)
				}
				if scenario.change != nil {
					if err := hold.Model(&locked).UpdateColumns(scenario.change).Error; err != nil {
						t.Fatal(err)
					}
				}
				result := make(chan error, 1)
				go func() {
					result <- f.identityRepo.ResetCredentials(ctx, repositories.CredentialReset{
						Email: f.owner.Email, Code: ref, PasswordHash: "unexpected",
					})
				}()
				waitForMailboxRowLock(t, ctx, f.db, "email_verification_codes")
				if scenario.change == nil {
					timer := time.NewTimer(time.Until(locked.ExpiresAt))
					mailboxResult(t, ctx, timer.C)
					timer.Stop()
				}
				if err := hold.Commit().Error; err != nil {
					t.Fatal(err)
				}
				if err := mailboxResult(t, ctx, result); !errors.Is(err, scenario.want) {
					t.Fatalf("proof after lock wait: %v, want %v", err, scenario.want)
				}
				var user models.User
				if err := f.db.First(&user, f.owner.ID).Error; err != nil || user.CredentialVersion != 0 || user.Password != f.owner.Password {
					t.Fatalf("failed reset changed user: %v", err)
				}
			})
		}
	})
}

func TestGoogleMailboxLinkIsolationMySQL(t *testing.T) {
	testMailboxIsolation(t, func(t *testing.T, f *changeFixture) {
		ctx := mailboxTestContext(t)
		if err := f.db.Model(f.owner).UpdateColumn("google_sub", nil).Error; err != nil {
			t.Fatal(err)
		}
		link := repositories.GoogleLink{
			UserID: f.owner.ID, TenantID: f.workspace.ID, Email: f.owner.Email,
			Subject: "synthetic-subject", AdminPasswordHash: "replacement",
		}
		other := models.Tenant{Code: "other", ExternalID: "other", IsActive: true}
		if err := f.db.Create(&other).Error; err != nil {
			t.Fatal(err)
		}
		// An identity outside the mailbox workflow can still appear while the
		// linker waits. Re-read the exact candidates at each attempt.
		hold := f.db.WithContext(ctx).Begin()
		defer hold.Rollback()
		var selected models.User
		if err := hold.Clauses(clause.Locking{Strength: "UPDATE"}).First(&selected, f.owner.ID).Error; err != nil {
			t.Fatal(err)
		}
		result := make(chan error, 1)
		go func() {
			_, err := f.identityRepo.LinkGoogle(ctx, link)
			result <- err
		}()
		waitForMailboxRowLock(t, ctx, f.db, "users")
		duplicate := models.User{TenantID: other.ID, ExternalID: "acct:duplicate", Email: strings.ToUpper(link.Email), Status: "active"}
		if err := hold.Create(&duplicate).Error; err != nil {
			t.Fatal(err)
		}
		if err := hold.Commit().Error; err != nil {
			t.Fatal(err)
		}
		if err := mailboxResult(t, ctx, result); !errors.Is(err, repositories.ErrLinkAmbiguous) {
			t.Fatalf("linking ambiguous address: %v", err)
		}
		if err := f.db.Model(&duplicate).UpdateColumn("email", "óld@example.test").Error; err != nil {
			t.Fatal(err)
		}
		if err := f.db.Exec("CREATE TRIGGER fail_admin_update BEFORE UPDATE ON admin_users FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='synthetic failure'").Error; err != nil {
			t.Fatal(err)
		}
		if _, err := f.identityRepo.LinkGoogle(ctx, link); err == nil {
			t.Fatal("expected link to roll back")
		}
		var current models.User
		if err := f.db.First(&current, f.owner.ID).Error; err != nil || current.GoogleSub != nil ||
			current.Password != f.owner.Password || current.EmailVerified || current.CredentialVersion != 0 {
			t.Fatalf("partial link: %v", err)
		}
		if err := f.db.Exec("DROP TRIGGER fail_admin_update").Error; err != nil {
			t.Fatal(err)
		}
		for i := range 2 {
			got, err := f.identityRepo.LinkGoogle(ctx, link)
			if err != nil || got.GoogleSub == nil || *got.GoogleSub != link.Subject ||
				!got.EmailVerified || got.Password != "" || got.CredentialVersion != 1 {
				t.Fatalf("exact link attempt %d: %v", i+1, err)
			}
		}
	})
}

func TestMailboxCaseSensitiveColumnsMySQL(t *testing.T) {
	testMailboxIsolation(t, func(t *testing.T, f *changeFixture) {
		ctx := mailboxTestContext(t)
		for _, statement := range []string{
			"ALTER TABLE users MODIFY email VARCHAR(191) COLLATE utf8mb4_bin",
			"ALTER TABLE admin_users MODIFY email VARCHAR(191) COLLATE utf8mb4_bin NOT NULL",
		} {
			if err := f.db.Exec(statement).Error; err != nil {
				t.Fatal(err)
			}
		}
		other := models.Tenant{Code: "other", ExternalID: "other", IsActive: true}
		if err := f.db.Create(&other).Error; err != nil {
			t.Fatal(err)
		}
		upper := strings.ToUpper(f.owner.Email)
		duplicate := models.User{TenantID: other.ID, ExternalID: "acct:duplicate", Email: upper, Status: "active"}
		if err := f.db.Create(&duplicate).Error; err != nil {
			t.Fatal(err)
		}
		if err := f.db.Model(f.owner).UpdateColumn("google_sub", nil).Error; err != nil {
			t.Fatal(err)
		}
		if err := f.db.Model(f.operator).UpdateColumn("email", upper).Error; err != nil {
			t.Fatal(err)
		}
		_, err := f.identityRepo.LinkGoogle(ctx, repositories.GoogleLink{
			UserID: f.owner.ID, TenantID: f.workspace.ID, Email: f.owner.Email, Subject: "synthetic-subject",
		})
		if !errors.Is(err, repositories.ErrLinkAmbiguous) {
			t.Fatalf("linking a mailbox with a case variant: %v", err)
		}
		ref := seedMailboxResetCode(t, f)
		if err := f.identityRepo.ResetCredentials(ctx, repositories.CredentialReset{
			Email: f.owner.Email, Code: ref, PasswordHash: "replacement",
		}); err != nil {
			t.Fatal(err)
		}
		var user models.User
		if err := f.db.First(&user, duplicate.ID).Error; err != nil || user.Password != "replacement" {
			t.Fatalf("case-variant user was not reset: %v", err)
		}
		var admin models.AdminUser
		if err := f.db.First(&admin, f.operator.ID).Error; err != nil || admin.PasswordHash != "replacement" {
			t.Fatalf("case-variant admin was not reset: %v", err)
		}
	})
}

func TestMailboxClaimAgainstSignupMySQL(t *testing.T) {
	testMailboxIsolation(t, func(t *testing.T, f *changeFixture) {
		ctx := mailboxTestContext(t)
		legacy := models.Tenant{Code: "legacy", ExternalID: "legacy", IsActive: true}
		if err := f.db.Create(&legacy).Error; err != nil {
			t.Fatal(err)
		}
		signup := models.Tenant{Code: "signup", ExternalID: "signup", IsActive: true}
		seat := models.User{TenantID: legacy.ID, ExternalID: "seat", Status: "active"}
		if err := f.db.Create(&seat).Error; err != nil {
			t.Fatal(err)
		}
		const email = "claimed@example.test"
		p := AttachPrincipal{TenantID: legacy.ID, UserID: seat.ID}
		if err := f.SendAttachEmailCode(ctx, p, email, "en"); err != nil {
			t.Fatal(err)
		}
		code := f.mail.lastCode(t)
		owner := models.User{ExternalID: "acct:signup", Email: email, Status: "active", Role: "owner"}
		admin := models.AdminUser{Username: email, Email: email, Role: "admin", PasswordHash: "synthetic"}
		start := make(chan struct{})
		claimResult := make(chan error, 1)
		signupResult := make(chan error, 1)
		go func() {
			<-start
			_, err := f.AttachAccountEmail(ctx, p, strings.ToUpper(email), code)
			claimResult <- err
		}()
		go func() {
			<-start
			signupResult <- f.identityRepo.CreateWorkspace(ctx, repositories.NewWorkspace{Tenant: &signup, Owner: &owner, Admin: &admin})
		}()
		close(start)
		claimErr := mailboxResult(t, ctx, claimResult)
		signupErr := mailboxResult(t, ctx, signupResult)
		claimWon := claimErr == nil && errors.Is(signupErr, repositories.ErrEmailInUse)
		signupWon := signupErr == nil && errors.Is(claimErr, ErrAttachEmailInUse)
		if !claimWon && !signupWon {
			t.Fatalf("claim=%v signup=%v", claimErr, signupErr)
		}
		users, err := f.identityRepo.FindUsersByEmail(ctx, email)
		if err != nil || len(users) != 1 {
			t.Fatalf("expected a single owner for the mailbox: %v", err)
		}
		admins, err := f.identityRepo.FindAdminUsersByEmail(ctx, email)
		if err != nil {
			t.Fatal(err)
		}
		proof, err := f.identityRepo.FindCode(ctx, attachCodeKey(legacy.ID, email), models.EmailCodePurposeVerifyEmail)
		if err != nil {
			t.Fatal(err)
		}
		if err := f.db.First(&legacy, legacy.ID).Error; err != nil {
			t.Fatal(err)
		}
		var workspaces int64
		if err := f.db.Model(&models.Tenant{}).Where("code = ?", signup.Code).Count(&workspaces).Error; err != nil || (workspaces == 1) != signupWon {
			t.Fatalf("signup workspaces = %d, signup won = %v: %v", workspaces, signupWon, err)
		}
		if claimWon && (users[0].TenantID != legacy.ID || !users[0].EmailVerified ||
			len(admins) != 0 || proof != nil || legacy.BillingEmail != email) {
			t.Fatal("partial attachment or signup")
		}
		if signupWon && (users[0].TenantID != signup.ID || len(admins) != 1 ||
			proof == nil || proof.ConsumedAt != nil || legacy.BillingEmail != "") {
			t.Fatal("losing attachment changed workspace or proof")
		}
	})
}

func TestGoogleMailboxLinkBlocksPhantomMySQL(t *testing.T) {
	testMailboxIsolation(t, func(t *testing.T, f *changeFixture) {
		ctx := mailboxTestContext(t)
		if err := f.db.Model(f.owner).UpdateColumn("google_sub", nil).Error; err != nil {
			t.Fatal(err)
		}
		other := models.Tenant{Code: "other", ExternalID: "other", IsActive: true}
		if err := f.db.Create(&other).Error; err != nil {
			t.Fatal(err)
		}
		hold := f.db.WithContext(ctx).Begin()
		defer hold.Rollback()
		var tenant models.Tenant
		if err := hold.Clauses(clause.Locking{Strength: "UPDATE"}).First(&tenant, f.workspace.ID).Error; err != nil {
			t.Fatal(err)
		}
		linkResult := make(chan error, 1)
		go func() {
			_, err := f.identityRepo.LinkGoogle(ctx, repositories.GoogleLink{
				UserID: f.owner.ID, TenantID: f.workspace.ID, Email: f.owner.Email,
				Subject: "synthetic-subject", AdminPasswordHash: "replacement",
			})
			linkResult <- err
		}()
		waitForMailboxRowLock(t, ctx, f.db, "tenants")
		createResult := make(chan error, 1)
		go func() {
			row := models.User{TenantID: other.ID, ExternalID: "acct:new", Email: f.owner.Email, Status: "active"}
			createResult <- f.db.WithContext(ctx).Create(&row).Error
		}()
		waitForMailboxRowLock(t, ctx, f.db, "users")
		if err := hold.Commit().Error; err != nil {
			t.Fatal(err)
		}
		if err := mailboxResult(t, ctx, linkResult); err != nil {
			t.Fatalf("link failed while holding the candidate range: %v", err)
		}
		if err := mailboxResult(t, ctx, createResult); err != nil {
			t.Fatalf("competing legacy insert failed after the link committed: %v", err)
		}
	})
}
