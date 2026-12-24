package api

import (
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	ws "github.com/gorilla/websocket"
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

// Use only an explicitly supplied disposable socket and a unique schema.
// All command probes intentionally lack a payload. None can send work.
func TestVerifiedPrincipalsMySQL(t *testing.T) {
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
	name := "principal_" + uuid.NewString()
	if err := root.Exec("CREATE DATABASE `" + name + "`").Error; err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := root.Exec("DROP DATABASE `" + name + "`").Error; err != nil {
			t.Error(err)
		}
	})
	db := open(name)
	if err := db.AutoMigrate(&models.SeatInvitation{}, &models.EmailVerificationCode{}, &models.User{}, &models.Tenant{}, &models.AdminRole{}, &models.AdminSession{}, &models.AdminAPIKey{}, &models.AdminUser{}); err != nil {
		t.Fatal(err)
	}
	create := func(v any) {
		t.Helper()
		if err := db.Create(v).Error; err != nil {
			t.Fatal(err)
		}
	}
	tenants := repositories.NewTenantRepository(db)
	auth := services.NewAuthService(repositories.NewUserRepository(db), tenants, nil, uuid.NewString(), time.Hour, time.Hour, time.Minute)
	auth.SetIdentityRepository(repositories.NewAuthIdentityRepository(db))
	auth.SetRequireVerifiedEmail(true)
	admins := services.NewAdminAuthService(repositories.NewAdminUserRepository(db), repositories.NewAdminRoleRepository(db), repositories.NewAdminSessionRepository(db), tenants, repositories.NewAdminAPIKeyRepository(db))
	cfg := &config.Config{}
	cfg.App.LocaleHeader = "Accept-Language"
	cfg.App.DefaultLocale = "en"
	gin.SetMode(gin.TestMode)
	router := NewRouter(Dependencies{Database: db, AuthService: auth, AdminAuthService: admins, Config: cfg, Translator: i18n.NewManager("en"), Logger: applog.Initialize(applog.Config{Level: "ERROR"})})
	httpServer := httptest.NewServer(router)
	defer httpServer.Close()
	type credential struct{ header, value string }
	bearer := func(token string) credential { return credential{"Authorization", "Bearer " + token} }
	jwt := func(tenant uint, role string, verified bool) credential {
		u := models.User{ExternalID: uuid.NewString(), TenantID: tenant, Role: role, Status: "active", EmailVerified: verified}
		if role == "owner" {
			u.Email = uuid.NewString() + "@example.test"
		}
		create(&u)
		token, _, err := auth.GenerateTokenWithExpiry(u.ID, u.TenantID)
		if err != nil {
			t.Fatal(err)
		}
		return bearer(token)
	}
	admin := func(tenant *uint) (credential, uint) {
		a := models.AdminUser{Username: uuid.NewString(), Email: uuid.NewString() + "@example.test", IsActive: true, TenantID: tenant, Role: "admin"}
		if tenant == nil {
			a.IsSuperAdmin = true
			a.Role = "super_admin"
		}
		create(&a)
		s := models.AdminSession{AdminUserID: a.ID, Token: uuid.NewString(), IsActive: true, ExpiresAt: time.Now().Add(time.Hour)}
		create(&s)
		return bearer(s.Token), a.ID
	}
	scoped := func(actor, tenant uint) credential {
		raw := uuid.NewString()
		create(&models.AdminAPIKey{KeyHash: fmt.Sprintf("%x", sha256.Sum256([]byte(raw))), AdminUserID: actor, TenantID: &tenant, IsActive: true, Permissions: "[]"})
		return credential{"X-Admin-API-Key", raw}
	}
	request := func(c credential, method, path, body string, status int, contains string) {
		t.Helper()
		req := httptest.NewRequest(method, path, strings.NewReader(body))
		req.Header.Set("Content-Type", "application/json")
		if c.header != "" {
			req.Header.Set(c.header, c.value)
		}
		rec := httptest.NewRecorder()
		router.ServeHTTP(rec, req)
		if rec.Code != status || !strings.Contains(rec.Body.String(), contains) {
			t.Fatalf("%s %s: got %d, want %d containing %q", method, path, rec.Code, status, contains)
		}
	}
	const gate = "EMAIL_VERIFICATION_REQUIRED"
	const mcp = `{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"get_admin_me","arguments":{}}}`
	commands := []string{"/api/ws/whatsapp-command", "/api/ws/task-push"}
	none := credential{}
	guest := jwt(0, "user", false)
	platform, operator := admin(nil)
	request(none, "GET", "/admin/mcp", "", 401, "")
	request(none, "POST", "/admin/mcp", mcp, 401, "")
	request(platform, "GET", "/admin/mcp", "", 405, "")
	request(platform, "POST", "/admin/mcp", mcp, 200, `"status":200`)
	for _, path := range commands {
		request(none, "POST", path, "{}", 401, "")
		request(guest, "POST", path, "{}", 402, "UPGRADE_REQUIRED")
	}
	// Exercise forwarding on an actual upgraded connection to each alias.
	bridge := func(c credential, path string, blocked bool) {
		t.Helper()
		conn, _, err := ws.DefaultDialer.Dial("ws"+strings.TrimPrefix(httpServer.URL, "http")+path, http.Header{c.header: []string{c.value}})
		if err != nil {
			t.Fatal(err)
		}
		defer conn.Close()
		conn.SetReadDeadline(time.Now().Add(5 * time.Second))
		for _, action := range []string{"GET:/auth/email/verification", "POST:/ws/whatsapp-command", "POST:/ws/task-push"} {
			id := uuid.NewString()
			if err := conn.WriteJSON(gin.H{"action": action, "id": id, "type": "request", "params": gin.H{"body": gin.H{}}}); err != nil {
				t.Fatal(err)
			}
			for {
				var reply struct {
					ID      string
					Success bool
					Error   string
					Data    json.RawMessage
				}
				if err := conn.ReadJSON(&reply); err != nil {
					t.Fatal(err)
				}
				if reply.ID != id {
					continue
				}
				if strings.HasPrefix(action, "GET:") {
					if !reply.Success || !strings.Contains(string(reply.Data), "emailVerified") {
						t.Fatal("exempt route not reachable", path)
					}
				} else if reply.Success || (blocked && !strings.Contains(reply.Error, gate)) || (!blocked && !strings.Contains(reply.Error, "Invalid")) {
					t.Fatalf("unexpected forwarded command result on %s for %s", path, action)
				}
				break
			}
		}
	}
	for _, path := range []string{"/ws", "/api/ws"} {
		request(none, "GET", path, "", 401, "")
	}
	for _, tc := range []struct {
		name         string
		verified, on bool
	}{{"pending", false, true}, {"verified", true, true}, {"disabled", false, false}} {
		t.Logf("workspace %s", tc.name)
		auth.SetRequireVerifiedEmail(tc.on)
		w := models.Tenant{Code: tc.name, ExternalID: tc.name, IsActive: true}
		create(&w)
		owner := jwt(w.ID, "owner", tc.verified)
		seat := jwt(w.ID, "member", !tc.verified)
		session, actor := admin(&w.ID)
		blocked := tc.on && !tc.verified
		request(session, "GET", "/admin/auth/email/verification", "", 200, fmt.Sprintf(`"emailVerified":%t`, tc.verified))
		request(session, "GET", "/admin/me", "", 200, "permissions")
		if !tc.on {
			for _, path := range commands {
				request(guest, "POST", path, "{}", 400, "Invalid")
			}
		}
		for _, person := range []credential{owner, seat} {
			request(person, "GET", "/api/auth/email/verification", "", 200, fmt.Sprintf(`"emailVerified":%t`, tc.verified))
			for _, path := range commands {
				if blocked {
					request(person, "POST", path, "{}", 403, gate)
				} else {
					request(person, "POST", path, "{}", 400, "Invalid")
				}
			}
		}
		for _, person := range []credential{session, scoped(actor, w.ID), scoped(operator, w.ID)} {
			if blocked {
				request(person, "GET", "/admin/mcp", "", 403, gate)
				request(person, "POST", "/admin/mcp", mcp, 403, gate)
			} else {
				request(person, "GET", "/admin/mcp", "", 405, "")
				request(person, "POST", "/admin/mcp", mcp, 200, `"status":200`)
			}
		}
		for _, path := range []string{"/ws", "/api/ws"} {
			bridge(seat, path, blocked)
			bridge(owner, path, blocked)
		}
	}

	// A separate connection commits between the production handler's snapshot
	// and its guarded write. Never rely on sleeps or timestamp resolution.
	other := open(name)
	source := models.Tenant{Code: "origin", ExternalID: "origin", IsActive: true}
	dest := models.Tenant{Code: "target", ExternalID: "target", IsActive: true}
	create(&source)
	create(&dest)
	auth.SetRequireVerifiedEmail(true)
	member := models.User{Role: "member", TenantID: source.ID, ExternalID: uuid.NewString(), Status: "active"}
	create(&member)
	var afterRead func()
	if err := db.Callback().Query().After("gorm:query").Register("principal:interleave", func(tx *gorm.DB) {
		row, ok := tx.Statement.Dest.(*models.User)
		if ok && row.ID == member.ID && afterRead != nil {
			fn := afterRead
			afterRead = nil
			fn()
		}
	}); err != nil {
		t.Fatal(err)
	}
	userPath := fmt.Sprintf("/admin/users/%d", member.ID)
	for _, method := range []string{"PUT", "DELETE"} {
		winner := uuid.NewString()
		afterRead = func() {
			if err := other.Model(&models.User{}).Where("id = ?", member.ID).UpdateColumn("display_name", winner).Error; err != nil {
				t.Fatal(err)
			}
		}
		request(platform, method, userPath, `{"displayName":"losing update"}`, 409, "")
		var actual models.User
		if err := other.First(&actual, member.ID).Error; err != nil || actual.DisplayName != winner {
			t.Fatal("interleaved edit was not preserved", method)
		}
	}
	// Stage a promotion between reading the joining user and updating tenant_id.
	token, _, err := auth.GenerateTokenWithExpiry(member.ID, source.ID)
	if err != nil {
		t.Fatal(err)
	}
	afterRead = func() {
		// First lookup authenticates the JWT. The second belongs to BindToTenant.
		afterRead = func() {
			if err := other.Model(&models.User{}).Where("id = ?", member.ID).UpdateColumns(map[string]any{"role": "owner", "email": "initial@example.test"}).Error; err != nil {
				t.Fatal(err)
			}
		}
	}
	request(bearer(token), "POST", "/api/auth/bind-tenant", `{"tenantCode":"target"}`, 409, "")
	ctx := context.Background()
	repo := repositories.NewAuthIdentityRepository(db)
	selected, err := repo.FindAccountOwner(ctx, source.ID)
	if err != nil || selected == nil || selected.ID != member.ID {
		t.Fatal("owner moved during joining", err)
	}
	// Replace the owner after lookup. The previous proof must be rejected
	// without verifying the replacement or spending its challenge.
	replacement := models.User{TenantID: source.ID, ExternalID: uuid.NewString(), Email: "second@example.test", Status: "active", Role: "owner"}
	create(&replacement)
	first, err := repo.FindAccountOwner(ctx, source.ID)
	if err != nil || first == nil || first.ID != member.ID {
		t.Fatal("expected lowest eligible ID")
	}
	code := models.EmailVerificationCode{Email: "proof@example.test", Purpose: models.EmailCodePurposeVerifyEmail, Issuance: uuid.NewString(), CodeHash: uuid.NewString(), LastSentAt: time.Now().UTC(), ExpiresAt: time.Now().UTC().Add(time.Minute)}
	create(&code)
	ref := repositories.CodeRef{ID: code.ID, Issuance: code.Issuance, MaxAttempts: 5}
	if err := other.Model(&models.User{}).Where("id = ?", member.ID).UpdateColumn("role", "member").Error; err != nil {
		t.Fatal(err)
	}
	if err := repo.MarkAccountEmailVerified(ctx, ref, source.ID, first.ID, first.Email); !errors.Is(err, repositories.ErrLinkIdentityChanged) {
		t.Fatal("stale owner accepted", err)
	}
	current, err := repo.FindAccountOwner(ctx, source.ID)
	if err != nil || current == nil || current.ID != replacement.ID || current.EmailVerified {
		t.Fatal("incorrect replacement owner state")
	}
	var unspent models.EmailVerificationCode
	if err := other.First(&unspent, code.ID).Error; err != nil || unspent.ConsumedAt != nil {
		t.Fatal("stale owner consumed proof")
	}
	if err := other.Model(&code).UpdateColumn("issuance", uuid.NewString()).Error; err != nil {
		t.Fatal(err)
	}
	if err := repo.MarkAccountEmailVerified(ctx, ref, source.ID, current.ID, current.Email); !errors.Is(err, repositories.ErrCodeNotConsumable) {
		t.Fatal("replaced proof accepted", err)
	}
}
