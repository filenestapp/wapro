package repositories

import (
	"context"
	"errors"
	"strings"
	"time"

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
	MoveUserToTenant(ctx context.Context, userID, fromTenantID, toTenantID uint) (bool, error)
	// MarkAccountEmailVerified consumes a verify_email code and marks the account verified in one
	// transaction. ErrCodeNotConsumable: the code was used, replaced or expired meanwhile;
	// ErrLinkIdentityChanged: the account no longer has that email in that workspace.
	MarkAccountEmailVerified(ctx context.Context, ref CodeRef, tenantID, userID uint, email string) error
}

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
	return r.quiet(ctx).Transaction(func(tx *gorm.DB) error {
		if admin != nil {
			if err := tx.Create(admin).Error; err != nil {
				return err
			}
		}
		return tx.Create(owner).Error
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

func (r *authIdentityRepository) MoveUserToTenant(ctx context.Context, userID, fromTenantID, toTenantID uint) (bool, error) {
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
