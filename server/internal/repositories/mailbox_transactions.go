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

// publicMailboxKey is the delivery budget for registration and reset codes. Anyone can ask for those,
// so they never use up the budget of signed-in requests for the same address.
func publicMailboxKey(email string) string {
	return fmt.Sprintf("%x", sha256.Sum256([]byte("public\x00"+normalizedMailbox(email))))
}

func lockMailbox(tx *gorm.DB, key string) error {
	if len(key) != 64 {
		return errors.New("invalid mailbox key")
	}
	// The primary-key upsert acquires an exclusive lock, including on a mailbox
	// with no previous issuance. Public codes are charged to their own row.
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

func mailboxEmailScope(tx *gorm.DB, table, email string) (mailboxRowScope, error) {
	fallback := func(db *gorm.DB) *gorm.DB { return emailCandidates(db, email) }
	if tx.Dialector.Name() != "mysql" {
		return fallback, nil
	}
	// Inspect the column because a restored schema may override the database
	// default. Only use collations known to equate a value with SQL LOWER(value).
	index := "idx_" + table + "_email"
	var column struct {
		Collation string
		Indexed   bool
	}
	err := tx.Raw(`SELECT c.COLLATION_NAME AS collation, EXISTS (
		SELECT 1 FROM information_schema.STATISTICS s
		WHERE s.TABLE_SCHEMA = c.TABLE_SCHEMA AND s.TABLE_NAME = c.TABLE_NAME
		  AND s.INDEX_NAME = ? AND s.SEQ_IN_INDEX = 1 AND s.COLUMN_NAME = c.COLUMN_NAME
		  AND s.IS_VISIBLE = 'YES'
	) AS indexed
	FROM information_schema.COLUMNS c
	WHERE c.TABLE_SCHEMA = DATABASE() AND c.TABLE_NAME = ? AND c.COLUMN_NAME = 'email'`, index, table).Scan(&column).Error
	if err != nil {
		return nil, err
	}
	switch column.Collation {
	case "utf8mb4_0900_ai_ci", "utf8mb4_unicode_ci", "utf8mb4_general_ci":
		return func(db *gorm.DB) *gorm.DB {
			if column.Indexed {
				// Keep the current read on the email range even if many rows
				// share the address. InnoDB still takes the next-key locks.
				db = db.Clauses(clause.From{Tables: []clause.Table{{Name: table + " FORCE INDEX (" + index + ")", Raw: true}}})
			}
			normalized := normalizedMailbox(email)
			if normalized == email {
				return db.Where("email = ?", email)
			}
			return db.Where("email IN ?", []string{email, normalized})
		}, nil
	default:
		return fallback, nil
	}
}

func mailboxMatchingIDs[T any](db *gorm.DB, scopes ...mailboxRowScope) ([]uint, error) {
	var ids []uint
	for _, scope := range scopes {
		var matching []uint
		if err := scope(db.Session(&gorm.Session{}).Model(new(T))).Pluck("id", &matching).Error; err != nil {
			return nil, err
		}
		ids = append(ids, matching...)
	}
	slices.Sort(ids)
	return slices.Compact(ids), nil
}

// Take existing records by primary key before locking the search ranges.
// Current reads protect against inserts and edits even after an earlier
// snapshot read. A newly found ID needs a fresh attempt in primary-key order.
func lockMailboxRows[T any](tx *gorm.DB, scopes ...mailboxRowScope) ([]T, error) {
	ids, err := mailboxMatchingIDs[T](tx, scopes...)
	if err != nil {
		return nil, err
	}
	lock := clause.Locking{Strength: "UPDATE"}
	var locked []uint
	if len(ids) != 0 {
		if err := tx.Model(new(T)).Clauses(lock).Where("id IN ?", ids).Order("id").Pluck("id", &locked).Error; err != nil {
			return nil, err
		}
	}
	current, err := mailboxMatchingIDs[T](tx.Clauses(lock), scopes...)
	if err != nil {
		return nil, err
	}
	for _, id := range current {
		if _, found := slices.BinarySearch(locked, id); !found {
			return nil, errMailboxScopeChanged
		}
	}
	// Rows can leave the search ranges during the lock wait. Re-read the
	// surviving set with a locking read, so it never uses the old snapshot.
	var result []T
	if len(current) != 0 {
		if err := tx.Clauses(lock).Where("id IN ?", current).Order("id").Find(&result).Error; err != nil {
			return nil, err
		}
	}
	return result, nil
}

func mailboxUserScopes(tx *gorm.DB, email string, tenantIDs []uint) ([]mailboxRowScope, error) {
	var scopes []mailboxRowScope
	if email != "" {
		scope, err := mailboxEmailScope(tx, "users", email)
		if err != nil {
			return nil, err
		}
		scopes = append(scopes, scope)
	}
	if len(tenantIDs) != 0 {
		scopes = append(scopes, mailboxTenantScope(tenantIDs...))
	}
	return scopes, nil
}

func mailboxTenantScope(tenantIDs ...uint) mailboxRowScope {
	return func(db *gorm.DB) *gorm.DB {
		return db.Where("tenant_id IN ?", tenantIDs)
	}
}

func mailboxAdminScopes(email string, tenantID uint) []mailboxRowScope {
	// Two index probes also protect both gaps when an address is unclaimed.
	scopes := make([]mailboxRowScope, 0, 2)
	for _, column := range []string{"email", "username"} {
		scopes = append(scopes, func(db *gorm.DB) *gorm.DB {
			if tenantID != 0 {
				db = db.Where("tenant_id = ?", tenantID)
			}
			return db.Where(clause.Eq{Column: column, Value: email})
		})
	}
	return scopes
}

func mailboxIDScope(id uint) mailboxRowScope {
	return func(db *gorm.DB) *gorm.DB { return db.Where("id = ?", id) }
}
