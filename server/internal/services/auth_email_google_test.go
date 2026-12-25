package services

import (
	"context"
	"crypto/rand"
	"crypto/rsa"
	"errors"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/golang-jwt/jwt/v5"
	"golang.org/x/crypto/bcrypt"
	"gorm.io/gorm"

	"github.com/wa-plus/wa-plus-extension/server/internal/models"
	"github.com/wa-plus/wa-plus-extension/server/internal/repositories"
)

// ---- fakes ----

type memIdentityRepo struct {
	repositories.SeatInvitationRepository
	mu              sync.Mutex
	nextID          uint
	codes           map[string]*models.EmailVerificationCode
	users           *multiSeatUserRepo
	tenants         *idTenantRepo
	admins          []*models.AdminUser
	revokedFor      []uint
	attachHook      func()
	shadowAdminRole map[uint]bool
	lookups         int
	sessions        []uint
	now             func() time.Time
	// beforeMarkVerified, when set, runs before MarkAccountEmailVerified (to stage races).
	beforeMarkVerified func()
}

func newMemIdentityRepo(users *multiSeatUserRepo) *memIdentityRepo {
	return &memIdentityRepo{nextID: 1, codes: map[string]*models.EmailVerificationCode{}, users: users}
}

func (r *memIdentityRepo) IssueCode(ctx context.Context, email, purpose, codeHash, issuance string, now, expiresAt time.Time, cooldown time.Duration) (time.Time, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	key := purpose + "|" + email
	for k, other := range r.codes {
		if k != key && other.Email == email && other.LastSentAt.After(now.Add(-cooldown)) {
			return other.LastSentAt.Add(cooldown), repositories.ErrCodeCooldown
		}
	}
	if row, ok := r.codes[key]; ok {
		if row.LastSentAt.After(now.Add(-cooldown)) {
			return row.LastSentAt.Add(cooldown), repositories.ErrCodeCooldown
		}
		row.CodeHash, row.Issuance, row.ExpiresAt, row.Attempts, row.LastSentAt, row.ConsumedAt = codeHash, issuance, expiresAt, 0, now, nil
		return time.Time{}, nil
	}
	r.codes[key] = &models.EmailVerificationCode{BaseModel: models.BaseModel{ID: r.nextID}, Email: email, Purpose: purpose, CodeHash: codeHash, Issuance: issuance, ExpiresAt: expiresAt, LastSentAt: now}
	r.nextID++
	return time.Time{}, nil
}

func (r *memIdentityRepo) FindCode(ctx context.Context, email, purpose string) (*models.EmailVerificationCode, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	if row, ok := r.codes[purpose+"|"+email]; ok {
		cp := *row
		return &cp, nil
	}
	return nil, nil
}

func (r *memIdentityRepo) byID(id uint) *models.EmailVerificationCode {
	for _, row := range r.codes {
		if row.ID == id {
			return row
		}
	}
	return nil
}

// consumable mirrors the repository's conditional-write predicate, using the fixture clock.
func (r *memIdentityRepo) consumable(ref repositories.CodeRef) *models.EmailVerificationCode {
	row := r.byID(ref.ID)
	if row == nil || row.Issuance != ref.Issuance || row.ConsumedAt != nil || row.Attempts >= ref.MaxAttempts || !r.now().Before(row.ExpiresAt) {
		return nil
	}
	return row
}

func (r *memIdentityRepo) RecordFailedAttempt(ctx context.Context, ref repositories.CodeRef) (bool, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	row := r.consumable(ref)
	if row == nil {
		return false, nil
	}
	row.Attempts++
	return true, nil
}

func (r *memIdentityRepo) ConsumeCode(ctx context.Context, ref repositories.CodeRef) (bool, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	row := r.consumable(ref)
	if row == nil {
		return false, nil
	}
	now := r.now()
	row.ConsumedAt = &now
	return true, nil
}

func (r *memIdentityRepo) FindUserByGoogleSub(ctx context.Context, sub string) (*models.User, error) {
	for _, u := range r.users.users {
		if u.GoogleSub != nil && *u.GoogleSub == sub {
			cp := *u
			return &cp, nil
		}
	}
	return nil, nil
}

func (r *memIdentityRepo) FindUsersByEmail(ctx context.Context, email string) ([]*models.User, error) {
	r.lookups++
	var out []*models.User
	for _, u := range r.users.users {
		if NormalizeEmail(u.Email) == NormalizeEmail(email) && u.Email != "" {
			cp := *u
			out = append(out, &cp)
		}
	}
	return out, nil
}

func (r *memIdentityRepo) FindAdminUsersByEmail(ctx context.Context, email string) ([]*models.AdminUser, error) {
	var out []*models.AdminUser
	for _, a := range r.admins {
		if NormalizeEmail(a.Email) == NormalizeEmail(email) || NormalizeEmail(a.Username) == NormalizeEmail(email) {
			cp := *a
			out = append(out, &cp)
		}
	}
	return out, nil
}

func (r *memIdentityRepo) HasRecoverableIdentity(ctx context.Context, email string) (bool, error) {
	users, _ := r.FindUsersByEmail(ctx, email)
	if len(users) > 0 {
		return true, nil
	}
	for _, a := range r.admins {
		if repositories.RecoverableAdmin(a, email) {
			return true, nil
		}
	}
	return false, nil
}

// ResetCredentials mirrors the repository transaction: everything happens under one lock.
func (r *memIdentityRepo) ResetCredentials(ctx context.Context, reset repositories.CredentialReset) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	users, _ := r.FindUsersByEmail(ctx, reset.Email)
	var adminIDs []uint
	for _, a := range r.admins {
		if repositories.RecoverableAdmin(a, reset.Email) {
			adminIDs = append(adminIDs, a.ID)
		}
	}
	row := r.consumable(reset.Code)
	if row == nil {
		return repositories.ErrCodeNotConsumable
	}
	if len(users) == 0 && len(adminIDs) == 0 {
		return repositories.ErrNoIdentityForEmail
	}
	now := r.now()
	row.ConsumedAt = &now
	tenants := map[uint]bool{}
	for _, found := range users {
		u := r.users.users[found.ID]
		u.Password = reset.PasswordHash
		u.EmailVerified = true
		u.CredentialVersion++
		tenants[u.TenantID] = true
	}
	for _, a := range r.admins {
		if repositories.RecoverableAdmin(a, reset.Email) {
			tenants[*a.TenantID] = true
		}
	}
	for _, other := range r.users.users {
		if tenants[other.TenantID] && other.TenantID != 0 && NormalizeEmail(other.Email) != NormalizeEmail(reset.Email) {
			other.CredentialVersion++
		}
	}
	for _, a := range r.admins {
		for _, id := range adminIDs {
			if a.ID == id {
				a.PasswordHash = reset.PasswordHash
			}
		}
	}
	r.revokedFor = append(r.revokedFor, adminIDs...)
	return nil
}

func (r *memIdentityRepo) LinkGoogle(ctx context.Context, link repositories.GoogleLink) (*models.User, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	u, ok := r.users.users[link.UserID]
	if !ok || u.TenantID != link.TenantID || NormalizeEmail(u.Email) != NormalizeEmail(link.Email) {
		return nil, repositories.ErrLinkIdentityChanged
	}
	if u.GoogleSub != nil && *u.GoogleSub != link.Subject {
		return nil, repositories.ErrLinkIdentityChanged
	}
	if !strings.EqualFold(u.Status, "active") {
		return nil, repositories.ErrLinkAccountInactive
	}
	for _, other := range r.users.users {
		if other.ID != u.ID && other.Email != "" && NormalizeEmail(other.Email) == NormalizeEmail(link.Email) {
			return nil, repositories.ErrLinkAmbiguous
		}
	}
	if r.tenants != nil {
		if t, ok := r.tenants.tenants[link.TenantID]; !ok || !t.IsActive {
			return nil, repositories.ErrLinkAccountInactive
		}
	}
	if u.GoogleSub != nil {
		snap := *u
		return &snap, nil
	}
	clear := !u.EmailVerified
	sub := link.Subject
	u.GoogleSub = &sub
	u.EmailVerified = true
	if !clear {
		snap := *u
		return &snap, nil
	}
	u.Password = ""
	for _, other := range r.users.users {
		if other.TenantID == link.TenantID {
			other.CredentialVersion++
		}
	}
	for _, a := range r.admins {
		if a.TenantID != nil && *a.TenantID == link.TenantID && repositories.RecoverableAdmin(a, link.Email) {
			a.PasswordHash = link.AdminPasswordHash
			r.revokedFor = append(r.revokedFor, a.ID)
		}
	}
	snap := *u
	return &snap, nil
}

