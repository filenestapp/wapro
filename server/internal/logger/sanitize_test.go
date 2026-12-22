package logger

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"testing"
	"time"

	"github.com/DATA-DOG/go-sqlmock"
	mysqldriver "github.com/go-sql-driver/mysql"
	"gorm.io/driver/mysql"
	"gorm.io/gorm"
	gormlogger "gorm.io/gorm/logger"
)

const (
	privateEmail = "someone@wapro.test"
	privatePhone = "6591234567"
)

func captured(env string) (*Logger, *bytes.Buffer) {
	buf := &bytes.Buffer{}
	return &Logger{level: DEBUG, outputs: []io.Writer{buf}, environment: env}, buf
}

func assertClean(t *testing.T, out string, secrets ...string) {
	t.Helper()
	if out == "" {
		t.Fatal("nothing was logged")
	}
	for _, s := range secrets {
		if strings.Contains(out, s) {
			t.Fatalf("log contains %q: %s", s, out)
		}
	}
}

func useRoutes(t *testing.T, templates ...string) {
	t.Helper()
	previous := routeTemplates.Load()
	t.Cleanup(func() { routeTemplates.Store(previous) })
	SetRouteTemplates(templates)
}

func assertKept(t *testing.T, out string, parts ...string) {
	t.Helper()
	for _, s := range parts {
		if !strings.Contains(out, s) {
			t.Fatalf("log lost %q: %s", s, out)
		}
	}
}

var elapsedField = regexp.MustCompile(`"elapsed":"[0-9.]+(ns|µs|ms|s)"`)

// Every statement binds a boolean, which the literal mask does not touch, so these cases fail when
// a parameter filter is removed. Scan goes through GORM's own recorder.
func TestGormLoggerOmitsValues(t *testing.T) {
	const boundID, inlineID = 48151623, 42108642
	failure := &mysqldriver.MySQLError{Number: 1062, Message: "Duplicate entry '" + privateEmail + "' for key 'users.email'"}
	var dest []map[string]interface{}
	for _, tc := range []struct {
		name  string
		slow  bool
		run   func(*gorm.DB)
		mock  func(sqlmock.Sqlmock)
		event string
		kept  string
	}{
		{"exec error", false,
			func(db *gorm.DB) {
				db.Exec(fmt.Sprintf("UPDATE users SET email = ? WHERE phone = '%s' AND id = ? AND ref = %d AND active = ?", privatePhone, inlineID), privateEmail, boundID, true)
			},
			func(m sqlmock.Sqlmock) { m.ExpectExec("UPDATE users").WillReturnError(failure) },
			"GORM query error", "UPDATE users SET email = ? WHERE phone = ? AND id = ? AND ref = ? AND active = ?"},
		{"raw scan error", false,
			func(db *gorm.DB) {
				db.Raw("SELECT * FROM users WHERE id = ? AND email = ? AND active = ?", boundID, privateEmail, true).Scan(&dest)
			},
			func(m sqlmock.Sqlmock) { m.ExpectQuery("SELECT").WillReturnError(failure) },
			"GORM query error", "SELECT * FROM users WHERE id = ? AND email = ? AND active = ?"},
		{"chained scan error", false,
			func(db *gorm.DB) { db.Table("users").Where("id = ? AND active = ?", boundID, true).Scan(&dest) },
			func(m sqlmock.Sqlmock) { m.ExpectQuery("SELECT").WillReturnError(failure) },
			"GORM query error", "WHERE id = ? AND active = ?"},
		{"client-chosen ordering", false,
			func(db *gorm.DB) { db.Table("logs").Where("active = ?", true).Order("privatecolumn DESC").Find(&dest) },
			func(m sqlmock.Sqlmock) { m.ExpectQuery("SELECT").WillReturnError(failure) },
			"GORM query error", "WHERE active = ? ORDER BY ..."},
		{"slow scan", true,
			func(db *gorm.DB) {
				db.Raw("SELECT * FROM users WHERE id = ? AND active = ?", boundID, true).Scan(&dest)
			},
			func(m sqlmock.Sqlmock) {
				m.ExpectQuery("SELECT").WillReturnRows(sqlmock.NewRows([]string{"email"}).AddRow(privateEmail))
			},
			"GORM slow query", "SELECT * FROM users WHERE id = ? AND active = ?"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			conn, mock, err := sqlmock.New()
			if err != nil {
				t.Fatal(err)
			}
			defer conn.Close()
			l, buf := captured("production")
			l.enableSQL, l.logDir = true, t.TempDir()
			gl := NewGormLogger(l)
			gl.SlowThreshold = time.Hour
			if tc.slow {
				gl.SlowThreshold = time.Nanosecond
			}
			db, err := gorm.Open(mysql.New(mysql.Config{Conn: conn, SkipInitializeWithVersion: true}), &gorm.Config{Logger: gl})
			if err != nil {
				t.Fatal(err)
			}
			buf.Reset()
			tc.mock(mock)
			tc.run(db)
			if err := mock.ExpectationsWereMet(); err != nil {
				t.Fatal(err)
			}
			files, _ := filepath.Glob(filepath.Join(l.logDir, "sql-*.log"))
			if len(files) != 1 {
				t.Fatalf("SQL log files: %v", files)
			}
			raw, err := os.ReadFile(files[0])
			if err != nil {
				t.Fatal(err)
			}
			for _, sink := range []string{buf.String(), string(raw)} {
				assertClean(t, sink, "privatecolumn", privateEmail, privatePhone, fmt.Sprint(boundID), fmt.Sprint(inlineID))
				assertKept(t, sink, tc.event, tc.kept)
				if !elapsedField.MatchString(sink) {
					t.Fatalf("log lost the duration: %s", sink)
				}
				if !tc.slow {
					assertKept(t, sink, "mysql error 1062")
				}
			}
		})
	}
}

