package logger

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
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

// The error, slow-query and SQL-file paths must all omit bound values, inline literals and the
// values MySQL quotes in its errors.
func TestGormLoggerOmitsValues(t *testing.T) {
	for _, env := range []string{"production", "development"} {
		t.Run(env, func(t *testing.T) {
			conn, mock, err := sqlmock.New()
			if err != nil {
				t.Fatal(err)
			}
			defer conn.Close()
			l, buf := captured(env)
			l.enableSQL, l.logDir = true, t.TempDir()
			gl := NewGormLogger(l)
			db, err := gorm.Open(mysql.New(mysql.Config{Conn: conn, SkipInitializeWithVersion: true}), &gorm.Config{Logger: gl})
			if err != nil {
				t.Fatal(err)
			}
			mock.ExpectExec("UPDATE users").WillReturnError(&mysqldriver.MySQLError{
				Number: 1062, SQLState: [5]byte{'2', '3', '0', '0', '0'},
				Message: "Duplicate entry '" + privateEmail + "' for key 'users.email'"})
			db.Exec("UPDATE users SET email = ? WHERE phone = '"+privatePhone+"' AND id = ?", privateEmail, 7)
			assertClean(t, buf.String(), privateEmail, privatePhone)
			if !strings.Contains(buf.String(), "UPDATE users SET email = ?") || !strings.Contains(buf.String(), "mysql error 1062") {
				t.Fatalf("diagnostics lost: %s", buf.String())
			}

			buf.Reset()
			gl.SlowThreshold = time.Nanosecond
			mock.ExpectExec("UPDATE users").WillReturnResult(sqlmock.NewResult(0, 1))
			db.Exec("UPDATE users SET phone = ?", privatePhone)
			assertClean(t, buf.String(), privatePhone)

			files, _ := filepath.Glob(filepath.Join(l.logDir, "sql-*.log"))
			if len(files) != 1 {
				t.Fatalf("SQL log files: %v", files)
			}
			raw, err := os.ReadFile(files[0])
			if err != nil {
				t.Fatal(err)
			}
			assertClean(t, string(raw), privateEmail, privatePhone)
		})
	}
}

func TestGormLoggerMessagesOmitArguments(t *testing.T) {
	l, buf := captured("production")
	gl := NewGormLogger(l).LogMode(gormlogger.Info)
	gl.Error(context.Background(), "failed %v %v", struct{ Email string }{privateEmail},
		fmt.Errorf("Error 1062 (23000): Duplicate entry '%s' for key 'x'", privateEmail))
	assertClean(t, buf.String(), privateEmail)
}

// Handlers outside this package still pass raw bodies, queries and paths to the logger.
func TestLoggerSummarizesRawRequestFields(t *testing.T) {
	l, buf := captured("production")
	var stored LogEntry
	done := make(chan struct{})
	l.enableDB, l.dbCallback = true, func(e LogEntry) { stored = e; close(done) }
	fields := map[string]interface{}{
		"body":  `{"text":"private words","` + privatePhone + `":1}`,
		"query": "[a]=" + privateEmail + "&page=2",
		"path":  "/api/contacts/" + privatePhone + "@c.us/notes/12",
		"error": fmt.Errorf("save: %w", &mysqldriver.MySQLError{Number: 1406, Message: "Data too long '" + privateEmail + "'"}),
	}
	l.Error("handler request", fields)
	<-done
	for _, out := range []string{buf.String(), fmt.Sprintf("%+v", stored)} {
		assertClean(t, out, "private words", privatePhone, privateEmail)
		for _, kept := range []string{"text", "page", "/api/contacts/[id]/notes/12", "save: mysql error 1406"} {
			if !strings.Contains(out, kept) {
				t.Fatalf("diagnostics lost %q: %s", kept, out)
			}
		}
	}
	if len(fields) != 4 || fields["error"] == nil {
		t.Fatal("the caller's map must not be modified")
	}
}

func TestSummarizeBodyKeepsOnlyErrorCodes(t *testing.T) {
	if got := SummarizeBody([]byte(`{"code":"INVALID_CODE","message":"x y"}`), true).String(); !strings.Contains(got, "code=INVALID_CODE") || strings.Contains(got, "x y") {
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
	if got := PanicSummary(errors.New(privateEmail)); strings.Contains(got, privateEmail) {
		t.Fatal(got)
	}
	if got := PanicSummary(privateEmail); got != "string" {
		t.Fatal(got)
	}
}
