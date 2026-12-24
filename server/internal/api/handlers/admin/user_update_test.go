package admin

import (
	"database/sql/driver"
	"errors"
	"net/http"
	"net/http/httptest"
	"regexp"
	"strings"
	"testing"

	"github.com/DATA-DOG/go-sqlmock"
	"github.com/gin-gonic/gin"
	"gorm.io/driver/mysql"
	"gorm.io/gorm"

	"github.com/wa-plus/wa-plus-extension/server/internal/i18n"
	"github.com/wa-plus/wa-plus-extension/server/internal/middleware"
	"github.com/wa-plus/wa-plus-extension/server/internal/models"
	"github.com/wa-plus/wa-plus-extension/server/internal/repositories"
)

// Issue #64: the user editor writes only the columns it changes, a new email address loses the
// verification of the old one, and even a platform admin cannot remove the account owner.

const ownerRowEmail = "owner@wapro.test"

func editorRow(tenant uint, role, email, name string) *sqlmock.Rows {
	return sqlmock.NewRows([]string{"id", "tenant_id", "external_id", "email", "email_verified", "role", "display_name", "whats_app_role_id"}).
		AddRow(7, tenant, "acct:abc", email, true, role, name, 11)
}

func ownerRow() *sqlmock.Rows {
	return editorRow(3, "owner", ownerRowEmail, "Owner")
}

func memberRow() *sqlmock.Rows {
	return editorRow(3, "member", ownerRowEmail, "Member")
}

func userEditor(t *testing.T, admin *models.AdminUser, initial *sqlmock.Rows) (*gin.Engine, sqlmock.Sqlmock) {
	t.Helper()
	sqlDB, mock, err := sqlmock.New()
	if err != nil {
		t.Fatalf("sqlmock: %v", err)
	}
	db, err := gorm.Open(mysql.New(mysql.Config{Conn: sqlDB, SkipInitializeWithVersion: true}), &gorm.Config{})
	if err != nil {
		t.Fatalf("gorm: %v", err)
	}
	t.Cleanup(func() {
		if err := mock.ExpectationsWereMet(); err != nil {
			t.Error(err)
		}
		sqlDB.Close()
	})
	if initial != nil {
		if admin.IsSuperAdmin {
			mock.ExpectQuery(regexp.QuoteMeta("SELECT * FROM `users` WHERE id = ? ORDER BY")).
				WithArgs(7, 1).WillReturnRows(initial)
		} else {
			mock.ExpectQuery(regexp.QuoteMeta("SELECT * FROM `users`"+scopedUserWhere)).
				WithArgs(7, 3, 1).WillReturnRows(initial)
		}
	}
	gin.SetMode(gin.TestMode)
	r := gin.New()
	h := NewAdminUsersHandler(db, i18n.NewManager("en"))
	h.authorizeWrite = func(*gorm.DB, repositories.AdminWriteCredential) error { return nil }
	setAdmin := func(c *gin.Context) {
		c.Set(string(middleware.AdminUserContextKey), admin)
		c.Next()
	}
	r.PUT("/admin/users/:id", setAdmin, h.Update)
	r.DELETE("/admin/users/:id", setAdmin, h.Delete)
	return r, mock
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

func expectLockedUser(mock sqlmock.Sqlmock, rows *sqlmock.Rows, mailboxLocks int) {
	mock.ExpectBegin()
	for range mailboxLocks {
		mock.ExpectExec("INSERT INTO .account_email_budgets.").WillReturnResult(sqlmock.NewResult(0, 1))
	}
	mock.ExpectQuery(regexp.QuoteMeta("SELECT * FROM `users` WHERE id = ? AND tenant_id = ? LIMIT ? FOR UPDATE")).
		WithArgs(7, 3, 1).WillReturnRows(rows)
}

const scopedUserWhere = " WHERE id = ? AND tenant_id = ?"

func TestUserUpdateNewEmailClearsVerification(t *testing.T) {
	tenant := uint(3)
	r, mock := userEditor(t, &models.AdminUser{TenantID: &tenant}, memberRow())
	expectLockedUser(mock, memberRow(), 2)
	expectEmailUniqueness(mock)
	mock.ExpectExec(regexp.QuoteMeta("UPDATE `users` SET `credential_version`=credential_version + 1,`email`=?,`email_verified`=?,`updated_at`=?"+scopedUserWhere)).
		WithArgs("new@wapro.test", false, sqlmock.AnyArg(), 7, 3).
		WillReturnResult(sqlmock.NewResult(0, 1))
	mock.ExpectExec("DELETE FROM `email_verification_codes` WHERE purpose = \\? AND email LIKE \\?").
		WithArgs("verify_email", "acct:3:7:%").
		WillReturnResult(sqlmock.NewResult(0, 1))
	mock.ExpectCommit()
	if w := send(r, http.MethodPut, `{"email":"new@wapro.test"}`); w.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d %s", w.Code, w.Body.String())
	}
}

