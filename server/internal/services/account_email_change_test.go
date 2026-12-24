package services

import (
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"
	"gorm.io/driver/mysql"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"

	"github.com/wa-plus/wa-plus-extension/server/internal/models"
	"github.com/wa-plus/wa-plus-extension/server/internal/repositories"
)

func TestMalformedAccountEmailCannotReceiveCode(t *testing.T) {
	f := newAuthFixture(t, false)
	res := registerUnverified(t, f, "before@example.test")
	f.users.users[res.User.ID].Email = "not an email"
	if _, err := f.svc.SendAccountVerificationCode(context.Background(), res.Tenant.ID, "en"); !errors.Is(err, ErrAccountMailboxInvalid) {
		t.Fatalf("invalid email: %v", err)
	}
	if status, code, _, _, ok := AuthErrorPayload(ErrAccountMailboxInvalid); !ok || status != 409 || code != "ACCOUNT_RECOVERY_REQUIRED" {
		t.Fatal("missing recovery response")
	}
	if len(f.mailer.sent) != 0 {
		t.Fatal("delivered to invalid address")
	}
}

type changeFixture struct {
	*AuthService
	db        *gorm.DB
	mail      *captureMailer
	operator  *models.AdminUser
	owner     *models.User
	workspace *models.Tenant
}

// Opt in with a private, disposable server socket. The test uses only its
// own randomly named schema and does not load application credentials.
func newChangeFixture(t *testing.T) *changeFixture {
	t.Helper()
	return newChangeFixtureWithIsolation(t, "")
}

func newChangeFixtureWithIsolation(t *testing.T, isolation string) *changeFixture {
	t.Helper()
	socket := os.Getenv("WAPRO_TEST_MYSQL_SOCKET")
	if socket == "" {
		t.Skip("requires disposable WAPRO_TEST_MYSQL_SOCKET")
	}
	if info, err := os.Stat(socket); err != nil || info.Mode()&os.ModeSocket == 0 {
		t.Fatal("expected a socket")
	}
	open := func(name string) *gorm.DB {
		dsn := "root@unix(" + socket + ")/" + name + "?parseTime=true"
		if isolation != "" {
			dsn += "&transaction_isolation=%27" + isolation + "%27"
		}
		d, err := gorm.Open(mysql.Open(dsn), &gorm.Config{Logger: logger.Discard, IgnoreRelationshipsWhenMigrating: true})
		if err != nil {
			t.Fatal(err)
		}
		c, err := d.DB()
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { c.Close() })
		return d
	}
	a := open("")
	var isolated bool
	if err := a.Raw("SELECT @@skip_networking").Scan(&isolated).Error; err != nil || !isolated {
		t.Fatalf("expected a socket-only MySQL fixture: %v", err)
	}
	name := "mailbox_test_" + uuid.NewString()
	if err := a.Exec("CREATE DATABASE `" + name + "`").Error; err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := a.Exec("DROP DATABASE `" + name + "`").Error; err != nil {
			t.Error(err)
		}
	})
	d := open(name)
	err := d.AutoMigrate(&models.User{}, &models.Tenant{}, &models.AdminRole{}, &models.AdminSession{}, &models.AdminAPIKey{}, &models.AdminUser{}, &models.EmailVerificationCode{}, &models.AccountEmailBudget{}, &models.AccountEmailRecovery{}, &models.AccountEmailChange{})
	if err != nil {
		t.Fatal(err)
	}
	w := &models.Tenant{Code: "demo", ExternalID: "demo", IsActive: true}
	old := "old@example.test"
	subject := "old-subject"
	u := &models.User{Role: "owner", Email: old, ExternalID: "acct:test", EmailVerified: false, Status: "active", Password: "disabled", GoogleSub: &subject}
	admin := &models.AdminUser{Role: "admin", IsActive: true, Username: old, Email: old, PasswordHash: "disabled"}
	if err := d.Create(w).Error; err != nil {
		t.Fatal(err)
	}
	u.TenantID = w.ID
	admin.TenantID = &w.ID
	for _, v := range []any{u, admin} {
		if err := d.Create(v).Error; err != nil {
			t.Fatal(err)
		}
	}
	if err := d.Model(w).Update("admin_user_id", admin.ID).Error; err != nil {
		t.Fatal(err)
	}
	repo := repositories.NewAuthIdentityRepository(d)
	auth := NewAuthService(repositories.NewUserRepository(d), repositories.NewTenantRepository(d), &authTestRoleRepo{}, uuid.NewString(), 0, 0, 0)
	auth.SetIdentityRepository(repo)
	mail := &captureMailer{}
	codes := NewEmailCodeService(repo, mail, uuid.NewString())
	codes.SetRecoveryPortalOrigin("https://portal.example.test/")
	codes.dispatch = func(f func()) { f() }
	auth.SetEmailCodeService(codes, true)
	return &changeFixture{auth, d, mail, admin, u, w}
}

