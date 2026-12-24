package repositories

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"time"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"

	"github.com/wa-plus/wa-plus-extension/server/internal/models"
)

var ErrRecoveryPending = errors.New("manual recovery pending")

// An absent OwnerID means the workspace must still be awaiting initial binding.
type AccountCodeScope struct {
	TenantID, OwnerID uint
	OwnerEmail        string
	Change            *MailboxChangeScope
}

type AccountCodeIssue struct {
	Scope          AccountCodeScope
	MailboxKey     string
	Code           models.EmailVerificationCode
	Cooldown       time.Duration
	OldProof       *CodeRef
	RecoveryDigest string
}

// deliveryRule allows count emails in duration, which is at most 24 hours.
type deliveryRule struct {
	count    int
	duration time.Duration
}

// The next allowable time must satisfy all windows. Entries at the
// exact boundary have expired. Keep only the latest 24 hours of charges.
func reserveDelivery(history []int64, now time.Time, rules []deliveryRule) ([]int64, time.Time, error) {
	var retry time.Time
	active := make([]int64, 0, 10)
	var last int64
	for _, stamp := range history {
		if stamp <= 0 || stamp < last {
			return nil, time.Time{}, errors.New("invalid delivery history")
		}
		last = stamp
		if time.UnixMilli(stamp).After(now.Add(-24 * time.Hour)) {
			active = append(active, stamp)
		}
	}
	for _, rule := range rules {
		if len(active) >= rule.count {
			until := time.UnixMilli(active[len(active)-rule.count]).Add(rule.duration)
			if until.After(retry) {
				retry = until
			}
		}
	}
	if retry.After(now) {
		return nil, retry, ErrCodeCooldown
	}
	return append(active, now.UnixMilli()), time.Time{}, nil
}

// The mailbox row is acquired before any identity rows. Charging it here
// commits together with the code.
func chargeMailbox(tx *gorm.DB, key string, now time.Time, cooldown time.Duration) (time.Time, error) {
	return chargeDelivery(tx, key, now, mailboxRules(cooldown))
}

func mailboxRules(cooldown time.Duration) []deliveryRule {
	return []deliveryRule{{1, cooldown}, {5, time.Hour}, {10, 24 * time.Hour}}
}

func chargeDelivery(tx *gorm.DB, key string, now time.Time, rules []deliveryRule) (time.Time, error) {
	var row models.AccountEmailBudget
	if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).Where("mailbox_key = ?", key).Take(&row).Error; err != nil {
		return time.Time{}, err
	}
	var history []int64
	if err := json.Unmarshal([]byte(row.SentAt), &history); err != nil {
		return time.Time{}, err
	}
	if history == nil {
		return time.Time{}, errors.New("missing delivery history")
	}
	next, retry, err := reserveDelivery(history, now, rules)
	if err != nil {
		return retry, err
	}
	data, err := json.Marshal(next)
	if err != nil {
		return time.Time{}, err
	}
	return time.Time{}, tx.Model(&row).Update("sent_at", string(data)).Error
}

// RevokeAccountCodes must run in the same transaction as any change of
// account ownership. Keep delivery history separate from challenge state.
func RevokeAccountCodes(tx *gorm.DB, tenantID uint) error {
	suffix := fmt.Sprintf(":%d:%%", tenantID)
	return tx.Where("purpose = ? AND (email LIKE ? OR email LIKE ? OR email LIKE ?)",
		models.EmailCodePurposeVerifyEmail, "acct"+suffix, "attach"+suffix, "transfer"+suffix).
		Delete(&models.EmailVerificationCode{}).Error
}