func TestUserUpdateRefusesAConcurrentEmailChange(t *testing.T) {
	tenant := uint(3)
	r, mock := userEditor(t, &models.AdminUser{TenantID: &tenant}, ownerRow())
	// Another edit changed the address (to one MySQL's collation would call equal).
	expectLockedUser(mock, editorRow(3, "owner", "ówner@wapro.test", "Owner"), 1)
	mock.ExpectRollback()
	if w := send(r, http.MethodPut, `{"email":"Owner@WAPro.test"}`); w.Code != http.StatusConflict {
		t.Fatalf("expected 409, got %d %s", w.Code, w.Body.String())
	}
}

func TestUserUpdateWritesOnlyChangedColumns(t *testing.T) {
	// A case-only change keeps the verification and revokes nothing, and the untouched
	// email_verified column is not written back from the stale snapshot.
	tenant := uint(3)
	r, mock := userEditor(t, &models.AdminUser{TenantID: &tenant}, ownerRow())
	expectLockedUser(mock, ownerRow(), 1)
	expectEmailUniqueness(mock)
	mock.ExpectExec(regexp.QuoteMeta("UPDATE `users` SET `display_name`=?,`email`=?,`updated_at`=?"+scopedUserWhere)).
		WithArgs("Renamed", "Owner@WAPro.test", sqlmock.AnyArg(), 7, 3).
		WillReturnResult(sqlmock.NewResult(0, 1))
	mock.ExpectCommit()
	if w := send(r, http.MethodPut, `{"displayName":"Renamed","email":"Owner@WAPro.test"}`); w.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d %s", w.Code, w.Body.String())
	}
}

func TestUserEditorCannotRemoveTheAccountOwner(t *testing.T) {
	tenant := uint(3)
	for _, actor := range []*models.AdminUser{{TenantID: &tenant}, {IsSuperAdmin: true}} {
		for name, tc := range map[string]struct{ method, body string }{
			"demote": {http.MethodPut, `{"role":"member"}`},
			"admin":  {http.MethodPut, `{"role":"admin"}`},
			"delete": {http.MethodDelete, ``},
			"move":   {http.MethodPut, `{"tenantId":8}`},
		} {
			r, mock := userEditor(t, actor, ownerRow())
			locks := 0
			if tc.method == http.MethodDelete {
				locks = 1
			}
			expectLockedUser(mock, ownerRow(), locks)
			mock.ExpectRollback()
			if w := send(r, tc.method, tc.body); w.Code != http.StatusConflict || !strings.Contains(w.Body.String(), errAccountOwnerProtected.Error()) {
				t.Fatalf("%s: expected owner protection, got %d %s", name, w.Code, w.Body.String())
			}
		}
	}
}

