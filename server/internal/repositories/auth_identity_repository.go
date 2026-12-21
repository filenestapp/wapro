package repositories

import (
	"context"
	"database/sql"
	"errors"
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

// ErrCodeNotConsumable is returned when a code issuance was replaced, consumed, expired or locked
// between being read and being consumed.
var ErrCodeNotConsumable = errors.New("verification code is no longer valid")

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
	FindRecovery(context.Context, string) (*models.AccountEmailRecovery, error)
	IssueAccountCode(context.Context, AccountCodeIssue) (time.Time, error)
	ChangeAccountEmail(context.Context, AccountEmailChange) error
	// IssueCode replaces the code for email+purpose unless one was sent within cooldown.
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
	// AdminIdentityTaken reports whether any admin user (active or not) has this email or username
	// under the database's own comparison rules, i.e. whether creating one would collide.
	AdminIdentityTaken(ctx context.Context, email string) (bool, error)
	// ResetCredentials consumes the code and resets every identity using the email in one
	// transaction. It returns ErrCodeNotConsumable or ErrNoIdentityForEmail (rolling back) on failure.
	ResetCredentials(ctx context.Context, reset CredentialReset) error
	// LinkGoogle locks and revalidates the user (same email, workspace, active, no other Google
	// link) and links the subject; linking the same subject again is a no-op success. It returns
	// ErrLinkIdentityChanged, ErrLinkAmbiguous or ErrLinkAccountInactive without writing anything.
	// On success it returns the user as committed by the link transaction.
	LinkGoogle(ctx context.Context, link GoogleLink) (*models.User, error)
	TouchLastLogin(ctx context.Context, userID uint, at time.Time) error
	// CreateOwnerIdentities inserts a new workspace's admin (when not nil) and owner user in one
	// transaction, so a concurrent password reset sees both identities or neither.
	CreateOwnerIdentities(ctx context.Context, admin *models.AdminUser, owner *models.User) error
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
	// transaction. ErrCodeNotConsumable: the code was used, replaced or expired meanwhile;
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
	// email, by database collation as the transaction checks it.
	AttachEmailTaken(ctx context.Context, email string, exceptAdminID uint) (bool, error)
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
	db := r.db.WithContext(ctx)
	// LOWER() as a password login compares, in case the column's collation is case-sensitive.
	var users int64
	if err := db.Model(&models.User{}).Where("email = ? OR LOWER(email) = ?", email, strings.ToLower(email)).
		Count(&users).Error; err != nil || users > 0 {
		return users > 0, err
	}
	var admins int64
	err := db.Model(&models.AdminUser{}).Where("(email = ? OR username = ?) AND id <> ?", email, email, exceptAdminID).Count(&admins).Error
	return admins > 0, err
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
	db := r.quiet(ctx)
	// The cooldown is per email across purposes: a register and a reset code for the same
	// address cannot both be sent within one cooldown window.
	var recent models.EmailVerificationCode
	err := db.Where("email = ? AND purpose <> ? AND last_sent_at > ?", email, purpose, now.Add(-cooldown)).
		Order("last_sent_at DESC").Take(&recent).Error
	if err == nil {
		return recent.LastSentAt.Add(cooldown), ErrCodeCooldown
	}
	if !errors.Is(err, gorm.ErrRecordNotFound) {
		return time.Time{}, err
	}
	res := db.Model(&models.EmailVerificationCode{}).
		Where("email = ? AND purpose = ? AND last_sent_at <= ?", email, purpose, now.Add(-cooldown)).
		Updates(map[string]interface{}{
			"code_hash":    codeHash,
			"issuance":     issuance,
			"expires_at":   expiresAt,
			"attempts":     0,
			"last_sent_at": now,
			"consumed_at":  nil,
			"updated_at":   now,
		})
	if res.Error != nil {
		return time.Time{}, res.Error
	}
	if res.RowsAffected > 0 {
		return time.Time{}, nil
	}

	existing, err := r.FindCode(ctx, email, purpose)
	if err != nil {
		return time.Time{}, err
	}
	if existing != nil {
		return existing.LastSentAt.Add(cooldown), ErrCodeCooldown
	}

	row := &models.EmailVerificationCode{
		Email:      email,
		Purpose:    purpose,
		CodeHash:   codeHash,
		Issuance:   issuance,
		ExpiresAt:  expiresAt,
		LastSentAt: now,
	}
	if err := db.Create(row).Error; err != nil {
		// A concurrent request created the row first; treat it as a cooldown hit.
		if errors.Is(err, gorm.ErrDuplicatedKey) || isDuplicateEntryError(err) {
			return now.Add(cooldown), ErrCodeCooldown
		}
		return time.Time{}, err
	}
	return time.Time{}, nil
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

// lockCode takes the row lock on a code issuance so that the expiry check below uses a time read
// after any lock wait.
func lockCode(tx *gorm.DB, ref CodeRef) error {
	var row models.EmailVerificationCode
	err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).Select("id").Where("id = ?", ref.ID).Take(&row).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return ErrCodeNotConsumable
	}
	return err
}

