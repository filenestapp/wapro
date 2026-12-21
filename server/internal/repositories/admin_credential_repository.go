package repositories

import (
	"context"
	"crypto/sha256"
	"errors"
	"fmt"
	"reflect"
	"slices"
	"strings"
	"time"

	"github.com/wa-plus/wa-plus-extension/server/internal/models"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
	gormlogger "gorm.io/gorm/logger"
)

// Use the same ordered mailbox keys as public issuance, reset and claim.
// Locking a key must never consume or reset its delivery budget.
func lockAdminMailboxes(tx *gorm.DB, before, next *models.AdminUser) error {
	if next != nil && before.Email == next.Email && before.Username == next.Username {
		return nil
	}
	addresses := []string{before.Email, before.Username}
	if next != nil {
		addresses = append(addresses, next.Email, next.Username)
	}
	return LockCredentialMailboxes(tx, addresses...)
}

// LockCredentialMailboxes serializes changes to workspace and admin email
// identities. Acquire these keys before user rows, even on a deadlock retry.
func LockCredentialMailboxes(tx *gorm.DB, addresses ...string) error {
	var keys []string
	for _, raw := range addresses {
		email := strings.ToLower(strings.TrimSpace(raw))
		if strings.Contains(email, "@") {
			keys = append(keys, fmt.Sprintf("%x", sha256.Sum256([]byte(email))))
		}
	}
	slices.Sort(keys)
	for _, key := range slices.Compact(keys) {
		row := models.AccountEmailBudget{MailboxKey: key, SentAt: "[]"}
		if err := tx.Clauses(clause.OnConflict{DoNothing: true}).Create(&row).Error; err != nil {
			return err
		}
	}
	return nil
}

// AdminWriteCredential is the principal accepted by authentication middleware.
type AdminWriteCredential struct {
	User         *models.AdminUser
	APIKey       *models.AdminAPIKey
	SessionToken string
	Authorize    func(*gorm.DB) error
}

func sameAdminCredential(current, expected *models.AdminUser) bool {
	return current.ID == expected.ID && current.IsActive == expected.IsActive &&
		current.PasswordHash == expected.PasswordHash && current.Username == expected.Username &&
		current.Email == expected.Email && current.Role == expected.Role &&
		current.IsSuperAdmin == expected.IsSuperAdmin && reflect.DeepEqual(current.TenantID, expected.TenantID)
}

func lockAdminUsers(tx *gorm.DB, ids []uint) (map[uint]*models.AdminUser, error) {
	var rows []*models.AdminUser
	if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).Where("id IN ?", ids).Order("id").Find(&rows).Error; err != nil {
		return nil, err
	}
	users := make(map[uint]*models.AdminUser, len(rows))
	for _, row := range rows {
		users[row.ID] = row
	}
	return users, nil
}

func (a AdminWriteCredential) originalAdmin() *models.AdminUser {
	if a.APIKey != nil {
		return &a.APIKey.AdminUser
	}
	return a.User
}

func (a AdminWriteCredential) validateAdmin(users map[uint]*models.AdminUser) error {
	expected := a.originalAdmin()
	current := users[expected.ID]
	if current == nil || !current.IsActive || !sameAdminCredential(current, expected) {
		return ErrLinkIdentityChanged
	}
	return nil
}

func (a AdminWriteCredential) lockSession(tx *gorm.DB) error {
	var session models.AdminSession
	err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).
		Where("token = ? AND admin_user_id = ?", a.SessionToken, a.User.ID).Take(&session).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return ErrLinkIdentityChanged
	}
	if err != nil {
		return err
	}
	if session.Token != a.SessionToken || !session.IsActive || !session.ExpiresAt.After(time.Now()) {
		return ErrLinkIdentityChanged
	}
	return nil
}

func sameAPIKeyCredential(current, expected *models.AdminAPIKey) bool {
	return current.ID == expected.ID && current.AdminUserID == expected.AdminUserID &&
		current.KeyHash == expected.KeyHash && current.Permissions == expected.Permissions &&
		current.IsActive == expected.IsActive && reflect.DeepEqual(current.TenantID, expected.TenantID) &&
		sameExpiry(current.ExpiresAt, expected.ExpiresAt)
}

func sameExpiry(a, b *time.Time) bool {
	if a == nil || b == nil {
		return a == b
	}
	return a.Equal(*b)
}

func lockAPIKeys(tx *gorm.DB, ids []uint) (map[uint]*models.AdminAPIKey, error) {
	keys := make(map[uint]*models.AdminAPIKey, len(ids))
	if len(ids) == 0 {
		return keys, nil
	}
	var rows []*models.AdminAPIKey
	if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).Where("id IN ?", ids).Order("id").Find(&rows).Error; err != nil {
		return nil, err
	}
	for _, row := range rows {
		keys[row.ID] = row
	}
	return keys, nil
}