func TestUserEditorRejectsStaleSnapshots(t *testing.T) {
	tenant := uint(3)
	workspace := &models.AdminUser{TenantID: &tenant}
	platform := &models.AdminUser{IsSuperAdmin: true}
	for _, tc := range []struct {
		name, method, body string
		admin              *models.AdminUser
		locked             *sqlmock.Rows
	}{
		{"profile changed", http.MethodPut, `{"displayName":"Edit"}`, workspace, editorRow(3, "member", ownerRowEmail, "Other edit")},
		{"role changed", http.MethodPut, `{"role":"admin"}`, workspace, editorRow(3, "owner", ownerRowEmail, "Member")},
		{"owner promoted before delete", http.MethodDelete, "", workspace, editorRow(3, "owner", ownerRowEmail, "Member")},
		{"email changed before role edit", http.MethodPut, `{"role":"admin"}`, workspace, editorRow(3, "member", "private@wapro.test", "Member")},
		{"moved before edit", http.MethodPut, `{"phone":"123"}`, workspace, editorRow(9, "owner", "private@wapro.test", "Private")},
		{"moved before delete", http.MethodDelete, "", workspace, editorRow(9, "owner", "private@wapro.test", "Private")},
		{"vanished before update", http.MethodPut, `{"status":"inactive"}`, workspace, sqlmock.NewRows([]string{"id"})},
		{"vanished before delete", http.MethodDelete, "", workspace, sqlmock.NewRows([]string{"id"})},
		{"platform stale move", http.MethodPut, `{"tenantId":8}`, platform, editorRow(9, "member", ownerRowEmail, "Member")},
		{"platform stale delete", http.MethodDelete, "", platform, editorRow(3, "admin", ownerRowEmail, "Member")},
	} {
		t.Run(tc.name, func(t *testing.T) {
			r, mock := userEditor(t, tc.admin, memberRow())
			locks := 0
			if tc.method == http.MethodDelete {
				locks = 1
			}
			expectLockedUser(mock, tc.locked, locks)
			mock.ExpectRollback()
			w := send(r, tc.method, tc.body)
			if w.Code != http.StatusConflict || w.Body.String() != `{"code":409,"data":null,"message":"The user changed while saving. Reload and try again"}` {
				t.Fatalf("expected a generic conflict, got %d %s", w.Code, w.Body.String())
			}
		})
	}
}

func expectDestinationTenant(mock sqlmock.Sqlmock) {
	mock.ExpectQuery(regexp.QuoteMeta("SELECT * FROM `tenants` WHERE id = ?")).
		WithArgs(8, 1).WillReturnRows(sqlmock.NewRows([]string{"id"}).AddRow(8))
}

func TestUserEditorScopedWrites(t *testing.T) {
	tenant := uint(3)
	workspace := &models.AdminUser{TenantID: &tenant}
	platform := &models.AdminUser{IsSuperAdmin: true}
	for _, tc := range []struct {
		name, body, column string
		value              any
		admin              *models.AdminUser
		row                func() *sqlmock.Rows
	}{
		{"profile", `{"displayName":"Renamed"}`, "display_name", "Renamed", workspace, ownerRow},
		{"role", `{"role":"admin"}`, "role", "admin", workspace, memberRow},
		{"platform move", `{"tenantId":8}`, "tenant_id", 8, platform, memberRow},
		{"member delete", "", "", nil, workspace, memberRow},
		{"platform member delete", "", "", nil, platform, memberRow},
	} {
		t.Run(tc.name, func(t *testing.T) {
			r, mock := userEditor(t, tc.admin, tc.row())
			locks := 0
			if tc.body == "" {
				locks = 1
			}
			expectLockedUser(mock, tc.row(), locks)
			if tc.column == "tenant_id" {
				expectDestinationTenant(mock)
				// The role of the old workspace is replaced by the default role of the new one.
				mock.ExpectQuery(regexp.QuoteMeta("SELECT `id` FROM `whatsapp_roles` WHERE tenant_id = ? AND is_default = ?")).
					WithArgs(8, true, 1).WillReturnRows(sqlmock.NewRows([]string{"id"}).AddRow(21))
				mock.ExpectExec(regexp.QuoteMeta("DELETE FROM `seat_invitations` WHERE handover_user_id = ?")).WithArgs(7).WillReturnResult(sqlmock.NewResult(0, 0))
			}
			method := http.MethodPut
			if tc.body == "" {
				method = http.MethodDelete
				mock.ExpectExec(regexp.QuoteMeta("DELETE FROM `seat_invitations` WHERE handover_user_id = ?")).WithArgs(7).WillReturnResult(sqlmock.NewResult(0, 0))
				mock.ExpectExec(regexp.QuoteMeta("DELETE FROM `users`"+scopedUserWhere)).
					WithArgs(7, 3).WillReturnResult(sqlmock.NewResult(0, 1))
			} else {
				columns, joined := "", ""
				if tc.column != "display_name" {
					columns = "`credential_version`=credential_version + 1,"
				}
				args := []driver.Value{tc.value, sqlmock.AnyArg(), 7, 3}
				role := ""
				if tc.column == "tenant_id" {
					role, joined = ",`whats_app_role_id`=?", "`joined_at`=?,"
					args = []driver.Value{sqlmock.AnyArg(), tc.value, 21, sqlmock.AnyArg(), 7, 3}
				}
				mock.ExpectExec(regexp.QuoteMeta("UPDATE `users` SET "+columns+joined+"`"+tc.column+"`=?"+role+",`updated_at`=?"+scopedUserWhere)).
					WithArgs(args...).WillReturnResult(sqlmock.NewResult(0, 1))
			}
			mock.ExpectCommit()
			if w := send(r, method, tc.body); w.Code != http.StatusOK {
				t.Fatalf("expected 200, got %d %s", w.Code, w.Body.String())
			}
		})
	}
}