func (f *changeFixture) change() MailboxChange {
	return MailboxChange{AdminID: f.operator.ID, TenantID: f.workspace.ID, NewEmail: "new@example.test", Locale: "en"}
}

func TestMailboxChangeMySQL(t *testing.T) {
	f := newChangeFixture(t)
	ctx := context.Background()
	req := f.change()
	key := models.AdminAPIKey{AdminUserID: f.operator.ID, IsActive: true, KeyHash: uuid.NewString()}
	session := models.AdminSession{AdminUserID: f.operator.ID, IsActive: true, Token: uuid.NewString(), ExpiresAt: time.Now().Add(time.Hour)}
	for _, v := range []any{&key, &session} {
		if err := f.db.Create(v).Error; err != nil {
			t.Fatal(err)
		}
	}
	if err := f.SendMailboxChangeCode(ctx, req); err != nil {
		t.Fatal(err)
	}
	if len(f.mail.sent) != 1 || f.mail.sent[0].To != f.owner.Email || !strings.Contains(f.mail.sent[0].Text, req.NewEmail) {
		t.Fatal("old proof sent to wrong address or lacked intended destination")
	}
	req.Code = f.mail.lastCode(t)
	if err := f.ConfirmMailboxChange(ctx, req); !errors.Is(err, ErrInvalidCode) {
		t.Fatalf("old proof accepted at new step: %v", err)
	}
	other := req
	other.NewEmail = "other@example.test"
	if err := f.SendMailboxChangeCode(ctx, other); !errors.Is(err, ErrInvalidCode) {
		t.Fatalf("target substitution: %v", err)
	}
	if err := f.SendMailboxChangeCode(ctx, req); err != nil {
		t.Fatal(err)
	}
	if len(f.mail.sent) != 2 || f.mail.sent[1].To != req.NewEmail {
		t.Fatal("second code sent to wrong recipient")
	}
	if err := f.SendMailboxChangeCode(ctx, req); err == nil {
		t.Fatal("old proof reused")
	}
	req.Code = f.mail.lastCode(t)
	var wg sync.WaitGroup
	results := make(chan error, 2)
	for i := 0; i < 2; i++ {
		wg.Add(1)
		go func() { defer wg.Done(); results <- f.ConfirmMailboxChange(ctx, req) }()
	}
	wg.Wait()
	close(results)
	success := 0
	for e := range results {
		if e == nil {
			success++
		}
	}
	if success != 1 {
		t.Fatalf("got %d successful confirmations", success)
	}
	var u models.User
	var a models.AdminUser
	if err := f.db.First(&u, f.owner.ID).Error; err != nil {
		t.Fatal(err)
	}
	if err := f.db.First(&a, f.operator.ID).Error; err != nil {
		t.Fatal(err)
	}
	if u.Email != req.NewEmail || !u.EmailVerified || u.Password == f.owner.Password || u.CredentialVersion != 1 || u.GoogleSub != nil || a.Email != u.Email || a.Username != a.Email || a.PasswordHash == f.operator.PasswordHash {
		t.Fatal("identity rotation incomplete")
	}
	var total int64
	for _, v := range []any{&models.AdminSession{}, &models.AdminAPIKey{}} {
		if err := f.db.Model(v).Where("is_active = ?", true).Count(&total).Error; err != nil || total != 0 {
			t.Fatal("live old credential", err)
		}
	}
	if err := f.db.Model(&models.AccountEmailChange{}).Count(&total).Error; err != nil || total != 1 {
		t.Fatal("audit mismatch", err)
	}
	// A completed transfer must allow the recipient to regain access
	// through the existing password reset and portal sign-in paths.
	reset := SendEmailCodeRequest{Email: req.NewEmail, Purpose: models.EmailCodePurposeResetPassword, Locale: "en"}
	if err := f.SendEmailCode(ctx, reset); err != nil {
		t.Fatal(err)
	}
	if len(f.mail.sent) != 3 || f.mail.sent[2].To != req.NewEmail {
		t.Fatal("missing password reset at the new address")
	}
	password := uuid.NewString()
	if err := f.ResetPassword(ctx, ResetPasswordRequest{Email: reset.Email, Code: f.mail.lastCode(t), NewPassword: password}); err != nil {
		t.Fatal(err)
	}
	portal := NewAdminAuthService(repositories.NewAdminUserRepository(f.db), repositories.NewAdminRoleRepository(f.db),
		repositories.NewAdminSessionRepository(f.db), repositories.NewTenantRepository(f.db), repositories.NewAdminAPIKeyRepository(f.db))
	login := LoginRequest{Username: f.owner.Email, Password: password}
	if _, err := portal.Login(ctx, login, "", "test"); !errors.Is(err, ErrInvalidCredentials) {
		t.Fatalf("old address should not sign in: %v", err)
	}
	login.Username = reset.Email
	result, err := portal.Login(ctx, login, "", "test")
	if err != nil || result == nil || result.Token == "" || result.User.ID != f.operator.ID {
		t.Fatal("new address could not sign in to the original account", err)
	}
}

