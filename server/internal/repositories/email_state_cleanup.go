package repositories

import (
	"context"
	"time"

	"gorm.io/gorm"
	gormlogger "gorm.io/gorm/logger"

	"github.com/wa-plus/wa-plus-extension/server/internal/models"
)

const (
	// A code is dead after ten minutes. Keep it for a day so the client still learns it expired.
	emailCodeRetention = 24 * time.Hour
	// The longest delivery limit covers 24 hours. The second day allows for clock differences.
	emailBudgetRetention = 48 * time.Hour
	emailCleanupBatch    = 500
)

// PurgeExpiredEmailState deletes email codes and mailbox delivery histories that no longer affect
// any decision. Several replicas may run it at the same time.
func PurgeExpiredEmailState(ctx context.Context, db *gorm.DB, now time.Time) error {
	db = db.WithContext(ctx).Session(&gorm.Session{Logger: gormlogger.Discard})
	if err := purgeOlder[uint](db, &models.EmailVerificationCode{}, "id", "expires_at", now.Add(-emailCodeRetention)); err != nil {
		return err
	}
	return purgeOlder[string](db, &models.AccountEmailBudget{}, "mailbox_key", "updated_at", now.Add(-emailBudgetRetention))
}

// purgeOlder walks the table by primary key without locks and deletes old rows one by one, so it
// never holds one row while it waits for another.
// It repeats the time condition because a row may have been renewed in between.
func purgeOlder[K uint | string](db *gorm.DB, model any, key, column string, before time.Time) error {
	var last K
	for {
		var keys []K
		if err := db.Model(model).Where(key+" > ? AND "+column+" < ?", last, before).
			Order(key).Limit(emailCleanupBatch).Pluck(key, &keys).Error; err != nil {
			return err
		}
		for _, k := range keys {
			err := db.Where(key+" = ? AND "+column+" < ?", k, before).Delete(model).Error
			if err != nil && !retryMailboxConflict(err) { // a busy row waits for the next run
				return err
			}
		}
		if len(keys) < emailCleanupBatch {
			return nil
		}
		last = keys[len(keys)-1]
	}
}
