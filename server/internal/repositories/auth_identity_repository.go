package repositories

import (
	"context"
	"database/sql"
	"errors"
	"slices"
	"strings"
	"time"

	"github.com/go-sql-driver/mysql"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
	gormlogger "gorm.io/gorm/logger"

	"github.com/wa-plus/wa-plus-extension/server/internal/models"
)

// ErrCodeCooldown is returned when a new code is requested before the resend cooldown has passed.
var ErrCodeCooldown = errors.New("verification code resend cooldown")

// ErrCodeNotConsumable is returned when an issuance is missing, replaced, consumed or exhausted.
var ErrCodeNotConsumable = errors.New("verification code is no longer valid")

// ErrCodeExpired identifies an otherwise usable issuance that expired before the write.
var ErrCodeExpired = errors.New("verification code expired during transaction")

// ErrNoIdentityForEmail is returned when a password reset finds no account for the email.
var ErrNoIdentityForEmail = errors.New("no account uses this email")

// ErrLinkIdentityChanged is returned when the account chosen for a Google link changed its email
// or workspace, or was linked to another Google account, after it was looked up.
var ErrLinkIdentityChanged = errors.New("account changed before the google link")

// ErrLinkAmbiguous is returned when more than one workspace user uses the email at link time.
var ErrLinkAmbiguous = errors.New("several accounts use this email")

// ErrLinkAccountInactive is returned when the account or its workspace is not active; nothing is changed.
var ErrLinkAccountInactive = errors.New("account or workspace inactive")

// CodeRef identifies one issuance of a verification code.
type CodeRef struct {
	ID          uint
	Issuance    string
	MaxAttempts int
}

// CredentialReset describes an atomic password reset for every identity using an email.
type CredentialReset struct {
	Code         CodeRef
	Email        string
	PasswordHash string
}

// AdminSessionGrant identifies the sign-in an admin session is issued for. Subject is the
// Google subject for a Google sign-in, empty otherwise.
type AdminSessionGrant struct {
	UserID            uint
	Subject           string
	CredentialVersion uint
	AdminUserID       uint
	TenantID          uint
	Email             string
}

// GoogleLink describes an atomic Google link of a workspace user that was looked up by Email in
// TenantID. If the account's email is still unverified when the link commits, the credentials of
// the account (and the tokens of every seat in its workspace) are replaced: AdminPasswordHash is
// set on the workspace's admin accounts that use the same email.
type GoogleLink struct {
	UserID            uint
	TenantID          uint
	Email             string
	Subject           string
	AdminPasswordHash string
}

// RecoverableAdmin reports whether a public password reset may change this admin account: a
// workspace (tenant) admin whose email equals email exactly. Platform super admins are never
// recoverable through public email recovery.
func RecoverableAdmin(a *models.AdminUser, email string) bool {
	if a == nil || a.IsSuperAdmin || a.Role == "super_admin" {
		return false
	}
	if a.TenantID == nil || *a.TenantID == 0 {
		return false
	}
	return sameEmail(a.Email, email)
}