// consumableCode matches this exact issuance while unused, below the attempt ceiling and
// unexpired. Call it after lockCode in the same transaction.
func consumableCode(tx *gorm.DB, ref CodeRef) *gorm.DB {
	return tx.Model(&models.EmailVerificationCode{}).
		Where("id = ? AND issuance = ? AND consumed_at IS NULL AND attempts < ? AND expires_at > ?",
			ref.ID, ref.Issuance, ref.MaxAttempts, time.Now().UTC())
}

func consumeLockedCode(tx *gorm.DB, ref CodeRef) (bool, error) {
	if err := lockCode(tx, ref); err != nil {
		if errors.Is(err, ErrCodeNotConsumable) {
			return false, nil
		}
		return false, err
	}
	res := consumableCode(tx, ref).UpdateColumn("consumed_at", time.Now().UTC())
	return res.RowsAffected > 0, res.Error
}

func (r *authIdentityRepository) RecordFailedAttempt(ctx context.Context, ref CodeRef) (bool, error) {
	recorded := false
	err := r.quiet(ctx).Transaction(func(tx *gorm.DB) error {
		if err := lockCode(tx, ref); err != nil {
			if errors.Is(err, ErrCodeNotConsumable) {
				return nil
			}
			return err
		}
		res := consumableCode(tx, ref).UpdateColumn("attempts", gorm.Expr("attempts + 1"))
		recorded = res.RowsAffected > 0
		return res.Error
	})
	return recorded, err
}

func (r *authIdentityRepository) ConsumeCode(ctx context.Context, ref CodeRef) (bool, error) {
	consumed := false
	err := r.quiet(ctx).Transaction(func(tx *gorm.DB) error {
		var err error
		consumed, err = consumeLockedCode(tx, ref)
		return err
	})
	return consumed, err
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
	return strings.ToLower(strings.TrimSpace(a)) == strings.ToLower(strings.TrimSpace(b))
}

func (r *authIdentityRepository) FindUsersByEmail(ctx context.Context, email string) ([]*models.User, error) {
	return findUsersByEmail(r.db.WithContext(ctx), email)
}