func (r *memIdentityRepo) CreateAdminSessionFor(ctx context.Context, grant repositories.AdminSessionGrant, session *models.AdminSession) (bool, error) {
	adminUserID, tenantID, email := grant.AdminUserID, grant.TenantID, grant.Email
	u, ok := r.users.users[grant.UserID]
	if grant.AdminOnly {
		if grant.UserID != 0 || grant.Subject != "" || grant.CredentialVersion != 0 {
			return false, nil
		}
		u, ok = &models.User{TenantID: tenantID, Email: email, Status: "active"}, true
	}
	if !ok || !strings.EqualFold(u.Status, "active") || u.TenantID != tenantID || NormalizeEmail(u.Email) != NormalizeEmail(email) ||
		u.CredentialVersion != grant.CredentialVersion {
		return false, nil
	}
	if grant.Subject != "" && (u.GoogleSub == nil || *u.GoogleSub != grant.Subject) {
		return false, nil
	}
	for _, a := range r.admins {
		if a.ID == adminUserID && a.IsActive && repositories.RecoverableAdmin(a, email) && *a.TenantID == tenantID {
			r.sessions = append(r.sessions, adminUserID)
			return true, nil
		}
	}
	return false, nil
}

func (r *memIdentityRepo) UpdateOwnerNames(ctx context.Context, user *models.User, displayName, workspaceName *string) (*models.User, *models.Tenant, error) {
	owner, tenant := r.users.users[user.ID], r.tenants.tenants[user.TenantID]
	if owner == nil || tenant == nil || !models.IsAccountOwner(owner) {
		return nil, nil, repositories.ErrLinkIdentityChanged
	}
	if displayName != nil {
		owner.DisplayName = *displayName
	}
	if workspaceName != nil {
		tenant.Name = *workspaceName
	}
	return owner, tenant, nil
}

func (r *memIdentityRepo) CreateWorkspace(ctx context.Context, w repositories.NewWorkspace) error {
	if w.Proof != nil {
		if ok, err := r.ConsumeCode(ctx, *w.Proof); err != nil || !ok {
			return errors.Join(err, repositories.ErrCodeNotConsumable)
		}
	}
	if err := r.tenants.Create(ctx, w.Tenant); err != nil {
		return err
	}
	w.Owner.TenantID = w.Tenant.ID
	if w.Admin != nil {
		w.Admin.ID, w.Admin.TenantID = uint(100+len(r.admins)), &w.Tenant.ID
		w.Tenant.AdminUserID = &w.Admin.ID
		r.admins = append(r.admins, w.Admin)
	}
	return r.users.Create(ctx, w.Owner)
}

func (r *memIdentityRepo) TouchLastLogin(ctx context.Context, userID uint, at time.Time) error {
	return nil
}

type captureMailer struct {
	mu   sync.Mutex
	sent []MailMessage
}

func (m *captureMailer) Send(ctx context.Context, msg MailMessage) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.sent = append(m.sent, msg)
	return nil
}

func (m *captureMailer) lastCode(t *testing.T) string {
	t.Helper()
	m.mu.Lock()
	defer m.mu.Unlock()
	if len(m.sent) == 0 {
		t.Fatal("no email sent")
	}
	text := m.sent[len(m.sent)-1].Text
	idx := strings.Index(text, "Your code: ")
	if idx < 0 {
		t.Fatalf("code not found in email: %q", text)
	}
	return text[idx+len("Your code: ") : idx+len("Your code: ")+6]
}

type idTenantRepo struct {
	next    uint
	tenants map[uint]*models.Tenant
}

func (r *idTenantRepo) FindByExternalID(ctx context.Context, externalID string) (*models.Tenant, error) {
	return nil, gorm.ErrRecordNotFound
}
func (r *idTenantRepo) FindByCode(ctx context.Context, code string) (*models.Tenant, error) {
	for _, t := range r.tenants {
		if t.Code == code {
			return t, nil
		}
	}
	return nil, gorm.ErrRecordNotFound
}
func (r *idTenantRepo) FindByID(ctx context.Context, id uint) (*models.Tenant, error) {
	if t, ok := r.tenants[id]; ok {
		cp := *t
		return &cp, nil
	}
	return nil, gorm.ErrRecordNotFound
}
func (r *idTenantRepo) Create(ctx context.Context, tenant *models.Tenant) error {
	r.next++
	tenant.ID = r.next
	r.tenants[tenant.ID] = tenant
	return nil
}
func (r *idTenantRepo) Update(ctx context.Context, tenant *models.Tenant) error {
	r.tenants[tenant.ID] = tenant
	return nil
}

type fakeGoogleVerifier struct {
	identities map[string]*GoogleIdentity
}

func (f *fakeGoogleVerifier) Verify(ctx context.Context, idToken string) (*GoogleIdentity, error) {
	if id, ok := f.identities[idToken]; ok {
		cp := *id
		return &cp, nil
	}
	return nil, ErrGoogleTokenInvalid
}

type fakeExchanger struct{ idToken string }

func (f *fakeExchanger) Exchange(ctx context.Context, code, verifier, redirectURI string) (string, error) {
	return f.idToken, nil
}

type authFixture struct {
	svc      *AuthService
	codes    *EmailCodeService
	users    *multiSeatUserRepo
	tenants  *idTenantRepo
	identity *memIdentityRepo
	mailer   *captureMailer
	clock    *time.Time
}

func newAuthFixture(t *testing.T, requireCode bool, seed ...*models.User) *authFixture {
	t.Helper()
	users := newMultiSeatUserRepo(seed...)
	tenants := &idTenantRepo{tenants: map[uint]*models.Tenant{}}
	for _, u := range seed {
		if u.TenantID != 0 {
			tenants.tenants[u.TenantID] = &models.Tenant{BaseModel: models.BaseModel{ID: u.TenantID}, Code: "seed", IsActive: true}
			if u.TenantID > tenants.next {
				tenants.next = u.TenantID
			}
		}
	}
	identity := newMemIdentityRepo(users)
	identity.tenants = tenants
	identity.now = func() time.Time { return time.Now() }
	mailer := &captureMailer{}
	codes := NewEmailCodeService(identity, mailer, "test-code-secret")
	clock := time.Date(2026, 12, 17, 10, 0, 0, 0, time.UTC)
	codes.now = func() time.Time { return clock }
	codes.dispatch = func(fn func()) { fn() }
	svc := NewAuthService(users, tenants, &authTestRoleRepo{}, "test-jwt-secret-123456", time.Hour, 24*time.Hour, time.Hour)
	svc.SetIdentityRepository(identity)
	svc.SetEmailCodeService(codes, requireCode)
	f := &authFixture{svc: svc, codes: codes, users: users, tenants: tenants, identity: identity, mailer: mailer, clock: &clock}
	codes.now = func() time.Time { return *f.clock }
	identity.now = func() time.Time { return *f.clock }
	return f
}

func (f *authFixture) advance(d time.Duration) { *f.clock = f.clock.Add(d) }

// ---- email code tests ----

func TestRegisterRequiresValidEmailCode(t *testing.T) {
	ctx := context.Background()
	f := newAuthFixture(t, true)

	_, err := f.svc.RegisterSelfServe(ctx, SelfServeRegisterRequest{Email: "new@wapro.test", Password: "password123"})
	if !errors.Is(err, ErrInvalidCode) {
		t.Fatalf("expected ErrInvalidCode without a code, got %v", err)
	}

	if err := f.svc.SendEmailCode(ctx, SendEmailCodeRequest{Email: "New@WAPro.test", Purpose: models.EmailCodePurposeRegister}); err != nil {
		t.Fatalf("SendEmailCode: %v", err)
	}
	code := f.mailer.lastCode(t)

	res, err := f.svc.RegisterSelfServe(ctx, SelfServeRegisterRequest{Email: "new@wapro.test", Password: "password123", Code: code})
	if err != nil {
		t.Fatalf("RegisterSelfServe: %v", err)
	}
	if !res.User.EmailVerified {
		t.Fatal("registered user should be email-verified")
	}

	// The code is single-use: replaying the same issuance fails.
	if err := f.codes.Verify(ctx, "new@wapro.test", models.EmailCodePurposeRegister, code); !errors.Is(err, ErrInvalidCode) {
		t.Fatalf("expected ErrInvalidCode when replaying a consumed code, got %v", err)
	}
	// A code issued to one email does not register another.
	_, err = f.svc.RegisterSelfServe(ctx, SelfServeRegisterRequest{Email: "other@wapro.test", Password: "password123", Code: code})
	if !errors.Is(err, ErrInvalidCode) {
		t.Fatalf("expected ErrInvalidCode for a code issued to another email, got %v", err)
	}
}