func TestSafeSQLMasksLiterals(t *testing.T) {
	for in, want := range map[string]string{
		`a = 'x''y' AND b = "q\"r" AND c1 = 12.5 AND d = 0x1F`: `a = ? AND b = ? AND c1 = ? AND d = ?`,
		`a = 'unterminated private`:                            `a = ?`,
	} {
		if got := SafeSQL(in); got != want {
			t.Errorf("SafeSQL(%s) = %s", in, got)
		}
	}
}

func TestGormLoggerMessagesOmitArguments(t *testing.T) {
	for _, write := range []func(*GormLogger){
		func(gl *GormLogger) {
			gl.Error(context.Background(), "failed %v %v %v %v", struct{ Email string }{privateEmail}, privateEmail, 6591234567,
				fmt.Errorf("Error 1062 (23000): Duplicate entry '%s' for key 'x'", privateEmail))
		},
		func(gl *GormLogger) { gl.Error(context.Background(), "invalid value "+privateEmail) },
	} {
		l, buf := captured("production")
		write(NewGormLogger(l).LogMode(gormlogger.Info).(*GormLogger))
		assertClean(t, buf.String(), privateEmail, privatePhone)
	}
}

// The field sets below are the ones services outside this package pass today.
func TestLoggerDropsContentFromCallers(t *testing.T) {
	useRoutes(t, "/api/contacts/:id/notes")
	nested := map[string]interface{}{"text": "private words", "chatId": privatePhone + "@c.us"}
	l, buf := captured("production")
	l.enableDB = true
	stored := make(chan string, 1)
	release := make(chan struct{})
	l.SetDBCallback(func(e LogEntry) {
		<-release // the caller changes its nested data first
		raw, _ := json.Marshal(e)
		stored <- string(raw)
	})
	fields := map[string]interface{}{
		"taskId": uint(12), "isAlternate": true, "durationMs": int64(34), "aiResponseLength": 56, "handler": "saveContact",
		"userId": "482913", "sentUserId": "privateref", "promptName": "privatename", "prompt": "privatename", "businessType": "privatetype", "userAgent": "private/1", "method": "PRIVATE",
		"message": "private words", "chatId": privatePhone + "@c.us", "quotedMessageId": "private-id",
		"params": nested, "response": nested, "aiResponsePreview": "private words", "afterData": `{"a":"private words"}`,
		"description": "private words", "url": "https://x.test/?code=private-code", "id": privatePhone, "panic": "private words",
		"body":       `{"text":"private words","` + privatePhone + `":1}`,
		"query":      "privatekey&email=" + privateEmail,
		"path":       "/api/contacts/" + privatePhone + "/notes?x=private-q",
		"error":      errors.New("rejected " + privateEmail),
		privatePhone: 1,
	}
	l.Error("Internal Server Error: failed for "+privateEmail, fields)
	nested["text"] = "changed"
	nested["added"] = 1
	close(release)
	for _, out := range []string{buf.String(), <-stored} {
		assertClean(t, out, "private", "PRIVATE", "482913", privatePhone, privateEmail, "changed")
		assertKept(t, out, "Internal Server Error", `"taskId":12`, `"isAlternate":true`, `"durationMs":34`, `"aiResponseLength":56`,
			`"handler":"saveContact"`, "2 fields", "2 parameters", "/api/contacts/:id/notes", "unclassified error", "*errors.errorString")
	}
	if fields["error"] == nil || fields["message"] != "private words" {
		t.Fatal("the caller's map must not be modified")
	}
}

