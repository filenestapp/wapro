package middleware

import (
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/DATA-DOG/go-sqlmock"
	"github.com/gin-gonic/gin"
	"gorm.io/driver/mysql"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"

	"github.com/wa-plus/wa-plus-extension/server/internal/repositories"
	"github.com/wa-plus/wa-plus-extension/server/internal/services"
)

func TestExtractAdminAPIKeyAcceptsBearerWAKPrefix(t *testing.T) {
	gin.SetMode(gin.TestMode)
	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	c.Request = httptest.NewRequest(http.MethodPost, "/admin/mcp", nil)
	c.Request.Header.Set("Authorization", "Bearer wak_abc123")

	if got := extractAdminAPIKey(c); got != "wak_abc123" {
		t.Fatalf("extractAdminAPIKey() = %q, want wak_abc123", got)
	}
}

func TestExtractAdminAPIKeyDoesNotTreatNormalBearerAsAPIKey(t *testing.T) {
	gin.SetMode(gin.TestMode)
	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	c.Request = httptest.NewRequest(http.MethodPost, "/admin/mcp", nil)
	c.Request.Header.Set("Authorization", "Bearer session-token")

	if got := extractAdminAPIKey(c); got != "" {
		t.Fatalf("extractAdminAPIKey() = %q, want empty string", got)
	}
}

func TestAdminAuthTellsAFailedReadFromAnEndedCredential(t *testing.T) {
	gin.SetMode(gin.TestMode)
	const (
		failed  = "Something went wrong. Please try again later."
		session = "Invalid or expired token"
		key     = "Invalid or expired API key"
	)
	lost := errors.New("connection lost")
	later, earlier := time.Now().Add(time.Hour), time.Now().Add(-time.Hour)
	for _, tc := range []struct {
		name, header string
		credential   error // of the read of the session or key
		account      error // of the read of its administrator
		expires      time.Time
		disabled     bool
		want         int
		message      string
	}{
		{"session, read fails", "Bearer token", lost, nil, later, false, 500, failed},
		{"session, account read fails", "Bearer token", nil, lost, later, false, 500, failed},
		{"session missing", "Bearer token", gorm.ErrRecordNotFound, nil, later, false, 401, session},
		{"session expired", "Bearer token", nil, nil, earlier, false, 401, session},
		{"session of a disabled account", "Bearer token", nil, nil, later, true, 401, "User account is disabled"},
		{"session valid", "Bearer token", nil, nil, later, false, 204, ""},
		{"key, read fails", "Bearer wak_key", lost, nil, later, false, 500, failed},
		{"key, account read fails", "Bearer wak_key", nil, lost, later, false, 500, failed},
		{"key missing", "Bearer wak_key", gorm.ErrRecordNotFound, nil, later, false, 401, key},
		{"key expired", "Bearer wak_key", nil, nil, earlier, false, 401, key},
		{"key of a disabled account", "Bearer wak_key", nil, nil, later, true, 401, key},
		{"key valid", "Bearer wak_key", nil, nil, later, false, 204, ""},
	} {
		t.Run(tc.name, func(t *testing.T) {
			conn, mock, err := sqlmock.New()
			if err != nil {
				t.Fatal(err)
			}
			defer conn.Close()
			db, err := gorm.Open(mysql.New(mysql.Config{Conn: conn, SkipInitializeWithVersion: true}), &gorm.Config{Logger: logger.Discard, SkipDefaultTransaction: true})
			if err != nil {
				t.Fatal(err)
			}
			table := "admin_sessions"
			if strings.Contains(tc.header, "wak_") {
				table = "admin_api_keys"
			}
			credential := mock.ExpectQuery("SELECT \\* FROM `" + table + "` WHERE ")
			if tc.credential != nil {
				credential.WillReturnError(tc.credential)
			} else {
				credential.WillReturnRows(sqlmock.NewRows([]string{"id", "admin_user_id", "is_active", "expires_at"}).AddRow(1, 7, true, tc.expires))
				account := mock.ExpectQuery("SELECT \\* FROM `admin_users` WHERE ")
				if tc.account != nil {
					account.WillReturnError(tc.account)
				} else {
					account.WillReturnRows(sqlmock.NewRows([]string{"id", "is_active"}).AddRow(7, !tc.disabled))
				}
			}
			if tc.want == 204 && table == "admin_api_keys" {
				mock.ExpectExec("UPDATE `admin_api_keys`").WillReturnResult(sqlmock.NewResult(0, 1))
			}
			admins := services.NewAdminAuthService(repositories.NewAdminUserRepository(db), repositories.NewAdminRoleRepository(db),
				repositories.NewAdminSessionRepository(db), repositories.NewTenantRepository(db), repositories.NewAdminAPIKeyRepository(db))
			engine := gin.New()
			reached := false
			engine.GET("/", AdminAuthRequired(admins), func(c *gin.Context) {
				reached = true
				c.Status(http.StatusNoContent)
			})
			req := httptest.NewRequest(http.MethodGet, "/", nil)
			req.Header.Set("Authorization", tc.header)
			rec := httptest.NewRecorder()
			engine.ServeHTTP(rec, req)
			body := rec.Body.String()
			if rec.Code != tc.want || !strings.Contains(body, tc.message) || strings.Contains(body, "connection lost") {
				t.Errorf("got %d %s, want %d %s", rec.Code, body, tc.want, tc.message)
			}
			if reached != (tc.want == 204) {
				t.Errorf("handler reached: %v", reached)
			}
			if err := mock.ExpectationsWereMet(); err != nil {
				t.Error(err)
			}
		})
	}
}
