package api

import (
	"context"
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

// Without team_portal a workspace can view and withdraw its invitations, and nothing else of the seats.
func TestSeatInvitationsWithoutTeamPortalMySQL(t *testing.T) {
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
	name := "invitations_" + uuid.NewString()
	if err := root.Exec("CREATE DATABASE `" + name + "`").Error; err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := root.Exec("DROP DATABASE `" + name + "`").Error; err != nil {
			t.Error(err)
		}
	})
	db := open(name)
	if err := db.AutoMigrate(&models.SeatInvitation{}, &models.User{}, &models.Tenant{}, &models.Plan{}, &models.Subscription{}, &models.UsagePeriod{}, &models.UsageLedger{},
		&models.BillingEvent{}, &models.AdminRole{}, &models.AdminPermission{}, &models.AdminUser{}, &models.AdminSession{}, &models.AdminAPIKey{}); err != nil {
		t.Fatal(err)
	}
	create := func(v any) {
		t.Helper()
		if err := db.Create(v).Error; err != nil {
			t.Fatal(err)
		}
	}
	cfg := &config.Config{}
	cfg.App.LocaleHeader = "Accept-Language"
	cfg.App.DefaultLocale = "en"
	tenants, users := repositories.NewTenantRepository(db), repositories.NewUserRepository(db)
	billing := services.NewBillingService(repositories.NewBillingRepository(db), tenants, users, nil, cfg)
	if err := billing.SeedDefaultPlans(context.Background()); err != nil {
		t.Fatal(err)
	}
	auth := services.NewAuthService(users, tenants, nil, uuid.NewString(), time.Hour, time.Hour, time.Minute)
	auth.SetIdentityRepository(repositories.NewAuthIdentityRepository(db))
	auth.SetBillingService(billing)
	admins := services.NewAdminAuthService(repositories.NewAdminUserRepository(db), repositories.NewAdminRoleRepository(db), repositories.NewAdminSessionRepository(db), tenants, repositories.NewAdminAPIKeyRepository(db))
	gin.SetMode(gin.TestMode)
	router := NewRouter(Dependencies{Database: db, AuthService: auth, AdminAuthService: admins, BillingService: billing, Config: cfg,
		Translator: i18n.NewManager("en"), Logger: applog.Initialize(applog.Config{Level: "ERROR"})})

	// Two workspaces without a subscription, so on the Free plan.
	home, other := uint(1), uint(2)
	for id, code := range map[uint]string{home: "home", other: "other"} {
		create(&models.Tenant{BaseModel: models.BaseModel{ID: id}, Code: code, ExternalID: code, IsActive: true})
	}
	create(&models.AdminRole{TenantID: &home, Name: "reader", Permissions: "seats:list", IsActive: true})
	session := func(username, role string) string {
		admin := &models.AdminUser{Username: username, Email: username + "@example.test", TenantID: &home, Role: role, IsActive: true}
		create(admin)
		token := uuid.NewString()
		create(&models.AdminSession{AdminUserID: admin.ID, Token: token, UserAgent: username, IsActive: true, ExpiresAt: time.Now().Add(time.Hour)})
		return token
	}
	manager, reader := session("manager", "admin"), session("reader", "reader")
	seat := &models.User{TenantID: home, ExternalID: "6580001111@c.us", Role: "user", Status: "inactive"}
	create(seat)
	for i, row := range []models.SeatInvitation{
		{BaseModel: models.BaseModel{ID: 1}, TenantID: home, Email: "mei@example.test", HandoverUserID: &seat.ID},
		{BaseModel: models.BaseModel{ID: 2}, TenantID: other, Email: "foreign@example.test"},
	} {
		row.TokenDigest, row.SentAt, row.ExpiresAt = strings.Repeat(string(rune('a'+i)), 64), time.Now(), time.Now().Add(time.Hour)
		create(&row)
	}

	expect := func(token, method, path, body string, status int, contains string) string {
		t.Helper()
		req := httptest.NewRequest(method, path, strings.NewReader(body))
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("Authorization", "Bearer "+token)
		rec := httptest.NewRecorder()
		router.ServeHTTP(rec, req)
		if rec.Code != status || !strings.Contains(rec.Body.String(), contains) {
			t.Fatalf("%s %s: got %d %s, want %d containing %q", method, path, rec.Code, rec.Body, status, contains)
		}
		return rec.Body.String()
	}
	const refused = `"feature":"team_portal"`
	expect(manager, "GET", "/admin/seats", "", http.StatusPaymentRequired, refused)
	expect(manager, "PATCH", "/admin/seats/1", `{"status":"active"}`, http.StatusPaymentRequired, refused)
	expect(manager, "POST", "/admin/seats/1/handover", `{"email":"a@example.test"}`, http.StatusPaymentRequired, refused)
	expect(manager, "POST", "/admin/seats/invitations", `{"email":"a@example.test"}`, http.StatusPaymentRequired, refused)
	expect(manager, "POST", "/admin/seats/invitations/1/resend", "", http.StatusPaymentRequired, refused)

	list := expect(reader, "GET", "/admin/seats/invitations", "", http.StatusOK, `"email":"mei@example.test"`)
	if strings.Contains(list, "foreign") || !strings.Contains(list, `"expired":false`) {
		t.Fatalf("invitations: %s", list)
	}
	expect(manager, "GET", "/admin/seats/invitations?tenantId=2", "", http.StatusForbidden, "")
	expect(reader, "DELETE", "/admin/seats/invitations/1", "", http.StatusForbidden, "")
	expect(manager, "DELETE", "/admin/seats/invitations/2", "", http.StatusNotFound, "")
	expect(manager, "DELETE", "/admin/seats/invitations/1", "", http.StatusOK, "")
	expect(manager, "GET", "/admin/seats/invitations", "", http.StatusOK, `"data":[]`)
	var left models.User
	if err := db.First(&left, seat.ID).Error; err != nil || left.Status != "inactive" || left.ExternalID != seat.ExternalID {
		t.Fatalf("the seat after withdrawing: %+v %v", left, err)
	}
}