func TestSafeErrorTextClassifiesWithoutValues(t *testing.T) {
	var number struct{ N int }
	typeErr := json.Unmarshal([]byte(`{"n":"`+privateEmail+`"}`), &number)
	inner := &mysqldriver.MySQLError{Number: 1406, Message: "Data too long '" + privateEmail + "'"}
	for _, tc := range []struct {
		err  error
		want string
	}{
		{fmt.Errorf("user %s: %w", privateEmail, fmt.Errorf("save %s: %w", privatePhone, inner)), "mysql error 1406"},
		{errors.New(inner.Error()), "mysql error 1406"},
		{fmt.Errorf("find %s: %w", privateEmail, gorm.ErrRecordNotFound), "record not found"},
		{fmt.Errorf("x %s: %w", privateEmail, context.DeadlineExceeded), "deadline exceeded"},
		{typeErr, "unexpected JSON type"},
		{fmt.Errorf("API returned status 429: %s", privateEmail), "remote status 429"},
		{fmt.Errorf("sql: Scan error on column index 0: converting %q", privateEmail), "unclassified error"},
	} {
		if got := SafeErrorText(tc.err); !strings.HasPrefix(got, tc.want) || strings.Contains(got, privateEmail) || strings.Contains(got, privatePhone) {
			t.Errorf("SafeErrorText(%v) = %q, want %q", tc.err, got, tc.want)
		}
	}
}

func TestSafePathNamesRegisteredRoutesOnly(t *testing.T) {
	useRoutes(t, "/api/auth/password/reset", "/api/contacts/:id", "/api/contacts/new", "/api/files/*path")
	for in, want := range map[string]string{
		"/api/auth/password/reset?code=1":         "/api/auth/password/reset",
		"/api/auth/password/reset/123456":         "[unmatched path]",
		"/api/contacts/john?code=1":               "/api/contacts/:id",
		"/api/contacts/reset":                     "/api/contacts/:id", // a route word used as an ID
		"/api/contacts/new":                       "/api/contacts/new",
		"/api/contacts/:id":                       "/api/contacts/:id",
		"/api/contacts/":                          "[unmatched path]",
		"/api/files/john/smith":                   "/api/files/*path",
		"/contacts/reset":                         "[unmatched path]",
		"/api/files/" + strings.Repeat("a/", 4e6): "[unmatched path]",
	} {
		if got := SafePath(in); got != want {
			t.Errorf("SafePath(%.40q) = %q, want %q", in, got, want)
		}
	}
}

func TestSafeUserAgentKeepsFamilyOnly(t *testing.T) {
	for in, want := range map[string]string{
		"Mozilla/5.0 (someone@wapro.test) AppleWebKit/537.36 Chrome/143.0.0.0 Safari/537.36": "Chrome 143",
		"Mozilla/5.0 AppleWebKit/537.36 Chrome/143.0.0.0 Safari/537.36 Edg/143.0.0.0":        "Edg 143",
		"curl/8":                   "curl 8",
		"x (Chrome/123 someone) y": "other (24 bytes)",
		"notcurl/12":               "other (10 bytes)",
		"curl/123456":              "curl",
		"session-abcdef":           "other (14 bytes)",
	} {
		if got := safeUserAgent(in); got != want {
			t.Errorf("safeUserAgent(%q) = %q, want %q", in, got, want)
		}
	}
}

func TestSummarizeBodyKeepsOnlyErrorCodes(t *testing.T) {
	if got := SummarizeBody([]byte(`{"code":"INVALID_CODE","message":"x y"}`), true).String(); got != "39 bytes, 2 fields, code=INVALID_CODE" {
		t.Fatal(got)
	}
	for _, body := range []string{`{"code":"123456"}`, `{"code":123456}`} {
		for _, withCode := range []bool{true, false} {
			if got := SummarizeBody([]byte(body), withCode).String(); strings.Contains(got, "123456") {
				t.Fatalf("verification code leaked: %s", got)
			}
		}
	}
}

func TestPanicSummary(t *testing.T) {
	if got := PanicSummary(errors.New(privateEmail)).String(); strings.Contains(got, privateEmail) {
		t.Fatal(got)
	}
	if got := PanicSummary(privateEmail).String(); got != "string" {
		t.Fatal(got)
	}
}
