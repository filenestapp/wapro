package repositories

import (
	"context"
	"database/sql/driver"
	"slices"
	"testing"
	"time"

	"github.com/DATA-DOG/go-sqlmock"
	"gorm.io/driver/mysql"
	"gorm.io/gorm"

	"github.com/wa-plus/wa-plus-extension/server/internal/models"
)

func TestASubscriptionIsStoredOnlyOverTheVersionThatWasRead(t *testing.T) {
	readAt := time.Date(2026, 12, 25, 12, 0, 0, 123e6, time.UTC)
	for _, rows := range []int64{0, 1} {
		conn, mock, err := sqlmock.New()
		if err != nil {
			t.Fatal(err)
		}
		db, err := gorm.Open(mysql.New(mysql.Config{Conn: conn, SkipInitializeWithVersion: true}), &gorm.Config{SkipDefaultTransaction: true})
		if err != nil {
			t.Fatal(err)
		}
		// 16 columns, then the condition: the ID and the time at which the subscription was read.
		args := slices.Repeat([]driver.Value{sqlmock.AnyArg()}, 16)
		args = append(args, 4, readAt)
		sub := &models.Subscription{BaseModel: models.BaseModel{ID: 4, UpdatedAt: readAt}, TenantID: 7, SeatLimit: 8, Plan: &models.Plan{Code: "business"}}
		mock.ExpectExec("^UPDATE `subscriptions` SET `updated_at`=\\?,.*`seat_limit`=\\?,.*`has_open_invoice`=\\? WHERE id = \\? AND updated_at = \\?$").
			WithArgs(args...).WillReturnResult(sqlmock.NewResult(0, rows))
		stored, err := NewBillingRepository(db).UpdateUnchangedSubscription(context.Background(), sub)
		if err != nil || stored != (rows == 1) {
			t.Errorf("%d rows: stored %v, %v", rows, stored, err)
		}
		if err := mock.ExpectationsWereMet(); err != nil {
			t.Error(err)
		}
	}
}
