package services

import (
	"context"
	"errors"
	"sort"
	"strings"
	"testing"
	"time"

	"github.com/wa-plus/wa-plus-extension/server/internal/models"
	"github.com/wa-plus/wa-plus-extension/server/internal/repositories"
)

// ---- fake repository methods for issue #64 ----

func (r *memIdentityRepo) FindAccountOwner(ctx context.Context, tenantID uint) (*models.User, error) {
	if tenantID == 0 {
		return nil, nil
	}
	var ids []int
	for id, u := range r.users.users {
		if u.TenantID == tenantID && models.IsAccountOwner(u) {
			ids = append(ids, int(id))
		}
	}
	if len(ids) == 0 {
		return nil, nil
	}
	sort.Ints(ids)
	cp := *r.users.users[uint(ids[0])]
	return &cp, nil
}

func (r *memIdentityRepo) MoveUserToTenant(ctx context.Context, userID, fromTenantID, toTenantID uint, _ *repositories.SeatMovePolicy) (bool, error) {
	u := r.users.users[userID]
	if u == nil || u.TenantID != fromTenantID {
		return false, nil
	}
	if fromTenantID != 0 && fromTenantID != toTenantID && models.IsAccountOwner(u) {
		return false, nil
	}
	u.TenantID = toTenantID
	return true, nil
}

