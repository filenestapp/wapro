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

// The next allowable time must satisfy all three windows. Entries at the
// exact boundary have expired. Keep only the latest 24 hours of charges.
func reserveDelivery(history []int64, now time.Time, cooldown time.Duration) ([]int64, time.Time, error) {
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
	for _, rule := range []struct {
		count    int
		duration time.Duration
	}{{1, cooldown}, {5, time.Hour}, {10, 24 * time.Hour}} {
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

func chargeMailbox(tx *gorm.DB, key string, now time.Time, cooldown time.Duration) (time.Time, error) {
	if len(key) != 64 {
		return time.Time{}, errors.New("invalid mailbox key")
	}
	seed := models.AccountEmailBudget{MailboxKey: key, SentAt: "[]"}
	if err := tx.Clauses(clause.OnConflict{DoNothing: true}).Create(&seed).Error; err != nil {
		return time.Time{}, err
	}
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
	next, retry, err := reserveDelivery(history, now, cooldown)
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
func lockAccountScope(tx *gorm.DB, scope AccountCodeScope) (*models.Tenant, *models.User, error) {
	if scope.TenantID == 0 {
		return nil, nil, ErrLinkIdentityChanged
	}
	lock := clause.Locking{Strength: "UPDATE"}
	owner, err := findAccountOwner(tx.Clauses(lock), scope.TenantID)
	if err != nil {
		return nil, nil, err
	}
	if scope.OwnerID == 0 {
		if owner != nil {
			return nil, nil, ErrAccountOwnerExists
		}
	} else if owner == nil || owner.ID != scope.OwnerID || !sameEmail(owner.Email, scope.OwnerEmail) {
		return nil, nil, ErrLinkIdentityChanged
	}
	var tenant models.Tenant
	if err := tx.Clauses(lock).Where("id = ? AND is_active = ?", scope.TenantID, true).Take(&tenant).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, nil, ErrLinkIdentityChanged
		}
		return nil, nil, err
	}
	return &tenant, owner, nil
}

func (r *authIdentityRepository) IssueAccountCode(ctx context.Context, req AccountCodeIssue) (time.Time, error) {
	var retry time.Time
	err := retryOnDeadlock(func() error {
		retry = time.Time{}
		return r.quiet(ctx).Transaction(func(tx *gorm.DB) error {
			tenant, owner, err := lockAccountScope(tx, req.Scope)
			if err != nil {
				return err
			}
			if req.Scope.Change != nil {
				if _, err := lockMailboxChange(tx, tenant, owner, *req.Scope.Change); err != nil {
					return err
				}
				if req.OldProof != nil {
					ok, err := consumeLockedCode(tx, *req.OldProof)
					if err != nil {
						return err
					}
					if !ok {
						return ErrCodeNotConsumable
					}
				}
				// A compromised old mailbox must not be able to cancel a
				// support-assisted recovery by starting an ordinary transfer.
				if !req.Scope.Change.Recovery {
					var pending models.AccountEmailRecovery
					err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).Where("tenant_id = ? AND expires_at > ?", tenant.ID, time.Now().UTC()).Take(&pending).Error
					if err == nil {
						return ErrRecoveryPending
					}
					if !errors.Is(err, gorm.ErrRecordNotFound) {
						return err
					}
				}
				// A successful restart supersedes previous transfer requests.
				if err := tx.Where("purpose = ? AND email LIKE ?", models.EmailCodePurposeVerifyEmail,
					fmt.Sprintf("transfer:%d:%%", tenant.ID)).Delete(&models.EmailVerificationCode{}).Error; err != nil {
					return err
				}
			} else if owner != nil && owner.EmailVerified {
				return ErrLinkIdentityChanged
			}
			c := req.Code
			now := time.Now().UTC()
			retry, err = chargeMailbox(tx, req.MailboxKey, now, req.Cooldown)
			if err != nil {
				return err
			}

			if change := req.Scope.Change; change != nil {
				if err := tx.Where("tenant_id = ?", tenant.ID).Delete(&models.AccountEmailRecovery{}).Error; err != nil {
					return err
				}
				if change.Recovery {
					if len(req.RecoveryDigest) != 64 {
						return ErrAttachNotAllowed
					}
					pending := models.AccountEmailRecovery{
						TenantID: tenant.ID, TokenDigest: req.RecoveryDigest, AdminID: change.AdminID,
						CaseReference: change.CaseReference, Issuance: c.Issuance, ExpiresAt: now.Add(c.ExpiresAt.Sub(c.LastSentAt)),
					}
					if err := tx.Create(&pending).Error; err != nil {
						return err
					}
				}
			}
			storage := &authIdentityRepository{db: tx}
			retry, err = storage.IssueCode(ctx, c.Email, c.Purpose, c.CodeHash, c.Issuance, now, now.Add(c.ExpiresAt.Sub(c.LastSentAt)), req.Cooldown)
			return err
		}, r.gapLockTx())
	})
	return retry, err
}

func (r *authIdentityRepository) FindRecovery(ctx context.Context, digest string) (*models.AccountEmailRecovery, error) {
	var pending models.AccountEmailRecovery
	err := r.quiet(ctx).Where("token_digest = ? AND expires_at > ?", digest, time.Now().UTC()).Take(&pending).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, nil
	}
	return &pending, err
}