func findUsersByEmail(db *gorm.DB, email string) ([]*models.User, error) {
	var rows []*models.User
	if err := db.Where("email = ?", email).Find(&rows).Error; err != nil {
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
	return findAdminUsersByEmail(r.db.WithContext(ctx), email)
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
	if err := db.Where("email = ?", email).Find(&admins).Error; err != nil {
		return false, err
	}
	for _, a := range admins {
		if RecoverableAdmin(a, email) {
			return true, nil
		}
	}
	return false, nil
}

func (r *authIdentityRepository) AdminIdentityTaken(ctx context.Context, email string) (bool, error) {
	var count int64
	err := r.db.WithContext(ctx).Model(&models.AdminUser{}).
		Where("email = ? OR username = ?", email, email).Count(&count).Error
	return count > 0, err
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
	return r.quiet(ctx).Transaction(func(tx *gorm.DB) error {
		// Lock and resolve the identities first, then lock the code and check it against the
		// current time, so neither a lock wait nor a concurrent email change can slip through.
		users, err := findUsersByEmail(tx.Clauses(clause.Locking{Strength: "UPDATE"}), reset.Email)
		if err != nil {
			return err
		}
		var admins []*models.AdminUser
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).Where("email = ?", reset.Email).Find(&admins).Error; err != nil {
			return err
		}
		var userIDs, adminIDs []uint
		for _, u := range users {
			userIDs = append(userIDs, u.ID)
		}
		// Every workspace of an account being reset has its extension tokens invalidated, including
		// seats, whether the account is a workspace user or a workspace admin.
		tenantIDs := map[uint]struct{}{}
		for _, u := range users {
			if u.TenantID != 0 {
				tenantIDs[u.TenantID] = struct{}{}
			}
		}
		for _, a := range admins {
			if RecoverableAdmin(a, reset.Email) {
				adminIDs = append(adminIDs, a.ID)
				tenantIDs[*a.TenantID] = struct{}{}
			}
		}
		consumed, err := consumeLockedCode(tx, reset.Code)
		if err != nil {
			return err
		}
		if !consumed {
			return ErrCodeNotConsumable
		}
		if len(userIDs) == 0 && len(adminIDs) == 0 {
			return ErrNoIdentityForEmail
		}
		if len(userIDs) > 0 {
			if err := tx.Model(&models.User{}).Where("id IN ?", userIDs).Updates(map[string]interface{}{
				"password":       reset.PasswordHash,
				"email_verified": true,
			}).Error; err != nil {
				return err
			}
			if err := bumpCredentialVersion(tx, "id IN ?", userIDs).Error; err != nil {
				return err
			}
		}
		for tid := range tenantIDs {
			q := bumpCredentialVersion
			if len(userIDs) > 0 {
				if err := q(tx, "tenant_id = ? AND id NOT IN ?", tid, userIDs).Error; err != nil {
					return err
				}
			} else if err := q(tx, "tenant_id = ?", tid).Error; err != nil {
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
	var linked *models.User
	err := r.quiet(ctx).Transaction(func(tx *gorm.DB) error {
		// snapshot reads the linked user back inside the transaction, so the caller signs tokens
		// with the credential version this link produced and not one a later reset set.
		snapshot := func() error {
			var u models.User
			if err := tx.Where("id = ?", link.UserID).Take(&u).Error; err != nil {
				return err
			}
			linked = &u
			return nil
		}
		var user models.User
		err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).Where("id = ?", link.UserID).Take(&user).Error
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return ErrLinkIdentityChanged
		}
		if err != nil {
			return err
		}
		if user.TenantID != link.TenantID || !sameEmail(user.Email, link.Email) {
			return ErrLinkIdentityChanged
		}
		if user.GoogleSub != nil && *user.GoogleSub != "" && *user.GoogleSub != link.Subject {
			return ErrLinkIdentityChanged
		}
		if !strings.EqualFold(user.Status, "active") {
			return ErrLinkAccountInactive
		}
		// The email must still identify exactly one workspace user.
		others, err := findUsersByEmail(tx.Clauses(clause.Locking{Strength: "UPDATE"}), link.Email)
		if err != nil {
			return err
		}
		for _, o := range others {
			if o.ID != user.ID {
				return ErrLinkAmbiguous
			}
		}
		var tenant models.Tenant
		err = tx.Clauses(clause.Locking{Strength: "SHARE"}).Where("id = ?", link.TenantID).Take(&tenant).Error
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return ErrLinkAccountInactive
		}
		if err != nil {
			return err
		}
		if !tenant.IsActive {
			return ErrLinkAccountInactive
		}
		if user.GoogleSub != nil && *user.GoogleSub == link.Subject {
			return snapshot()
		}

		clear := !user.EmailVerified
		updates := map[string]interface{}{
			"google_sub":     link.Subject,
			"email_verified": true,
		}
		if clear {
			updates["password"] = ""
		}
		if err := tx.Model(&models.User{}).Where("id = ?", user.ID).Updates(updates).Error; err != nil {
			if errors.Is(err, gorm.ErrDuplicatedKey) || isDuplicateEntryError(err) {
				// The subject is already linked to another account.
				return ErrLinkIdentityChanged
			}
			return err
		}
		if !clear {
			return snapshot()
		}
		// The previous holder may have created seats or issued tokens: invalidate every JWT in
		// the workspace, not just the owner's.
		if err := bumpCredentialVersion(tx, "tenant_id = ?", link.TenantID).Error; err != nil {
			return err
		}
		var admins []*models.AdminUser
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).
			Where("tenant_id = ? AND email = ?", link.TenantID, link.Email).Find(&admins).Error; err != nil {
			return err
		}
		var adminIDs []uint
		for _, a := range admins {
			if RecoverableAdmin(a, link.Email) {
				adminIDs = append(adminIDs, a.ID)
			}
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
		return snapshot()
	})
	if err != nil {
		return nil, err
	}
	return linked, nil
}

func (r *authIdentityRepository) CreateOwnerIdentities(ctx context.Context, admin *models.AdminUser, owner *models.User) error {
	return retryOnDeadlock(func() error {
		// A rolled-back attempt may have set the IDs.
		owner.ID = 0
		if admin != nil {
			admin.ID = 0
		}
		return r.createOwnerIdentities(ctx, admin, owner)
	})
}

func (r *authIdentityRepository) createOwnerIdentities(ctx context.Context, admin *models.AdminUser, owner *models.User) error {
	return r.quiet(ctx).Transaction(func(tx *gorm.DB) error {
		// A locking read on the email index (rows and gap), shared with AttachAccountOwner, so a
		// signup and a bind of the same address cannot both create an account identity.
		if strings.TrimSpace(owner.Email) != "" {
			var existing []*models.User
			if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).Where("email = ?", owner.Email).Find(&existing).Error; err != nil {
				return err
			}
			if len(existing) > 0 {
				return ErrEmailInUse
			}
		}
		if admin != nil {
			if err := tx.Create(admin).Error; err != nil {
				return err
			}
		}
		return tx.Create(owner).Error
	}, r.gapLockTx())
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
				res := tx.Model(&current).Update("tenant_id", toTenantID)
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
	err := retryOnDeadlock(func() error {
		owner.ID = 0 // a rolled-back attempt may have set it
		return r.attachAccountOwner(ctx, ref, owner, binder)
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

func (r *authIdentityRepository) attachAccountOwner(ctx context.Context, ref CodeRef, owner *models.User, binder AttachBinder) error {
	return r.quiet(ctx).Transaction(func(tx *gorm.DB) error {
		// Lock order as elsewhere: user rows, then the tenant, then admin rows.
		// Locking reads on the email index also lock the gap (MySQL's default REPEATABLE READ), so
		// a concurrent signup or bind of the same address (in any workspace) waits for this
		// transaction, or one of them is the deadlock victim and retries, instead of creating a
		// second identity.
		var sameAddress []*models.User
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).Where("email = ?", owner.Email).Find(&sameAddress).Error; err != nil {
			return err
		}
		if len(sameAddress) > 0 {
			return ErrEmailInUse
		}
		// The workspace's users: locks out seats joining, moving in or changing role meanwhile.
		var users []*models.User
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).
			Where("tenant_id = ?", owner.TenantID).Find(&users).Error; err != nil {
			return err
		}
		var tenant models.Tenant
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).Where("id = ?", owner.TenantID).Take(&tenant).Error; err != nil {
			return err
		}
		if !tenant.IsActive {
			return ErrAttachNotAllowed
		}
		var active []*models.User
		for _, u := range users {
			if strings.EqualFold(u.Status, "active") {
				active = append(active, u)
			}
			if models.IsAccountOwner(u) {
				return ErrAccountOwnerExists
			}
		}
		var binderAdmin *models.AdminUser
		switch {
		case binder.AdminUserID != 0:
			var a models.AdminUser
			err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).Where("id = ?", binder.AdminUserID).Take(&a).Error
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return ErrAttachNotAllowed
			}
			if err != nil {
				return err
			}
			allowed, err := attachAdminAllowed(tx, &a, owner.TenantID, true)
			if err != nil {
				return err
			}
			if !allowed {
				return ErrAttachNotAllowed
			}
			binderAdmin = &a
		case binder.UserID != 0:
			var caller *models.User
			for _, u := range users {
				if u.ID == binder.UserID {
					caller = u
				}
			}
			if !AttachUserAllowed(caller, active) {
				return ErrAttachNotAllowed
			}
		default:
			return ErrAttachNotAllowed
		}
		admins, err := findAdminUsersByEmailLocked(tx, owner.Email)
		if err != nil {
			return err
		}
		for _, a := range admins {
			if binderAdmin == nil || a.ID != binderAdmin.ID {
				return ErrEmailInUse
			}
		}
		ok, err := consumeLockedCode(tx, ref)
		if err != nil {
			return err
		}
		if !ok {
			return ErrCodeNotConsumable
		}
		if err := RevokeAccountCodes(tx, owner.TenantID); err != nil {
			return err
		}
		if err := tx.Create(owner).Error; err != nil {
			return err
		}
		if binderAdmin != nil && strings.TrimSpace(binderAdmin.Email) == "" {
			if err := tx.Model(&models.AdminUser{}).Where("id = ?", binderAdmin.ID).
				UpdateColumn("email", owner.Email).Error; err != nil {
				return err
			}
		}
		if strings.TrimSpace(tenant.BillingEmail) == "" {
			return tx.Model(&models.Tenant{}).Where("id = ?", tenant.ID).UpdateColumn("billing_email", owner.Email).Error
		}
		return nil
	}, r.gapLockTx())
}

// findAdminUsersByEmailLocked is findAdminUsersByEmail with the rows (and the index gaps) locked.
// Any collation match counts, as for a password login.
func findAdminUsersByEmailLocked(tx *gorm.DB, email string) ([]*models.AdminUser, error) {
	var rows []*models.AdminUser
	err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).Where("email = ? OR username = ?", email, email).Find(&rows).Error
	return rows, err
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
	return r.quiet(ctx).Transaction(func(tx *gorm.DB) error {
		// Lock the account first, then the code, as ResetCredentials does.
		owner, err := findAccountOwner(tx.Clauses(clause.Locking{Strength: "UPDATE"}), tenantID)
		if err != nil {
			return err
		}
		if owner == nil || owner.ID != userID || !sameEmail(owner.Email, email) {
			return ErrLinkIdentityChanged
		}
		consumed, err := consumeLockedCode(tx, ref)
		if err != nil {
			return err
		}
		if !consumed {
			return ErrCodeNotConsumable
		}
		return tx.Model(&models.User{}).Where("id = ?", owner.ID).UpdateColumn("email_verified", true).Error
	})
}
