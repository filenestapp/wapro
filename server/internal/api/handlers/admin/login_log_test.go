package admin

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/DATA-DOG/go-sqlmock"
	"github.com/gin-gonic/gin"
	"golang.org/x/crypto/bcrypt"
	"gorm.io/driver/mysql"
	"gorm.io/gorm"

	"github.com/wa-plus/wa-plus-extension/server/internal/i18n"
	"github.com/wa-plus/wa-plus-extension/server/internal/logger"
	"github.com/wa-plus/wa-plus-extension/server/internal/repositories"
	"github.com/wa-plus/wa-plus-extension/server/internal/services"
)

// printed returns everything that run writes to standard output and the standard logger.
func printed(t *testing.T, run func()) string {
	t.Helper()
	r, w, err := os.Pipe()
	if err != nil {
		t.Fatal(err)
	}
	stdout, logOut := os.Stdout, log.Writer()
	os.Stdout = w
	log.SetOutput(w)
	restore := func() { os.Stdout = stdout; log.SetOutput(logOut) }
	defer restore()
	done := make(chan string)
	go func() { out, _ := io.ReadAll(r); done <- string(out) }()
	run()
	restore()
	w.Close()
	return <-done
}

// The username field may hold an email address or, by mistake, a password.
// The content switch must not change that.
func TestLoginDoesNotPrintUsername(t *testing.T) {
	defer logger.SetContentLogging(false)
	for _, enabled := range []bool{false, true} {
		logger.SetContentLogging(enabled)
		t.Run(fmt.Sprintf("content logging %v", enabled), checkLoginLogs)
	}
}

func checkLoginLogs(t *testing.T) {
	const username = "private-name@wapro.test"
	hash, err := bcrypt.GenerateFromPassword([]byte("synthetic-pass"), bcrypt.MinCost)
	if err != nil {
		t.Fatal(err)
	}
	dir := t.TempDir()
	files := logger.New(logger.Config{Level: "DEBUG", EnableFile: true, LogDir: dir, EnableSQL: true})
	sessionToken := ""
	for _, tc := range []struct {
		name   string
		status int
		expect func(sqlmock.Sqlmock)
	}{
		{"unknown user", http.StatusUnauthorized, func(m sqlmock.Sqlmock) {
			m.ExpectQuery("SELECT").WillReturnError(gorm.ErrRecordNotFound)
			m.ExpectQuery("SELECT").WillReturnError(gorm.ErrRecordNotFound)
		}},
		{"database failure", http.StatusInternalServerError, func(m sqlmock.Sqlmock) {
			m.ExpectQuery("SELECT").WillReturnError(errors.New("lookup failed"))
		}},
		{"success", http.StatusOK, func(m sqlmock.Sqlmock) {
			row := func() *sqlmock.Rows {
				return sqlmock.NewRows([]string{"id", "username", "email", "password_hash", "is_active", "is_super_admin", "role"}).
					AddRow(5, username, username, string(hash), true, true, "super_admin")
			}
			m.MatchExpectationsInOrder(false)
			for i := 0; i < 6; i++ {
				m.ExpectQuery("SELECT").WillReturnRows(row())
			}
			for i := 0; i < 3; i++ {
				m.ExpectBegin()
				m.ExpectExec(".*").WillReturnResult(sqlmock.NewResult(1, 1))
				m.ExpectCommit()
			}
		}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			conn, mock, err := sqlmock.New()
			if err != nil {
				t.Fatal(err)
			}
			defer conn.Close()
			db, err := gorm.Open(mysql.New(mysql.Config{Conn: conn, SkipInitializeWithVersion: true}), &gorm.Config{Logger: logger.NewGormLogger(files)})
			if err != nil {
				t.Fatal(err)
			}
			tc.expect(mock)
			service := services.NewAdminAuthService(repositories.NewAdminUserRepository(db), repositories.NewAdminRoleRepository(db),
				repositories.NewAdminSessionRepository(db), nil)
			handler := NewAdminAuthHandler(service, i18n.NewManager("en"))
			rec := httptest.NewRecorder()
			c, _ := gin.CreateTestContext(rec)
			c.Request = httptest.NewRequest(http.MethodPost, "/admin/login", bytes.NewReader([]byte(`{"username":"`+username+`","password":"synthetic-pass"}`)))
			c.Request.Header.Set("Content-Type", "application/json")

			out := printed(t, func() { handler.Login(c) })
			if rec.Code != tc.status {
				t.Fatalf("status %d: %s", rec.Code, rec.Body)
			}
			if rec.Code == http.StatusOK {
				var reply struct {
					Data struct {
						Token string `json:"token"`
					} `json:"data"`
				}
				if err := json.Unmarshal(rec.Body.Bytes(), &reply); err != nil || reply.Data.Token == "" {
					t.Fatalf("no session token in %s", rec.Body)
				}
				sessionToken = reply.Data.Token
				if strings.Contains(out, sessionToken) {
					t.Fatal("the session token was printed")
				}
			}
			if strings.Contains(out, "private-name") || strings.Contains(out, "synthetic-pass") {
				t.Fatalf("sign-in data was printed: %s", out)
			}
		})
	}

	// The SQL of the lookups reaches the log files through the production adapter.
	names, _ := filepath.Glob(filepath.Join(dir, "*.log"))
	out := ""
	for _, name := range names {
		raw, err := os.ReadFile(name)
		if err != nil {
			t.Fatal(err)
		}
		out += string(raw)
	}
	if strings.Contains(out, "private-name") || strings.Contains(out, "synthetic-pass") {
		t.Fatalf("sign-in data was logged: %s", out)
	}
	if sessionToken == "" || strings.Contains(out, sessionToken) {
		t.Fatal("the session token was logged, or the test did not sign in")
	}
	if !strings.Contains(out, "admin_users") {
		t.Fatalf("the test saw no SQL log: %s", out)
	}
}
