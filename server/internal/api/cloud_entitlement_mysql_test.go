package api

import (
	"context"
	"net/http"
	"net/http/httptest"
	"os"
	"slices"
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

func cloudRouteFixture(t *testing.T) (*gorm.DB, *gin.Engine, *services.AuthService, services.BillingService) {
	t.Helper()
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
	name := "cloud_" + uuid.NewString()
	if err := root.Exec("CREATE DATABASE `" + name + "`").Error; err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := root.Exec("DROP DATABASE `" + name + "`").Error; err != nil {
			t.Error(err)
		}
	})
	db := open(name)
	if err := db.AutoMigrate(&models.SeatInvitation{}, &models.User{}, &models.Tenant{}, &models.Plan{}, &models.Subscription{}, &models.CloudCampaign{}, &models.CloudKnowledgeEntry{}, &models.CloudCallLog{}, &models.UsagePeriod{}, &models.UsageLedger{}, &models.BillingEvent{}); err != nil {
		t.Fatal(err)
	}
	cfg := &config.Config{}
	cfg.App.LocaleHeader = "Accept-Language"
	cfg.App.DefaultLocale = "en"
	cfg.Billing.DefaultTrialDays = 14
	tenants, users := repositories.NewTenantRepository(db), repositories.NewUserRepository(db)
	billing := services.NewBillingService(repositories.NewBillingRepository(db), tenants, users, nil, cfg)
	if err := billing.SeedDefaultPlans(context.Background()); err != nil {
		t.Fatal(err)
	}
	auth := services.NewAuthService(users, tenants, nil, uuid.NewString(), time.Hour, time.Hour, time.Minute)
	auth.SetIdentityRepository(repositories.NewAuthIdentityRepository(db))
	gin.SetMode(gin.TestMode)
	router := NewRouter(Dependencies{Database: db, AuthService: auth, BillingService: billing, Config: cfg, Translator: i18n.NewManager("en"),
		CloudCampaigns: services.NewCloudCampaignService(repositories.NewCloudCampaignRepository(db)),
		CloudCallLogs:  services.NewCloudCallLogService(repositories.NewCloudCallLogRepository(db)),
		CloudKnowledge: services.NewCloudKnowledgeService(repositories.NewCloudKnowledgeRepository(db)),
		Logger:         applog.Initialize(applog.Config{Level: "ERROR"})})
	return db, router, auth, billing
}

