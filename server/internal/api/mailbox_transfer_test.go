package api

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"regexp"
	"strings"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"gorm.io/driver/mysql"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"

	"github.com/wa-plus/wa-plus-extension/server/internal/i18n"
	"github.com/wa-plus/wa-plus-extension/server/internal/models"
	"github.com/wa-plus/wa-plus-extension/server/internal/repositories"
	"github.com/wa-plus/wa-plus-extension/server/internal/services"
)

type transferOutbox chan services.MailMessage

func (out transferOutbox) Send(_ context.Context, msg services.MailMessage) error {
	out <- msg
	return nil
}

// Test the registered routes with the real session and API-key middleware.
func TestAccountTransferRoutesMySQL(t *testing.T) {
	socket := os.Getenv("WAPRO_TEST_MYSQL_SOCKET")
	if socket == "" {
		t.Skip("requires disposable WAPRO_TEST_MYSQL_SOCKET")
	}
	if info, err := os.Stat(socket); err != nil || info.Mode()&os.ModeSocket == 0 {
		t.Fatal("expected a socket")
	}
	open := func(schema string) *gorm.DB {
		d, err := gorm.Open(mysql.Open("root@unix("+socket+")/"+schema+"?parseTime=true"), &gorm.Config{Logger: logger.Discard, IgnoreRelationshipsWhenMigrating: true})
		if err != nil {
			t.Fatal(err)
		}
		conn, err := d.DB()
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { conn.Close() })
		return d
	}
	root := open("")
	name := "api_transfer_" + uuid.NewString()
	if err := root.Exec("CREATE DATABASE `" + name + "`").Error; err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := root.Exec("DROP DATABASE `" + name + "`").Error; err != nil {
			t.Error(err)
		}
	})
	db := open(name)
	if err := db.AutoMigrate(&models.User{}, &models.Tenant{}, &models.AdminRole{}, &models.AdminSession{}, &models.AdminAPIKey{}, &models.AdminUser{}, &models.EmailVerificationCode{}, &models.AccountEmailBudget{}, &models.AccountEmailRecovery{}, &models.AccountEmailChange{}); err != nil {
		t.Fatal(err)
	}
	tenant := models.Tenant{Code: "team", IsActive: true}
	if err := db.Create(&tenant).Error; err != nil {
		t.Fatal(err)
	}
	owner := models.User{TenantID: tenant.ID, Email: "owner@example.test", Role: "owner", Status: "active", ExternalID: "acct:demo"}
	admin := models.AdminUser{TenantID: &tenant.ID, Email: owner.Email, Username: owner.Email, Role: "admin", IsActive: true}
	password := uuid.NewString()
	if err := admin.SetPassword(password); err != nil {
		t.Fatal(err)
	}
	for _, v := range []any{&owner, &admin} {
		if err := db.Create(v).Error; err != nil {
			t.Fatal(err)
		}
	}
	if err := db.Model(&tenant).Update("admin_user_id", admin.ID).Error; err != nil {
		t.Fatal(err)
	}
	token, rawKey := uuid.NewString(), uuid.NewString()
	session := models.AdminSession{Token: token, IsActive: true, ExpiresAt: time.Now().Add(time.Hour), AdminUserID: admin.ID}
	key := models.AdminAPIKey{KeyHash: fmt.Sprintf("%x", sha256.Sum256([]byte(rawKey))), AdminUserID: admin.ID, TenantID: &tenant.ID, IsActive: true}
	for _, v := range []any{&session, &key} {
		if err := db.Create(v).Error; err != nil {
			t.Fatal(err)
		}
	}
	tenants := repositories.NewTenantRepository(db)
	adminAuth := services.NewAdminAuthService(repositories.NewAdminUserRepository(db), repositories.NewAdminRoleRepository(db), repositories.NewAdminSessionRepository(db), tenants, repositories.NewAdminAPIKeyRepository(db))
	auth := services.NewAuthService(repositories.NewUserRepository(db), tenants, nil, uuid.NewString(), 0, 0, 0)
	repo := repositories.NewAuthIdentityRepository(db)
	out := make(transferOutbox, 4)
	auth.SetIdentityRepository(repo)
	auth.SetRequireVerifiedEmail(true)
	codes := services.NewEmailCodeService(repo, out, uuid.NewString())
	codes.SetRecoveryPortalOrigin("https://portal.example.test")
	auth.SetEmailCodeService(codes, true)
	gin.SetMode(gin.TestMode)
	r := gin.New()
	SetupAdminRoutes(r, Dependencies{Database: db, Translator: i18n.NewManager("en"), AuthService: auth, AdminAuthService: adminAuth})
	// Keep one client per fixture. The router's in-memory IP throttles
	// otherwise accumulate across repeated independent test runs.
	client := uuid.New()
	copy(client[:4], []byte{0x20, 0x01, 0x0d, 0xb8})
	remote := net.JoinHostPort(net.IP(client[:]).String(), "8080")
	call := func(action, credential, code string, status int, stage string) {
		t.Helper()
		body, _ := json.Marshal(map[string]string{"email": "new@example.test", "code": code, "locale": "en"})
		req := httptest.NewRequest(http.MethodPost, "/admin/auth/email/transfer/"+action, bytes.NewReader(body))
		req.RemoteAddr = remote
		req.Header.Set("Content-Type", "application/json")
		switch credential {
		case "session":
			req.Header.Set("Authorization", "Bearer "+token)
		case "key":
			req.Header.Set("X-Admin-API-Key", rawKey)
		}
		w := httptest.NewRecorder()
		r.ServeHTTP(w, req)
		if w.Code != status {
			t.Fatalf("%s %s status %d, expected %d", action, credential, w.Code, status)
		}
		if status == 429 && w.Header().Get("Retry-After") == "" {
			t.Fatal("missing retry timing")
		}
		if stage != "" {
			var reply struct{ Data struct{ Stage string } }
			if err := json.Unmarshal(w.Body.Bytes(), &reply); err != nil || reply.Data.Stage != stage {
				t.Fatal("unexpected stage")
			}
		}
	}
	codeFor := func(address string) string {
		t.Helper()
		select {
		case mail := <-out:
			if mail.To != address {
				t.Fatal("wrong recipient")
			}
			code := regexp.MustCompile("Your code: ([0-9]{6})").FindStringSubmatch(mail.Text)
			if len(code) != 2 {
				t.Fatal("missing proof")
			}
			return code[1]
		case <-time.After(3 * time.Second):
			t.Fatal("missing email")
			return ""
		}
	}
	// A linked administrator retains self-service password change after
	// proving the current password, without editing the owner identity.
	changePassword := func(credential, previous, next string, want int) {
		t.Helper()
		body, _ := json.Marshal(map[string]string{"currentPassword": previous, "newPassword": next})
		req := httptest.NewRequest("POST", "/admin/change-password", bytes.NewReader(body))
		req.Header.Set("Content-Type", "application/json")
		if strings.HasPrefix(credential, "ApiKey ") {
			req.Header.Set("X-Admin-API-Key", strings.TrimPrefix(credential, "ApiKey "))
		} else {
			req.Header.Set("Authorization", "Bearer "+credential)
		}
		req.RemoteAddr = remote
		rec := httptest.NewRecorder()
		r.ServeHTTP(rec, req)
		if rec.Code != want {
			t.Fatalf("password change status %d, expected %d", rec.Code, want)
		}
		if want == http.StatusConflict {
			var result struct{ Code int }
			if err := json.Unmarshal(rec.Body.Bytes(), &result); err != nil || result.Code != want {
				t.Fatal("expected a numeric password conflict response")
			}
		}
	}
	fresh := uuid.NewString()
	changePassword("ApiKey "+rawKey, password, fresh, 403)
	changePassword(token, uuid.NewString(), fresh, 400)
	changePassword(token, password, fresh, 200)
	var updated models.AdminUser
	if err := db.First(&updated, admin.ID).Error; err != nil || !updated.CheckPassword(fresh) || updated.CheckPassword(password) {
		t.Fatal("self-service password change failed")
	}
	call("send-code", "", "", 401, "")
	call("send-code", "key", "", 403, "")
	call("send-code", "session", "", 200, "current")
	call("send-code", "session", "", 429, "")
	call("send-code", "session", codeFor(owner.Email), 200, "new")
	// Finish a real transfer after the current password was verified but
	// before its conditional replacement reaches MySQL. The winning reset
	// must invalidate both the stale update and the previous credentials.
	proofForTransfer := codeFor("new@example.test")
	raced := false
	if err := db.Callback().Update().Before("gorm:update").Register("test:transfer_before_password_write", func(tx *gorm.DB) {
		if raced || tx.Statement.Table != "admin_users" {
			return
		}
		fields, ok := tx.Statement.Dest.(map[string]any)
		if !ok || fields["password_hash"] == nil {
			return
		}
		raced = true
		call("confirm", "session", proofForTransfer, 200, "complete")
	}); err != nil {
		t.Fatal(err)
	}
	losing := uuid.NewString()
	changePassword(token, fresh, losing, http.StatusConflict)
	var current models.AdminUser
	if !raced || db.First(&current, admin.ID).Error != nil || current.Email != "new@example.test" || current.CheckPassword(fresh) || current.CheckPassword(losing) {
		t.Fatal("a stale password write affected the recovered account")
	}
	call("send-code", "session", "", 401, "")
	call("send-code", "key", "", 401, "")

	// A separate platform session may start recovery but never confirm it.
	operator := models.AdminUser{Username: "staff", Email: "staff@example.test", Role: "super_admin", IsSuperAdmin: true, IsActive: true}
	if err := db.Create(&operator).Error; err != nil {
		t.Fatal(err)
	}
	staff := models.AdminSession{Token: uuid.NewString(), AdminUserID: operator.ID, IsActive: true, ExpiresAt: time.Now().Add(time.Hour)}
	if err := db.Create(&staff).Error; err != nil {
		t.Fatal(err)
	}
	post := func(path string, input map[string]any, signedIn bool, status int) string {
		t.Helper()
		data, _ := json.Marshal(input)
		req := httptest.NewRequest(http.MethodPost, "/admin/auth/email/"+path, bytes.NewReader(data))
		req.RemoteAddr = remote
		req.Header.Set("Content-Type", "application/json")
		if signedIn {
			req.Header.Set("Authorization", "Bearer "+staff.Token)
		}
		w := httptest.NewRecorder()
		r.ServeHTTP(w, req)
		if w.Code != status {
			t.Fatalf("%s status %d, expected %d", path, w.Code, status)
		}
		return w.Body.String()
	}
	// Verify the actual editor handler on a linked admin. A normal
	// profile edit advances the timestamp and cannot replace the mailbox.
	edit := func(method, path string, id uint, body string, status int) {
		t.Helper()
		req := httptest.NewRequest(method, fmt.Sprintf("/admin/%s/%d", path, id), strings.NewReader(body))
		req.RemoteAddr = remote
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("Authorization", "Bearer "+staff.Token)
		rec := httptest.NewRecorder()
		r.ServeHTTP(rec, req)
		if rec.Code != status {
			t.Fatalf("admin edit %s status %d, expected %d", method, rec.Code, status)
		}
	}
	before := time.Now().UTC().Add(-time.Hour)
	if err := db.Model(&admin).UpdateColumn("updated_at", before).Error; err != nil {
		t.Fatal(err)
	}
	edit("PUT", "admin-users", admin.ID, `{"displayName":"Edited"}`, 200)
	edit("PUT", "admin-users", admin.ID, `{"email":"override@example.test"}`, 409)
	other := models.Tenant{Code: "other", ExternalID: "other", IsActive: true}
	if err := db.Create(&other).Error; err != nil {
		t.Fatal(err)
	}
	move := fmt.Sprintf(`{"tenantId":%d}`, other.ID)
	for _, body := range []string{`{"username":"other"}`, `{"role":"viewer"}`, `{"isActive":false}`, `{"isSuperAdmin":true}`, move, fmt.Sprintf(`{"password":"%s"}`, uuid.NewString())} {
		edit("PUT", "admin-users", admin.ID, body, 409)
	}
	edit("DELETE", "admin-users", admin.ID, "", 409)
	ordinary := models.AdminUser{TenantID: &tenant.ID, Username: "member", Email: "member@example.test", Role: "viewer", IsActive: true}
	if err := db.Create(&ordinary).Error; err != nil {
		t.Fatal(err)
	}
	edit("PUT", "admin-users", ordinary.ID, `{"username":"renamed"}`, 200)
	edit("DELETE", "admin-users", ordinary.ID, "", 200)
	if err := adminAuth.DeleteUser(context.Background(), admin.ID); !errors.Is(err, repositories.ErrProtectedAdminIdentity) {
		t.Fatal("linked admin deactivated", err)
	}
	for _, body := range []string{`{"role":"member"}`, `{"email":"other@example.test"}`, move, `{"status":"inactive"}`} {
		edit("PUT", "users", owner.ID, body, 409)
	}
	edit("DELETE", "users", owner.ID, "", 409)
	edit("PUT", "users", owner.ID, `{"displayName":"Updated owner"}`, 200)
	var edited models.AdminUser
	if err := db.First(&edited, admin.ID).Error; err != nil || edited.DisplayName != "Edited" || edited.Email != "new@example.test" || !edited.UpdatedAt.After(before.Add(time.Minute)) {
		t.Fatal("unexpected linked profile fields", err)
	}
	start := map[string]any{"email": "other@example.test", "tenantId": tenant.ID, "caseReference": "REQ-77", "locale": "en"}
	codes.SetRecoveryPortalOrigin("")
	post("transfer/send-code", start, true, 503)
	codes.SetRecoveryPortalOrigin("https://portal.example.test")
	response := post("transfer/send-code", start, true, 200)
	var message services.MailMessage
	select {
	case message = <-out:
	case <-time.After(3 * time.Second):
		t.Fatal("missing recovery email")
	}
	link := regexp.MustCompile("recover-account#([0-9a-f]{64})").FindStringSubmatch(message.Text)
	proof := regexp.MustCompile("Your code: ([0-9]{6})").FindStringSubmatch(message.Text)
	if len(link) != 2 || len(proof) != 2 || message.To != start["email"] || !strings.Contains(response, "pending") || strings.Contains(response, link[1]) || strings.Contains(response, proof[1]) {
		t.Fatal("recipient isolation failed")
	}
	start["code"] = proof[1]
	post("transfer/confirm", start, true, 403)
	recipient := map[string]any{"email": message.To, "token": link[1], "code": proof[1]}
	// A storage failure must not be presented as a bad code or burn
	// the recipient's proof. Never echo database diagnostics.
	if err := db.Exec("CREATE TRIGGER reject_audit BEFORE INSERT ON account_email_changes FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='private test detail'").Error; err != nil {
		t.Fatal(err)
	}
	if body := post("recovery/confirm", recipient, false, 500); strings.Contains(body, "private test detail") || strings.Contains(body, link[1]) {
		t.Fatal("leaked recovery details")
	}
	if err := db.Exec("DROP TRIGGER reject_audit").Error; err != nil {
		t.Fatal(err)
	}
	post("recovery/confirm", recipient, false, 200)
	post("recovery/confirm", recipient, false, 400)
	var saved models.User
	if err := db.First(&saved, owner.ID).Error; err != nil || saved.Email != message.To || !saved.EmailVerified {
		t.Fatal("expected confirmed recipient")
	}

}