func TestUserEditorValidation(t *testing.T) {
	tenant := uint(3)
	for _, tc := range []struct {
		name, method, body string
		initial            *sqlmock.Rows
		status             int
	}{
		{"invalid email", http.MethodPut, `{"email":"invalid"}`, nil, http.StatusBadRequest},
		{"unavailable on update", http.MethodPut, `{"role":"admin"}`, sqlmock.NewRows([]string{"id"}), http.StatusNotFound},
		{"unavailable on delete", http.MethodDelete, "", sqlmock.NewRows([]string{"id"}), http.StatusNotFound},
	} {
		t.Run(tc.name, func(t *testing.T) {
			r, _ := userEditor(t, &models.AdminUser{TenantID: &tenant}, tc.initial)
			if w := send(r, tc.method, tc.body); w.Code != tc.status {
				t.Fatalf("expected %d, got %d %s", tc.status, w.Code, w.Body.String())
			}
		})
	}
}

func TestUserUpdateValidationUnderLock(t *testing.T) {
	tenant := uint(3)
	workspace := &models.AdminUser{TenantID: &tenant}
	for _, tc := range []struct {
		name, body string
		admin      *models.AdminUser
		query      string
		rows       *sqlmock.Rows
		status     int
	}{
		{"invalid destination", `{"tenantId":0}`, workspace, "", nil, http.StatusBadRequest},
		{"forbidden move", `{"tenantId":8,"email":"new@wapro.test"}`, workspace, "", nil, http.StatusForbidden},
		{"missing destination", `{"tenantId":8}`, &models.AdminUser{IsSuperAdmin: true},
			"SELECT * FROM `tenants` WHERE id = ?", sqlmock.NewRows([]string{"id"}), http.StatusBadRequest},
		{"duplicate email", `{"email":"new@wapro.test"}`, workspace,
			"SELECT * FROM `users` WHERE email = ? AND tenant_id = ? AND id != ?", sqlmock.NewRows([]string{"id"}).AddRow(8), http.StatusConflict},
		{"duplicate external ID", `{"externalId":"6580001111"}`, workspace,
			"SELECT * FROM `users` WHERE external_id = ? AND tenant_id = ? AND id != ?", sqlmock.NewRows([]string{"id"}).AddRow(8), http.StatusConflict},
	} {
		t.Run(tc.name, func(t *testing.T) {
			r, mock := userEditor(t, tc.admin, memberRow())
			locks := 0
			if strings.Contains(tc.body, `"email"`) {
				locks = 2
			}
			expectLockedUser(mock, memberRow(), locks)
			if tc.query != "" {
				mock.ExpectQuery(regexp.QuoteMeta(tc.query)).WillReturnRows(tc.rows)
			}
			mock.ExpectRollback()
			if w := send(r, http.MethodPut, tc.body); w.Code != tc.status {
				t.Fatalf("expected %d, got %d %s", tc.status, w.Code, w.Body.String())
			}
		})
	}
}