func TestRegisterWithoutRequiredCodeKeepsLegacyBehaviour(t *testing.T) {
	f := newAuthFixture(t, false)
	res, err := f.svc.RegisterSelfServe(context.Background(), SelfServeRegisterRequest{Email: "legacy@wapro.test", Password: "password123"})
	if err != nil {
		t.Fatalf("RegisterSelfServe: %v", err)
	}
	if res.User.EmailVerified {
		t.Fatal("legacy registration must not claim a verified email")
	}
}

func TestEmailCodeExpires(t *testing.T) {
	ctx := context.Background()
	f := newAuthFixture(t, true)
	_ = f.svc.SendEmailCode(ctx, SendEmailCodeRequest{Email: "exp@wapro.test", Purpose: models.EmailCodePurposeRegister})
	code := f.mailer.lastCode(t)
	f.advance(10*time.Minute + time.Second)
	if err := f.codes.Verify(ctx, "exp@wapro.test", models.EmailCodePurposeRegister, code); !errors.Is(err, ErrCodeExpired) {
		t.Fatalf("expected ErrCodeExpired, got %v", err)
	}
}

func TestEmailCodeAttemptLimit(t *testing.T) {
	ctx := context.Background()
	f := newAuthFixture(t, true)
	_ = f.svc.SendEmailCode(ctx, SendEmailCodeRequest{Email: "try@wapro.test", Purpose: models.EmailCodePurposeRegister})
	code := f.mailer.lastCode(t)
	wrong := "000000"
	if wrong == code {
		wrong = "111111"
	}
	for i := 0; i < 5; i++ {
		if err := f.codes.Verify(ctx, "try@wapro.test", models.EmailCodePurposeRegister, wrong); !errors.Is(err, ErrInvalidCode) {
			t.Fatalf("attempt %d: expected ErrInvalidCode, got %v", i+1, err)
		}
	}
	if err := f.codes.Verify(ctx, "try@wapro.test", models.EmailCodePurposeRegister, code); !errors.Is(err, ErrTooManyAttempts) {
		t.Fatalf("expected ErrTooManyAttempts even with the right code, got %v", err)
	}
}

func TestEmailCodeResendCooldown(t *testing.T) {
	ctx := context.Background()
	f := newAuthFixture(t, true)
	req := SendEmailCodeRequest{Email: "cool@wapro.test", Purpose: models.EmailCodePurposeRegister}
	if err := f.svc.SendEmailCode(ctx, req); err != nil {
		t.Fatalf("first send: %v", err)
	}
	f.advance(20 * time.Second)
	err := f.svc.SendEmailCode(ctx, req)
	var cd *ResendCooldownError
	if !errors.As(err, &cd) {
		t.Fatalf("expected ResendCooldownError, got %v", err)
	}
	if cd.RetryAfter != 40*time.Second {
		t.Fatalf("expected 40s retry, got %v", cd.RetryAfter)
	}
	status, code, _, retry, ok := AuthErrorPayload(err)
	if !ok || status != 429 || code != "RESEND_COOLDOWN" || retry != 40 {
		t.Fatalf("unexpected payload %d %s %d %v", status, code, retry, ok)
	}
	f.advance(41 * time.Second)
	if err := f.svc.SendEmailCode(ctx, req); err != nil {
		t.Fatalf("send after cooldown: %v", err)
	}
	if len(f.mailer.sent) != 2 {
		t.Fatalf("expected 2 emails, got %d", len(f.mailer.sent))
	}
}

func TestSendEmailCodeDoesNotRevealAccountExistence(t *testing.T) {
	ctx := context.Background()
	existing := &models.User{TenantID: 1, Email: "taken@wapro.test", Status: "active", Role: "owner"}
	f := newAuthFixture(t, true, existing)

	// Register code for an existing email: same success response, but no email is sent.
	if err := f.svc.SendEmailCode(ctx, SendEmailCodeRequest{Email: "taken@wapro.test", Purpose: models.EmailCodePurposeRegister}); err != nil {
		t.Fatalf("register code for existing email should look successful, got %v", err)
	}
	// Reset code for an unknown email: same success response, no email.
	if err := f.svc.SendEmailCode(ctx, SendEmailCodeRequest{Email: "ghost@wapro.test", Purpose: models.EmailCodePurposeResetPassword}); err != nil {
		t.Fatalf("reset code for unknown email should look successful, got %v", err)
	}
	if len(f.mailer.sent) != 0 {
		t.Fatalf("expected no emails, got %d", len(f.mailer.sent))
	}
	// Cooldown applies either way, so timing of a second request is identical too.
	err := f.svc.SendEmailCode(ctx, SendEmailCodeRequest{Email: "ghost@wapro.test", Purpose: models.EmailCodePurposeResetPassword})
	var cd *ResendCooldownError
	if !errors.As(err, &cd) {
		t.Fatalf("expected cooldown for unknown email too, got %v", err)
	}
	// The cooldown is per email across purposes.
	err = f.svc.SendEmailCode(ctx, SendEmailCodeRequest{Email: "taken@wapro.test", Purpose: models.EmailCodePurposeResetPassword})
	if !errors.As(err, &cd) {
		t.Fatalf("expected a shared per-email cooldown, got %v", err)
	}
	f.advance(61 * time.Second)
	// Reset code for the existing email is delivered.
	if err := f.svc.SendEmailCode(ctx, SendEmailCodeRequest{Email: "taken@wapro.test", Purpose: models.EmailCodePurposeResetPassword}); err != nil {
		t.Fatalf("reset code: %v", err)
	}
	if len(f.mailer.sent) != 1 {
		t.Fatalf("expected 1 email, got %d", len(f.mailer.sent))
	}
}

func TestResetPasswordWithCode(t *testing.T) {
	ctx := context.Background()
	oldHash, _ := bcrypt.GenerateFromPassword([]byte("oldpassword"), bcrypt.MinCost)
	existing := &models.User{TenantID: 1, Email: "reset@wapro.test", Password: string(oldHash), Status: "active", Role: "owner"}
	f := newAuthFixture(t, true, existing)

	if err := f.svc.SendEmailCode(ctx, SendEmailCodeRequest{Email: "reset@wapro.test", Purpose: models.EmailCodePurposeResetPassword}); err != nil {
		t.Fatalf("send: %v", err)
	}
	code := f.mailer.lastCode(t)
	if err := f.svc.ResetPassword(ctx, ResetPasswordRequest{Email: "reset@wapro.test", Code: code, NewPassword: "short"}); !errors.Is(err, ErrWeakPassword) {
		t.Fatalf("expected ErrWeakPassword, got %v", err)
	}
	if err := f.svc.ResetPassword(ctx, ResetPasswordRequest{Email: "reset@wapro.test", Code: code, NewPassword: "newpassword123"}); err != nil {
		t.Fatalf("ResetPassword: %v", err)
	}
	if _, err := f.svc.LoginWithEmail(ctx, "reset@wapro.test", "newpassword123"); err != nil {
		t.Fatalf("login with new password: %v", err)
	}
	if _, err := f.svc.LoginWithEmail(ctx, "reset@wapro.test", "oldpassword"); !errors.Is(err, ErrInvalidCredentials) {
		t.Fatalf("old password should fail, got %v", err)
	}
	if err := f.svc.ResetPassword(ctx, ResetPasswordRequest{Email: "reset@wapro.test", Code: code, NewPassword: "another123"}); !errors.Is(err, ErrInvalidCode) {
		t.Fatalf("reset code must be single-use, got %v", err)
	}
}

func TestResetCodeCannotRegister(t *testing.T) {
	ctx := context.Background()
	existing := &models.User{TenantID: 1, Email: "mix@wapro.test", Status: "active", Role: "owner"}
	f := newAuthFixture(t, true, existing)
	_ = f.svc.SendEmailCode(ctx, SendEmailCodeRequest{Email: "mix@wapro.test", Purpose: models.EmailCodePurposeResetPassword})
	code := f.mailer.lastCode(t)
	if err := f.codes.Verify(ctx, "mix@wapro.test", models.EmailCodePurposeRegister, code); !errors.Is(err, ErrInvalidCode) {
		t.Fatalf("reset code must not verify for register, got %v", err)
	}
}

// ---- Google tests ----

