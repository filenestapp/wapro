package api

import (
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"gorm.io/driver/mysql"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"

	"github.com/wa-plus/wa-plus-extension/server/internal/config"
	"github.com/wa-plus/wa-plus-extension/server/internal/i18n"
	applog "github.com/wa-plus/wa-plus-extension/server/internal/logger"
	"github.com/wa-plus/wa-plus-extension/server/internal/models"
	"github.com/wa-plus/wa-plus-extension/server/internal/repositories"
	"github.com/wa-plus/wa-plus-extension/server/internal/services"
)

func TestAdminScopeMySQL(t *testing.T) {
	socket := os.Getenv("WAPRO_TEST_MYSQL_SOCKET")
	if socket == "" {
		t.Skip("requires disposable WAPRO_TEST_MYSQL_SOCKET")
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
	name := "scope_" + uuid.NewString()
	if err := root.Exec("CREATE DATABASE `" + name + "`").Error; err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := root.Exec("DROP DATABASE `" + name + "`").Error; err != nil {
			t.Error(err)
		}
	})
	db := open(name)
	if err := db.AutoMigrate(&models.SeatInvitation{}, &models.User{}, &models.Tenant{}, &models.AdminRole{}, &models.AdminPermission{}, &models.AdminUser{},
		&models.AdminSession{}, &models.AdminAPIKey{}, &models.AccountEmailBudget{}, &models.EmailVerificationCode{}, &models.CommonAction{},
		&models.CloudContact{}, &models.CloudMessage{}, &models.CloudCampaign{}, &models.CloudTodo{}, &models.CloudKnowledgeEntry{}); err != nil {
		t.Fatal(err)
	}
	create := func(v any) {
		t.Helper()
		if err := db.Create(v).Error; err != nil {
			t.Fatal(err)
		}
	}
	tenants := repositories.NewTenantRepository(db)
	admins := services.NewAdminAuthService(repositories.NewAdminUserRepository(db), repositories.NewAdminRoleRepository(db), repositories.NewAdminSessionRepository(db), tenants, repositories.NewAdminAPIKeyRepository(db))
	auth := services.NewAuthService(repositories.NewUserRepository(db), tenants, nil, uuid.NewString(), time.Hour, time.Hour, time.Minute)
	cfg := &config.Config{}
	cfg.App.LocaleHeader = "Accept-Language"
	cfg.App.DefaultLocale = "en"
	gin.SetMode(gin.TestMode)
	router := NewRouter(Dependencies{Database: db, AuthService: auth, AdminAuthService: admins, Config: cfg, Translator: i18n.NewManager("en"),
		ActionService: services.NewActionService(repositories.NewActionRepository(db)), AnalyticsService: services.NewAnalyticsService(repositories.NewAnalyticsRepository(db)), Logger: applog.Initialize(applog.Config{Level: "ERROR"})})

	// Workspaces 1 and 2 hold one administrator, session, role, key and entry each.
	const foreign = "second-workspace"
	names := map[uint]string{1: "first-workspace", 2: foreign}
	sessionOf := func(a *models.AdminUser) string {
		a.Email, a.IsActive = a.Username+"@example.test", true
		create(a)
		token := uuid.NewString()
		create(&models.AdminSession{AdminUserID: a.ID, Token: token, UserAgent: a.Username, IsActive: true, ExpiresAt: time.Now().Add(time.Hour)})
		return token
	}
	for id := uint(1); id <= 2; id++ {
		create(&models.Tenant{BaseModel: models.BaseModel{ID: id}, Code: names[id], ExternalID: names[id], Name: names[id], IsActive: true})
		sessionOf(&models.AdminUser{BaseModel: models.BaseModel{ID: id}, Username: names[id], TenantID: &id, Role: "admin"})
		create(&models.AdminRole{BaseModel: models.BaseModel{ID: id}, TenantID: &id, Name: names[id], Permissions: "users:list", IsActive: true})
		create(&models.AdminAPIKey{BaseModel: models.BaseModel{ID: id}, TenantID: &id, AdminUserID: id, Name: names[id], KeyHash: names[id], Permissions: "[]", IsActive: true})
		create(&models.CloudKnowledgeEntry{BaseModel: models.BaseModel{ID: id}, TenantID: id, EntryID: names[id], Title: names[id], DataUpdatedAt: time.Now()})
		create(&models.User{BaseModel: models.BaseModel{ID: id}, TenantID: id, ExternalID: names[id], Email: names[id] + "@user.test", Status: "active"})
	}
	create(&models.AdminRole{BaseModel: models.BaseModel{ID: 3}, Name: "global", Permissions: "users:list", IsActive: true})
	create(&models.AdminPermission{Name: "users:list"})
	super := &models.AdminUser{Username: "platform", Role: "super_admin"}
	platform := sessionOf(super)
	keyOf := func(owner uint, tenantID *uint) string {
		raw := "wak_" + uuid.NewString()
		create(&models.AdminAPIKey{TenantID: tenantID, AdminUserID: owner, Name: "fixture", KeyHash: fmt.Sprintf("%x", sha256.Sum256([]byte(raw))), Permissions: `["*"]`, IsActive: true})
		return raw
	}
	first := uint(1)
	scopedKey := keyOf(super.ID, &first)

	send := func(token, method, path, body string) *httptest.ResponseRecorder {
		req := httptest.NewRequest(method, path, strings.NewReader(body))
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("Authorization", "Bearer "+token)
		rec := httptest.NewRecorder()
		router.ServeHTTP(rec, req)
		return rec
	}
	expect := func(t *testing.T, token, method, path, body string, code int) string {
		t.Helper()
		rec := send(token, method, path, body)
		if rec.Code != code {
			t.Fatalf("%s %s: status %d, want %d, body %s", method, path, rec.Code, code, rec.Body)
		}
		return rec.Body.String()
	}
	// Everything that a write from one workspace must not touch.
	snapshot := func() string {
		var rows []any
		for _, list := range []any{&[]models.AdminUser{}, &[]models.AdminSession{}, &[]models.AdminRole{}, &[]models.AdminAPIKey{}, &[]models.Tenant{}, &[]models.CloudKnowledgeEntry{}, &[]models.User{}} {
			if err := db.Where("id = 2").Find(list).Error; err != nil {
				t.Fatal(err)
			}
			rows = append(rows, list)
		}
		var platformAdmins int64
		if err := db.Model(&models.AdminUser{}).Where("is_super_admin OR role = 'super_admin'").Count(&platformAdmins).Error; err != nil {
			t.Fatal(err)
		}
		raw, err := json.Marshal(append(rows, platformAdmins))
		if err != nil {
			t.Fatal(err)
		}
		return string(raw)
	}
	lists := []string{"/admin/admin-users", "/admin/roles", "/admin/sessions", "/admin/api-keys", "/admin/tenants", "/admin/knowledge", "/admin/users"}
	analytics := []string{"/admin/analytics/dashboard", "/admin/analytics/tenant-growth", "/admin/analytics/user-activity", "/admin/analytics/top-tenants", "/admin/analytics/system-health", "/admin/analytics/recent-activity"}

	t.Run("shared actions", func(t *testing.T) {
		workspace := sessionOf(&models.AdminUser{Username: "operator", TenantID: &first, Role: "admin"})
		body := `{"actionId":"fixture","name":"fixture"}`
		create(&models.CommonAction{BaseModel: models.BaseModel{ID: 1}, ActionCode: "shared", Name: "shared", IsActive: true})
		for _, token := range []string{workspace, scopedKey} {
			expect(t, token, "GET", "/admin/actions/1", "", 200)
			expect(t, token, "POST", "/admin/actions", body, 403)
			expect(t, token, "PUT", "/admin/actions/1", body, 403)
			expect(t, token, "DELETE", "/admin/actions/1", "", 403)
		}
		expect(t, platform, "POST", "/admin/actions", body, 200)
		expect(t, platform, "PUT", "/admin/actions/1", body, 200)
		expect(t, platform, "DELETE", "/admin/actions/1", "", 200)
	})

	t.Run("workspace key of a platform administrator", func(t *testing.T) {
		before := snapshot()
		for _, path := range lists {
			body := expect(t, scopedKey, "GET", path, "", 200)
			if strings.Contains(body, foreign) || !strings.Contains(body, names[1]) {
				t.Errorf("GET %s: %s", path, body)
			}
			if all := expect(t, platform, "GET", path, "", 200); !strings.Contains(all, foreign) {
				t.Errorf("the platform administrator misses workspace 2 in %s", path)
			}
			if code := send(scopedKey, "GET", path+"/2", "").Code; code != 403 && code != 404 {
				t.Errorf("GET %s/2: status %d", path, code)
			}
			for _, method := range []string{"PUT", "DELETE"} {
				if path == "/admin/sessions" && method == "PUT" {
					continue
				}
				if code := send(scopedKey, method, path+"/2", `{"name":"x"}`).Code; code != 403 && code != 404 {
					t.Errorf("%s %s/2: status %d", method, path, code)
				}
			}
		}
		expect(t, scopedKey, "PUT", "/admin/sessions/2/deactivate", "", 404)
		expect(t, scopedKey, "PUT", "/admin/sessions/users/2/deactivate", "", 404)
		if body := expect(t, scopedKey, "GET", "/admin/analytics/top-tenants", "", 200); strings.Contains(body, foreign) {
			t.Error(body)
		}
		if body := expect(t, scopedKey, "GET", "/admin/analytics/dashboard", "", 200); !strings.Contains(body, `"totalTenants":1,`) {
			t.Error(body)
		}

		for path, body := range map[string]string{
			"/admin/admin-users": `{"username":"made","email":"made@example.test","password":"fixture-123","role":"admin","tenantId":2,"isSuperAdmin":true}`,
			"/admin/roles":       `{"name":"made","displayName":"made","permissions":"users:list","tenantId":2}`,
			"/admin/api-keys":    `{"name":"made","permissions":["users:list"],"tenantId":2}`,
		} {
			if reply := expect(t, scopedKey, "POST", path, body, 200); !strings.Contains(reply, `"tenantId":1`) {
				t.Errorf("POST %s: %s", path, reply)
			}
		}
		expect(t, scopedKey, "POST", "/admin/admin-users", `{"username":"made2","email":"made2@example.test","password":"fixture-123","role":"super_admin"}`, 403)
		for _, body := range []string{`{"isSuperAdmin":true}`, `{"role":"super_admin"}`, `{"tenantId":2}`} {
			expect(t, scopedKey, "PUT", "/admin/admin-users/1", body, 403)
		}
		expect(t, scopedKey, "POST", "/admin/tenants", `{"externalId":"x","name":"x"}`, 403)
		expect(t, scopedKey, "POST", "/admin/permissions", `{"name":"x"}`, 403)
		expect(t, scopedKey, "POST", "/admin/logs/cleanup", "", 403)
		if snapshot() != before {
			t.Error("a workspace key changed another workspace or the platform administrators")
		}
	})

	t.Run("no workspace", func(t *testing.T) {
		plain := &models.AdminUser{Username: "plain", Role: "admin"}
		for name, token := range map[string]string{"session": sessionOf(plain), "key": keyOf(plain.ID, nil)} {
			for _, path := range append(append([]string{"/admin/permissions", "/admin/actions"}, lists...), analytics...) {
				expect(t, token, "GET", path, "", 403)
			}
			for _, path := range []string{"/admin/roles", "/admin/api-keys", "/admin/admin-users", "/admin/sessions/cleanup", "/admin/mcp"} {
				expect(t, token, "POST", path, "{}", 403)
			}
			for _, path := range []string{"/admin/roles/1", "/admin/sessions/1", "/admin/tenants/1"} {
				expect(t, token, "DELETE", path, "", 403)
			}
			if body := expect(t, token, "GET", "/admin/me", "", 200); !strings.Contains(body, "plain") {
				t.Errorf("%s: %s", name, body)
			}
		}
	})

	t.Run("promotion leaves the workspace", func(t *testing.T) {
		member := &models.AdminUser{Username: "member", TenantID: &first, Role: "admin"}
		sessionOf(member)
		path := fmt.Sprintf("/admin/admin-users/%d", member.ID)
		expect(t, scopedKey, "GET", path, "", 200)
		expect(t, platform, "PUT", path, `{"role":"super_admin"}`, 200)
		var saved models.AdminUser
		if err := db.Take(&saved, member.ID).Error; err != nil || !saved.IsSuperAdmin || saved.TenantID != nil {
			t.Fatalf("%+v, %v", saved, err)
		}
		expect(t, scopedKey, "PUT", path, `{"password":"fixture-456"}`, http.StatusNotFound)
	})

	t.Run("no more permissions than its own", func(t *testing.T) {
		grants := []string{"admin_users:create", "admin_users:update", "roles:create", "roles:update"}
		for _, name := range append(grants, "actions:delete") {
			create(&models.AdminPermission{Name: name})
		}
		create(&models.AdminRole{TenantID: &first, Name: "assistant", Permissions: strings.Join(grants, ","), IsActive: true})
		assistant := &models.AdminUser{Username: "assistant", TenantID: &first, Role: "assistant"}
		session := sessionOf(assistant)
		boss := &models.AdminUser{Username: "boss", TenantID: &first, Role: "admin"}
		sessionOf(boss)
		big := &models.AdminRole{TenantID: &first, Name: "big", Permissions: "actions:delete", IsActive: true}
		create(big)
		limited := func(tenantID *uint) string {
			raw := keyOf(super.ID, tenantID)
			if err := db.Model(&models.AdminAPIKey{}).Where("key_hash = ?", fmt.Sprintf("%x", sha256.Sum256([]byte(raw)))).
				Update("permissions", strings.Join(grants, ",")).Error; err != nil {
				t.Fatal(err)
			}
			return raw
		}
		for name, token := range map[string]string{"session": session, "workspace-key": limited(&first), "platform-key": limited(nil)} {
			account := func(role string) string {
				return fmt.Sprintf(`{"username":"%[1]s-%[2]s","email":"%[1]s-%[2]s@example.test","password":"fixture-123","tenantId":1,"role":"%[2]s"}`, name, role)
			}
			for _, role := range []string{"admin", "viewer", "big", "super_admin"} {
				expect(t, token, "POST", "/admin/admin-users", account(role), 403)
			}
			expect(t, token, "POST", "/admin/admin-users", account("assistant"), 200)
			bossPath, ownPath := fmt.Sprintf("/admin/admin-users/%d", boss.ID), fmt.Sprintf("/admin/admin-users/%d", assistant.ID)
			for _, body := range []string{`{"password":"fixture-456"}`, `{"email":"other@example.test"}`, `{"role":"assistant"}`} {
				expect(t, token, "PUT", bossPath, body, 403)
			}
			expect(t, token, "PUT", ownPath, `{"role":"admin"}`, 403)
			expect(t, token, "PUT", ownPath, `{"displayName":"`+name+`"}`, 200)
			expect(t, token, "POST", "/admin/roles", `{"name":"`+name+`","displayName":"x","permissions":"actions:delete","tenantId":1}`, 403)
			expect(t, token, "POST", "/admin/roles", `{"name":"`+name+`","displayName":"x","permissions":"roles:create","tenantId":1}`, 200)
			expect(t, token, "PUT", fmt.Sprintf("/admin/roles/%d", big.ID), `{"name":"assistant"}`, 403)
		}
		remover := &models.AdminUser{Username: "remover", TenantID: &first, Role: "remover"}
		create(&models.AdminRole{TenantID: &first, Name: "remover", Permissions: "admin_users:delete", IsActive: true})
		peer := &models.AdminUser{Username: "remover2", TenantID: &first, Role: "remover"}
		token := sessionOf(remover)
		sessionOf(peer)
		expect(t, token, "DELETE", fmt.Sprintf("/admin/admin-users/%d", boss.ID), "", 403)
		expect(t, token, "DELETE", fmt.Sprintf("/admin/admin-users/%d", remover.ID), "", 409)
		expect(t, token, "DELETE", fmt.Sprintf("/admin/admin-users/%d", peer.ID), "", 200)
		// A full administrator still manages equals, the platform everyone.
		full := sessionOf(&models.AdminUser{Username: "full", TenantID: &first, Role: "admin"})
		expect(t, full, "PUT", fmt.Sprintf("/admin/admin-users/%d", boss.ID), `{"displayName":"x","role":"admin","tenantId":1}`, 200)
		expect(t, full, "PUT", fmt.Sprintf("/admin/admin-users/%d", boss.ID), `{"tenantId":2}`, 403)
		expect(t, full, "POST", "/admin/admin-users", `{"username":"peer","email":"peer@example.test","password":"fixture-123","role":"admin"}`, 200)
		// The built-in role can remove an equal, but not itself.
		var equal models.AdminUser
		if err := db.Where("username = ?", "peer").Take(&equal).Error; err != nil {
			t.Fatal(err)
		}
		expect(t, full, "DELETE", fmt.Sprintf("/admin/admin-users/%d", equal.ID), "", 200)
		var self models.AdminUser
		if err := db.Where("username = ?", "full").Take(&self).Error; err != nil {
			t.Fatal(err)
		}
		expect(t, full, "DELETE", fmt.Sprintf("/admin/admin-users/%d", self.ID), "", 409)
		expect(t, platform, "POST", "/admin/admin-users", `{"username":"root2","email":"root2@example.test","password":"fixture-123","isSuperAdmin":true}`, 200)
	})

	t.Run("last platform administrator", func(t *testing.T) {
		if err := db.Model(&models.AdminUser{}).Where("is_super_admin AND id <> ?", super.ID).Update("is_active", false).Error; err != nil {
			t.Fatal(err)
		}
		expect(t, platform, "DELETE", fmt.Sprintf("/admin/admin-users/%d", super.ID), "", 409)
		var other models.AdminUser
		if err := db.Where("username = 'root2'").Take(&other).Error; err != nil {
			t.Fatal(err)
		}
		expect(t, platform, "DELETE", fmt.Sprintf("/admin/admin-users/%d", other.ID), "", 200)
	})

	t.Run("default roles", func(t *testing.T) {
		admin := sessionOf(&models.AdminUser{Username: "defaults", TenantID: &first, Role: "admin"})
		create(&models.AdminPermission{Name: "cloud_actions:list"})
		body := `{"name":"flows","displayName":"flows","permissions":"cloud_actions:list"}`
		expect(t, admin, "POST", "/admin/roles", body, 200)
		var role models.AdminRole
		if err := db.Where("name = 'flows'").Take(&role).Error; err != nil {
			t.Fatal(err)
		}
		path := fmt.Sprintf("/admin/roles/%d", role.ID)
		expect(t, admin, "PUT", path, `{"displayName":"x"}`, 200)
		expect(t, admin, "POST", "/admin/admin-users", `{"username":"flows","email":"flows@example.test","password":"fixture-123","role":"flows"}`, 200)
		// Its administrators keep the role.
		for _, change := range []string{`{"name":"flows2"}`, `{"isActive":false}`} {
			expect(t, admin, "PUT", path, change, 409)
		}
		expect(t, admin, "PUT", path, `{"description":"x","isActive":true}`, 200)
		expect(t, admin, "DELETE", path, "", 409)
	})

	t.Run("role names", func(t *testing.T) {
		role := func(name string, tenantID uint) string {
			scope := ""
			if tenantID != 0 {
				scope = fmt.Sprintf(`,"tenantId":%d`, tenantID)
			}
			return fmt.Sprintf(`{"name":%q,"displayName":"x","permissions":"users:list"%s}`, name, scope)
		}
		second := uint(2)
		manager := &models.AdminUser{Username: "manager", TenantID: &second, Role: "admin"}
		session := sessionOf(manager)
		create(&models.AdminRole{TenantID: &second, Name: "small", Permissions: "users:list", IsActive: true})
		small := &models.AdminRole{TenantID: &second, Name: "small2", Permissions: "users:list", IsActive: true}
		create(small)
		smallPath := fmt.Sprintf("/admin/roles/%d", small.ID)
		// Built-in, global and existing names of the workspace, in any spelling that the database takes for the same.
		for _, name := range []string{"admin", "Admin", " admin ", "ádmin", "viewer", "super_admin", "global", "GLOBAL ", "small"} {
			for _, token := range []string{session, platform} {
				expect(t, token, "POST", "/admin/roles", role(name, 2), 409)
				expect(t, token, "PUT", smallPath, role(name, 2), 409)
			}
		}
		expect(t, session, "POST", "/admin/roles", role("  ", 2), 400)
		expect(t, platform, "POST", "/admin/roles", role("Small", 0), 409)
		expect(t, platform, "POST", "/admin/roles", role("small", 1), 200)
		expect(t, session, "PUT", smallPath, role(" small3 ", 2), 200)
		var saved models.AdminRole
		if err := db.Take(&saved, small.ID).Error; err != nil || saved.Name != "small3" {
			t.Fatalf("%q, %v", saved.Name, err)
		}

		// The rename is refused as well.
		create(&models.Tenant{BaseModel: models.BaseModel{ID: 3}, Code: "third", ExternalID: "third", IsActive: true})
		third := uint(3)
		sameName := &models.AdminRole{TenantID: &third, Name: "admin", Permissions: "roles:update,roles:create", IsActive: true}
		create(sameName)
		holder := sessionOf(&models.AdminUser{Username: "holder", TenantID: &third, Role: "admin"})
		thirdPath := fmt.Sprintf("/admin/roles/%d", sameName.ID)
		for _, body := range []string{`{"isActive":false}`, `{"name":"other"}`} {
			expect(t, holder, "PUT", thirdPath, body, 409)
		}
		expect(t, holder, "GET", "/admin/contacts", "", 403)
	})

	t.Run("role names of the workspace", func(t *testing.T) {
		create(&models.AdminRole{TenantID: &first, Name: "helper", Permissions: "admin_users:update,roles:create,roles:update", IsActive: true})
		helper := sessionOf(&models.AdminUser{Username: "helper", TenantID: &first, Role: "helper"})
		victim := &models.AdminUser{Username: "victim", TenantID: &first, Role: "admin"}
		sessionOf(victim)
		expect(t, helper, "POST", "/admin/roles", `{"name":"admin","displayName":"x","permissions":"roles:create"}`, 409)
		expect(t, helper, "PUT", fmt.Sprintf("/admin/admin-users/%d", victim.ID), `{"password":"fixture-456"}`, 403)
	})
}