func recipientToken(t *testing.T, f *changeFixture) string {
	t.Helper()
	_, rest, ok := strings.Cut(f.mail.sent[len(f.mail.sent)-1].Text, "https://portal.example.test/recover-account#")
	if !ok || len(rest) < 64 {
		t.Fatal("missing recipient link")
	}
	return rest[:64]
}

func TestManualMailboxRecoveryMySQL(t *testing.T) {
	f := newChangeFixture(t)
	ctx := context.Background()
	req := f.change()
	req.Recovery = true
	req.CaseReference = "CASE-72"
	if err := f.SendMailboxChangeCode(ctx, req); !errors.Is(err, repositories.ErrAttachNotAllowed) {
		t.Fatalf("ordinary admin attempted recovery: %v", err)
	}
	super := models.AdminUser{Role: "super_admin", Username: "operator", Email: "operator@example.test", IsSuperAdmin: true, IsActive: true}
	if err := f.db.Create(&super).Error; err != nil {
		t.Fatal(err)
	}
	req.AdminID = super.ID
	req.CaseReference = ""
	if err := f.SendMailboxChangeCode(ctx, req); err == nil {
		t.Fatal("missing case accepted")
	}
	req.CaseReference = "CASE-72"
	f.emailCodes.SetRecoveryPortalOrigin("")
	if err := f.SendMailboxChangeCode(ctx, req); !errors.Is(err, ErrEmailCodeUnavailable) {
		t.Fatal("missing recovery origin", err)
	}
	f.emailCodes.SetRecoveryPortalOrigin("https://portal.example.test")
	f.emailCodes.mailer = NewLogMailer(true)
	if err := f.SendMailboxChangeCode(ctx, req); !errors.Is(err, ErrEmailCodeUnavailable) {
		t.Fatal("log-only recovery accepted", err)
	}
	f.emailCodes.mailer = f.mail
	if err := f.SendMailboxChangeCode(ctx, req); err != nil {
		t.Fatal(err)
	}
	if len(f.mail.sent) != 1 || f.mail.sent[0].To != req.NewEmail {
		t.Fatal("recovery must verify the new address")
	}
	req.Code = f.mail.lastCode(t)
	if err := f.ConfirmMailboxChange(ctx, req); err == nil {
		t.Fatal("operator completed recovery")
	}
	if err := f.SendMailboxChangeCode(ctx, f.change()); !errors.Is(err, repositories.ErrRecoveryPending) {
		t.Fatal("ordinary send must preserve pending recovery", err)
	}
	if len(f.mail.sent) != 1 {
		t.Fatal("superseded recovery sent email")
	}
	if err := f.CompleteRecovery(ctx, strings.Repeat("0", 64), req.NewEmail, req.Code); err == nil {
		t.Fatal("unknown link accepted")
	}
	if err := f.CompleteRecovery(ctx, recipientToken(t, f), "other@example.test", req.Code); err == nil {
		t.Fatal("target substitution")
	}
	if err := f.db.Exec("CREATE TRIGGER fail_audit BEFORE INSERT ON account_email_changes FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='synthetic failure'").Error; err != nil {
		t.Fatal(err)
	}
	if err := f.CompleteRecovery(ctx, recipientToken(t, f), req.NewEmail, req.Code); err == nil {
		t.Fatal("failed audit committed")
	}
	var u models.User
	if err := f.db.First(&u, f.owner.ID).Error; err != nil || u.Email != f.owner.Email || u.CredentialVersion != 0 {
		t.Fatal("failed commit changed identity", err)
	}
	if err := f.db.Exec("DROP TRIGGER fail_audit").Error; err != nil {
		t.Fatal(err)
	}
	if err := f.CompleteRecovery(ctx, recipientToken(t, f), req.NewEmail, req.Code); err != nil {
		t.Fatal("proof lost during rollback", err)
	}
	if err := f.CompleteRecovery(ctx, recipientToken(t, f), req.NewEmail, req.Code); err == nil {
		t.Fatal("replayed recovery")
	}
	var row models.AccountEmailChange
	if err := f.db.First(&row).Error; err != nil || !row.Recovery || row.CaseReference != req.CaseReference || row.AdminID != super.ID {
		t.Fatal("missing recovery record", err)
	}
}