func TestGoogleSignInCreatesAccount(t *testing.T) {
	ctx := context.Background()
	f := newAuthFixture(t, true)
	f.svc.SetGoogleAuth(&fakeGoogleVerifier{identities: map[string]*GoogleIdentity{
		"tok-new": {Subject: "g-1", Email: "gnew@gmail.com", Name: "G New"},
	}}, nil)

	res, err := f.svc.SignInWithGoogle(ctx, GoogleSignInRequest{IDToken: "tok-new"})
	if err != nil {
		t.Fatalf("SignInWithGoogle: %v", err)
	}
	if res.User.Role != "owner" || !res.User.EmailVerified || res.User.GoogleSub == nil || *res.User.GoogleSub != "g-1" {
		t.Fatalf("unexpected user %+v", res.User)
	}
	if res.Token == "" || res.Tenant == nil || res.Tenant.ID == 0 {
		t.Fatal("expected a token and a workspace")
	}

	again, err := f.svc.SignInWithGoogle(ctx, GoogleSignInRequest{IDToken: "tok-new"})
	if err != nil {
		t.Fatalf("second sign-in: %v", err)
	}
	if again.User.ID != res.User.ID {
		t.Fatalf("second sign-in created a new user: %d vs %d", again.User.ID, res.User.ID)
	}

	if _, err := f.svc.SignInWithGoogle(ctx, GoogleSignInRequest{IDToken: "bogus"}); !errors.Is(err, ErrGoogleTokenInvalid) {
		t.Fatalf("expected ErrGoogleTokenInvalid, got %v", err)
	}
}

func TestGoogleLinksVerifiedAccountAndKeepsPassword(t *testing.T) {
	ctx := context.Background()
	hash, _ := bcrypt.GenerateFromPassword([]byte("password123"), bcrypt.MinCost)
	existing := &models.User{TenantID: 1, Email: "link@gmail.com", Password: string(hash), EmailVerified: true, Status: "active", Role: "owner"}
	f := newAuthFixture(t, true, existing)
	f.svc.SetGoogleAuth(&fakeGoogleVerifier{identities: map[string]*GoogleIdentity{
		"tok": {Subject: "g-2", Email: "link@gmail.com"},
	}}, nil)

	res, err := f.svc.SignInWithGoogle(ctx, GoogleSignInRequest{IDToken: "tok"})
	if err != nil {
		t.Fatalf("SignInWithGoogle: %v", err)
	}
	if res.User.TenantID != 1 || res.User.GoogleSub == nil {
		t.Fatalf("expected link to existing account, got %+v", res.User)
	}
	if _, err := f.svc.LoginWithEmail(ctx, "link@gmail.com", "password123"); err != nil {
		t.Fatalf("verified account must keep its password: %v", err)
	}
}

func TestGoogleLinkClearsPasswordOfUnverifiedAccount(t *testing.T) {
	ctx := context.Background()
	hash, _ := bcrypt.GenerateFromPassword([]byte("squatter123"), bcrypt.MinCost)
	existing := &models.User{TenantID: 1, Email: "victim@gmail.com", Password: string(hash), Status: "active", Role: "owner"}
	f := newAuthFixture(t, true, existing)
	f.svc.SetGoogleAuth(&fakeGoogleVerifier{identities: map[string]*GoogleIdentity{
		"tok": {Subject: "g-3", Email: "victim@gmail.com"},
	}}, nil)

	if _, err := f.svc.SignInWithGoogle(ctx, GoogleSignInRequest{IDToken: "tok"}); err != nil {
		t.Fatalf("SignInWithGoogle: %v", err)
	}
	if _, err := f.svc.LoginWithEmail(ctx, "victim@gmail.com", "squatter123"); !errors.Is(err, ErrInvalidCredentials) {
		t.Fatalf("password set before email verification must stop working, got %v", err)
	}
}

func TestGoogleConflictWhenEmailLinkedToAnotherSub(t *testing.T) {
	ctx := context.Background()
	other := "g-old"
	existing := &models.User{TenantID: 1, Email: "dup@gmail.com", GoogleSub: &other, EmailVerified: true, Status: "active", Role: "owner"}
	f := newAuthFixture(t, true, existing)
	f.svc.SetGoogleAuth(&fakeGoogleVerifier{identities: map[string]*GoogleIdentity{
		"tok": {Subject: "g-new", Email: "dup@gmail.com"},
	}}, nil)
	if _, err := f.svc.SignInWithGoogle(ctx, GoogleSignInRequest{IDToken: "tok"}); !errors.Is(err, ErrGoogleAccountConflict) {
		t.Fatalf("expected ErrGoogleAccountConflict, got %v", err)
	}
}

func TestGoogleExchangeRequiresLoopbackRedirect(t *testing.T) {
	ctx := context.Background()
	f := newAuthFixture(t, true)
	f.svc.SetGoogleAuth(&fakeGoogleVerifier{identities: map[string]*GoogleIdentity{
		"tok": {Subject: "g-4", Email: "desk@gmail.com"},
	}}, &fakeExchanger{idToken: "tok"})

	_, err := f.svc.ExchangeGoogleCode(ctx, GoogleExchangeRequest{Code: "c", CodeVerifier: "v", RedirectURI: "https://evil.example/cb"})
	if !errors.Is(err, ErrInvalidRedirectURI) {
		t.Fatalf("expected ErrInvalidRedirectURI, got %v", err)
	}
	res, err := f.svc.ExchangeGoogleCode(ctx, GoogleExchangeRequest{Code: "c", CodeVerifier: "v", RedirectURI: "http://127.0.0.1:53682/callback"})
	if err != nil {
		t.Fatalf("ExchangeGoogleCode: %v", err)
	}
	if res.User.Email != "desk@gmail.com" {
		t.Fatalf("unexpected user %s", res.User.Email)
	}
}

// ---- JWT verifier tests ----

type staticKeySource struct{ keys map[string]*rsa.PublicKey }

func (s *staticKeySource) Key(ctx context.Context, kid string) (*rsa.PublicKey, error) {
	if k, ok := s.keys[kid]; ok {
		return k, nil
	}
	return nil, errors.New("unknown kid")
}

func signGoogleToken(t *testing.T, key *rsa.PrivateKey, kid string, claims jwt.MapClaims) string {
	t.Helper()
	tok := jwt.NewWithClaims(jwt.SigningMethodRS256, claims)
	tok.Header["kid"] = kid
	s, err := tok.SignedString(key)
	if err != nil {
		t.Fatal(err)
	}
	return s
}

func TestJWTGoogleVerifierChecks(t *testing.T) {
	key, err := rsa.GenerateKey(rand.Reader, 2048)
	if err != nil {
		t.Fatal(err)
	}
	otherKey, _ := rsa.GenerateKey(rand.Reader, 2048)
	v := NewJWTGoogleVerifier(&staticKeySource{keys: map[string]*rsa.PublicKey{"k1": &key.PublicKey}}, []string{"web-client", "desktop-client"})
	now := time.Now()
	base := func() jwt.MapClaims {
		return jwt.MapClaims{
			"iss":            "https://accounts.google.com",
			"aud":            "web-client",
			"sub":            "12345",
			"email":          "User@Example.com",
			"email_verified": true,
			"exp":            now.Add(time.Hour).Unix(),
			"iat":            now.Unix(),
		}
	}

	withAzp := base()
	withAzp["azp"] = "desktop-client"
	if _, err := v.Verify(context.Background(), signGoogleToken(t, key, "k1", withAzp)); err != nil {
		t.Fatalf("a trusted azp must be accepted: %v", err)
	}
	spaced := base()
	spaced["sub"] = "12345 "
	if _, err := v.Verify(context.Background(), signGoogleToken(t, key, "k1", spaced)); !errors.Is(err, ErrGoogleTokenInvalid) {
		t.Fatalf("a subject with spaces must be rejected, got %v", err)
	}
	id, err := v.Verify(context.Background(), signGoogleToken(t, key, "k1", base()))
	if err != nil {
		t.Fatalf("valid token rejected: %v", err)
	}
	if id.Subject != "12345" || id.Email != "user@example.com" {
		t.Fatalf("unexpected identity %+v", id)
	}

	cases := map[string]func(c jwt.MapClaims){
		"wrong audience": func(c jwt.MapClaims) { c["aud"] = "someone-else" },
		"extra audience": func(c jwt.MapClaims) { c["aud"] = []string{"web-client", "someone-else"} },
		"foreign azp":    func(c jwt.MapClaims) { c["azp"] = "someone-else" },
		"null azp":       func(c jwt.MapClaims) { c["azp"] = nil },
		"empty azp":      func(c jwt.MapClaims) { c["azp"] = "" },
		"numeric azp":    func(c jwt.MapClaims) { c["azp"] = 7 },
		"wrong issuer":   func(c jwt.MapClaims) { c["iss"] = "https://evil.example" },
		"expired":        func(c jwt.MapClaims) { c["exp"] = now.Add(-time.Hour).Unix() },
		"no exp":         func(c jwt.MapClaims) { delete(c, "exp") },
	}
	for name, mutate := range cases {
		c := base()
		mutate(c)
		if _, err := v.Verify(context.Background(), signGoogleToken(t, key, "k1", c)); !errors.Is(err, ErrGoogleTokenInvalid) {
			t.Errorf("%s: expected ErrGoogleTokenInvalid, got %v", name, err)
		}
	}

	c := base()
	c["email_verified"] = false
	if _, err := v.Verify(context.Background(), signGoogleToken(t, key, "k1", c)); !errors.Is(err, ErrGoogleEmailUnverified) {
		t.Errorf("unverified email: expected ErrGoogleEmailUnverified, got %v", err)
	}
	c = base()
	c["email_verified"] = "true"
	if _, err := v.Verify(context.Background(), signGoogleToken(t, key, "k1", c)); err != nil {
		t.Errorf("string email_verified=true should pass: %v", err)
	}
	if _, err := v.Verify(context.Background(), signGoogleToken(t, otherKey, "k1", base())); !errors.Is(err, ErrGoogleTokenInvalid) {
		t.Errorf("bad signature: expected ErrGoogleTokenInvalid, got %v", err)
	}
	hs := jwt.NewWithClaims(jwt.SigningMethodHS256, base())
	hs.Header["kid"] = "k1"
	hsTok, _ := hs.SignedString([]byte("secret"))
	if _, err := v.Verify(context.Background(), hsTok); !errors.Is(err, ErrGoogleTokenInvalid) {
		t.Errorf("HS256 token: expected ErrGoogleTokenInvalid, got %v", err)
	}
	empty := NewJWTGoogleVerifier(&staticKeySource{}, nil)
	if _, err := empty.Verify(context.Background(), "x"); !errors.Is(err, ErrGoogleNotConfigured) {
		t.Errorf("no client IDs: expected ErrGoogleNotConfigured, got %v", err)
	}
}

