package repositories

import (
	"context"
	"crypto/sha256"
	"errors"
	"fmt"
	"slices"
	"strings"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"

	"github.com/wa-plus/wa-plus-extension/server/internal/models"
)

var errMailboxScopeChanged = errors.New("mailbox transaction scope changed while acquiring locks")

func normalizedMailbox(email string) string {
	return strings.ToLower(strings.TrimSpace(email))
}

func mailboxLockKey(email string) string {
	return fmt.Sprintf("%x", sha256.Sum256([]byte(normalizedMailbox(email))))
}

func lockMailbox(tx *gorm.DB, key string) error {
	if len(key) != 64 {
		return errors.New("invalid mailbox key")
	}
	// The primary-key upsert acquires an exclusive lock, including on a mailbox
	// with no previous issuance. Public callers never charge this row's budget.
	row := models.AccountEmailBudget{MailboxKey: key, SentAt: "[]"}
	return tx.Clauses(clause.OnConflict{DoNothing: true}).Create(&row).Error
}

func (r *authIdentityRepository) mailboxTransaction(ctx context.Context, keys []string, work func(*gorm.DB) error) error {
	slices.Sort(keys)
	keys = slices.Compact(keys)
	var err error
	for range 3 {
		if err := ctx.Err(); err != nil {
			return err
		}
		err = r.quiet(ctx).Transaction(func(tx *gorm.DB) error {
			for _, key := range keys {
				if err := lockMailbox(tx, key); err != nil {
					return err
				}
			}
			return work(tx)
		}, r.gapLockTx())
		if !retryMailboxConflict(err) {
			return err
		}
	}
	return err
}

func retryMailboxConflict(err error) bool {
	switch mysqlErrorNumber(err) {
	case 1205, 1213: // lock wait timeout or deadlock
		return true
	default:
		return errors.Is(err, errMailboxScopeChanged)
	}
}

// Include database collation and password-login matches. Ownership callers
// additionally check the normalized address with sameEmail.
func emailCandidates(db *gorm.DB, email string) *gorm.DB {
	return db.Where("email = ? OR LOWER(email) = ?", email, normalizedMailbox(email))
}

type mailboxRowScope func(*gorm.DB) *gorm.DB

// Take existing records by primary key before locking the search ranges.
// Current reads protect against inserts and edits even after an earlier
// snapshot read. A newly found ID needs a fresh attempt in primary-key order.
func lockMailboxRows[T any](tx *gorm.DB, scopes ...mailboxRowScope) ([]T, error) {
	var ids []uint
	for _, scope := range scopes {
		var matching []uint
		if err := scope(tx.Model(new(T))).Pluck("id", &matching).Error; err != nil {
			return nil, err
		}
		ids = append(ids, matching...)
	}
	slices.Sort(ids)
	ids = slices.Compact(ids)
	lock := clause.Locking{Strength: "UPDATE"}
	var locked []uint
	if len(ids) != 0 {
		if err := tx.Model(new(T)).Clauses(lock).Where("id IN ?", ids).Order("id").Pluck("id", &locked).Error; err != nil {
			return nil, err
		}
	}
	current := make(map[uint]struct{}, len(ids))
	for _, scope := range scopes {
		var matching []uint
		if err := scope(tx.Model(new(T)).Clauses(lock)).Order("id").Pluck("id", &matching).Error; err != nil {
			return nil, err
		}
		for _, id := range matching {
			if _, found := slices.BinarySearch(locked, id); !found {
				return nil, errMailboxScopeChanged
			}
			current[id] = struct{}{}
		}
	}
	// Rows can leave the search ranges during the lock wait. Re-read the
	// surviving set with a locking read, so it never uses the old snapshot.
	ids = slices.DeleteFunc(ids, func(id uint) bool {
		_, present := current[id]
		return !present
	})
	var result []T
	if len(ids) != 0 {
		if err := tx.Clauses(lock).Where("id IN ?", ids).Order("id").Find(&result).Error; err != nil {
			return nil, err
		}
	}
	return result, nil
}

func mailboxUserScopes(email string, tenantIDs []uint) []mailboxRowScope {
	var scopes []mailboxRowScope
	if email != "" {
		scopes = append(scopes, func(db *gorm.DB) *gorm.DB { return emailCandidates(db, email) })
	}
	if len(tenantIDs) != 0 {
		scopes = append(scopes, func(db *gorm.DB) *gorm.DB { return db.Where("tenant_id IN ?", tenantIDs) })
	}
	return scopes
}

func mailboxAdminScope(email string) mailboxRowScope {
	return func(db *gorm.DB) *gorm.DB {
		return db.Where("email = ? OR username = ?", email, email)
	}
}

func mailboxIDScope(id uint) mailboxRowScope {
	return func(db *gorm.DB) *gorm.DB { return db.Where("id = ?", id) }
}