// AuthIdentityRepository stores email verification codes, Google identity links and
// credential changes. Every write that guards a security decision is conditional.
type AuthIdentityRepository interface {
	SeatInvitationRepository
	FindRecovery(context.Context, string) (*models.AccountEmailRecovery, error)
	IssueAccountCode(context.Context, AccountCodeIssue) (time.Time, error)
	ChangeAccountEmail(context.Context, AccountEmailChange) error
	// IssueCode replaces the code for email+purpose. Public purposes share one mailbox cooldown.
	// On cooldown it returns ErrCodeCooldown and the time when a new code may be requested.
	IssueCode(ctx context.Context, email, purpose, codeHash, issuance string, now, expiresAt time.Time, cooldown time.Duration) (time.Time, error)
	FindCode(ctx context.Context, email, purpose string) (*models.EmailVerificationCode, error)
	// RecordFailedAttempt increments attempts for this exact issuance while it is unused, unexpired
	// and below the attempt ceiling; it reports whether it did.
	RecordFailedAttempt(ctx context.Context, ref CodeRef) (bool, error)
	// ConsumeCode marks this exact issuance used if it is unused, unexpired and below the ceiling.
	ConsumeCode(ctx context.Context, ref CodeRef) (bool, error)
	FindUserByGoogleSub(ctx context.Context, sub string) (*models.User, error)
	// FindUsersByEmail returns workspace users whose email equals email exactly (case-insensitive,
	// not accent-insensitive).
	FindUsersByEmail(ctx context.Context, email string) ([]*models.User, error)
	// FindAdminUsersByEmail returns admin users (active or not) whose email or username equals email exactly.
	FindAdminUsersByEmail(ctx context.Context, email string) ([]*models.AdminUser, error)
	// HasRecoverableIdentity reports whether a password reset for this email would change any
	// account: a workspace user with this exact email or a RecoverableAdmin.
	HasRecoverableIdentity(ctx context.Context, email string) (bool, error)
	// ResetCredentials consumes the code and resets every identity using the email in one
	// transaction. Invalid and expired proofs and missing identities roll back the reset.
	ResetCredentials(ctx context.Context, reset CredentialReset) error
	// LinkGoogle locks and revalidates the user (same email, workspace, active, no other Google
	// link) and links the subject; linking the same subject again is a no-op success. It returns
	// ErrLinkIdentityChanged, ErrLinkAmbiguous or ErrLinkAccountInactive without writing anything.
	// On success it returns the user as committed by the link transaction.
	LinkGoogle(ctx context.Context, link GoogleLink) (*models.User, error)
	TouchLastLogin(ctx context.Context, userID uint, at time.Time) error
	// CreateWorkspace stores a new workspace in one transaction: all of it or nothing. A concurrent
	// password reset sees both identities or neither. ErrCodeNotConsumable, ErrCodeExpired and
	// ErrEmailInUse leave the code unused.
	CreateWorkspace(ctx context.Context, w NewWorkspace) error
	// CreateAdminSessionFor inserts an admin session for a sign-in. In one transaction it locks
	// the workspace user and the admin and inserts only if the user is still active, uses email in
	// tenantID at the grant's credential version (and is linked to the grant's Google subject,
	// when one is given), the workspace is active, and the admin is an active RecoverableAdmin for
	// email in tenantID. It reports whether it did.
	CreateAdminSessionFor(ctx context.Context, grant AdminSessionGrant, session *models.AdminSession) (bool, error)
	// FindAccountOwner returns the workspace's account: its owner user with an email (the
	// lowest id if there are several), or nil when the workspace has none.
	FindAccountOwner(ctx context.Context, tenantID uint) (*models.User, error)
	// MoveUserToTenant moves the user from fromTenantID to toTenantID unless it is an account
	// owner (AccountOwnerCondition) of another workspace; it writes only tenant_id and reports
	// whether the row moved.
	MoveUserToTenant(ctx context.Context, userID, fromTenantID, toTenantID uint, policy *SeatMovePolicy) (bool, error)
	// MarkAccountEmailVerified consumes a verify_email code and marks the account verified in one
	// transaction. ErrCodeNotConsumable and ErrCodeExpired identify stale proofs;
	// ErrLinkIdentityChanged: the account no longer has that email in that workspace.
	MarkAccountEmailVerified(ctx context.Context, ref CodeRef, tenantID, userID uint, email string) error
	// AttachAccountOwner creates owner (a new account owner with a verified email) for a workspace
	// that has none, consuming the code in the same transaction. Under the workspace's locks it
	// re-checks that binder may still bind (AttachBinder), that the workspace has no owner and that
	// no user or other admin identity uses the address. When binder is an admin without an email,
	// it gets owner.Email. ErrAttachNotAllowed, ErrAccountOwnerExists, ErrEmailInUse or
	// ErrCodeNotConsumable roll everything back.
	AttachAccountOwner(ctx context.Context, ref CodeRef, owner *models.User, binder AttachBinder) error
	// AttachAdminAllowed reports whether admin adminUserID may bind for active workspace tenantID
	// (see attachAdminAllowed). The transaction checks again under locks.
	AttachAdminAllowed(ctx context.Context, adminUserID, tenantID uint) (bool, error)
	// AttachEmailTaken reports whether a user or an admin identity other than exceptAdminID uses
	// email under database comparison rules. Zero excludes no admin at signup.
	AttachEmailTaken(ctx context.Context, email string, exceptAdminID uint) (bool, error)
}

// NewWorkspace is a signup. CreateWorkspace fills in the IDs that connect the rows.
type NewWorkspace struct {
	Proof        *CodeRef // the email code to use up, if the signup needs one
	Tenant       *models.Tenant
	Owner        *models.User
	Admin        *models.AdminUser    // optional
	Subscription *models.Subscription // optional
}

// AttachBinder is who binds the account email: an extension user (UserID) or an Admin Portal admin
// (AdminUserID) of owner.TenantID.
type AttachBinder struct {
	UserID      uint
	AdminUserID uint
}

// AttachAdminRole reports whether a tenant admin's role name may bind the account email: "admin"
// only (a viewer or a custom role may not). attachAdminAllowed also refuses a workspace role that
// is named "admin" and so shadows the built-in one.
func AttachAdminRole(a *models.AdminUser) bool {
	return a != nil && !a.IsSuperAdmin && a.IsActive && a.Role == "admin"
}

// attachAdminAllowed: a is an active admin of active workspace tenantID whose effective role is the
// built-in "admin" (no active workspace-defined role of that name overrides it).
// In a transaction (locked) the workspace's roles of that name are read with a locking read, so a
// role created, renamed or activated meanwhile waits for the bind.
func attachAdminAllowed(db *gorm.DB, a *models.AdminUser, tenantID uint, locked bool) (bool, error) {
	if a == nil || a.TenantID == nil || *a.TenantID != tenantID || !AttachAdminRole(a) {
		return false, nil
	}
	q := db.Model(&models.AdminRole{})
	if locked {
		q = q.Clauses(clause.Locking{Strength: "UPDATE"})
	}
	var roles []models.AdminRole
	if err := q.Where("tenant_id = ? AND name = ?", tenantID, a.Role).Find(&roles).Error; err != nil {
		return false, err
	}
	for _, r := range roles {
		if r.IsActive {
			return false, nil
		}
	}
	return true, nil
}

func (r *authIdentityRepository) AttachAdminAllowed(ctx context.Context, adminUserID, tenantID uint) (bool, error) {
	db := r.db.WithContext(ctx)
	var tenant models.Tenant
	err := db.Where("id = ?", tenantID).Take(&tenant).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return false, nil
	}
	if err != nil || !tenant.IsActive {
		return false, err
	}
	var a models.AdminUser
	err = db.Where("id = ?", adminUserID).Take(&a).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	return attachAdminAllowed(db, &a, tenantID, false)
}