func (r *memIdentityRepo) MarkAccountEmailVerified(ctx context.Context, ref repositories.CodeRef, tenantID, userID uint, email string) error {
	if hook := r.beforeMarkVerified; hook != nil {
		r.beforeMarkVerified = nil
		hook()
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	owner, _ := r.FindAccountOwner(ctx, tenantID)
	if owner == nil || owner.ID != userID || !strings.EqualFold(owner.Email, email) {
		return repositories.ErrLinkIdentityChanged
	}
	row := r.consumable(ref)
	if row == nil {
		return repositories.ErrCodeNotConsumable
	}
	now := r.now()
	row.ConsumedAt = &now
	r.users.users[owner.ID].EmailVerified = true
	return nil
}

// ---- tests ----

func registerUnverified(t *testing.T, f *authFixture, email string) *SelfServeAuthResult {
	t.Helper()
	res, err := f.svc.RegisterSelfServe(context.Background(), SelfServeRegisterRequest{Email: email, Password: "password123"})
	if err != nil {
		t.Fatalf("RegisterSelfServe: %v", err)
	}
	if res.User.EmailVerified {
		t.Fatal("registration without a required code must leave the email unverified")
	}
	return res
}

func TestExistingAccountVerifiesItsEmail(t *testing.T) {
	ctx := context.Background()
	f := newAuthFixture(t, false)
	f.svc.SetRequireVerifiedEmail(true)
	res := registerUnverified(t, f, "Owner@WAPro.test")
	tenantID := res.Tenant.ID

	status, err := f.svc.AccountEmailStatus(ctx, tenantID)
	if err != nil {
		t.Fatalf("AccountEmailStatus: %v", err)
	}
	if status.EmailVerified || !status.VerificationRequired || status.EmailHint != "o***@wapro.test" {
		t.Fatalf("unexpected status before verifying: %+v", status)
	}
	if ok, _ := f.svc.TenantEmailVerified(ctx, tenantID); ok {
		t.Fatal("workspace must not count as verified yet")
	}

	if _, err := f.svc.SendAccountVerificationCode(ctx, tenantID, "en"); err != nil {
		t.Fatalf("SendAccountVerificationCode: %v", err)
	}
	last := f.mailer.sent[len(f.mailer.sent)-1]
	if last.To != "owner@wapro.test" || last.Subject != "Verify your WAPro email" {
		t.Fatalf("unexpected email: to=%q subject=%q", last.To, last.Subject)
	}
	code := f.mailer.lastCode(t)

	if _, err := f.svc.VerifyAccountEmail(ctx, tenantID, "000000"); !errors.Is(err, ErrInvalidCode) && code != "000000" {
		t.Fatalf("expected ErrInvalidCode for a wrong code, got %v", err)
	}
	status, err = f.svc.VerifyAccountEmail(ctx, tenantID, code)
	if err != nil {
		t.Fatalf("VerifyAccountEmail: %v", err)
	}
	if !status.EmailVerified {
		t.Fatalf("expected a verified status, got %+v", status)
	}
	if ok, _ := f.svc.TenantEmailVerified(ctx, tenantID); !ok {
		t.Fatal("workspace should count as verified")
	}
	// Once verified, no more mail is sent and confirming again succeeds without a code.
	sent := len(f.mailer.sent)
	if _, err := f.svc.SendAccountVerificationCode(ctx, tenantID, "en"); err != nil || len(f.mailer.sent) != sent {
		t.Fatalf("verified account must not get another code: err=%v sent=%d->%d", err, sent, len(f.mailer.sent))
	}
	if _, err := f.svc.VerifyAccountEmail(ctx, tenantID, ""); err != nil {
		t.Fatalf("confirming a verified account: %v", err)
	}
}

func TestSeatsInheritTheAccountVerification(t *testing.T) {
	ctx := context.Background()
	f := newAuthFixture(t, false)
	res := registerUnverified(t, f, "team@wapro.test")
	seat := &models.User{TenantID: res.Tenant.ID, ExternalID: "6580002222@c.us", Role: "member", Status: "active"}
	if err := f.users.Create(ctx, seat); err != nil {
		t.Fatalf("create seat: %v", err)
	}
	if ok, _ := f.svc.TenantEmailVerified(ctx, seat.TenantID); ok {
		t.Fatal("seat of an unverified account must not count as verified")
	}
	if _, err := f.svc.SendAccountVerificationCode(ctx, seat.TenantID, "zh"); err != nil {
		t.Fatalf("SendAccountVerificationCode from a seat: %v", err)
	}
	last := f.mailer.sent[len(f.mailer.sent)-1]
	if last.To != "team@wapro.test" || last.Subject != "WAPro 邮箱验证码" {
		t.Fatalf("seat request must mail the account email in the requested language: to=%q subject=%q", last.To, last.Subject)
	}
	text := last.Text
	code := text[strings.Index(text, "验证码：")+len("验证码："):][:6]
	if _, err := f.svc.VerifyAccountEmail(ctx, seat.TenantID, code); err != nil {
		t.Fatalf("VerifyAccountEmail from a seat: %v", err)
	}
	if ok, _ := f.svc.TenantEmailVerified(ctx, seat.TenantID); !ok {
		t.Fatal("seat should inherit the verified account")
	}
}

func TestVerifyEmailCodeIsSeparateFromPublicPurposes(t *testing.T) {
	ctx := context.Background()
	f := newAuthFixture(t, false)
	res := registerUnverified(t, f, "split@wapro.test")

	// The public endpoint never issues verify_email codes.
	if err := f.svc.SendEmailCode(ctx, SendEmailCodeRequest{Email: "split@wapro.test", Purpose: models.EmailCodePurposeVerifyEmail}); !errors.Is(err, ErrInvalidPurpose) {
		t.Fatalf("expected ErrInvalidPurpose from the public endpoint, got %v", err)
	}
	if _, err := f.svc.SendAccountVerificationCode(ctx, res.Tenant.ID, "en"); err != nil {
		t.Fatalf("SendAccountVerificationCode: %v", err)
	}
	code := f.mailer.lastCode(t)
	// A verify_email code does not reset the password.
	err := f.svc.ResetPassword(ctx, ResetPasswordRequest{Email: "split@wapro.test", Code: code, NewPassword: "newpassword1"})
	if !errors.Is(err, ErrInvalidCode) {
		t.Fatalf("expected ErrInvalidCode when resetting with a verify_email code, got %v", err)
	}
	// A reset_password code does not verify through this flow either.
	f.advance(emailCodeCooldown)
	if err := f.svc.SendEmailCode(ctx, SendEmailCodeRequest{Email: "split@wapro.test", Purpose: models.EmailCodePurposeResetPassword}); err != nil {
		t.Fatalf("SendEmailCode reset: %v", err)
	}
	resetCode := f.mailer.lastCode(t)
	if resetCode != code {
		if _, err := f.svc.VerifyAccountEmail(ctx, res.Tenant.ID, resetCode); !errors.Is(err, ErrInvalidCode) {
			t.Fatalf("expected ErrInvalidCode when verifying with a reset code, got %v", err)
		}
	}
}

func TestVerificationFailsWhenTheEmailChangesBeforeConsuming(t *testing.T) {
	ctx := context.Background()
	f := newAuthFixture(t, false)
	res := registerUnverified(t, f, "mid@wapro.test")
	if _, err := f.svc.SendAccountVerificationCode(ctx, res.Tenant.ID, "en"); err != nil {
		t.Fatalf("SendAccountVerificationCode: %v", err)
	}
	code := f.mailer.lastCode(t)
	// The address changes after the code check and before the consuming transaction.
	f.identity.beforeMarkVerified = func() { f.users.users[res.User.ID].Email = "changed@wapro.test" }
	if _, err := f.svc.VerifyAccountEmail(ctx, res.Tenant.ID, code); !errors.Is(err, ErrInvalidCode) {
		t.Fatalf("expected ErrInvalidCode, got %v", err)
	}
	if f.users.users[res.User.ID].EmailVerified {
		t.Fatal("the new address must stay unverified")
	}
}

func TestVerificationFailsAfterTheAccountEmailChanges(t *testing.T) {
	ctx := context.Background()
	f := newAuthFixture(t, false)
	res := registerUnverified(t, f, "before@wapro.test")
	if _, err := f.svc.SendAccountVerificationCode(ctx, res.Tenant.ID, "en"); err != nil {
		t.Fatalf("SendAccountVerificationCode: %v", err)
	}
	code := f.mailer.lastCode(t)
	f.users.users[res.User.ID].Email = "after@wapro.test"
	if _, err := f.svc.VerifyAccountEmail(ctx, res.Tenant.ID, code); !errors.Is(err, ErrInvalidCode) {
		t.Fatalf("a code sent to the old address must not verify the new one, got %v", err)
	}
	if f.users.users[res.User.ID].EmailVerified {
		t.Fatal("account must stay unverified")
	}
}

func TestWorkspaceWithoutAccountEmail(t *testing.T) {
	ctx := context.Background()
	f := newAuthFixture(t, false, &models.User{TenantID: 9, ExternalID: "6580003333@c.us", Role: "owner", Status: "active"})
	if ok, err := f.svc.TenantEmailVerified(ctx, 9); ok || err != nil {
		t.Fatalf("a workspace without an account email is not verified: ok=%v err=%v", ok, err)
	}
	for name, call := range map[string]func() error{
		"status":  func() error { _, err := f.svc.AccountEmailStatus(ctx, 9); return err },
		"send":    func() error { _, err := f.svc.SendAccountVerificationCode(ctx, 9, "en"); return err },
		"confirm": func() error { _, err := f.svc.VerifyAccountEmail(ctx, 9, "123456"); return err },
		"guest":   func() error { _, err := f.svc.AccountEmailStatus(ctx, 0); return err },
	} {
		if err := call(); !errors.Is(err, ErrNoAccountEmail) {
			t.Fatalf("%s: expected ErrNoAccountEmail, got %v", name, err)
		}
	}
	if status, code, _, _, ok := AuthErrorPayload(ErrNoAccountEmail); !ok || status != 409 || code != "NO_ACCOUNT_EMAIL" {
		t.Fatalf("unexpected payload %d %s", status, code)
	}
}

func TestVerificationRequestsShareTheResendCooldown(t *testing.T) {
	ctx := context.Background()
	f := newAuthFixture(t, false)
	res := registerUnverified(t, f, "cool@wapro.test")
	if _, err := f.svc.SendAccountVerificationCode(ctx, res.Tenant.ID, "en"); err != nil {
		t.Fatalf("first send: %v", err)
	}
	_, err := f.svc.SendAccountVerificationCode(ctx, res.Tenant.ID, "en")
	var cooldown *ResendCooldownError
	if !errors.As(err, &cooldown) {
		t.Fatalf("expected a resend cooldown, got %v", err)
	}
}

func TestMaskEmail(t *testing.T) {
	for in, want := range map[string]string{
		"owner@wapro.test": "o***@wapro.test",
		"a@b.co":           "***@b.co",
		"张三@例子.cn":         "张***@例子.cn",
		"nope":             "***",
		"@x.com":           "***",
		"ab@x.com":         "a***@x.com",
	} {
		if got := MaskEmail(in); got != want {
			t.Errorf("MaskEmail(%q) = %q, want %q", in, got, want)
		}
	}
}

func TestConcurrentConfirmationReportsVerified(t *testing.T) {
	ctx := context.Background()
	f := newAuthFixture(t, false)
	res := registerUnverified(t, f, "race@wapro.test")
	if _, err := f.svc.SendAccountVerificationCode(ctx, res.Tenant.ID, "en"); err != nil {
		t.Fatalf("SendAccountVerificationCode: %v", err)
	}
	code := f.mailer.lastCode(t)
	// The other request commits (consumes the code, verifies the account) after this request
	// checked the code and before it consumes it.
	f.identity.beforeMarkVerified = func() {
		owner, _ := f.identity.FindAccountOwner(ctx, res.Tenant.ID)
		ref, err := f.codes.Check(ctx, accountCodeKey(res.Tenant.ID, owner.ID, owner.Email), models.EmailCodePurposeVerifyEmail, code)
		if err != nil {
			t.Fatalf("Check: %v", err)
		}
		if err := f.identity.MarkAccountEmailVerified(ctx, ref, res.Tenant.ID, owner.ID, owner.Email); err != nil {
			t.Fatalf("competing MarkAccountEmailVerified: %v", err)
		}
	}
	status, err := f.svc.VerifyAccountEmail(ctx, res.Tenant.ID, code)
	if err != nil || !status.EmailVerified {
		t.Fatalf("a confirmation that lost the race to the same account must report verified: %+v %v", status, err)
	}
}

func TestAccountOwnerCannotJoinAnotherWorkspace(t *testing.T) {
	ctx := context.Background()
	f := newAuthFixture(t, false)
	a := registerUnverified(t, f, "a-owner@wapro.test")
	b := registerUnverified(t, f, "b-owner@wapro.test")
	f.tenants.tenants[b.Tenant.ID].IsActive = true
	if _, err := f.svc.BindToTenant(ctx, a.User.ID, f.tenants.tenants[b.Tenant.ID].Code); !errors.Is(err, ErrAccountOwnerCannotMove) {
		t.Fatalf("expected ErrAccountOwnerCannotMove, got %v", err)
	}
	if f.users.users[a.User.ID].TenantID != a.Tenant.ID {
		t.Fatal("the owner must stay in its workspace")
	}
	// A WhatsApp seat without an account email can still join by code.
	seat := &models.User{TenantID: a.Tenant.ID, ExternalID: "6580004444@c.us", Role: "member", Status: "active"}
	if err := f.users.Create(ctx, seat); err != nil {
		t.Fatalf("create seat: %v", err)
	}
	if _, err := f.svc.BindToTenant(ctx, seat.ID, f.tenants.tenants[b.Tenant.ID].Code); err != nil {
		t.Fatalf("a seat joins by code: %v", err)
	}
}

type snapshotBilling struct{ BillingService }

func (b snapshotBilling) GetUserSubscriptionSnapshot(ctx context.Context, user *models.User) (*SubscriptionSnapshot, error) {
	return b.GetSubscriptionSnapshot(ctx, user.TenantID)
}

func (snapshotBilling) GetSubscriptionSnapshot(ctx context.Context, tenantID uint) (*SubscriptionSnapshot, error) {
	pro := entitlementsForPlanCode(PlanCodePro)
	return &SubscriptionSnapshot{TenantID: tenantID, PlanCode: PlanCodePro, EffectivePlanCode: PlanCodePro, Status: "trialing",
		Features: pro.Features, Pages: pro.Pages, Operations: pro.Operations, EntitlementToken: "lease", EntitlementExpiresAt: 99}, nil
}

func TestUnverifiedWorkspaceGetsNoPaidEntitlements(t *testing.T) {
	ctx := context.Background()
	f := newAuthFixture(t, false)
	res := registerUnverified(t, f, "lease@wapro.test")
	billing := WithVerifiedEmailEntitlements(snapshotBilling{}, f.svc)

	snap, _ := billing.GetSubscriptionSnapshot(ctx, res.Tenant.ID)
	if snap.EmailVerificationRequired || snap.EntitlementToken != "lease" {
		t.Fatalf("with enforcement off the snapshot is unchanged: %+v", snap)
	}

	f.svc.SetRequireVerifiedEmail(true)
	snap, _ = billing.GetSubscriptionSnapshot(ctx, res.Tenant.ID)
	if !snap.EmailVerificationRequired || snap.EntitlementToken != "" || snap.EntitlementExpiresAt != 0 ||
		snap.EffectivePlanCode != PlanCodeFree || snap.Features["cloud_sync"] || snap.Pages["bulk-message"] {
		t.Fatalf("an unverified workspace must get Free entitlements and no lease: %+v", snap)
	}
	if snap.PlanCode != PlanCodePro || snap.Status != "trialing" {
		t.Fatalf("the subscription itself is still reported: %+v", snap)
	}

	f.users.users[res.User.ID].EmailVerified = true
	snap, _ = billing.GetSubscriptionSnapshot(ctx, res.Tenant.ID)
	if snap.EmailVerificationRequired || snap.EntitlementToken != "lease" || !snap.Features["cloud_sync"] {
		t.Fatalf("a verified workspace gets its entitlements: %+v", snap)
	}
}

type failingSnapshotBilling struct{ BillingService }

func (b failingSnapshotBilling) GetUserSubscriptionSnapshot(ctx context.Context, user *models.User) (*SubscriptionSnapshot, error) {
	return b.GetSubscriptionSnapshot(ctx, user.TenantID)
}

func (failingSnapshotBilling) GetSubscriptionSnapshot(ctx context.Context, tenantID uint) (*SubscriptionSnapshot, error) {
	return nil, errors.New("billing down")
}

func TestBillingFailureStillWithholdsPaidEntitlements(t *testing.T) {
	ctx := context.Background()
	f := newAuthFixture(t, false)
	res := registerUnverified(t, f, "down@wapro.test")
	f.svc.SetRequireVerifiedEmail(true)
	snap, err := WithVerifiedEmailEntitlements(failingSnapshotBilling{}, f.svc).GetSubscriptionSnapshot(ctx, res.Tenant.ID)
	if err != nil || snap == nil || !snap.EmailVerificationRequired || snap.EntitlementToken != "" || snap.Pages["bulk-message"] {
		t.Fatalf("an unverified workspace gets a Free snapshot even when billing fails: %+v %v", snap, err)
	}
}

// Unit fixtures reuse the existing challenge store. Real transactional
// delivery and ownership checks are exercised in the MySQL integration test.
func (r *memIdentityRepo) IssueAccountCode(ctx context.Context, req repositories.AccountCodeIssue) (time.Time, error) {
	c := req.Code
	return r.IssueCode(ctx, c.Email, c.Purpose, c.CodeHash, c.Issuance, c.LastSentAt, c.ExpiresAt, req.Cooldown)
}

func (r *memIdentityRepo) ChangeAccountEmail(context.Context, repositories.AccountEmailChange) error {
	return errors.New("use the isolated MySQL transfer fixture")
}

func (r *memIdentityRepo) FindRecovery(context.Context, string) (*models.AccountEmailRecovery, error) {
	return nil, errors.New("use the isolated MySQL transfer fixture")
}
