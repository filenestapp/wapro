package admin

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/DATA-DOG/go-sqlmock"
	"github.com/gin-gonic/gin"
	"gorm.io/driver/mysql"
	"gorm.io/gorm"

	"github.com/wa-plus/wa-plus-extension/server/internal/middleware"
	"github.com/wa-plus/wa-plus-extension/server/internal/models"
)

// Issue #64: the user editor writes only the columns it changes, a new email address loses the
// verification of the old one, and a workspace admin cannot take away the account owner.

const ownerRowEmail = "owner@wapro.test"

func userEditor(t *testing.T, admin *models.AdminUser) (*gin.Engine, sqlmock.Sqlmock, func()) {
	t.Helper()
	sqlDB, mock, err := sqlmock.New()
	if err != nil {
		t.Fatalf("sqlmock: %v", err)
	}
	db, err := gorm.Open(mysql.New(mysql.Config{Conn: sqlDB, SkipInitializeWithVersion: true}), &gorm.Config{})
	if err != nil {
		t.Fatalf("gorm: %v", err)
	}
	mock.ExpectQuery("SELECT \\* FROM `users` WHERE id = \\?").
		WillReturnRows(sqlmock.NewRows([]string{"id", "tenant_id", "external_id", "email", "email_verified", "role", "display_name"}).
			AddRow(7, 3, "acct:abc", ownerRowEmail, true, "owner", "Owner"))
	gin.SetMode(gin.TestMode)
	r := gin.New()
	h := NewAdminUsersHandler(db, nil)
	setAdmin := func(c *gin.Context) {
		c.Set(string(middleware.AdminUserContextKey), admin)
		c.Next()
	}
	r.PUT("/admin/users/:id", setAdmin, h.Update)
	r.DELETE("/admin/users/:id", setAdmin, h.Delete)
	return r, mock, func() { sqlDB.Close() }
}

func send(r *gin.Engine, method, body string) *httptest.ResponseRecorder {
	w := httptest.NewRecorder()
	r.ServeHTTP(w, httptest.NewRequest(method, "/admin/users/7", strings.NewReader(body)))
	return w
}

func expectEmailUniqueness(mock sqlmock.Sqlmock) {
	mock.ExpectQuery("SELECT \\* FROM `users` WHERE email = \\? AND tenant_id = \\? AND id != \\?").
		WillReturnRows(sqlmock.NewRows([]string{"id"}))
}

func expectLockedEmail(mock sqlmock.Sqlmock, email string) {
	mock.ExpectQuery("SELECT `id`,`email` FROM `users` WHERE id = \\? .*FOR UPDATE").
		WillReturnRows(sqlmock.NewRows([]string{"id", "email"}).AddRow(7, email))
}

func TestUserUpdateNewEmailClearsVerification(t *testing.T) {
	tenant := uint(3)
	r, mock, done := userEditor(t, &models.AdminUser{TenantID: &tenant})
	defer done()
	expectEmailUniqueness(mock)
	mock.ExpectBegin()
	expectLockedEmail(mock, ownerRowEmail)
	mock.ExpectExec("UPDATE `users` SET `email`=\\?,`email_verified`=\\?,`updated_at`=\\? WHERE id = \\?").
		WithArgs("new@wapro.test", false, sqlmock.AnyArg(), 7).
		WillReturnResult(sqlmock.NewResult(0, 1))
	mock.ExpectExec("DELETE FROM `email_verification_codes` WHERE purpose = \\? AND email LIKE \\?").
		WithArgs("verify_email", "acct:3:7:%").
		WillReturnResult(sqlmock.NewResult(0, 1))
	mock.ExpectCommit()
	if w := send(r, http.MethodPut, `{"email":"new@wapro.test"}`); w.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d %s", w.Code, w.Body.String())
	}
	if err := mock.ExpectationsWereMet(); err != nil {
		t.Fatal(err)
	}
}

func TestUserUpdateRefusesAConcurrentEmailChange(t *testing.T) {
	tenant := uint(3)
	r, mock, done := userEditor(t, &models.AdminUser{TenantID: &tenant})
	defer done()
	expectEmailUniqueness(mock)
	mock.ExpectBegin()
	// Another edit changed the address (to one MySQL's collation would call equal).
	expectLockedEmail(mock, "ówner@wapro.test")
	mock.ExpectRollback()
	if w := send(r, http.MethodPut, `{"email":"Owner@WAPro.test"}`); w.Code != http.StatusConflict {
		t.Fatalf("expected 409, got %d %s", w.Code, w.Body.String())
	}
	if err := mock.ExpectationsWereMet(); err != nil {
		t.Fatal(err)
	}
}

func TestUserUpdateWritesOnlyChangedColumns(t *testing.T) {
	// A case-only change keeps the verification and revokes nothing, and the untouched
	// email_verified column is not written back from the stale snapshot.
	tenant := uint(3)
	r, mock, done := userEditor(t, &models.AdminUser{TenantID: &tenant})
	defer done()
	expectEmailUniqueness(mock)
	mock.ExpectBegin()
	expectLockedEmail(mock, ownerRowEmail)
	mock.ExpectExec("UPDATE `users` SET `display_name`=\\?,`email`=\\?,`updated_at`=\\? WHERE id = \\?").
		WithArgs("Renamed", "Owner@WAPro.test", sqlmock.AnyArg(), 7).
		WillReturnResult(sqlmock.NewResult(0, 1))
	mock.ExpectCommit()
	if w := send(r, http.MethodPut, `{"displayName":"Renamed","email":"Owner@WAPro.test"}`); w.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d %s", w.Code, w.Body.String())
	}
	if err := mock.ExpectationsWereMet(); err != nil {
		t.Fatal(err)
	}
}

func TestWorkspaceAdminCannotRemoveTheAccountOwner(t *testing.T) {
	tenant := uint(3)
	for name, tc := range map[string]struct{ method, body string }{
		"demote": {http.MethodPut, `{"role":"member"}`},
		"admin":  {http.MethodPut, `{"role":"admin"}`},
		"delete": {http.MethodDelete, ``},
	} {
		r, mock, done := userEditor(t, &models.AdminUser{TenantID: &tenant})
		if w := send(r, tc.method, tc.body); w.Code != http.StatusConflict {
			t.Fatalf("%s: expected 409, got %d %s", name, w.Code, w.Body.String())
		}
		if err := mock.ExpectationsWereMet(); err != nil {
			t.Fatalf("%s: %v", name, err)
		}
		done()
	}

	// A platform admin can (recovery).
	r, mock, done := userEditor(t, &models.AdminUser{IsSuperAdmin: true})
	defer done()
	mock.ExpectBegin()
	mock.ExpectExec("UPDATE `users` SET `role`=\\?").WillReturnResult(sqlmock.NewResult(0, 1))
	mock.ExpectCommit()
	if w := send(r, http.MethodPut, `{"role":"member"}`); w.Code != http.StatusOK {
		t.Fatalf("platform admin: expected 200, got %d %s", w.Code, w.Body.String())
	}
}