func (r *authIdentityRepository) AttachEmailTaken(ctx context.Context, email string, exceptAdminID uint) (bool, error) {
	db := r.quiet(ctx)
	// Include every status and retain the password-login comparison even on
	// case-sensitive databases. Only an ID is needed for this existence check.
	var user models.User
	err := emailCandidates(db.Select("id"), email).Take(&user).Error
	if err == nil {
		return true, nil
	}
	if !errors.Is(err, gorm.ErrRecordNotFound) {
		return false, err
	}
	admins := db.Model(&models.AdminUser{}).Where("email = ? OR username = ?", email, email)
	if exceptAdminID != 0 {
		admins = admins.Where("id <> ?", exceptAdminID)
	}
	var count int64
	err = admins.Count(&count).Error
	return count > 0, err
}

// AttachUserAllowed reports whether extension user u may bind for its workspace, given the
// workspace's active users: only as the workspace's only active user (account owners not counted).
// A seat's role is not trusted for this: it can come along from another workspace when a seat
// moves (BindToTenant keeps it), so shared workspaces bind in the Admin Portal.
func AttachUserAllowed(u *models.User, active []*models.User) bool {
	if u == nil || !strings.EqualFold(u.Status, "active") {
		return false
	}
	seats := 0
	for _, a := range active {
		if models.IsAccountOwner(a) {
			continue
		}
		if a.ID != u.ID {
			return false
		}
		seats++
	}
	return seats == 1
}

var (
	// ErrAccountOwnerExists: the workspace already has an account owner.
	ErrAccountOwnerExists = errors.New("workspace already has an account owner")
	// ErrEmailInUse: a user or admin identity already uses the email.
	ErrEmailInUse = errors.New("email already in use")
	// ErrAttachNotAllowed: the binder may no longer bind for the workspace.
	ErrAttachNotAllowed = errors.New("not allowed to bind the account email")
)

type authIdentityRepository struct {
	db *gorm.DB
}

// NewAuthIdentityRepository creates a GORM-backed AuthIdentityRepository.
func NewAuthIdentityRepository(db *gorm.DB) AuthIdentityRepository {
	return &authIdentityRepository{db: db}
}

// quiet returns a session whose SQL is never logged: these statements carry password hashes,
// code hashes and session tokens, and GORM logs interpolated SQL for slow or failed queries.
func (r *authIdentityRepository) quiet(ctx context.Context) *gorm.DB {
	return r.db.WithContext(ctx).Session(&gorm.Session{Logger: gormlogger.Discard})
}

func (r *authIdentityRepository) IssueCode(ctx context.Context, email, purpose, codeHash, issuance string, now, expiresAt time.Time, cooldown time.Duration) (time.Time, error) {
	c := models.EmailVerificationCode{
		Email: normalizedMailbox(email), Purpose: purpose, CodeHash: codeHash, Issuance: issuance,
		LastSentAt: now, ExpiresAt: expiresAt,
	}
	budget := publicMailboxKey(c.Email)
	keys := []string{mailboxLockKey(c.Email), budget}
	var retry time.Time
	start := time.Now()
	err := r.mailboxTransaction(ctx, keys, func(tx *gorm.DB) error {
		retry = time.Time{}
		rows, err := lockIssueCodes(tx, c.Email, c.Purpose)
		if err != nil {
			return err
		}
		// Match DATETIME(3) precision without rounding the issuance into the future.
		sentAt := now.Add(time.Since(start)).Truncate(time.Millisecond)
		// Charged for every request, so a refusal does not tell whether the address has an account.
		retry, err = chargeMailbox(tx, budget, sentAt, cooldown)
		if err != nil {
			return err
		}
		retry, err = issueMailboxCode(tx, rows, c, sentAt, cooldown)
		return err
	})
	return retry, err
}

func lockIssueCodes(tx *gorm.DB, email, purpose string) ([]models.EmailVerificationCode, error) {
	purposes := []string{purpose}
	if purpose == models.EmailCodePurposeRegister || purpose == models.EmailCodePurposeResetPassword {
		purposes = []string{models.EmailCodePurposeRegister, models.EmailCodePurposeResetPassword}
	}
	var rows []models.EmailVerificationCode
	err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).
		Where("email = ? AND purpose IN ?", email, purposes).Order("purpose").Find(&rows).Error
	return rows, err
}

func issueMailboxCode(tx *gorm.DB, rows []models.EmailVerificationCode, code models.EmailVerificationCode, now time.Time, cooldown time.Duration) (time.Time, error) {
	var retry time.Time
	var replaceID uint
	for _, row := range rows {
		if until := row.LastSentAt.Add(cooldown); until.After(retry) {
			retry = until
		}
		if row.Purpose == code.Purpose {
			replaceID = row.ID
		}
	}
	if retry.After(now) {
		return retry, ErrCodeCooldown
	}

	expiresAt := now.Add(code.ExpiresAt.Sub(code.LastSentAt))
	if replaceID == 0 {
		code.LastSentAt, code.ExpiresAt = now, expiresAt
		return time.Time{}, tx.Create(&code).Error
	}
	return time.Time{}, tx.Model(&models.EmailVerificationCode{}).Where("id = ?", replaceID).
		Updates(map[string]any{
			"code_hash": code.CodeHash, "issuance": code.Issuance, "expires_at": expiresAt,
			"attempts": 0, "last_sent_at": now, "consumed_at": nil, "updated_at": now,
		}).Error
}