func TestMailboxBudgetAcrossWorkspacesMySQL(t *testing.T) {
	f := newChangeFixture(t)
	ctx := context.Background()
	tenant := &models.Tenant{ExternalID: "other", Code: "other", IsActive: true}
	if err := f.db.Create(tenant).Error; err != nil {
		t.Fatal(err)
	}
	seat := models.User{ExternalID: "only@c.us", TenantID: tenant.ID, Status: "active", Role: "user"}
	if err := f.db.Create(&seat).Error; err != nil {
		t.Fatal(err)
	}
	binder := AttachPrincipal{TenantID: tenant.ID, UserID: seat.ID}
	// Issue to a free address before that same mailbox becomes an existing
	// account. The 60-second recipient window must survive this change.
	if err := f.SendAttachEmailCode(ctx, binder, " TARGET@example.test ", "en"); err != nil {
		t.Fatal(err)
	}
	if err := f.db.Model(f.owner).UpdateColumn("email", "target@example.test").Error; err != nil {
		t.Fatal(err)
	}
	_, err := f.SendAccountVerificationCode(ctx, f.workspace.ID, "en")
	var cooldown *ResendCooldownError
	if !errors.As(err, &cooldown) || cooldown.RetryAfter <= 0 || len(f.mail.sent) != 1 {
		t.Fatalf("recipient cooldown: %v", err)
	}
	if status, code, _, retry, ok := AuthErrorPayload(err); status != 429 || code != "RESEND_COOLDOWN" || retry < 1 || !ok {
		t.Fatal("cooldown contract")
	}
	if err := f.db.Model(f.owner).UpdateColumn("email", "concurrent@example.test").Error; err != nil {
		t.Fatal(err)
	}
	// Different workspaces, same normalized recipient. Locking only the
	// tenant or challenge row cannot serialize this race.
	second := models.User{TenantID: tenant.ID, ExternalID: "acct:other", Role: "owner", Email: "Concurrent@example.test", Status: "active"}
	if err := f.db.Create(&second).Error; err != nil {
		t.Fatal(err)
	}
	start := make(chan struct{})
	results := make(chan error, 8)
	for i := 0; i < 8; i++ {
		id := tenant.ID
		if i%2 == 0 {
			id = f.workspace.ID
		}
		go func(tid uint) { <-start; _, e := f.SendAccountVerificationCode(ctx, tid, "en"); results <- e }(id)
	}
	close(start)
	wins := 0
	for i := 0; i < 8; i++ {
		err = <-results
		if err == nil {
			wins++
		} else if !errors.As(err, &cooldown) {
			t.Fatal(err)
		}
	}
	if wins != 1 || len(f.mail.sent) != 2 {
		t.Fatalf("expected one successful reservation, got %d", wins)
	}
}

