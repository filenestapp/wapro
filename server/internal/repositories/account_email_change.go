package repositories

import (
	"context"
	"slices"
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
func lockMailboxChange(tx *gorm.DB, tenant *models.Tenant, owner *models.User, change MailboxChangeScope, targetTaken bool) (*models.AdminUser, error) {
	if owner == nil || owner.CredentialVersion != change.OwnerVersion || owner.Status != "active" ||
		change.AdminID == 0 || change.NewEmail == "" || sameEmail(change.NewEmail, owner.Email) {
		return nil, ErrLinkIdentityChanged
	}
	oldLogin := mailboxAdminScopes(owner.Email, tenant.ID)
	newLogin := mailboxAdminScopes(change.NewEmail, 0)
	scopes := append([]mailboxRowScope{mailboxIDScope(change.AdminID)}, newLogin...)
	admins, err := lockMailboxRows[models.AdminUser](tx, append(scopes, oldLogin...)...)
	if err != nil {
		return nil, err
	}
	var actor *models.AdminUser
	for i := range admins {
		if admins[i].ID == change.AdminID {
			actor = &admins[i]
			break
		}
	}
	if actor == nil || !actor.IsActive {
		return nil, ErrAttachNotAllowed
	}
	if change.Recovery {
		if !(actor.IsSuperAdmin || actor.Role == "super_admin") || strings.TrimSpace(change.CaseReference) == "" {
			return nil, ErrAttachNotAllowed
		}
	} else {
		allowed, err := attachAdminAllowed(tx, actor, tenant.ID, true)
		if err != nil {
			return nil, err
		}
		if !allowed || (tenant.AdminUserID != nil && *tenant.AdminUserID != actor.ID) {
			return nil, ErrAttachNotAllowed
		}
	}
	lock := clause.Locking{Strength: "UPDATE"}
	taken, err := mailboxMatchingIDs[models.AdminUser](tx.Clauses(lock), newLogin...)
	if err != nil {
		return nil, err
	}
	if targetTaken || len(taken) != 0 {
		return nil, ErrEmailInUse
	}
	// Only migrate the linked workspace login.
	linked, err := mailboxMatchingIDs[models.AdminUser](tx.Clauses(lock), oldLogin...)
	if err != nil {
		return nil, err
	}
	if len(linked) == 0 {
		if tenant.AdminUserID != nil && *tenant.AdminUserID != 0 {
			return nil, ErrLinkAmbiguous
		}
		return nil, nil
	}
	if len(linked) != 1 {
		return nil, ErrLinkAmbiguous
	}
	i := slices.IndexFunc(admins, func(a models.AdminUser) bool {
		return a.ID == linked[0]
	})
	if i == -1 {
		return nil, errMailboxScopeChanged
	}
	a := &admins[i]
	if !RecoverableAdmin(a, owner.Email) ||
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
	keys := []string{mailboxLockKey(req.Scope.OwnerEmail), mailboxLockKey(change.NewEmail)}
	err := r.mailboxTransaction(ctx, keys, func(tx *gorm.DB) error {
		tenant, owner, targetTaken, err := lockAccountScope(tx, req.Scope)
		if err != nil {
			return err
		}
		admin, err := lockMailboxChange(tx, tenant, owner, change, targetTaken)
		if err != nil {
			return err
		}
		var pending *models.AccountEmailRecovery
		if change.Recovery {
			pending, err = lockAccountRecovery(tx, tenant.ID)
			if err != nil {
				return err
			}
			if pending == nil || pending.AdminID != change.AdminID || pending.CaseReference != change.CaseReference ||
				pending.Issuance != req.Proof.Issuance {
				return ErrCodeNotConsumable
			}
		}
		if err := consumeLockedCode(tx, req.Proof); err != nil {
			return err
		}
		if pending != nil {
			if !time.Now().Before(pending.ExpiresAt) {
				return ErrCodeExpired
			}
			if err := tx.Delete(pending).Error; err != nil {
				return err
			}
		}
		if err := RevokeAccountCodes(tx, tenant.ID); err != nil {
			return err
		}
		addresses := []string{normalizedMailbox(owner.Email), normalizedMailbox(change.NewEmail)}
		slices.Sort(addresses)
		for _, address := range addresses {
			if err := tx.Model(&models.EmailVerificationCode{}).
				Where("email = ? AND purpose IN ? AND consumed_at IS NULL", address,
					[]string{models.EmailCodePurposeRegister, models.EmailCodePurposeResetPassword}).
				UpdateColumn("consumed_at", time.Now().UTC()).Error; err != nil {
				return err
			}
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
	})
	if IsDuplicateKey(err) {
		return ErrEmailInUse
	}
	return err
}