func (r *authIdentityRepository) FindCode(ctx context.Context, email, purpose string) (*models.EmailVerificationCode, error) {
	var row models.EmailVerificationCode
	err := r.quiet(ctx).Where("email = ? AND purpose = ?", email, purpose).First(&row).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &row, nil
}

// lockUsableCode checks the exact issuance and reads the clock after the wait.
func lockUsableCode(tx *gorm.DB, ref CodeRef) (*models.EmailVerificationCode, error) {
	var row models.EmailVerificationCode
	err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).Where("id = ?", ref.ID).Take(&row).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, ErrCodeNotConsumable
	}
	if err != nil {
		return nil, err
	}
	if row.Issuance != ref.Issuance || row.ConsumedAt != nil || row.Attempts >= ref.MaxAttempts {
		return nil, ErrCodeNotConsumable
	}
	if !time.Now().Before(row.ExpiresAt) {
		return nil, ErrCodeExpired
	}
	return &row, nil
}

func consumeLockedCode(tx *gorm.DB, ref CodeRef) error {
	row, err := lockUsableCode(tx, ref)
	if err != nil {
		return err
	}
	return consumeMailboxProof(tx, row)
}

func consumeMailboxProof(tx *gorm.DB, row *models.EmailVerificationCode) error {
	now := time.Now().UTC()
	if !now.Before(row.ExpiresAt) {
		return ErrCodeExpired
	}
	return tx.Model(row).UpdateColumn("consumed_at", now).Error
}

func (r *authIdentityRepository) RecordFailedAttempt(ctx context.Context, ref CodeRef) (bool, error) {
	err := r.mailboxTransaction(ctx, nil, func(tx *gorm.DB) error {
		row, err := lockUsableCode(tx, ref)
		if err != nil {
			return err
		}
		return tx.Model(row).UpdateColumn("attempts", gorm.Expr("attempts + 1")).Error
	})
	return err == nil, ignoreStaleCode(err)
}

func (r *authIdentityRepository) ConsumeCode(ctx context.Context, ref CodeRef) (bool, error) {
	err := r.mailboxTransaction(ctx, nil, func(tx *gorm.DB) error { return consumeLockedCode(tx, ref) })
	return err == nil, ignoreStaleCode(err)
}

func ignoreStaleCode(err error) error {
	if errors.Is(err, ErrCodeNotConsumable) {
		return nil
	}
	return err
}

func (r *authIdentityRepository) FindUserByGoogleSub(ctx context.Context, sub string) (*models.User, error) {
	var user models.User
	err := r.db.WithContext(ctx).Where("google_sub = ?", sub).First(&user).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	// utf8mb4_bin pads trailing spaces when comparing: a match that is not byte-for-byte is a
	// malformed legacy row that would collide on the unique index, so report a conflict.
	if user.GoogleSub == nil || *user.GoogleSub != sub {
		return nil, ErrLinkIdentityChanged
	}
	return &user, nil
}

func sameEmail(a, b string) bool {
	return normalizedMailbox(a) == normalizedMailbox(b)
}

func (r *authIdentityRepository) FindUsersByEmail(ctx context.Context, email string) ([]*models.User, error) {
	return findUsersByEmail(r.quiet(ctx), email)
}

func findUsersByEmail(db *gorm.DB, email string) ([]*models.User, error) {
	var rows []*models.User
	if err := emailCandidates(db, email).Find(&rows).Error; err != nil {
		return nil, err
	}
	out := rows[:0]
	for _, u := range rows {
		if sameEmail(u.Email, email) {
			out = append(out, u)
		}
	}
	return out, nil
}

func (r *authIdentityRepository) FindAdminUsersByEmail(ctx context.Context, email string) ([]*models.AdminUser, error) {
	return findAdminUsersByEmail(r.quiet(ctx), email)
}

func (r *authIdentityRepository) HasRecoverableIdentity(ctx context.Context, email string) (bool, error) {
	db := r.db.WithContext(ctx)
	users, err := findUsersByEmail(db, email)
	if err != nil {
		return false, err
	}
	if len(users) > 0 {
		return true, nil
	}
	var admins []*models.AdminUser
	if err := emailCandidates(db, email).Find(&admins).Error; err != nil {
		return false, err
	}
	for _, a := range admins {
		if RecoverableAdmin(a, email) {
			return true, nil
		}
	}
	return false, nil
}

func findAdminUsersByEmail(db *gorm.DB, email string) ([]*models.AdminUser, error) {
	var rows []*models.AdminUser
	if err := db.Where("email = ? OR username = ?", email, email).Find(&rows).Error; err != nil {
		return nil, err
	}
	out := rows[:0]
	for _, a := range rows {
		if sameEmail(a.Email, email) || sameEmail(a.Username, email) {
			out = append(out, a)
		}
	}
	return out, nil
}

func revokeAdminCredentials(tx *gorm.DB, adminUserIDs []uint) error {
	if len(adminUserIDs) == 0 {
		return nil
	}
	if err := tx.Model(&models.AdminSession{}).
		Where("admin_user_id IN ? AND is_active = ?", adminUserIDs, true).
		UpdateColumn("is_active", false).Error; err != nil {
		return err
	}
	return tx.Model(&models.AdminAPIKey{}).
		Where("admin_user_id IN ? AND is_active = ?", adminUserIDs, true).
		UpdateColumn("is_active", false).Error
}