func TestMailboxOwnerRaceMySQL(t *testing.T) {
	f := newChangeFixture(t)
	ctx := context.Background()
	id := f.workspace.ID
	if _, err := f.SendAccountVerificationCode(ctx, id, "en"); err != nil {
		t.Fatal(err)
	}
	oldCode := f.mail.lastCode(t)
	before := *f.owner
	err := f.db.Transaction(func(tx *gorm.DB) error {
		if err := tx.Model(&models.User{}).Where("id=?", before.ID).UpdateColumn("email", "changed@example.test").Error; err != nil {
			return err
		}
		return repositories.RevokeAccountCodes(tx, id)
	})
	if err != nil {
		t.Fatal(err)
	}
	// A sender holding an old owner snapshot cannot recreate the challenge.
	err = f.emailCodes.issueAccount(ctx, accountCodeKey(id, before.ID, before.Email), before.Email, "en", repositories.AccountCodeScope{TenantID: id, OwnerID: before.ID, OwnerEmail: before.Email}, nil)
	if !errors.Is(err, repositories.ErrLinkIdentityChanged) || len(f.mail.sent) != 1 {
		t.Fatalf("stale issue: %v", err)
	}
	if err := f.db.Model(&models.User{}).Where("id=?", before.ID).UpdateColumn("email", before.Email).Error; err != nil {
		t.Fatal(err)
	}
	if _, err := f.VerifyAccountEmail(ctx, id, oldCode); !errors.Is(err, ErrInvalidCode) {
		t.Fatalf("revoked code accepted after restoration: %v", err)
	}
}

func TestMailboxCollisionAndReassignmentMySQL(t *testing.T) {
	f := newChangeFixture(t)
	ctx := context.Background()
	req := f.change()
	if err := f.SendMailboxChangeCode(ctx, req); err != nil {
		t.Fatal(err)
	}
	req.Code = f.mail.lastCode(t)
	if err := f.SendMailboxChangeCode(ctx, req); err != nil {
		t.Fatal(err)
	}
	req.Code = f.mail.lastCode(t)
	taken := models.User{TenantID: f.workspace.ID, ExternalID: "other", Email: req.NewEmail, Role: "member", Status: "inactive"}
	if err := f.db.Create(&taken).Error; err != nil {
		t.Fatal(err)
	}
	if err := f.ConfirmMailboxChange(ctx, req); !errors.Is(err, repositories.ErrEmailInUse) {
		t.Fatalf("collision not rejected: %v", err)
	}
	if err := f.db.Delete(&taken).Error; err != nil {
		t.Fatal(err)
	}
	if err := f.db.Model(f.operator).UpdateColumn("role", "viewer").Error; err != nil {
		t.Fatal(err)
	}
	if err := f.ConfirmMailboxChange(ctx, req); !errors.Is(err, repositories.ErrAttachNotAllowed) {
		t.Fatalf("revoked admin: %v", err)
	}
}

func TestStaleAdminWritesAfterMailboxTransferMySQL(t *testing.T) {
	f := newChangeFixture(t)
	ctx := context.Background()
	before := *f.operator
	admins := repositories.NewAdminUserRepository(f.db)
	sessions := repositories.NewAdminSessionRepository(f.db)
	login := models.AdminSession{AdminUserID: before.ID, IsActive: true, Token: uuid.NewString(), ExpiresAt: time.Now().Add(time.Hour)}
	if err := sessions.CreateForLogin(ctx, &login, &before); err != nil {
		t.Fatal(err)
	}
	edit := before
	edit.Email = "override@example.test"
	if err := admins.ApplyAdminEdit(ctx, before, &edit); !errors.Is(err, repositories.ErrLinkIdentityChanged) {
		t.Fatalf("linked admin changed outside transfer: %v", err)
	}
	req := f.change()
	if err := f.SendMailboxChangeCode(ctx, req); err != nil {
		t.Fatal(err)
	}
	req.Code = f.mail.lastCode(t)
	if err := f.SendMailboxChangeCode(ctx, req); err != nil {
		t.Fatal(err)
	}
	req.Code = f.mail.lastCode(t)
	if err := f.ConfirmMailboxChange(ctx, req); err != nil {
		t.Fatal(err)
	}
	late := models.AdminSession{AdminUserID: before.ID, IsActive: true, Token: uuid.NewString(), ExpiresAt: time.Now().Add(time.Hour)}
	if err := sessions.CreateForLogin(ctx, &late, &before); !errors.Is(err, repositories.ErrLinkIdentityChanged) {
		t.Fatalf("stale login: %v", err)
	}
	if err := admins.ReplacePassword(ctx, before.ID, before.PasswordHash, "invalid"); !errors.Is(err, repositories.ErrLinkIdentityChanged) {
		t.Fatalf("stale password: %v", err)
	}
	edit = before
	edit.DisplayName = "stale profile"
	if err := admins.ApplyAdminEdit(ctx, before, &edit); !errors.Is(err, repositories.ErrLinkIdentityChanged) {
		t.Fatalf("stale profile: %v", err)
	}
	current, err := admins.FindByID(ctx, before.ID)
	if err != nil || current.Email != req.NewEmail {
		t.Fatal("current identity changed", err)
	}
	profile := *current
	profile.DisplayName = "fresh profile"
	if err := admins.ApplyAdminEdit(ctx, *current, &profile); err != nil {
		t.Fatal("normal profile update", err)
	}
}