// Serialize with the admin editor, attachment and transfer before issuing.
// No challenge can be committed after a conflicting owner mutation.
func lockAccountScope(tx *gorm.DB, scope AccountCodeScope) (*models.Tenant, *models.User, bool, error) {
	if scope.TenantID == 0 {
		return nil, nil, false, ErrLinkIdentityChanged
	}
	lock := clause.Locking{Strength: "UPDATE"}
	var targetTaken bool
	if scope.Change != nil {
		target := scope.Change.NewEmail
		userScopes, err := mailboxUserScopes(tx, target, []uint{scope.TenantID})
		if err != nil {
			return nil, nil, false, err
		}
		if _, err := lockMailboxRows[models.User](tx, userScopes...); err != nil {
			return nil, nil, false, err
		}
		emailScope, err := mailboxEmailScope(tx, "users", target)
		if err != nil {
			return nil, nil, false, err
		}
		ids, err := mailboxMatchingIDs[models.User](tx.Clauses(lock), emailScope)
		if err != nil {
			return nil, nil, false, err
		}
		targetTaken = len(ids) != 0
	}
	owner, err := findAccountOwner(tx.Clauses(lock), scope.TenantID)
	if err != nil {
		return nil, nil, false, err
	}
	if scope.OwnerID == 0 {
		if owner != nil {
			return nil, nil, false, ErrAccountOwnerExists
		}
	} else if owner == nil || owner.ID != scope.OwnerID || !sameEmail(owner.Email, scope.OwnerEmail) {
		return nil, nil, false, ErrLinkIdentityChanged
	}
	var tenant models.Tenant
	if err := tx.Clauses(lock).Where("id = ? AND is_active = ?", scope.TenantID, true).Take(&tenant).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, nil, false, ErrLinkIdentityChanged
		}
		return nil, nil, false, err
	}
	return &tenant, owner, targetTaken, nil
}

func (r *authIdentityRepository) IssueAccountCode(ctx context.Context, req AccountCodeIssue) (time.Time, error) {
	var retry time.Time
	err := r.mailboxTransaction(ctx, []string{req.MailboxKey}, func(tx *gorm.DB) error {
		retry = time.Time{}
		tenant, owner, targetTaken, err := lockAccountScope(tx, req.Scope)
		if err != nil {
			return err
		}
		if change := req.Scope.Change; change != nil {
			if _, err := lockMailboxChange(tx, tenant, owner, *change, targetTaken); err != nil {
				return err
			}
			pending, err := lockAccountRecovery(tx, tenant.ID)
			if err != nil {
				return err
			}
			// Ordinary transfers cannot cancel an active support-assisted recovery.
			if !change.Recovery && pending != nil && time.Now().Before(pending.ExpiresAt) {
				return ErrRecoveryPending
			}
			if req.OldProof != nil {
				if err := consumeLockedCode(tx, *req.OldProof); err != nil {
					return err
				}
			}
			if err := tx.Where("purpose = ? AND email LIKE ?", models.EmailCodePurposeVerifyEmail,
				fmt.Sprintf("transfer:%d:%%", tenant.ID)).Delete(&models.EmailVerificationCode{}).Error; err != nil {
				return err
			}
			if pending != nil {
				if err := tx.Delete(pending).Error; err != nil {
					return err
				}
			}
		} else if owner != nil && owner.EmailVerified {
			return ErrLinkIdentityChanged
		}
		c := req.Code
		rows, err := lockIssueCodes(tx, c.Email, c.Purpose)
		if err != nil {
			return err
		}
		now := time.Now().UTC().Truncate(time.Millisecond)
		retry, err = chargeMailbox(tx, req.MailboxKey, now, req.Cooldown)
		if err != nil {
			return err
		}
		retry, err = issueMailboxCode(tx, rows, c, now, req.Cooldown)
		if err != nil {
			return err
		}
		if change := req.Scope.Change; change != nil && change.Recovery {
			if len(req.RecoveryDigest) != 64 {
				return ErrAttachNotAllowed
			}
			pending := models.AccountEmailRecovery{
				TenantID: tenant.ID, TokenDigest: req.RecoveryDigest, AdminID: change.AdminID,
				CaseReference: change.CaseReference, Issuance: c.Issuance, ExpiresAt: now.Add(c.ExpiresAt.Sub(c.LastSentAt)),
			}
			return tx.Create(&pending).Error
		}
		return nil
	})
	return retry, err
}

func lockAccountRecovery(tx *gorm.DB, tenantID uint) (*models.AccountEmailRecovery, error) {
	var pending models.AccountEmailRecovery
	err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).Where("tenant_id = ?", tenantID).Take(&pending).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, nil
	}
	return &pending, err
}

func (r *authIdentityRepository) FindRecovery(ctx context.Context, digest string) (*models.AccountEmailRecovery, error) {
	var pending models.AccountEmailRecovery
	err := r.quiet(ctx).Where("token_digest = ? AND expires_at > ?", digest, time.Now().UTC()).Take(&pending).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, nil
	}
	return &pending, err
}
