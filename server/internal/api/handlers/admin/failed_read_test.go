package admin

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"regexp"
	"strings"
	"testing"

	"github.com/DATA-DOG/go-sqlmock"
	"github.com/gin-gonic/gin"
	"golang.org/x/crypto/bcrypt"
	"gorm.io/driver/mysql"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"

	"github.com/wa-plus/wa-plus-extension/server/internal/i18n"
	"github.com/wa-plus/wa-plus-extension/server/internal/middleware"
	"github.com/wa-plus/wa-plus-extension/server/internal/models"
	"github.com/wa-plus/wa-plus-extension/server/internal/repositories"
	"github.com/wa-plus/wa-plus-extension/server/internal/services"
)

type readAnswer struct {
	table string
	rows  *sqlmock.Rows
	err   error
}

// failedReadHandler returns a handler whose database gives these answers in this order.
func failedReadHandler(t *testing.T, answers []readAnswer) *AdminAuthHandler {
	t.Helper()
	conn, mock, err := sqlmock.New()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := mock.ExpectationsWereMet(); err != nil {
			t.Error(err)
		}
		conn.Close()
	})
	db, err := gorm.Open(mysql.New(mysql.Config{Conn: conn, SkipInitializeWithVersion: true}), &gorm.Config{Logger: logger.Discard})
	if err != nil {
		t.Fatal(err)
	}
	for _, answer := range answers {
		query := mock.ExpectQuery(regexp.QuoteMeta("FROM `" + answer.table + "`"))
		if answer.err != nil {
			query.WillReturnError(answer.err)
		} else {
			query.WillReturnRows(answer.rows)
		}
	}
	admins := services.NewAdminAuthService(repositories.NewAdminUserRepository(db), repositories.NewAdminRoleRepository(db),
		repositories.NewAdminSessionRepository(db), repositories.NewTenantRepository(db))
	translator := i18n.NewManager("en")
	translator.LoadLocale("en", i18n.DefaultLocales()["en"])
	return NewAdminAuthHandler(admins, translator)
}

func TestAdminLoginTellsAFailedReadFromWrongDetails(t *testing.T) {
	gin.SetMode(gin.TestMode)
	hash, err := bcrypt.GenerateFromPassword([]byte("password1"), bcrypt.MinCost)
	if err != nil {
		t.Fatal(err)
	}
	lost := errors.New("connection lost")
	workspace := func(active bool) readAnswer {
		return readAnswer{table: "tenants", rows: sqlmock.NewRows([]string{"id", "code", "is_active"}).AddRow(3, "acme", active)}
	}
	account := readAnswer{table: "admin_users", rows: sqlmock.NewRows([]string{"id", "username", "tenant_id", "role", "is_active", "password_hash"}).
		AddRow(7, "admin", 3, "admin", true, string(hash))}
	for _, tc := range []struct {
		name    string
		answers []readAnswer
		want    int
		message string
	}{
		{"workspace read fails", []readAnswer{{table: "tenants", err: lost}}, 500, "Sign-in failed"},
		{"workspace unknown", []readAnswer{{table: "tenants", err: gorm.ErrRecordNotFound}}, 401, "Invalid username"},
		{"workspace inactive", []readAnswer{workspace(false)}, 401, "Invalid username"},
		{"role read fails", []readAnswer{workspace(true), account, {table: "tenants", rows: sqlmock.NewRows([]string{"id"}).AddRow(3)}, {table: "admin_roles", err: lost}}, 0, ""},
	} {
		t.Run(tc.name, func(t *testing.T) {
			h := failedReadHandler(t, tc.answers)
			if tc.name == "role read fails" {
				// The error of the read itself: nothing was tried after it.
				_, err := h.adminService.Login(context.Background(), services.LoginRequest{Username: "admin", Password: "password1", TenantCode: "acme"}, "", "")
				if !errors.Is(err, lost) {
					t.Fatalf("got %v", err)
				}
				return
			}
			engine := gin.New()
			engine.POST("/", h.Login)
			w := httptest.NewRecorder()
			engine.ServeHTTP(w, httptest.NewRequest(http.MethodPost, "/", strings.NewReader(`{"username":"admin","password":"password1","tenantCode":"acme"}`)))
			if body := w.Body.String(); w.Code != tc.want || !strings.Contains(body, tc.message) || strings.Contains(body, "connection lost") {
				t.Fatalf("got %d %s, want %d %s", w.Code, body, tc.want, tc.message)
			}
		})
	}
}

func TestAdminProfileAnswersAFailedReadAsAServerError(t *testing.T) {
	gin.SetMode(gin.TestMode)
	lost := errors.New("connection lost")
	tenantID := uint(3)
	user := &models.AdminUser{BaseModel: models.BaseModel{ID: 7}, TenantID: &tenantID, Role: "admin", IsActive: true}
	account := []readAnswer{
		{table: "admin_users", rows: sqlmock.NewRows([]string{"id", "tenant_id", "role", "is_active"}).AddRow(7, 3, "admin", true)},
		{table: "tenants", rows: sqlmock.NewRows([]string{"id"}).AddRow(3)},
	}
	for name, answers := range map[string][]readAnswer{
		"account": {{table: "admin_users", err: lost}},
		"role":    append(account, readAnswer{table: "admin_roles", err: lost}),
	} {
		t.Run(name, func(t *testing.T) {
			h := failedReadHandler(t, answers)
			engine := gin.New()
			engine.GET("/", func(c *gin.Context) { c.Set(string(middleware.AdminUserContextKey), user) }, h.Me)
			w := httptest.NewRecorder()
			engine.ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/", nil))
			if body := w.Body.String(); w.Code != 500 || !strings.Contains(body, "Something went wrong. Please try again later.") {
				t.Fatalf("got %d %s", w.Code, body)
			}
		})
	}
}

func TestAdminSessionAnswerFailsWhenTheRoleCannotBeRead(t *testing.T) {
	lost := errors.New("connection lost")
	h := failedReadHandler(t, []readAnswer{
		{table: "admin_sessions", rows: sqlmock.NewRows([]string{"id", "admin_user_id"}).AddRow(1, 7)},
		{table: "admin_users", rows: sqlmock.NewRows([]string{"id", "tenant_id", "role", "is_active"}).AddRow(7, 3, "admin", true)},
		{table: "tenants", rows: sqlmock.NewRows([]string{"id"}).AddRow(3)},
		{table: "admin_roles", err: lost},
	})
	if res, err := h.adminService.SessionResponse(context.Background(), "token"); !errors.Is(err, lost) {
		t.Fatalf("got %+v, %v", res, err)
	}
}