func TestMailboxRecoveryForMalformedAddressMySQL(t *testing.T) {
	f := newChangeFixture(t)
	ctx := context.Background()
	if err := f.db.Model(f.owner).UpdateColumn("email", "malformed").Error; err != nil {
		t.Fatal(err)
	}
	if err := f.db.Model(f.operator).UpdateColumns(map[string]any{"username": "malformed", "email": "malformed"}).Error; err != nil {
		t.Fatal(err)
	}
	req := f.change()
	if err := f.SendMailboxChangeCode(ctx, req); !errors.Is(err, repositories.ErrLinkAmbiguous) {
		t.Fatalf("expected manual recovery, got %v", err)
	}
	if len(f.mail.sent) != 0 {
		t.Fatal("invalid recipient")
	}
	super := models.AdminUser{Role: "super_admin", Username: "operator", Email: "operator@example.test", IsSuperAdmin: true, IsActive: true}
	if err := f.db.Create(&super).Error; err != nil {
		t.Fatal(err)
	}
	req.AdminID = super.ID
	req.CaseReference = "RECOVER-42"
	req.Recovery = true
	if err := f.SendMailboxChangeCode(ctx, req); err != nil {
		t.Fatal(err)
	}
	req.Code = f.mail.lastCode(t)
	if err := f.CompleteRecovery(ctx, recipientToken(t, f), req.NewEmail, req.Code); err != nil {
		t.Fatal(err)
	}
	var restored models.User
	if err := f.db.First(&restored, f.owner.ID).Error; err != nil || restored.Email != req.NewEmail || !restored.EmailVerified {
		t.Fatal("recovery failed", err)
	}
}

func TestMailboxBudgetRollbackAndRetryMySQL(t *testing.T) {
	f := newChangeFixture(t)
	ctx := context.Background()
	req := f.change()
	if err := f.SendMailboxChangeCode(ctx, req); err != nil {
		t.Fatal(err)
	}
	req.Code = f.mail.lastCode(t)
	// Simulate accepted sends to the destination in other workspaces.
	now := time.Now().UTC()
	stamps := []int64{}
	for i := 0; i < 10; i++ {
		stamps = append(stamps, now.Add(-time.Duration(20-i)*time.Hour).UnixMilli())
	}
	history, err := json.Marshal(stamps)
	if err != nil {
		t.Fatal(err)
	}
	window := models.AccountEmailBudget{MailboxKey: fmt.Sprintf("%x", sha256.Sum256([]byte(req.NewEmail))), SentAt: string(history)}
	if err := f.db.Create(&window).Error; err != nil {
		t.Fatal(err)
	}
	err = f.SendMailboxChangeCode(ctx, req)
	status, code, _, retry, ok := AuthErrorPayload(err)
	if !ok || status != 429 || code != "RESEND_COOLDOWN" || retry < 14390 || retry > 14400 || len(f.mail.sent) != 1 {
		t.Fatalf("daily window failed, status=%d retry=%d", status, retry)
	}
	if err := f.db.Model(&window).Update("sent_at", "[]").Error; err != nil {
		t.Fatal(err)
	}
	if err := f.SendMailboxChangeCode(ctx, req); err != nil {
		t.Fatal("budget refusal consumed old proof", err)
	}
	if len(f.mail.sent) != 2 {
		t.Fatal("expected exactly one additional message")
	}
}

