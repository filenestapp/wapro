package repositories

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/DATA-DOG/go-sqlmock"
	"gorm.io/driver/mysql"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"

	"github.com/wa-plus/wa-plus-extension/server/internal/models"
)

// A trace from the log sink can itself enqueue another database log. Count
// traces without installing a callback that would actually recurse.
type logTraceProbe struct {
	logger.Interface
	calls int
}

func (p *logTraceProbe) Trace(context.Context, time.Time, func() (string, int64), error) {
	p.calls++
}

func TestLogCreateDoesNotTraceItsOwnWrite(t *testing.T) {
	for _, scenario := range []string{"slow", "failed", "cancelled"} {
		t.Run(scenario, func(t *testing.T) {
			conn, mock, err := sqlmock.New()
			if err != nil {
				t.Fatal(err)
			}
			defer conn.Close()
			probe := &logTraceProbe{Interface: logger.Default}
			db, err := gorm.Open(mysql.New(mysql.Config{Conn: conn, SkipInitializeWithVersion: true}), &gorm.Config{Logger: probe})
			if err != nil {
				t.Fatal(err)
			}
			ctx, cancel := context.WithCancel(context.Background())
			defer cancel()
			var want error
			switch scenario {
			case "slow":
				mock.ExpectBegin()
				mock.ExpectExec("INSERT INTO .logs.").WillDelayFor(220 * time.Millisecond).WillReturnResult(sqlmock.NewResult(1, 1))
				mock.ExpectCommit()
			case "failed":
				want = errors.New("synthetic write error")
				mock.ExpectBegin()
				mock.ExpectExec("INSERT INTO .logs.").WillReturnError(want)
				mock.ExpectRollback()
			case "cancelled":
				cancel()
				want = context.Canceled
			}
			entry := models.Log{Type: "warning", Message: "synthetic diagnostic", Timestamp: time.Now()}
			err = NewLogRepository(db).Create(ctx, &entry)
			if !errors.Is(err, want) {
				t.Fatalf("write returned %v, want %v", err, want)
			}
			if probe.calls != 0 {
				t.Fatalf("log persistence re-entered the SQL logger %d times", probe.calls)
			}
			mock.ExpectExec("SELECT 1").WillReturnResult(sqlmock.NewResult(0, 0))
			if err := db.Exec("SELECT 1").Error; err != nil || probe.calls != 1 {
				t.Fatalf("ordinary query logging changed: err=%v, traces=%d", err, probe.calls)
			}
			if err := mock.ExpectationsWereMet(); err != nil {
				t.Fatal(err)
			}
		})
	}
}