func bumpCredentialVersion(tx *gorm.DB, where string, args ...interface{}) *gorm.DB {
	return tx.Model(&models.User{}).Where(where, args...).
		UpdateColumn("credential_version", gorm.Expr("credential_version + 1"))
}

func (r *authIdentityRepository) ResetCredentials(ctx context.Context, reset CredentialReset) error {
	return r.mailboxTransaction(ctx, []string{mailboxLockKey(reset.Email)}, func(tx *gorm.DB) error {
		// Discover which workspaces may need revocation, including an admin-only
		// recovery. Validate this set after locking users, tenants and admins.
		adminScope, err := mailboxEmailScope(tx, "admin_users", reset.Email)
		if err != nil {
			return err
		}
		expectedUsers, err := findUsersByEmail(tx, reset.Email)
		if err != nil {
			return err
		}
		var expectedAdmins []models.AdminUser
		if err := adminScope(tx).Find(&expectedAdmins).Error; err != nil {
			return err
		}
		var tenantIDs []uint
		for _, user := range expectedUsers {
			if user.TenantID != 0 {
				tenantIDs = append(tenantIDs, user.TenantID)
			}
		}
		for _, admin := range expectedAdmins {
			if RecoverableAdmin(&admin, reset.Email) {
				tenantIDs = append(tenantIDs, *admin.TenantID)
			}
		}
		slices.Sort(tenantIDs)
		tenantIDs = slices.Compact(tenantIDs)
		userScopes, err := mailboxUserScopes(tx, reset.Email, tenantIDs)
		if err != nil {
			return err
		}
		users, err := lockMailboxRows[models.User](tx, userScopes...)
		if err != nil {
			return err
		}
		if len(tenantIDs) != 0 {
			var tenants []uint
			if err := tx.Model(&models.Tenant{}).Clauses(clause.Locking{Strength: "UPDATE"}).
				Where("id IN ?", tenantIDs).Order("id").Pluck("id", &tenants).Error; err != nil {
				return err
			}
		}
		admins, err := lockMailboxRows[models.AdminUser](tx, adminScope)
		if err != nil {
			return err
		}
		affectedTenants := make(map[uint]bool)
		addTenant := func(id uint) error {
			if id == 0 {
				return nil
			}
			if _, locked := slices.BinarySearch(tenantIDs, id); !locked {
				return errMailboxScopeChanged
			}
			affectedTenants[id] = true
			return nil
		}
		var userIDs, adminIDs []uint
		for _, user := range users {
			if sameEmail(user.Email, reset.Email) {
				userIDs = append(userIDs, user.ID)
				if err := addTenant(user.TenantID); err != nil {
					return err
				}
			}
		}
		for _, admin := range admins {
			if RecoverableAdmin(&admin, reset.Email) {
				adminIDs = append(adminIDs, admin.ID)
				if err := addTenant(*admin.TenantID); err != nil {
					return err
				}
			}
		}

		proof, err := lockUsableCode(tx, reset.Code)
		if err != nil {
			return err
		}
		if proof.Purpose != models.EmailCodePurposeResetPassword || !sameEmail(proof.Email, reset.Email) {
			return ErrCodeNotConsumable
		}
		if len(userIDs) == 0 && len(adminIDs) == 0 {
			return ErrNoIdentityForEmail
		}
		if err := consumeMailboxProof(tx, proof); err != nil {
			return err
		}
		if len(userIDs) > 0 {
			if err := tx.Model(&models.User{}).Where("id IN ?", userIDs).Updates(map[string]any{
				"password": reset.PasswordHash, "email_verified": true,
			}).Error; err != nil {
				return err
			}
		}
		var versionIDs []uint
		for _, user := range users {
			if affectedTenants[user.TenantID] || sameEmail(user.Email, reset.Email) {
				versionIDs = append(versionIDs, user.ID)
			}
		}
		if len(versionIDs) > 0 {
			if err := bumpCredentialVersion(tx, "id IN ?", versionIDs).Error; err != nil {
				return err
			}
		}
		if len(adminIDs) > 0 {
			if err := tx.Model(&models.AdminUser{}).Where("id IN ?", adminIDs).
				UpdateColumn("password_hash", reset.PasswordHash).Error; err != nil {
				return err
			}
		}
		return revokeAdminCredentials(tx, adminIDs)
	})
}