func TestUserEditorNoOpStillChecksSnapshot(t *testing.T) {
	tenant := uint(3)
	r, mock := userEditor(t, &models.AdminUser{TenantID: &tenant}, memberRow())
	expectLockedUser(mock, memberRow(), 0)
	mock.ExpectCommit()
	if w := send(r, http.MethodPut, `{"role":"member"}`); w.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d %s", w.Code, w.Body.String())
	}
}

func TestUserEditorZeroRowsAffected(t *testing.T) {
	tenant := uint(3)
	for _, method := range []string{http.MethodPut, http.MethodDelete} {
		t.Run(method, func(t *testing.T) {
			r, mock := userEditor(t, &models.AdminUser{TenantID: &tenant}, memberRow())
			locks := 0
			if method == http.MethodDelete {
				locks = 1
			}
			expectLockedUser(mock, memberRow(), locks)
			body := ""
			if method == http.MethodPut {
				body = `{"role":"admin"}`
				mock.ExpectExec("UPDATE `users`").WillReturnResult(sqlmock.NewResult(0, 0))
			} else {
				mock.ExpectExec("DELETE FROM `seat_invitations`").WillReturnResult(sqlmock.NewResult(0, 0))
				mock.ExpectExec("DELETE FROM `users`").WillReturnResult(sqlmock.NewResult(0, 0))
			}
			mock.ExpectRollback()
			if w := send(r, method, body); w.Code != http.StatusConflict {
				t.Fatalf("expected 409, got %d %s", w.Code, w.Body.String())
			}
		})
	}
}

func TestUserUpdateRollsBackWhenRevocationFails(t *testing.T) {
	t.Chdir(t.TempDir())
	tenant := uint(3)
	r, mock := userEditor(t, &models.AdminUser{TenantID: &tenant}, memberRow())
	expectLockedUser(mock, memberRow(), 2)
	expectEmailUniqueness(mock)
	mock.ExpectExec(regexp.QuoteMeta("UPDATE `users` SET `credential_version`=credential_version + 1,`email`=?,`email_verified`=?,`updated_at`=?"+scopedUserWhere)).
		WithArgs("new@wapro.test", false, sqlmock.AnyArg(), 7, 3).WillReturnResult(sqlmock.NewResult(0, 1))
	mock.ExpectExec(regexp.QuoteMeta("DELETE FROM `email_verification_codes` WHERE purpose = ? AND email LIKE ?")).
		WithArgs("verify_email", "acct:3:7:%").WillReturnError(errors.New("synthetic revocation failure"))
	mock.ExpectRollback()
	if w := send(r, http.MethodPut, `{"email":"new@wapro.test"}`); w.Code != http.StatusInternalServerError {
		t.Fatalf("expected 500, got %d %s", w.Code, w.Body.String())
	}
}

func TestUserEditorRequiresMailboxProof(t *testing.T) {
	tenant := uint(3)
	for _, tc := range []struct {
		initial func() *sqlmock.Rows
		body    string
	}{
		{ownerRow, `{"email":"other@example.test"}`},
		{memberRow, `{"role":"owner"}`},
		{ownerRow, `{"password":"replacement"}`},
	} {
		r, mock := userEditor(t, &models.AdminUser{TenantID: &tenant}, tc.initial())
		locks := 0
		if strings.Contains(tc.body, `"email"`) {
			locks = 2
		}
		expectLockedUser(mock, tc.initial(), locks)
		mock.ExpectRollback()
		if w := send(r, http.MethodPut, tc.body); w.Code != 409 {
			t.Fatalf("expected 409, got %d", w.Code)
		}
	}
}