func TestValidateLoopbackRedirect(t *testing.T) {
	ok := []string{"http://127.0.0.1:5000/cb", "http://localhost:8123/", "http://[::1]:9000/x"}
	bad := []string{"https://127.0.0.1/cb", "http://example.com/cb", "http://user@127.0.0.1/cb", "file:///tmp", "http://127.0.0.1.evil.com/cb", "http://127.0.0.1:5000/cb#frag", "http://127.0.0.1:70000/cb", "http://127.0.0.1:0/cb", "", "http://127.0.0.1/cb"}
	for _, u := range ok {
		if err := ValidateLoopbackRedirect(u); err != nil {
			t.Errorf("%s should be allowed: %v", u, err)
		}
	}
	for _, u := range bad {
		if err := ValidateLoopbackRedirect(u); err == nil {
			t.Errorf("%s should be rejected", u)
		}
	}
}

func TestLogMailerHidesCodeOutsideDevelopment(t *testing.T) {
	// Body visibility is controlled by the constructor; production passes false.
	if NewLogMailer(false).revealBody {
		t.Fatal("production log mailer must not reveal the body")
	}
}

func TestGoogleRefusesToLinkWhenEmailOwnershipIsNotCurrent(t *testing.T) {
	ctx := context.Background()
	existing := &models.User{TenantID: 1, Email: "owner@company.example", EmailVerified: true, Status: "active", Role: "owner"}
	f := newAuthFixture(t, true, existing)
	f.svc.SetGoogleAuth(&fakeGoogleVerifier{identities: map[string]*GoogleIdentity{
		"consumer":  {Subject: "g-5", Email: "owner@company.example"},
		"workspace": {Subject: "g-6", Email: "owner@company.example", HostedDomain: "company.example"},
	}}, nil)

	if _, err := f.svc.SignInWithGoogle(ctx, GoogleSignInRequest{IDToken: "consumer"}); !errors.Is(err, ErrGoogleLinkRequiresLogin) {
		t.Fatalf("expected ErrGoogleLinkRequiresLogin for a non-Gmail consumer account, got %v", err)
	}
	status, code, _, _, ok := AuthErrorPayload(ErrGoogleLinkRequiresLogin)
	if !ok || status != 409 || code != "GOOGLE_LINK_REQUIRES_LOGIN" {
		t.Fatalf("unexpected payload %d %s", status, code)
	}
	if _, err := f.svc.SignInWithGoogle(ctx, GoogleSignInRequest{IDToken: "workspace"}); err != nil {
		t.Fatalf("Workspace (hd) account should link: %v", err)
	}
}

func TestGoogleRefusesWhenEmailBelongsToAdminOnlyIdentity(t *testing.T) {
	ctx := context.Background()
	f := newAuthFixture(t, true)
	f.identity.admins = []*models.AdminUser{{Username: "ops@gmail.com", IsActive: false}}
	f.svc.SetGoogleAuth(&fakeGoogleVerifier{identities: map[string]*GoogleIdentity{
		"tok": {Subject: "g-7", Email: "ops@gmail.com"},
	}}, nil)
	if _, err := f.svc.SignInWithGoogle(ctx, GoogleSignInRequest{IDToken: "tok"}); !errors.Is(err, ErrEmailExists) {
		t.Fatalf("expected ErrEmailExists for an inactive admin username, got %v", err)
	}
}

func TestPasswordResetInvalidatesEarlierTokens(t *testing.T) {
	ctx := context.Background()
	hash, _ := bcrypt.GenerateFromPassword([]byte("oldpassword"), bcrypt.MinCost)
	existing := &models.User{TenantID: 1, Email: "jwt@wapro.test", Password: string(hash), Status: "active", Role: "owner"}
	f := newAuthFixture(t, true, existing)

	login, err := f.svc.LoginWithEmail(ctx, "jwt@wapro.test", "oldpassword")
	if err != nil {
		t.Fatalf("login: %v", err)
	}
	if _, _, err := f.svc.AuthenticateToken(ctx, login.Token); err != nil {
		t.Fatalf("token should be valid before reset: %v", err)
	}
	_ = f.svc.SendEmailCode(ctx, SendEmailCodeRequest{Email: "jwt@wapro.test", Purpose: models.EmailCodePurposeResetPassword})
	code := f.mailer.lastCode(t)
	if err := f.svc.ResetPassword(ctx, ResetPasswordRequest{Email: "jwt@wapro.test", Code: code, NewPassword: "newpassword123"}); err != nil {
		t.Fatalf("reset: %v", err)
	}
	if _, _, err := f.svc.AuthenticateToken(ctx, login.Token); !errors.Is(err, ErrInvalidToken) {
		t.Fatalf("pre-reset access token must be rejected, got %v", err)
	}
	if _, _, _, err := f.svc.RefreshToken(login.RefreshToken); !errors.Is(err, ErrInvalidToken) {
		t.Fatalf("pre-reset refresh token must be rejected, got %v", err)
	}
	fresh, err := f.svc.LoginWithEmail(ctx, "jwt@wapro.test", "newpassword123")
	if err != nil {
		t.Fatalf("login after reset: %v", err)
	}
	if _, _, err := f.svc.AuthenticateToken(ctx, fresh.Token); err != nil {
		t.Fatalf("post-reset token should be valid: %v", err)
	}
}

func TestReplacedCodeCannotBeConsumedWithStaleRead(t *testing.T) {
	ctx := context.Background()
	f := newAuthFixture(t, true)
	_ = f.svc.SendEmailCode(ctx, SendEmailCodeRequest{Email: "race@wapro.test", Purpose: models.EmailCodePurposeRegister})
	stale, _ := f.identity.FindCode(ctx, "race@wapro.test", models.EmailCodePurposeRegister)
	f.advance(61 * time.Second)
	_ = f.svc.SendEmailCode(ctx, SendEmailCodeRequest{Email: "race@wapro.test", Purpose: models.EmailCodePurposeRegister})
	staleRef := repositories.CodeRef{ID: stale.ID, Issuance: stale.Issuance, MaxAttempts: 5}
	ok, err := f.identity.ConsumeCode(ctx, staleRef)
	if err != nil || ok {
		t.Fatalf("consuming with the replaced issuance must fail, ok=%v err=%v", ok, err)
	}
	recorded, _ := f.identity.RecordFailedAttempt(ctx, staleRef)
	if recorded {
		t.Fatal("a failed attempt against the replaced issuance must not count against the new code")
	}
}

func TestSendEmailCodeRejectsMissingPurpose(t *testing.T) {
	f := newAuthFixture(t, true)
	if err := f.svc.SendEmailCode(context.Background(), SendEmailCodeRequest{Email: "p@wapro.test"}); !errors.Is(err, ErrInvalidPurpose) {
		t.Fatalf("expected ErrInvalidPurpose, got %v", err)
	}
}