func (r *authIdentityRepository) LinkGoogle(ctx context.Context, link GoogleLink) (*models.User, error) {
	var linked models.User
	err := r.mailboxTransaction(ctx, []string{mailboxLockKey(link.Email)}, func(tx *gorm.DB) error {
		// Lock the candidate email range at REPEATABLE READ as well as the workspace.
		// The range protects the exact-match decision from concurrent identity
		// mutations that do not use the mailbox row.
		userScopes, err := mailboxUserScopes(tx, link.Email, []uint{link.TenantID})
		if err != nil {
			return err
		}
		users, err := lockMailboxRows[models.User](tx, userScopes...)
		if err != nil {
			return err
		}
		var user *models.User
		for i := range users {
			if users[i].ID == link.UserID {
				user = &users[i]
				break
			}
		}
		if user == nil || user.TenantID != link.TenantID || !sameEmail(user.Email, link.Email) ||
			(user.GoogleSub != nil && *user.GoogleSub != "" && *user.GoogleSub != link.Subject) {
			return ErrLinkIdentityChanged
		}
		if !strings.EqualFold(user.Status, "active") {
			return ErrLinkAccountInactive
		}
		for _, other := range users {
			if other.ID != user.ID && sameEmail(other.Email, link.Email) {
				return ErrLinkAmbiguous
			}
		}
		var tenant models.Tenant
		err = tx.Clauses(clause.Locking{Strength: "UPDATE"}).Where("id = ?", link.TenantID).Take(&tenant).Error
		if errors.Is(err, gorm.ErrRecordNotFound) || (err == nil && !tenant.IsActive) {
			return ErrLinkAccountInactive
		}
		if err != nil {
			return err
		}
		if user.GoogleSub != nil && *user.GoogleSub == link.Subject {
			linked = *user
			return nil
		}

		clear := !user.EmailVerified
		var adminIDs, versionIDs []uint
		if clear {
			adminScope, err := mailboxEmailScope(tx, "admin_users", link.Email)
			if err != nil {
				return err
			}
			admins, err := lockMailboxRows[models.AdminUser](tx, func(db *gorm.DB) *gorm.DB {
				return adminScope(db.Where("tenant_id = ?", link.TenantID))
			})
			if err != nil {
				return err
			}
			for _, admin := range admins {
				if RecoverableAdmin(&admin, link.Email) {
					adminIDs = append(adminIDs, admin.ID)
				}
			}
			for _, member := range users {
				if member.TenantID == link.TenantID {
					versionIDs = append(versionIDs, member.ID)
				}
			}
		}
		updates := map[string]any{"google_sub": link.Subject, "email_verified": true}
		if clear {
			updates["password"] = ""
		}
		if err := tx.Model(user).Updates(updates).Error; err != nil {
			if IsDuplicateKey(err) {
				return ErrLinkIdentityChanged
			}
			return err
		}
		if clear {
			if err := bumpCredentialVersion(tx, "id IN ?", versionIDs).Error; err != nil {
				return err
			}
			if len(adminIDs) > 0 {
				if err := tx.Model(&models.AdminUser{}).Where("id IN ?", adminIDs).
					UpdateColumn("password_hash", link.AdminPasswordHash).Error; err != nil {
					return err
				}
			}
			if err := revokeAdminCredentials(tx, adminIDs); err != nil {
				return err
			}
		}
		// Use a current read for the version committed by this link.
		return tx.Clauses(clause.Locking{Strength: "UPDATE"}).Where("id = ?", user.ID).Take(&linked).Error
	})
	if err != nil {
		return nil, err
	}
	return &linked, nil
}

func (r *authIdentityRepository) CreateWorkspace(ctx context.Context, w NewWorkspace) error {
	owner := w.Owner
	return r.mailboxTransaction(ctx, []string{mailboxLockKey(owner.Email)}, func(tx *gorm.DB) error {
		// A rolled-back attempt may have assigned IDs.
		w.Tenant.ID, w.Tenant.AdminUserID, owner.ID = 0, nil, 0
		emailScope, err := mailboxEmailScope(tx, "users", owner.Email)
		if err != nil {
			return err
		}
		users, err := lockMailboxRows[models.User](tx, emailScope)
		if err != nil {
			return err
		}
		if len(users) != 0 {
			return ErrEmailInUse
		}
		admins, err := lockMailboxRows[models.AdminUser](tx, mailboxAdminScopes(owner.Email, 0)...)
		if err != nil {
			return err
		}
		if len(admins) != 0 {
			return ErrEmailInUse
		}
		if w.Proof != nil {
			if err := consumeLockedCode(tx, *w.Proof); err != nil {
				return err
			}
		}
		if err := tx.Create(w.Tenant).Error; err != nil {
			return err
		}
		owner.TenantID = w.Tenant.ID
		if err := tx.Create(owner).Error; err != nil {
			return err
		}
		if w.Admin != nil {
			w.Admin.ID, w.Admin.TenantID = 0, &w.Tenant.ID
			if err := tx.Create(w.Admin).Error; err != nil {
				return err
			}
			if err := tx.Model(w.Tenant).Update("admin_user_id", w.Admin.ID).Error; err != nil {
				return err
			}
		}
		if w.Subscription != nil {
			w.Subscription.ID, w.Subscription.TenantID = 0, w.Tenant.ID
			return tx.Create(w.Subscription).Error
		}
		return nil
	})
}

func (r *authIdentityRepository) TouchLastLogin(ctx context.Context, userID uint, at time.Time) error {
	return r.db.WithContext(ctx).Model(&models.User{}).Where("id = ?", userID).UpdateColumn("last_login_at", at).Error
}

