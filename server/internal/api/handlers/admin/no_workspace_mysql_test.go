package admin

import (
	"errors"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/gin-gonic/gin"

	"github.com/wa-plus/wa-plus-extension/server/internal/i18n"
	"github.com/wa-plus/wa-plus-extension/server/internal/middleware"
	"github.com/wa-plus/wa-plus-extension/server/internal/models"
)

// The queries refuse an administrator without a workspace even when the
// middleware of the admin routes is not there.
func TestAdminWithoutWorkspaceMySQL(t *testing.T) {
	db := openScopeTestDB(t)
	if err := db.AutoMigrate(&models.Tenant{}, &models.AdminUser{}, &models.AdminSession{}, &models.AdminRole{}); err != nil {
		t.Fatal(err)
	}
	for _, v := range []any{
		&models.Tenant{Name: "row"},
		&models.AdminUser{Username: "row", Email: "row@example.test"},
		&models.AdminSession{AdminUserID: 1, Token: "t", UserAgent: "row", IsActive: true, ExpiresAt: time.Now().Add(-time.Hour)},
		&models.AdminRole{Name: "row"},
	} {
		if err := db.Create(v).Error; err != nil {
			t.Fatal(err)
		}
	}
	translator := i18n.NewManager("en")
	sessions, roles := NewAdminSessionHandler(db, translator), NewAdminRoleHandler(db, translator)
	tenants, analytics := NewAdminTenantHandler(db, translator), NewAdminAnalyticsHandler(nil, translator)
	admin := &models.AdminUser{Role: "admin"}
	router := gin.New()
	router.Use(func(c *gin.Context) { c.Set(string(middleware.AdminUserContextKey), admin) })
	router.GET("/sessions", sessions.ListSessions)
	router.GET("/sessions/:id", sessions.GetSession)
	router.PUT("/sessions/:id", sessions.DeactivateSession)
	router.DELETE("/sessions/:id", sessions.DeleteSession)
	router.POST("/cleanup", sessions.CleanupExpiredSessions)
	router.PUT("/users/:adminUserId", sessions.DeactivateUserSessions)
	router.GET("/roles", roles.ListRoles)
	router.GET("/roles/:id", roles.GetRole)
	router.PUT("/roles/:id", roles.UpdateRole)
	router.DELETE("/roles/:id", roles.DeleteRole)
	router.GET("/tenants", tenants.ListTenants)
	router.GET("/dashboard", analytics.GetDashboardStats)
	router.GET("/growth", analytics.GetTenantGrowth)
	router.GET("/activity", analytics.GetUserActivity)
	router.GET("/top", analytics.GetTopTenants)
	router.GET("/health", analytics.GetSystemHealth)
	router.GET("/recent", analytics.GetRecentActivity)

	for _, tc := range []struct {
		method, path string
		code         int
	}{
		{"GET", "/sessions", 200}, {"GET", "/sessions/1", 404}, {"PUT", "/sessions/1", 404}, {"DELETE", "/sessions/1", 404},
		{"POST", "/cleanup", 200}, {"PUT", "/users/1", 404},
		{"GET", "/roles", 200}, {"GET", "/roles/1", 404}, {"PUT", "/roles/1", 404}, {"DELETE", "/roles/1", 404},
		{"GET", "/tenants", 403}, {"GET", "/dashboard", 403}, {"GET", "/growth", 403}, {"GET", "/activity", 403},
		{"GET", "/top", 403}, {"GET", "/health", 403}, {"GET", "/recent", 403},
	} {
		rec := httptest.NewRecorder()
		router.ServeHTTP(rec, httptest.NewRequest(tc.method, tc.path, strings.NewReader(`{"displayName":"x"}`)))
		if rec.Code != tc.code || strings.Contains(rec.Body.String(), "row") {
			t.Errorf("%s %s: status %d, want %d, body %s", tc.method, tc.path, rec.Code, tc.code, rec.Body)
		}
	}
	var active int64
	if err := db.Model(&models.AdminSession{}).Where("is_active").Count(&active).Error; err != nil || active != 1 {
		t.Fatalf("%d active sessions, %v", active, err)
	}
	admin.IsSuperAdmin = true
	rec := httptest.NewRecorder()
	router.ServeHTTP(rec, httptest.NewRequest("POST", "/cleanup", nil))
	if err := db.Model(&models.AdminSession{}).Count(&active).Error; err != nil || rec.Code != 200 || active != 0 {
		t.Fatalf("status %d, %d sessions left, %v", rec.Code, active, err)
	}
}

func TestOtherPlatformAdminMySQL(t *testing.T) {
	db := openScopeTestDB(t)
	if err := db.AutoMigrate(&models.AdminUser{}); err != nil {
		t.Fatal(err)
	}
	for _, name := range []string{"first", "second"} {
		if err := db.Create(&models.AdminUser{Username: name, Email: name, Role: "super_admin", IsActive: true}).Error; err != nil {
			t.Fatal(err)
		}
	}
	if err := ensureOtherPlatformAdmin(db, 1); err != nil {
		t.Fatal(err)
	}
	if err := db.Model(&models.AdminUser{}).Where("id = 2").Update("is_active", false).Error; err != nil {
		t.Fatal(err)
	}
	if err := ensureOtherPlatformAdmin(db, 1); !errors.Is(err, errLastPlatformAdmin) {
		t.Fatal(err)
	}
}