func TestGoogleSignupWithNonAuthoritativeEmailRequiresEmailCode(t *testing.T) {
	ctx := context.Background()
	f := newAuthFixture(t, true)
	f.svc.SetGoogleAuth(&fakeGoogleVerifier{identities: map[string]*GoogleIdentity{
		"tok": {Subject: "g-8", Email: "new@company.example"},
	}}, nil)
	if _, err := f.svc.SignInWithGoogle(ctx, GoogleSignInRequest{IDToken: "tok"}); !errors.Is(err, ErrGoogleEmailCodeRequired) {
		t.Fatalf("expected ErrGoogleEmailCodeRequired, got %v", err)
	}
	if err := f.svc.SendEmailCode(ctx, SendEmailCodeRequest{Email: "new@company.example", Purpose: models.EmailCodePurposeRegister}); err != nil {
		t.Fatalf("send: %v", err)
	}
	code := f.mailer.lastCode(t)
	res, err := f.svc.SignInWithGoogle(ctx, GoogleSignInRequest{IDToken: "tok", EmailCode: code})
	if err != nil {
		t.Fatalf("sign-up with email code: %v", err)
	}
	if !res.User.EmailVerified || res.User.GoogleSub == nil {
		t.Fatalf("unexpected user %+v", res.User)
	}
}

func TestClaimInvalidatesEveryTokenInTheWorkspace(t *testing.T) {
	ctx := context.Background()
	owner := &models.User{BaseModel: models.BaseModel{ID: 1}, TenantID: 1, Email: "claim@gmail.com", Status: "active", Role: "owner"}
	seat := &models.User{BaseModel: models.BaseModel{ID: 2}, TenantID: 1, ExternalID: "6580000000@c.us", Status: "active", Role: "member"}
	f := newAuthFixture(t, true, owner, seat)
	seatToken, err := f.svc.GenerateToken(2, 1)
	if err != nil {
		t.Fatal(err)
	}
	if _, _, err := f.svc.AuthenticateToken(ctx, seatToken); err != nil {
		t.Fatalf("seat token valid before claim: %v", err)
	}
	f.svc.SetGoogleAuth(&fakeGoogleVerifier{identities: map[string]*GoogleIdentity{
		"tok": {Subject: "g-9", Email: "claim@gmail.com"},
	}}, nil)
	res, err := f.svc.SignInWithGoogle(ctx, GoogleSignInRequest{IDToken: "tok"})
	if err != nil {
		t.Fatalf("claim: %v", err)
	}
	if _, _, err := f.svc.AuthenticateToken(ctx, seatToken); !errors.Is(err, ErrInvalidToken) {
		t.Fatalf("seat token from before the claim must be rejected, got %v", err)
	}
	if _, _, err := f.svc.AuthenticateToken(ctx, res.Token); err != nil {
		t.Fatalf("token issued by the claim must be valid: %v", err)
	}
}

func uintPtr(v uint) *uint { return &v }

func TestPublicResetNeverTouchesPlatformAdmins(t *testing.T) {
	ctx := context.Background()
	f := newAuthFixture(t, true)
	f.identity.admins = []*models.AdminUser{
		{BaseModel: models.BaseModel{ID: 1}, Email: "root@wapro.test", Username: "root", Role: "super_admin", IsSuperAdmin: true, PasswordHash: "orig", IsActive: true},
		{BaseModel: models.BaseModel{ID: 2}, Email: "ops@wapro.test", Username: "ops", PasswordHash: "orig", IsActive: true},
		{BaseModel: models.BaseModel{ID: 3}, Email: "real@wapro.test", Username: "alias@wapro.test", TenantID: uintPtr(4), PasswordHash: "orig", IsActive: true},
		{BaseModel: models.BaseModel{ID: 4}, Email: "tenant@wapro.test", Username: "tenant", TenantID: uintPtr(4), PasswordHash: "orig", IsActive: true},
	}
	for _, email := range []string{"root@wapro.test", "ops@wapro.test", "alias@wapro.test"} {
		before := len(f.mailer.sent)
		if err := f.svc.SendEmailCode(ctx, SendEmailCodeRequest{Email: email, Purpose: models.EmailCodePurposeResetPassword}); err != nil {
			t.Fatalf("send %s: %v", email, err)
		}
		if len(f.mailer.sent) != before {
			t.Fatalf("%s: a reset code must not be mailed for a platform admin or a username", email)
		}
	}
	if err := f.svc.SendEmailCode(ctx, SendEmailCodeRequest{Email: "tenant@wapro.test", Purpose: models.EmailCodePurposeResetPassword}); err != nil {
		t.Fatalf("send: %v", err)
	}
	code := f.mailer.lastCode(t)
	if err := f.svc.ResetPassword(ctx, ResetPasswordRequest{Email: "tenant@wapro.test", Code: code, NewPassword: "newpassword123"}); err != nil {
		t.Fatalf("tenant admin reset: %v", err)
	}
	for _, a := range f.identity.admins {
		changed := a.PasswordHash != "orig"
		if changed != (a.ID == 4) {
			t.Fatalf("admin %d password changed=%v", a.ID, changed)
		}
	}
	if len(f.identity.revokedFor) != 1 || f.identity.revokedFor[0] != 4 {
		t.Fatalf("only the tenant admin's sessions should be revoked, got %v", f.identity.revokedFor)
	}
}

func TestTokensCarryTheAuthenticatedCredentialVersion(t *testing.T) {
	ctx := context.Background()
	user := &models.User{BaseModel: models.BaseModel{ID: 1}, TenantID: 1, Email: "snap@wapro.test", Status: "active", Role: "owner"}
	f := newAuthFixture(t, true, user)
	snapshot := *f.users.users[1]
	// A reset or claim commits after the credential was checked but before tokens are signed.
	f.users.users[1].CredentialVersion++
	tenant, _ := f.tenants.FindByID(ctx, 1)
	res, err := f.svc.buildSelfServeAuthResult(ctx, &snapshot, tenant)
	if err != nil {
		t.Fatal(err)
	}
	if _, _, err := f.svc.AuthenticateToken(ctx, res.Token); !errors.Is(err, ErrInvalidToken) {
		t.Fatalf("a token signed for the pre-reset snapshot must be rejected, got %v", err)
	}
	if _, _, _, err := f.svc.RefreshToken(res.RefreshToken); !errors.Is(err, ErrInvalidToken) {
		t.Fatalf("a refresh token signed for the pre-reset snapshot must be rejected, got %v", err)
	}
}

func TestPasswordLimits(t *testing.T) {
	if err := validateNewPassword("密码密码密码密码"); err != nil {
		t.Fatalf("8 multi-byte characters should be accepted: %v", err)
	}
	if err := validateNewPassword("密码密码密码"); !errors.Is(err, ErrWeakPassword) {
		t.Fatalf("6 characters (18 bytes) should be weak, got %v", err)
	}
	if err := validateNewPassword(strings.Repeat("a", 73)); !errors.Is(err, ErrPasswordTooLong) {
		t.Fatalf("73 bytes should be too long, got %v", err)
	}
}

func TestRejectedRegistrationKeepsTheEmailCode(t *testing.T) {
	ctx := context.Background()
	f := newAuthFixture(t, true)
	_ = f.svc.SendEmailCode(ctx, SendEmailCodeRequest{Email: "keep@wapro.test", Purpose: models.EmailCodePurposeRegister})
	code := f.mailer.lastCode(t)
	if _, err := f.svc.RegisterSelfServe(ctx, SelfServeRegisterRequest{Email: "keep@wapro.test", Password: strings.Repeat("a", 80), Code: code}); !errors.Is(err, ErrPasswordTooLong) {
		t.Fatalf("expected ErrPasswordTooLong, got %v", err)
	}
	if _, err := f.svc.RegisterSelfServe(ctx, SelfServeRegisterRequest{Email: "keep@wapro.test", Password: "password123", Code: code}); err != nil {
		t.Fatalf("the code must survive a rejected request: %v", err)
	}
}