func (r *authIdentityRepository) CreateAdminSessionFor(ctx context.Context, grant AdminSessionGrant, session *models.AdminSession) (bool, error) {
	adminUserID, tenantID, email := grant.AdminUserID, grant.TenantID, grant.Email
	created := false
	err := r.quiet(ctx).Transaction(func(tx *gorm.DB) error {
		// Same lock order as reset and link: user rows, then the tenant, then admin rows.
		var user models.User
		err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).Where("id = ?", grant.UserID).Take(&user).Error
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil
		}
		if err != nil {
			return err
		}
		if !strings.EqualFold(user.Status, "active") || user.TenantID != tenantID || !sameEmail(user.Email, email) ||
			user.CredentialVersion != grant.CredentialVersion {
			return nil
		}
		if grant.Subject != "" && (user.GoogleSub == nil || *user.GoogleSub != grant.Subject) {
			return nil
		}
		var tenant models.Tenant
		err = tx.Clauses(clause.Locking{Strength: "SHARE"}).Where("id = ?", tenantID).Take(&tenant).Error
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil
		}
		if err != nil {
			return err
		}
		if !tenant.IsActive {
			return nil
		}
		var admin models.AdminUser
		err = tx.Clauses(clause.Locking{Strength: "UPDATE"}).Where("id = ?", adminUserID).Take(&admin).Error
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil
		}
		if err != nil {
			return err
		}
		if !admin.IsActive || !RecoverableAdmin(&admin, email) || *admin.TenantID != tenantID {
			return nil
		}
		session.AdminUserID = admin.ID
		if err := tx.Create(session).Error; err != nil {
			return err
		}
		created = true
		return nil
	})
	return created, err
}

// AccountOwnerCondition is the SQL form of models.IsAccountOwner: role byte-for-byte "owner"
// (a binary string comparison, which unlike MySQL's collations ignores neither case, accents nor
// trailing spaces; NULL counts as empty) and a non-empty email.
const AccountOwnerCondition = "CAST(COALESCE(role, '') AS BINARY) = CAST('owner' AS BINARY) AND COALESCE(email, '') <> ''"

func findAccountOwner(db *gorm.DB, tenantID uint) (*models.User, error) {
	var owner models.User
	err := db.Where("tenant_id = ? AND "+AccountOwnerCondition, tenantID).Order("id ASC").Take(&owner).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &owner, nil
}

// A nil policy preserves the existing path when verification is disabled.
type SeatMovePolicy struct {
	CredentialVersion uint
	VerifiedLimit     int
}

var ErrDestinationFull = errors.New("destination has no available WhatsApp seat")

func (r *authIdentityRepository) MoveUserToTenant(ctx context.Context, userID, fromTenantID, toTenantID uint, policy *SeatMovePolicy) (bool, error) {
	if policy != nil {
		var moved bool
		err := retryOnDeadlock(func() error {
			moved = false
			return r.quiet(ctx).Transaction(func(tx *gorm.DB) error {
				// Follow the bind path's users-before-tenant lock order. Read
				// the owner and usage only after acquiring the destination.
				lock := clause.Locking{Strength: "UPDATE"}
				var current models.User
				err := tx.Clauses(lock).Where("id = ? AND COALESCE(tenant_id,0) = ? AND credential_version = ? AND status = ?", userID, fromTenantID, policy.CredentialVersion, "active").Take(&current).Error
				if errors.Is(err, gorm.ErrRecordNotFound) {
					return nil
				}
				if err != nil {
					return err
				}
				if fromTenantID != toTenantID && models.IsAccountOwner(&current) {
					return nil
				}
				if err := lockSeatDestination(tx, toTenantID); err != nil {
					return err
				}
				if fromTenantID == toTenantID {
					moved = true
					return nil
				}
				var consumes int64
				if err := tx.Model(&models.User{}).Where("id = ? AND "+boundSeatCondition, userID).Count(&consumes).Error; err != nil {
					return err
				}
				if consumes != 0 {
					owner, err := findAccountOwner(tx, toTenantID)
					if err != nil {
						return err
					}
					limit := 1
					if owner != nil && owner.EmailVerified && policy.VerifiedLimit > 0 {
						limit = policy.VerifiedLimit
					}
					used, err := (&userRepository{db: tx}).CountBoundWhatsAppSeatsByTenant(ctx, toTenantID)
					if err != nil {
						return err
					}
					if used >= int64(limit) {
						return ErrDestinationFull
					}
				}
				res := tx.Model(&current).Updates(map[string]any{"tenant_id": toTenantID, "joined_at": time.Now()})
				moved = res.RowsAffected == 1
				return res.Error
			}, r.gapLockTx())
		})
		return moved && err == nil, err
	}
	q := r.db.WithContext(ctx).Model(&models.User{}).Where("id = ? AND COALESCE(tenant_id, 0) = ?", userID, fromTenantID)
	if fromTenantID != 0 && fromTenantID != toTenantID {
		q = q.Where("NOT (" + AccountOwnerCondition + ")")
	}
	res := q.Update("tenant_id", toTenantID)
	return res.RowsAffected > 0 || (res.Error == nil && fromTenantID == toTenantID), res.Error
}

func (r *authIdentityRepository) FindAccountOwner(ctx context.Context, tenantID uint) (*models.User, error) {
	if tenantID == 0 {
		return nil, nil
	}
	return findAccountOwner(r.quiet(ctx), tenantID)
}

func (r *authIdentityRepository) AttachAccountOwner(ctx context.Context, ref CodeRef, owner *models.User, binder AttachBinder) error {
	err := r.mailboxTransaction(ctx, []string{mailboxLockKey(owner.Email)}, func(tx *gorm.DB) error {
		owner.ID = 0 // a rolled-back attempt may have set it
		return r.attachAccountOwner(tx, ref, owner, binder)
	})
	if IsDuplicateKey(err) {
		return ErrEmailInUse
	}
	return err
}

