package repositories

import (
	"context"
	"errors"
	"strings"
	"time"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"

	"github.com/wa-plus/wa-plus-extension/server/internal/models"
)

type MailboxChangeScope struct {
	AdminID       uint
	NewEmail      string
	Recovery      bool
	CaseReference string
	OwnerVersion  uint
}

type AccountEmailChange struct {
	Scope                   AccountCodeScope
	Proof                   CodeRef
	ReplacementPasswordHash string
}

// Recheck the signed-in actor and target availability on every step,
// including after the codes were checked. A role named admin is not proof.
func lockMailboxChange(tx *gorm.DB, tenant *models.Tenant, owner *models.User, change MailboxChangeScope) (*models.AdminUser, error) {
	if owner == nil || owner.CredentialVersion != change.OwnerVersion || owner.Status != "active" ||
		change.AdminID == 0 || change.NewEmail == "" || sameEmail(change.NewEmail, owner.Email) {
		return nil, ErrLinkIdentityChanged
	}
	lock := clause.Locking{Strength: "UPDATE"}
	var actor models.AdminUser
	if err := tx.Clauses(lock).Where("id = ? AND is_active = ?", change.AdminID, true).Take(&actor).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, ErrAttachNotAllowed
		}
		return nil, err
	}
	if change.Recovery {
		if !(actor.IsSuperAdmin || actor.Role == "super_admin") || strings.TrimSpace(change.CaseReference) == "" {
			return nil, ErrAttachNotAllowed
		}
	} else {
		allowed, err := attachAdminAllowed(tx, &actor, tenant.ID, true)
		if err != nil {
			return nil, err
		}
		if !allowed || (tenant.AdminUserID != nil && *tenant.AdminUserID != actor.ID) {
			return nil, ErrAttachNotAllowed
		}
	}
	var users []models.User
	if err := tx.Clauses(lock).Select("id").Where("email = ?", change.NewEmail).Find(&users).Error; err != nil {
		return nil, err
	}
	if len(users) != 0 {
		return nil, ErrEmailInUse
	}
	taken, err := findAdminUsersByEmailLocked(tx, change.NewEmail)
	if err != nil {
		return nil, err
	}
	if len(taken) != 0 {
		return nil, ErrEmailInUse
	}
	// Only migrate the linked workspace login. Never reassign an unrelated
	// administrator or silently pick among multiple legacy login identities.
	var linked []models.AdminUser
	if err := tx.Clauses(lock).Where("tenant_id = ? AND (email = ? OR username = ?)", tenant.ID, owner.Email, owner.Email).Find(&linked).Error; err != nil {
		return nil, err
	}
	if len(linked) == 0 {
		if tenant.AdminUserID != nil && *tenant.AdminUserID != 0 {
			return nil, ErrLinkAmbiguous
		}
		return nil, nil
	}
	a := &linked[0]
	if len(linked) != 1 || !RecoverableAdmin(a, owner.Email) ||
		(tenant.AdminUserID != nil && *tenant.AdminUserID != a.ID) ||
		(!change.Recovery && actor.ID != a.ID) {
		return nil, ErrLinkAmbiguous
	}
	return a, nil
}

// ChangeAccountEmail never moves a tenant or changes its paid plan. Consume
// the new proof, rotate credentials and invalidate all prior proofs atomically.
func (r *authIdentityRepository) ChangeAccountEmail(ctx context.Context, req AccountEmailChange) error {
	if req.Scope.Change == nil || req.ReplacementPasswordHash == "" {
		return ErrAttachNotAllowed
	}
	change := *req.Scope.Change
	err := retryOnDeadlock(func() error {
		return r.quiet(ctx).Transaction(func(tx *gorm.DB) error {
			tenant, owner, err := lockAccountScope(tx, req.Scope)
			if err != nil {
				return err
			}
			admin, err := lockMailboxChange(tx, tenant, owner, change)
			if err != nil {
				return err
			}
			ok, err := consumeLockedCode(tx, req.Proof)
			if err != nil {
				return err
			}
			if !ok {
				return ErrCodeNotConsumable
			}
			if change.Recovery {
				result := tx.Where("tenant_id = ? AND admin_id = ? AND issuance = ? AND expires_at > ?", tenant.ID, change.AdminID, req.Proof.Issuance, time.Now().UTC()).Delete(&models.AccountEmailRecovery{})
				if result.Error != nil {
					return result.Error
				}
				if result.RowsAffected != 1 {
					return ErrCodeNotConsumable
				}
			}
			if err := RevokeAccountCodes(tx, tenant.ID); err != nil {
				return err
			}
			if err := tx.Model(&models.EmailVerificationCode{}).Where("email IN ? AND purpose IN ? AND consumed_at IS NULL", []string{strings.ToLower(strings.TrimSpace(owner.Email)), change.NewEmail}, []string{models.EmailCodePurposeResetPassword, models.EmailCodePurposeRegister}).UpdateColumn("consumed_at", time.Now().UTC()).Error; err != nil {
				return err
			}
			if err := tx.Model(owner).Updates(map[string]any{
				"email": change.NewEmail, "email_verified": true, "password": req.ReplacementPasswordHash, "google_sub": nil,
			}).Error; err != nil {
				return err
			}
			if err := bumpCredentialVersion(tx, "tenant_id = ?", tenant.ID).Error; err != nil {
				return err
			}
			if admin != nil {
				values := map[string]any{"email": change.NewEmail, "password_hash": req.ReplacementPasswordHash}
				if sameEmail(admin.Username, req.Scope.OwnerEmail) {
					values["username"] = change.NewEmail
				}
				if err := tx.Model(admin).Updates(values).Error; err != nil {
					return err
				}
				if err := revokeAdminCredentials(tx, []uint{admin.ID}); err != nil {
					return err
				}
			}
			return tx.Create(&models.AccountEmailChange{TenantID: tenant.ID, OwnerID: owner.ID, AdminID: change.AdminID, Recovery: change.Recovery, CaseReference: change.CaseReference}).Error
		}, r.gapLockTx())
	})
	if IsDuplicateKey(err) {
		return ErrEmailInUse
	}
	return err
}