func TestGoogleLinkLeavesInactiveWorkspaceUntouched(t *testing.T) {
	ctx := context.Background()
	hash, _ := bcrypt.GenerateFromPassword([]byte("password123"), bcrypt.MinCost)
	owner := &models.User{BaseModel: models.BaseModel{ID: 1}, TenantID: 1, Email: "off@gmail.com", Password: string(hash), Status: "active", Role: "owner"}
	f := newAuthFixture(t, true, owner)
	f.tenants.tenants[1].IsActive = false
	f.svc.SetGoogleAuth(&fakeGoogleVerifier{identities: map[string]*GoogleIdentity{
		"tok": {Subject: "g-10", Email: "off@gmail.com"},
	}}, nil)
	if _, err := f.svc.SignInWithGoogle(ctx, GoogleSignInRequest{IDToken: "tok"}); !errors.Is(err, ErrTenantInactive) {
		t.Fatalf("expected ErrTenantInactive, got %v", err)
	}
	u := f.users.users[1]
	if u.Password != string(hash) || u.GoogleSub != nil || u.CredentialVersion != 0 {
		t.Fatalf("an inactive workspace must not be modified: %+v", u)
	}
}

func TestGoogleEmailCodeRequiredTakesPrecedenceOverMailAvailability(t *testing.T) {
	ctx := context.Background()
	f := newAuthFixture(t, false)
	f.svc.SetEmailCodeService(nil, false)
	f.svc.SetGoogleAuth(&fakeGoogleVerifier{identities: map[string]*GoogleIdentity{
		"tok": {Subject: "g-11", Email: "x@company.example"},
	}}, nil)
	if _, err := f.svc.SignInWithGoogle(ctx, GoogleSignInRequest{IDToken: "tok"}); !errors.Is(err, ErrGoogleEmailCodeRequired) {
		t.Fatalf("expected ErrGoogleEmailCodeRequired, got %v", err)
	}
}

func TestCooldownRetryAfterRoundsUp(t *testing.T) {
	_, _, _, secs, ok := AuthErrorPayload(&ResendCooldownError{RetryAfter: 1500 * time.Millisecond})
	if !ok || secs != 2 {
		t.Fatalf("expected 2 seconds, got %d (ok=%v)", secs, ok)
	}
}

func TestRegisterFailsClosedWhenCodesRequiredWithoutMailer(t *testing.T) {
	f := newAuthFixture(t, true)
	f.svc.SetEmailCodeService(nil, true)
	if _, err := f.svc.RegisterSelfServe(context.Background(), SelfServeRegisterRequest{Email: "closed@wapro.test", Password: "password123"}); !errors.Is(err, ErrEmailCodeUnavailable) {
		t.Fatalf("expected ErrEmailCodeUnavailable, got %v", err)
	}
}

func TestSendEmailCodeLooksUpAccountsOnlyInTheDispatchedWorker(t *testing.T) {
	ctx := context.Background()
	existing := &models.User{TenantID: 1, Email: "known@wapro.test", Status: "active", Role: "owner"}
	existing2 := &models.User{TenantID: 2, Email: "known2@wapro.test", Status: "active", Role: "owner"}
	f := newAuthFixture(t, true, existing, existing2)
	var pending []func()
	f.codes.dispatch = func(fn func()) { pending = append(pending, fn) }
	for _, req := range []SendEmailCodeRequest{
		{Email: "known@wapro.test", Purpose: models.EmailCodePurposeResetPassword},
		{Email: "unknown@wapro.test", Purpose: models.EmailCodePurposeResetPassword},
		{Email: "known2@wapro.test", Purpose: models.EmailCodePurposeRegister},
	} {
		if err := f.svc.SendEmailCode(ctx, req); err != nil {
			t.Fatalf("send %+v: %v", req, err)
		}
	}
	if f.identity.lookups != 0 || len(f.mailer.sent) != 0 {
		t.Fatalf("account lookups and mail must run only in the dispatched worker, not in the request (lookups=%d sent=%d)", f.identity.lookups, len(f.mailer.sent))
	}
	for _, fn := range pending {
		fn()
	}
	if len(f.mailer.sent) != 1 || f.mailer.sent[0].To != "known@wapro.test" {
		t.Fatalf("only the reset for the known address should be mailed, got %+v", f.mailer.sent)
	}
}

func TestResetRedemptionExcludesPlatformAdminsEvenWithATenant(t *testing.T) {
	ctx := context.Background()
	owner := &models.User{BaseModel: models.BaseModel{ID: 1}, TenantID: 4, Email: "both@wapro.test", Status: "active", Role: "owner"}
	f := newAuthFixture(t, true, owner)
	f.identity.admins = []*models.AdminUser{
		{BaseModel: models.BaseModel{ID: 9}, Email: "both@wapro.test", Username: "root", Role: "super_admin", IsSuperAdmin: true, TenantID: uintPtr(4), PasswordHash: "orig", IsActive: true},
	}
	_ = f.svc.SendEmailCode(ctx, SendEmailCodeRequest{Email: "both@wapro.test", Purpose: models.EmailCodePurposeResetPassword})
	code := f.mailer.lastCode(t)
	if err := f.svc.ResetPassword(ctx, ResetPasswordRequest{Email: "both@wapro.test", Code: code, NewPassword: "newpassword123"}); err != nil {
		t.Fatalf("reset: %v", err)
	}
	if f.identity.admins[0].PasswordHash != "orig" || len(f.identity.revokedFor) != 0 {
		t.Fatal("a super admin sharing the email must not be changed by public reset")
	}
}

func TestPasswordResetInvalidatesSeatTokens(t *testing.T) {
	ctx := context.Background()
	owner := &models.User{BaseModel: models.BaseModel{ID: 1}, TenantID: 1, Email: "own@wapro.test", Status: "active", Role: "owner"}
	seat := &models.User{BaseModel: models.BaseModel{ID: 2}, TenantID: 1, ExternalID: "6580000001@c.us", Status: "active", Role: "member"}
	f := newAuthFixture(t, true, owner, seat)
	seatToken, err := f.svc.GenerateToken(2, 1)
	if err != nil {
		t.Fatal(err)
	}
	_ = f.svc.SendEmailCode(ctx, SendEmailCodeRequest{Email: "own@wapro.test", Purpose: models.EmailCodePurposeResetPassword})
	code := f.mailer.lastCode(t)
	if err := f.svc.ResetPassword(ctx, ResetPasswordRequest{Email: "own@wapro.test", Code: code, NewPassword: "newpassword123"}); err != nil {
		t.Fatalf("reset: %v", err)
	}
	if _, _, err := f.svc.AuthenticateToken(ctx, seatToken); !errors.Is(err, ErrInvalidToken) {
		t.Fatalf("a seat token from before the reset must be rejected, got %v", err)
	}
}

func TestLinkedGoogleSubjectGetsNoAdminSessionAfterEmailChange(t *testing.T) {
	ctx := context.Background()
	sub := "g-12"
	user := &models.User{BaseModel: models.BaseModel{ID: 1}, TenantID: 1, Email: "new-owner@wapro.test", GoogleSub: &sub, EmailVerified: true, Status: "active", Role: "owner"}
	f := newAuthFixture(t, true, user)
	f.identity.admins = []*models.AdminUser{{BaseModel: models.BaseModel{ID: 5}, Email: "new-owner@wapro.test", TenantID: uintPtr(1), IsActive: true}}
	f.svc.SetGoogleAuth(&fakeGoogleVerifier{identities: map[string]*GoogleIdentity{
		"tok": {Subject: sub, Email: "old-owner@gmail.com"},
	}}, nil)
	res, err := f.svc.SignInWithGoogle(ctx, GoogleSignInRequest{IDToken: "tok"})
	if err != nil {
		t.Fatalf("sign-in: %v", err)
	}
	if res.AdminToken != "" {
		t.Fatal("no admin session may be issued when Google does not prove the current email")
	}
}

func TestInactiveLinkedGoogleUserGetsForbidden(t *testing.T) {
	ctx := context.Background()
	sub := "g-13"
	user := &models.User{BaseModel: models.BaseModel{ID: 1}, TenantID: 1, Email: "gone@gmail.com", GoogleSub: &sub, Status: "disabled", Role: "owner"}
	f := newAuthFixture(t, true, user)
	f.svc.SetGoogleAuth(&fakeGoogleVerifier{identities: map[string]*GoogleIdentity{
		"tok": {Subject: sub, Email: "gone@gmail.com"},
	}}, nil)
	if _, err := f.svc.SignInWithGoogle(ctx, GoogleSignInRequest{IDToken: "tok"}); !errors.Is(err, ErrTenantInactive) {
		t.Fatalf("expected ErrTenantInactive, got %v", err)
	}
}