// gapLockTx: the absent-address checks rely on InnoDB next-key locks, which READ COMMITTED does
// not take, so these transactions run at REPEATABLE READ whatever the server's default is.
func (r *authIdentityRepository) gapLockTx() *sql.TxOptions {
	if r.db.Dialector != nil && r.db.Dialector.Name() == "mysql" {
		return &sql.TxOptions{Isolation: sql.LevelRepeatableRead}
	}
	return nil
}

// retryOnDeadlock runs fn again once when InnoDB chose it as a deadlock victim (two transactions
// holding gap locks on the same email both tried to insert); the retry then sees the winner's row.
func retryOnDeadlock(fn func() error) error {
	err := fn()
	if mysqlErrorNumber(err) == 1213 {
		err = fn()
	}
	return err
}

func (r *authIdentityRepository) attachAccountOwner(tx *gorm.DB, ref CodeRef, owner *models.User, binder AttachBinder) error {
	userScopes, err := mailboxUserScopes(tx, owner.Email, []uint{owner.TenantID})
	if err != nil {
		return err
	}
	users, err := lockMailboxRows[models.User](tx, userScopes...)
	if err != nil {
		return err
	}
	var active []*models.User
	var caller *models.User
	ownerExists := false
	for i := range users {
		u := &users[i]
		if u.TenantID != owner.TenantID {
			continue
		}
		if u.ID == binder.UserID {
			caller = u
		}
		if strings.EqualFold(u.Status, "active") {
			active = append(active, u)
		}
		ownerExists = ownerExists || models.IsAccountOwner(u)
	}
	// Include collation and password-login matches in availability. Workspace
	// seats from the other search scope do not reserve an address on their own.
	emailScope, err := mailboxEmailScope(tx, "users", owner.Email)
	if err != nil {
		return err
	}
	reserved, err := mailboxMatchingIDs[models.User](tx.Clauses(clause.Locking{Strength: "UPDATE"}), emailScope)
	if err != nil {
		return err
	}
	taken := len(reserved) != 0

	var tenant models.Tenant
	if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).Where("id = ?", owner.TenantID).Take(&tenant).Error; err != nil {
		return err
	}
	if !tenant.IsActive {
		return ErrAttachNotAllowed
	}
	adminScopes := mailboxAdminScopes(owner.Email, 0)
	if binder.AdminUserID != 0 {
		adminScopes = append(adminScopes, mailboxIDScope(binder.AdminUserID))
	}
	admins, err := lockMailboxRows[models.AdminUser](tx, adminScopes...)
	if err != nil {
		return err
	}
	var binderAdmin *models.AdminUser
	// Every row other than the binder came from the availability search.
	for i := range admins {
		if admins[i].ID == binder.AdminUserID {
			binderAdmin = &admins[i]
		} else {
			taken = true
		}
	}
	if binder.AdminUserID != 0 {
		if binderAdmin == nil {
			return ErrAttachNotAllowed
		}
		allowed, err := attachAdminAllowed(tx, binderAdmin, owner.TenantID, true)
		if err != nil {
			return err
		}
		if !allowed {
			return ErrAttachNotAllowed
		}
	} else if !AttachUserAllowed(caller, active) {
		return ErrAttachNotAllowed
	}
	if ownerExists {
		return ErrAccountOwnerExists
	}
	proof, err := lockUsableCode(tx, ref)
	if err != nil {
		return err
	}
	if taken {
		return ErrEmailInUse
	}
	if err := consumeMailboxProof(tx, proof); err != nil {
		return err
	}
	if err := RevokeAccountCodes(tx, owner.TenantID); err != nil {
		return err
	}
	if err := tx.Create(owner).Error; err != nil {
		return err
	}
	if binderAdmin != nil && strings.TrimSpace(binderAdmin.Email) == "" {
		if err := tx.Model(binderAdmin).UpdateColumn("email", owner.Email).Error; err != nil {
			return err
		}
	}
	if strings.TrimSpace(tenant.BillingEmail) == "" {
		return tx.Model(&models.Tenant{}).Where("id = ?", tenant.ID).UpdateColumn("billing_email", owner.Email).Error
	}
	return nil
}

// IsDuplicateKey reports a unique-index violation (GORM's translated error or MySQL 1062).
func IsDuplicateKey(err error) bool {
	if err == nil {
		return false
	}
	return errors.Is(err, gorm.ErrDuplicatedKey) || mysqlErrorNumber(err) == 1062
}

func mysqlErrorNumber(err error) uint16 {
	var me *mysql.MySQLError
	if errors.As(err, &me) {
		return me.Number
	}
	return 0
}

func (r *authIdentityRepository) MarkAccountEmailVerified(ctx context.Context, ref CodeRef, tenantID, userID uint, email string) error {
	return r.mailboxTransaction(ctx, nil, func(tx *gorm.DB) error {
		// Verification changes no mailbox ownership. Lock the owner before its proof.
		owner, err := findAccountOwner(tx.Clauses(clause.Locking{Strength: "UPDATE"}), tenantID)
		if err != nil {
			return err
		}
		if owner == nil || owner.ID != userID || !sameEmail(owner.Email, email) {
			return ErrLinkIdentityChanged
		}
		if err := consumeLockedCode(tx, ref); err != nil {
			return err
		}
		return tx.Model(&models.User{}).Where("id = ?", owner.ID).UpdateColumn("email_verified", true).Error
	})
}
