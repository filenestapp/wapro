package repositories

import (
	"context"
	"errors"
	"strings"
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

// statementRecorder keeps the exact text of each statement that reaches the
// driver, so a test reads what was generated instead of matching a pattern.
type statementRecorder struct {
	statements []string
}

func (r *statementRecorder) Match(expectedSQL, actualSQL string) error {
	r.statements = append(r.statements, actualSQL)
	return sqlmock.QueryMatcherRegexp.Match(expectedSQL, actualSQL)
}

// logListPageQuery lists logs sorted by orderBy and returns the page query.
func logListPageQuery(t *testing.T, orderBy string, desc bool) string {
	t.Helper()
	recorder := &statementRecorder{}
	conn, mock, err := sqlmock.New(sqlmock.QueryMatcherOption(recorder))
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()
	db, err := gorm.Open(mysql.New(mysql.Config{Conn: conn, SkipInitializeWithVersion: true}), &gorm.Config{})
	if err != nil {
		t.Fatal(err)
	}
	mock.ExpectQuery("SELECT count\\(\\*\\) FROM `logs`").WillReturnRows(sqlmock.NewRows([]string{"count(*)"}).AddRow(0))
	mock.ExpectQuery("SELECT \\* FROM `logs`").WillReturnRows(sqlmock.NewRows([]string{"id"}))
	if _, _, err := NewLogRepository(db).List(context.Background(), LogFilter{OrderBy: orderBy, OrderDesc: desc}); err != nil {
		t.Fatal(err)
	}
	if err := mock.ExpectationsWereMet(); err != nil {
		t.Fatal(err)
	}
	return recorder.statements[len(recorder.statements)-1]
}

func TestLogListOrdersOnlyByKnownColumns(t *testing.T) {
	known := []struct{ key, column string }{
		{"id", "id"},
		{"type", "type"},
		{"timestamp", "timestamp"},
		{"createdAt", "created_at"},
		{"created_at", "created_at"},
		{"updatedAt", "updated_at"},
		{"updated_at", "updated_at"},
		{"tenantId", "tenant_id"},
		{"tenant_id", "tenant_id"},
		{"userId", "user_id"},
		{"user_id", "user_id"},
	}
	hostile := []string{"timestamp; DROP TABLE logs", "(SELECT 1)", "timestamp DESC, id", "TIMESTAMP`"}

	for _, desc := range []bool{false, true} {
		direction := "ASC"
		if desc {
			direction = "DESC"
		}
		t.Run(direction, func(t *testing.T) {
			for _, key := range hostile {
				page := logListPageQuery(t, key, desc)
				if !strings.HasSuffix(page, "ORDER BY timestamp "+direction) {
					t.Errorf("sort key %q produced %q", key, page)
				}
				if strings.Contains(page, key) {
					t.Errorf("sort key %q reached the query: %q", key, page)
				}
			}
			if page := logListPageQuery(t, "", desc); !strings.HasSuffix(page, "ORDER BY timestamp "+direction) {
				t.Errorf("no sort key produced %q", page)
			}
			for _, k := range known {
				page := logListPageQuery(t, k.key, desc)
				if want := "ORDER BY " + k.column + " " + direction; !strings.HasSuffix(page, want) {
					t.Errorf("sort key %q produced %q, want it to end with %q", k.key, page, want)
				}
			}
		})
	}
}