// Reading or writing cloud data needs the cloud_sync entitlement on every route that reaches it,
// not only on the sync routes. Deleting stays open after a plan ends.
func TestCloudDataEntitlementMySQL(t *testing.T) {
	db, router, auth, billing := cloudRouteFixture(t)
	create := func(v any) {
		t.Helper()
		if err := db.Create(v).Error; err != nil {
			t.Fatal(err)
		}
	}
	tenant := models.Tenant{Code: "cloud", ExternalID: "cloud", IsActive: true}
	create(&tenant)
	user := models.User{TenantID: tenant.ID, ExternalID: "acct:cloud", Role: "owner", Status: "active"}
	create(&user)
	token, _, err := auth.GenerateTokenWithExpiry(user.ID, tenant.ID)
	if err != nil {
		t.Fatal(err)
	}
	call := func(method, path, body string) *httptest.ResponseRecorder {
		req := httptest.NewRequest(method, path, strings.NewReader(body))
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("Authorization", "Bearer "+token)
		rec := httptest.NewRecorder()
		router.ServeHTTP(rec, req)
		return rec
	}
	expect := func(rec *httptest.ResponseRecorder, status int, contains string) {
		t.Helper()
		if rec.Code != status || !strings.Contains(rec.Body.String(), contains) {
			t.Fatalf("got %d %s, want %d containing %q", rec.Code, rec.Body.String(), status, contains)
		}
	}
	const refused = `"code":"UPGRADE_REQUIRED","feature":"cloud_sync"`
	entry := `{"id":"entry","title":"cloud title","answer":"cloud answer"}`

	// During the trial the workspace stores and reads a record.
	trialEnd := time.Now().Add(time.Hour)
	subscription := billing.NewSubscription(context.Background(), true)
	subscription.TenantID, subscription.TrialEndsAt = tenant.ID, &trialEnd
	create(subscription)
	expect(call("POST", "/api/user/knowledge", entry), http.StatusOK, "cloud title")
	expect(call("GET", "/api/user/knowledge", ""), http.StatusOK, "cloud title")

	callLog := models.CloudCallLog{TenantID: tenant.ID, UserID: user.ID, CallID: "call", Version: 1, Timestamp: time.Now(), DataUpdatedAt: time.Now()}
	create(&callLog)

	// After it, no route reads or writes cloud data.
	ended := time.Now().Add(-time.Hour)
	if err := db.Model(subscription).Updates(map[string]any{"trial_ends_at": ended, "current_period_end": ended}).Error; err != nil {
		t.Fatal(err)
	}
	// Outside /api/user/ only these groups are allowed; "events" is checked like the user routes.
	others := []string{"auth", "billing", "desktop-updates", "integrations", "upload", "wapro", "webhooks", "ws"}
	// These groups under /api/user/ have a plan rule of their own.
	ownRule := []string{"ai", "plugins"}
	// The device that is responsible for a campaign can finish or cancel it on every plan (TestCampaignRoutesMySQL).
	ownCampaign := []string{"claim", "resume", "progress", "release", "cancel"}
	checked := map[string]bool{}
	for _, route := range router.Routes() {
		path, isAPI := strings.CutPrefix(route.Path, "/api/")
		if !isAPI {
			continue
		}
		path, isUser := strings.CutPrefix(path, "user/")
		group, _, _ := strings.Cut(path, "/")
		if !isUser && group != "events" {
			if !slices.Contains(others, group) {
				t.Errorf("%s %s is not a route of the signed-in user", route.Method, route.Path)
			}
			continue
		}
		if (isUser && slices.Contains(ownRule, group)) || path == "sync/public-config" || path == "actions/defaults" ||
			(route.Method == http.MethodPost && strings.HasPrefix(path, "campaigns/:campaignId/") && slices.Contains(ownCampaign, strings.TrimPrefix(path, "campaigns/:campaignId/"))) {
			continue
		}
		if route.Method == http.MethodDelete {
			// Only the entitlement matters here: most of these services are not set up in this test.
			if rec := call(route.Method, route.Path, ""); rec.Code == http.StatusPaymentRequired {
				t.Errorf("DELETE %s is refused", route.Path)
			}
			continue
		}
		checked[group] = true
		if rec := call(route.Method, route.Path, "{}"); rec.Code != http.StatusPaymentRequired || !strings.Contains(rec.Body.String(), refused) {
			t.Errorf("%s %s: got %d, want 402 for cloud_sync", route.Method, route.Path, rec.Code)
		}
	}
	for _, group := range []string{"knowledge", "messages", "todos", "contacts", "settings", "campaigns", "actions", "timebased-replies",
		"custom-tags", "media-tags", "media", "ai-prompts", "ai-reports", "call-logs", "sync", "events"} {
		if !checked[group] {
			t.Errorf("no route of %s was checked", group)
		}
	}
	expect(call("POST", "/api/user/knowledge", `{"id":"later","title":"t","answer":"a"}`), http.StatusPaymentRequired, refused)

	// Earlier data can still be removed, and a refused write left nothing behind.
	expect(call("DELETE", "/api/user/knowledge/entry", ""), http.StatusOK, "")
	expect(call("DELETE", "/api/user/call-logs/call", ""), http.StatusOK, "")
	expect(call("DELETE", "/api/user/call-logs/missing", ""), http.StatusNotFound, "")
	if err := db.First(&callLog, callLog.ID).Error; err != nil || !callLog.IsDeleted || callLog.Version != 2 {
		t.Fatalf("call log after removal: %+v, %v", callLog, err)
	}
	var rows []models.CloudKnowledgeEntry
	if err := db.Find(&rows).Error; err != nil {
		t.Fatal(err)
	}
	if len(rows) != 1 || rows[0].EntryID != "entry" || !rows[0].IsDeleted {
		t.Fatalf("unexpected records: %d", len(rows))
	}
}
