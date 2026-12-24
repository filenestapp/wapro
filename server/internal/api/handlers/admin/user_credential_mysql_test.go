package admin

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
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

func TestAdminUserWriteGuardMySQL(t *testing.T) {
	socket := os.Getenv("WAPRO_TEST_MYSQL_SOCKET")
	if socket == "" {
		t.Skip("requires disposable MySQL socket")
	}
	if st, err := os.Stat(socket); err != nil || st.Mode()&os.ModeSocket == 0 {
		t.Fatal("expected private Unix socket")
	}
	open := func(name string) *gorm.DB {
		db, err := gorm.Open(mysql.Open("root@unix("+socket+")/"+name+"?parseTime=true"), &gorm.Config{Logger: logger.Discard, IgnoreRelationshipsWhenMigrating: true})
		if err != nil {
			t.Fatal(err)
		}
		sqlDB, err := db.DB()
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { sqlDB.Close() })
		return db
	}
	root := open("")
	name := "admin_guard_" + uuid.NewString()
	if err := root.Exec("CREATE DATABASE `" + name + "`").Error; err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := root.Exec("DROP DATABASE `" + name + "`").Error; err != nil {
			t.Error(err)
		}
	})
	db := open(name)
	if err := db.AutoMigrate(&models.SeatInvitation{}, &models.User{}, &models.Tenant{}, &models.AdminRole{}, &models.AdminUser{}, &models.AdminSession{}, &models.AccountEmailBudget{}, &models.EmailVerificationCode{}, &models.WhatsAppRole{}); err != nil {
		t.Fatal(err)
	}
	insert := func(v any) {
		if err := db.Create(v).Error; err != nil {
			t.Fatal(err)
		}
	}
	tenant := models.Tenant{ExternalID: "fixture", Code: "fixture", IsActive: true}
	insert(&tenant)
	actor := models.AdminUser{Username: "fixture", Email: "admin@example.test", TenantID: &tenant.ID, Role: "admin", IsActive: true}
	insert(&actor)
	session := models.AdminSession{AdminUserID: actor.ID, Token: uuid.NewString(), IsActive: true, ExpiresAt: time.Now().Add(time.Hour)}
	insert(&session)
	auth := services.NewAdminAuthService(repositories.NewAdminUserRepository(db), repositories.NewAdminRoleRepository(db), repositories.NewAdminSessionRepository(db), repositories.NewTenantRepository(db), repositories.NewAdminAPIKeyRepository(db))
	h := NewAdminUsersHandler(db, i18n.NewManager("en"))
	engine := gin.New()
	group := engine.Group("/admin/users", middleware.AdminAuthRequired(auth))
	group.POST("", middleware.AdminPermissionRequired(auth, "users:create"), h.Create)
	revoke := false
	group.PUT("/:id", middleware.AdminPermissionRequired(auth, "users:update"), func(c *gin.Context) {
		if revoke {
			if err := db.Model(&session).Update("is_active", false).Error; err != nil {
				t.Fatal(err)
			}
		}
		c.Next()
	}, h.Update)
	request := func(method, url, body string, want int) {
		t.Helper()
		r := httptest.NewRequest(method, url, strings.NewReader(body))
		r.Header.Set("Authorization", "Bearer "+session.Token)
		r.Header.Set("Content-Type", "application/json")
		w := httptest.NewRecorder()
		engine.ServeHTTP(w, r)
		if w.Code != want {
			t.Fatalf("%s: got HTTP %d, expected %d", method, w.Code, want)
		}
	}
	first := uuid.NewString()
	request("POST", "/admin/users", fmt.Sprintf(`{"tenantId":%d,"externalId":"6580001111","email":"member@example.test","password":"%s"}`, tenant.ID, first), http.StatusOK)
	read := func() models.User {
		var u models.User
		if err := db.Where("tenant_id = ?", tenant.ID).Take(&u).Error; err != nil {
			t.Fatal(err)
		}
		return u
	}
	u := read()
	if bcrypt.CompareHashAndPassword([]byte(u.Password), []byte(first)) != nil {
		t.Fatal("creation did not store a password hash")
	}
	url := fmt.Sprintf("/admin/users/%d", u.ID)
	request("PUT", url, `{"displayName":"Member"}`, 200)
	if got := read(); got.DisplayName != "Member" || got.CredentialVersion != u.CredentialVersion {
		t.Fatal("profile change rotated credentials")
	}
	next := uuid.NewString()
	request("PUT", url, fmt.Sprintf(`{"password":"%s","email":"updated@example.test"}`, next), 200)
	updated := read()
	if updated.CredentialVersion != u.CredentialVersion+1 || updated.Email != "updated@example.test" || bcrypt.CompareHashAndPassword([]byte(updated.Password), []byte(next)) != nil {
		t.Fatal("credential update was not atomic")
	}
	for _, body := range []string{`{"phone":"1000"}`, `{"externalId":"6580002222"}`, `{"permissions":"[]"}`} {
		request("PUT", url, body, 200)
		got := read()
		if got.CredentialVersion != updated.CredentialVersion+1 {
			t.Fatal("a credential-bearing edit retained its previous version")
		}
		updated = got
	}
	revoke = true
	request("PUT", url, `{"email":"stale@example.test"}`, 409)
	if got := read(); got.Email != updated.Email || got.CredentialVersion != updated.CredentialVersion {
		t.Fatal("revoked actor changed the account")
	}
	var count int64
	if err := db.Model(&models.AccountEmailBudget{}).Count(&count).Error; err != nil || count != 2 {
		t.Fatalf("unexpected mailbox lock rows after rollback: %d, %v", count, err)
	}
}