func (a AdminWriteCredential) validateKey(current *models.AdminAPIKey) error {
	if current == nil || !current.IsActive || !sameAPIKeyCredential(current, a.APIKey) ||
		(current.ExpiresAt != nil && !current.ExpiresAt.After(time.Now())) {
		return ErrLinkIdentityChanged
	}
	return nil
}

// WithAdminCredentialWrite locks the actor and target owner before the session
// or API keys. Recheck grants and write only through the transaction callback.
func (r *AdminAPIKeyRepository) WithAdminCredentialWrite(ctx context.Context, actor AdminWriteCredential, tenantID *uint, target *models.AdminAPIKey, write func(*gorm.DB, *models.AdminAPIKey) error) error {
	if actor.originalAdmin() == nil {
		return ErrLinkIdentityChanged
	}
	db := r.db.WithContext(ctx).Session(&gorm.Session{Logger: gormlogger.Discard})
	return retryOnDeadlock(func() error {
		return db.Transaction(func(tx *gorm.DB) error {
			if tenantID != nil {
				var tenant models.Tenant
				if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).Select("id").Where("id = ?", *tenantID).
					Take(&tenant).Error; err != nil {
					return err
				}
			}
			adminIDs := []uint{actor.originalAdmin().ID}
			var keyIDs []uint
			if actor.APIKey != nil {
				keyIDs = append(keyIDs, actor.APIKey.ID)
			}
			if target != nil {
				adminIDs = append(adminIDs, target.AdminUserID)
				keyIDs = append(keyIDs, target.ID)
			}
			admins, err := lockAdminUsers(tx, adminIDs)
			if err != nil {
				return err
			}
			if err := actor.validateAdmin(admins); err != nil {
				return err
			}
			if actor.Authorize != nil {
				if err := actor.Authorize(tx); err != nil {
					return err
				}
			}
			if actor.APIKey == nil {
				if err := actor.lockSession(tx); err != nil {
					return err
				}
			}
			keys, err := lockAPIKeys(tx, keyIDs)
			if err != nil {
				return err
			}
			if actor.APIKey != nil {
				if err := actor.validateKey(keys[actor.APIKey.ID]); err != nil {
					return err
				}
			}
			var current *models.AdminAPIKey
			if target != nil {
				current = keys[target.ID]
				owner := admins[target.AdminUserID]
				if current == nil || owner == nil || !sameAdminCredential(owner, &target.AdminUser) ||
					!sameAPIKeyCredential(current, target) || current.Name != target.Name {
					return ErrLinkIdentityChanged
				}
			}
			return write(tx, current)
		})
	})
}

// LockAdminWriteActor checks the authenticated actor after workspace users and
// tenants have been locked by the caller.
func LockAdminWriteActor(tx *gorm.DB, actor AdminWriteCredential) error {
	if actor.originalAdmin() == nil {
		return ErrLinkIdentityChanged
	}
	admins, err := lockAdminUsers(tx, []uint{actor.originalAdmin().ID})
	if err != nil {
		return err
	}
	return actor.validateProof(tx, admins)
}

func (a AdminWriteCredential) validateProof(tx *gorm.DB, admins map[uint]*models.AdminUser) error {
	if err := a.validateAdmin(admins); err != nil {
		return err
	}
	if a.Authorize != nil {
		if err := a.Authorize(tx); err != nil {
			return err
		}
	}
	if a.APIKey == nil {
		return a.lockSession(tx)
	}
	keys, err := lockAPIKeys(tx, []uint{a.APIKey.ID})
	if err != nil {
		return err
	}
	return a.validateKey(keys[a.APIKey.ID])
}

// ReplaceAuthenticatedPassword binds the write to the password and scope
// presented by authentication and to the still-active requesting session.
func (r *AdminUserRepository) ReplaceAuthenticatedPassword(ctx context.Context, actor AdminWriteCredential, replacement string) error {
	user := actor.User
	db := r.db.WithContext(ctx).Session(&gorm.Session{Logger: gormlogger.Discard})
	return retryOnDeadlock(func() error {
		return db.Transaction(func(tx *gorm.DB) error {
			query := tx.Model(&models.AdminUser{}).
				Where("id = ? AND is_active = ? AND BINARY password_hash = BINARY ? AND BINARY username = BINARY ? AND BINARY email = BINARY ? AND BINARY role = BINARY ? AND is_super_admin = ?",
					user.ID, true, user.PasswordHash, user.Username, user.Email, user.Role, user.IsSuperAdmin)
			if user.TenantID == nil {
				query = query.Where("tenant_id IS NULL")
			} else {
				query = query.Where("tenant_id = ?", *user.TenantID)
			}
			res := query.Update("password_hash", replacement)
			if res.Error != nil {
				return res.Error
			}
			if res.RowsAffected != 1 {
				return ErrLinkIdentityChanged
			}
			return actor.lockSession(tx)
		})
	})
}