// Force a sender to wait behind an owner mutation that has taken the user
// lock but has not committed. It must re-check ownership after the wait.
func TestMailboxIssuanceWaitsForOwnerChangeMySQL(t *testing.T) {
	f := newChangeFixture(t)
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	id := f.workspace.ID
	stale := *f.owner
	waiting := make(chan struct{})
	var once sync.Once
	if err := f.db.Callback().Query().Before("gorm:query").Register("test:about_to_lock_owner", func(tx *gorm.DB) {
		if _, ok := tx.Statement.Clauses["FOR"]; ok && tx.Statement.Table == "users" {
			once.Do(func() { close(waiting) })
		}
	}); err != nil {
		t.Fatal(err)
	}
	result := make(chan error, 1)
	err := f.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if err := tx.Model(&models.User{}).Where("id=?", stale.ID).UpdateColumn("role", "member").Error; err != nil {
			return err
		}
		go func() {
			result <- f.emailCodes.issueAccount(ctx, accountCodeKey(id, stale.ID, stale.Email), stale.Email, "en",
				repositories.AccountCodeScope{TenantID: id, OwnerID: stale.ID, OwnerEmail: stale.Email}, nil)
		}()
		select {
		case <-waiting:
		case <-ctx.Done():
			return ctx.Err()
		}
		return repositories.RevokeAccountCodes(tx, id)
	})
	if err != nil {
		t.Fatal(err)
	}
	select {
	case err := <-result:
		if !errors.Is(err, repositories.ErrLinkIdentityChanged) {
			t.Fatalf("stale sender: %v", err)
		}
	case <-ctx.Done():
		t.Fatal(ctx.Err())
	}
	var count int64
	if err := f.db.Model(&models.EmailVerificationCode{}).Count(&count).Error; err != nil || count != 0 || len(f.mail.sent) != 0 {
		t.Fatal("stale sender left a challenge or mail", err)
	}
}

func TestMailboxRecoveryStaleRequestsMySQL(t *testing.T) {
	ctx := context.Background()
	f := newChangeFixture(t)
	a := models.AdminUser{Role: "super_admin", IsSuperAdmin: true, IsActive: true, Email: "staff@example.test", Username: "platform"}
	if err := f.db.Create(&a).Error; err != nil {
		t.Fatal(err)
	}
	input := f.change()
	input.AdminID = a.ID
	input.Recovery = true
	input.CaseReference = "CASE-EXPIRE"
	if err := f.SendMailboxChangeCode(ctx, input); err != nil {
		t.Fatal(err)
	}
	first, code := recipientToken(t, f), f.mail.lastCode(t)
	input.NewEmail = "another@example.test"
	if err := f.SendMailboxChangeCode(ctx, input); err != nil {
		t.Fatal(err)
	}
	if err := f.CompleteRecovery(ctx, first, f.change().NewEmail, code); err == nil {
		t.Fatal("replaced link accepted")
	}
	token, proof := recipientToken(t, f), f.mail.lastCode(t)
	if err := f.db.Model(&a).Update("is_active", false).Error; err != nil {
		t.Fatal(err)
	}
	if err := f.CompleteRecovery(ctx, token, input.NewEmail, proof); err == nil {
		t.Fatal("revoked operator accepted")
	}
	if err := f.db.Model(&a).Update("is_active", true).Error; err != nil {
		t.Fatal(err)
	}
	if err := f.db.Model(&models.AccountEmailRecovery{}).Where("tenant_id = ?", input.TenantID).Update("expires_at", time.Now().UTC().Add(-time.Minute)).Error; err != nil {
		t.Fatal(err)
	}
	if err := f.CompleteRecovery(ctx, token, input.NewEmail, proof); err == nil {
		t.Fatal("expired link accepted")
	}
}

func TestMailboxRecoveryOrigin(t *testing.T) {
	codes := NewEmailCodeService(nil, nil, uuid.NewString())
	for _, raw := range []string{"", "http://unsafe.example.test", "http://localhost.example.test", "https://a.example.test@b.example.test", "https://portal.example.test/path", "https://portal.example.test?redirect=bad", "https://portal.example.test/#fragment"} {
		codes.SetRecoveryPortalOrigin(raw)
		if codes.recoveryOrigin != "" {
			t.Fatal("invalid recovery origin accepted")
		}
	}
	codes.SetRecoveryPortalOrigin("https://preview.example.test:4443/")
	if codes.recoveryOrigin != "https://preview.example.test:4443" {
		t.Fatal("invalid origin normalization")
	}
}