func TestRegisterRejectsOverlongNamesBeforeUsingTheCode(t *testing.T) {
	ctx := context.Background()
	f := newAuthFixture(t, true)
	_ = f.svc.SendEmailCode(ctx, SendEmailCodeRequest{Email: "names@wapro.test", Purpose: models.EmailCodePurposeRegister})
	code := f.mailer.lastCode(t)
	if _, err := f.svc.RegisterSelfServe(ctx, SelfServeRegisterRequest{Email: "names@wapro.test", Password: "password123", DisplayName: strings.Repeat("n", 256), Code: code}); !errors.Is(err, ErrNameTooLong) {
		t.Fatalf("expected ErrNameTooLong, got %v", err)
	}
	if _, err := f.svc.RegisterSelfServe(ctx, SelfServeRegisterRequest{Email: "names@wapro.test", Password: "password123", Code: code}); err != nil {
		t.Fatalf("the code must survive the rejected request: %v", err)
	}
}

func TestAdminOnlyResetInvalidatesWorkspaceTokens(t *testing.T) {
	ctx := context.Background()
	seat := &models.User{BaseModel: models.BaseModel{ID: 1}, TenantID: 6, ExternalID: "6580000002@c.us", Status: "active", Role: "member"}
	f := newAuthFixture(t, true, seat)
	f.identity.admins = []*models.AdminUser{{BaseModel: models.BaseModel{ID: 8}, Email: "adminonly@wapro.test", Username: "adminonly", TenantID: uintPtr(6), PasswordHash: "orig", IsActive: true}}
	access, err := f.svc.GenerateToken(1, 6)
	if err != nil {
		t.Fatal(err)
	}
	refresh, err := f.svc.GenerateRefreshToken(1, 6)
	if err != nil {
		t.Fatal(err)
	}
	_ = f.svc.SendEmailCode(ctx, SendEmailCodeRequest{Email: "adminonly@wapro.test", Purpose: models.EmailCodePurposeResetPassword})
	code := f.mailer.lastCode(t)
	if err := f.svc.ResetPassword(ctx, ResetPasswordRequest{Email: "adminonly@wapro.test", Code: code, NewPassword: "newpassword123"}); err != nil {
		t.Fatalf("reset: %v", err)
	}
	if _, _, err := f.svc.AuthenticateToken(ctx, access); !errors.Is(err, ErrInvalidToken) {
		t.Fatalf("workspace access token must be rejected after an admin-only reset, got %v", err)
	}
	if _, _, _, err := f.svc.RefreshToken(refresh); !errors.Is(err, ErrInvalidToken) {
		t.Fatalf("workspace refresh token must be rejected after an admin-only reset, got %v", err)
	}
}

func TestGoogleLinkWithBlankStatusIsRejectedWithoutChanges(t *testing.T) {
	ctx := context.Background()
	hash, _ := bcrypt.GenerateFromPassword([]byte("password123"), bcrypt.MinCost)
	user := &models.User{BaseModel: models.BaseModel{ID: 1}, TenantID: 1, Email: "blank@gmail.com", Password: string(hash), Role: "owner"}
	f := newAuthFixture(t, true, user)
	f.svc.SetGoogleAuth(&fakeGoogleVerifier{identities: map[string]*GoogleIdentity{
		"tok": {Subject: "g-14", Email: "blank@gmail.com"},
	}}, nil)
	if _, err := f.svc.SignInWithGoogle(ctx, GoogleSignInRequest{IDToken: "tok"}); !errors.Is(err, ErrTenantInactive) {
		t.Fatalf("expected ErrTenantInactive, got %v", err)
	}
	if u := f.users.users[1]; u.Password != string(hash) || u.GoogleSub != nil {
		t.Fatalf("a blank-status account must not be modified: %+v", u)
	}
}

func TestGoogleSignInIssuesAdminSessionOnlyForTheCheckedAdmin(t *testing.T) {
	ctx := context.Background()
	sub := "g-15"
	user := &models.User{BaseModel: models.BaseModel{ID: 1}, TenantID: 1, Email: "boss@gmail.com", GoogleSub: &sub, EmailVerified: true, Status: "active", Role: "owner"}
	f := newAuthFixture(t, true, user)
	f.identity.admins = []*models.AdminUser{
		{BaseModel: models.BaseModel{ID: 3}, Email: "boss@gmail.com", TenantID: uintPtr(2), IsActive: true},
		{BaseModel: models.BaseModel{ID: 4}, Email: "boss@gmail.com", TenantID: uintPtr(1), IsActive: true},
	}
	f.svc.SetGoogleAuth(&fakeGoogleVerifier{identities: map[string]*GoogleIdentity{
		"tok": {Subject: sub, Email: "boss@gmail.com"},
	}}, nil)
	res, err := f.svc.SignInWithGoogle(ctx, GoogleSignInRequest{IDToken: "tok"})
	if err != nil {
		t.Fatalf("sign-in: %v", err)
	}
	if res.AdminToken == "" || len(f.identity.sessions) != 1 || f.identity.sessions[0] != 4 {
		t.Fatalf("expected one session for admin 4, got token=%q sessions=%v", res.AdminToken, f.identity.sessions)
	}
}

func TestGoogleAdminSessionIsNotIssuedForAStaleSignIn(t *testing.T) {
	ctx := context.Background()
	sub := "g-16"
	user := &models.User{BaseModel: models.BaseModel{ID: 1}, TenantID: 1, Email: "stale@gmail.com", GoogleSub: &sub, EmailVerified: true, Status: "active", Role: "owner"}
	f := newAuthFixture(t, true, user)
	f.identity.admins = []*models.AdminUser{{BaseModel: models.BaseModel{ID: 4}, Email: "stale@gmail.com", TenantID: uintPtr(1), IsActive: true}}
	// A reset commits between the sign-in's checks and the session insert.
	created, err := f.identity.CreateAdminSessionFor(ctx, repositories.AdminSessionGrant{
		UserID: 1, Subject: sub, CredentialVersion: 0, AdminUserID: 4, TenantID: 1, Email: "stale@gmail.com",
	}, &models.AdminSession{})
	if err != nil || !created {
		t.Fatalf("a current grant should create a session: created=%v err=%v", created, err)
	}
	f.users.users[1].CredentialVersion++
	created, err = f.identity.CreateAdminSessionFor(ctx, repositories.AdminSessionGrant{
		UserID: 1, Subject: sub, CredentialVersion: 0, AdminUserID: 4, TenantID: 1, Email: "stale@gmail.com",
	}, &models.AdminSession{})
	if err != nil || created {
		t.Fatalf("a grant from before the reset must not create a session: created=%v err=%v", created, err)
	}
}

// resetAfterLinkRepo simulates a password reset that commits right after a Google link.
type resetAfterLinkRepo struct{ *memIdentityRepo }

func (r resetAfterLinkRepo) LinkGoogle(ctx context.Context, link repositories.GoogleLink) (*models.User, error) {
	linked, err := r.memIdentityRepo.LinkGoogle(ctx, link)
	if err == nil {
		r.users.users[link.UserID].CredentialVersion++
	}
	return linked, err
}

func TestGoogleLinkSignsWithTheLinkedSnapshotNotALaterReset(t *testing.T) {
	ctx := context.Background()
	user := &models.User{BaseModel: models.BaseModel{ID: 1}, TenantID: 1, Email: "race@gmail.com", EmailVerified: true, Status: "active", Role: "owner"}
	f := newAuthFixture(t, true, user)
	f.identity.admins = []*models.AdminUser{{BaseModel: models.BaseModel{ID: 4}, Email: "race@gmail.com", TenantID: uintPtr(1), IsActive: true}}
	f.svc.SetIdentityRepository(resetAfterLinkRepo{f.identity})
	f.svc.SetGoogleAuth(&fakeGoogleVerifier{identities: map[string]*GoogleIdentity{
		"tok": {Subject: "g-17", Email: "race@gmail.com"},
	}}, nil)
	res, err := f.svc.SignInWithGoogle(ctx, GoogleSignInRequest{IDToken: "tok"})
	if err != nil {
		t.Fatalf("sign-in: %v", err)
	}
	if _, _, err := f.svc.AuthenticateToken(ctx, res.Token); !errors.Is(err, ErrInvalidToken) {
		t.Fatal("the access token must carry the pre-reset credential version and be rejected after the reset")
	}
	if res.AdminToken != "" || len(f.identity.sessions) != 0 {
		t.Fatalf("no admin session may be issued across the reset: token=%q sessions=%v", res.AdminToken, f.identity.sessions)
	}
}

func TestValidGoogleSubjectBoundaries(t *testing.T) {
	cases := map[string]bool{
		"":                       false,
		"1234567890":             true,
		strings.Repeat("9", 255): true,
		strings.Repeat("9", 256): false,
		"12 34":                  false,
		"1234\t":                 false,
		"12\u00e934":             false,
	}
	for sub, want := range cases {
		if got := validGoogleSubject(sub); got != want {
			t.Errorf("validGoogleSubject(%q) = %v, want %v", sub, got, want)
		}
	}
}
