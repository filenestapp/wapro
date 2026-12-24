package admin

import (
	"context"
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

	"github.com/wa-plus/wa-plus-extension/server/internal/i18n"
	"github.com/wa-plus/wa-plus-extension/server/internal/middleware"
	"github.com/wa-plus/wa-plus-extension/server/internal/models"
	"github.com/wa-plus/wa-plus-extension/server/internal/repositories"
	"github.com/wa-plus/wa-plus-extension/server/internal/services"
)

func openScopeTestDB(t *testing.T) *gorm.DB {
	t.Helper()
	socket := os.Getenv("WAPRO_TEST_MYSQL_SOCKET")
	if socket == "" {
		t.Skip("requires disposable MySQL socket")
	}
	open := func(name string) *gorm.DB {
		db, err := gorm.Open(mysql.Open("root@unix("+socket+")/"+name+"?parseTime=true"), &gorm.Config{Logger: logger.Discard, IgnoreRelationshipsWhenMigrating: true})
		if err != nil {
			t.Fatal(err)
		}
		conn, err := db.DB()
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { conn.Close() })
		return db
	}
	root := open("")
	name := "admin_scope_" + uuid.NewString()
	if err := root.Exec("CREATE DATABASE `" + name + "`").Error; err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := root.Exec("DROP DATABASE `" + name + "`").Error; err != nil {
			t.Error(err)
		}
	})
	return open(name)
}

func TestAdminWorkspaceScopeMySQL(t *testing.T) {
	db := openScopeTestDB(t)
	if err := db.AutoMigrate(&models.User{}, &models.CloudContact{}, &models.CloudContactMapping{}, &models.CloudChatMessage{}, &models.CloudMedia{}, &models.CloudMediaTag{}, &models.CloudCallLog{}); err != nil {
		t.Fatal(err)
	}
	insert := func(v any) {
		t.Helper()
		if err := db.Create(v).Error; err != nil {
			t.Fatal(err)
		}
	}
	const chat = "10@c.us"
	for _, id := range []uint{1, 2} { // workspace 1 has user 1, workspace 2 has user 2
		insert(&models.User{BaseModel: models.BaseModel{ID: id}, TenantID: id, ExternalID: fmt.Sprint(id), Email: fmt.Sprintf("u%d@example.test", id)})
		insert(&models.CloudChatMessage{TenantID: id, UserID: id, MessageID: "m1", ChatID: chat, Body: "hello", Timestamp: 1700000000, DataUpdatedAt: time.Now()})
		insert(&models.CloudCallLog{TenantID: id, UserID: id, CallID: "call", Timestamp: time.Now(), DataUpdatedAt: time.Now()})
	}

	contacts := repositories.NewCloudContactRepository(db)
	users := services.NewAdminContactService(db, contacts)
	translator := i18n.NewManager("en")
	messages := NewAdminChatMessageHandler(services.NewCloudChatMessageService(repositories.NewCloudChatMessageRepository(db)),
		services.NewCloudContactService(contacts), nil, users, translator)
	calls := NewAdminCallLogHandler(services.NewAdminCallLogService(repositories.NewAdminCallLogRepository(db)), translator)
	media := NewAdminMediaHandler(services.NewAdminMediaService(repositories.NewCloudMediaRepository(db), func(context.Context, uint) (int64, error) { return 1 << 40, nil }), users, translator)
	tags := NewAdminMediaTagHandler(services.NewAdminMediaTagService(repositories.NewCloudMediaTagRepository(db)), users, translator)

	send := func(admin *models.AdminUser, method, path, body string) *httptest.ResponseRecorder {
		router := gin.New()
		router.Use(func(c *gin.Context) { c.Set(string(middleware.AdminUserContextKey), admin) })
		router.GET("/contact-messages", messages.GetMessagesByContactExternalId)
		router.GET("/calls/:id", calls.Get)
		router.DELETE("/calls/:id", calls.Delete)
		router.POST("/media", media.CreateMedia)
		router.POST("/tags", tags.CreateMediaTag)
		rec := httptest.NewRecorder()
		router.ServeHTTP(rec, httptest.NewRequest(method, path, strings.NewReader(body)))
		return rec
	}
	first := uint(1)
	workspace := &models.AdminUser{TenantID: &first, Role: "admin"}
	platform := &models.AdminUser{IsSuperAdmin: true}

	for _, tc := range []struct {
		name  string
		admin *models.AdminUser
		query string
		code  int
		count int
	}{
		{"own user", workspace, "userId=1", 200, 1},
		{"other user", workspace, "userId=2", 200, 0},
		{"unknown user", workspace, "userId=9", 200, 0},
		{"other workspace", workspace, "userId=2&tenantId=2", 403, 0},
		{"no workspace", &models.AdminUser{Role: "admin"}, "userId=2", 403, 0},
		{"platform", platform, "userId=2", 200, 1},
		{"platform with workspace", platform, "userId=2&tenantId=1", 200, 0},
	} {
		t.Run("messages/"+tc.name, func(t *testing.T) {
			rec := send(tc.admin, "GET", "/contact-messages?contactExternalId="+chat+"&"+tc.query, "")
			var body struct {
				Data []services.CloudChatMessageDTO `json:"data"`
			}
			if err := json.Unmarshal(rec.Body.Bytes(), &body); rec.Code != tc.code || (rec.Code == 200 && err != nil) || len(body.Data) != tc.count {
				t.Fatalf("status %d, %d messages, body %s", rec.Code, len(body.Data), rec.Body)
			}
		})
	}

	t.Run("call log", func(t *testing.T) {
		second := uint(2)
		other := &models.AdminUser{TenantID: &second, Role: "admin"}
		if rec := send(other, "GET", "/calls/call", ""); rec.Code != 200 || !strings.Contains(rec.Body.String(), `"tenantId":2`) {
			t.Fatal(rec.Code, rec.Body)
		}
		if rec := send(workspace, "DELETE", "/calls/call?userId=1", ""); rec.Code != 200 {
			t.Fatal(rec.Code, rec.Body)
		}
		if rec := send(workspace, "GET", "/calls/call", ""); rec.Code != 404 {
			t.Fatal(rec.Code, rec.Body)
		}
		if rec := send(other, "GET", "/calls/call", ""); rec.Code != 200 {
			t.Fatal("the record of the other workspace is gone")
		}
	})

	t.Run("one call of two users", func(t *testing.T) {
		for _, userID := range []uint{1, 5} {
			insert(&models.CloudCallLog{TenantID: 1, UserID: userID, CallID: "both", Timestamp: time.Now(), DataUpdatedAt: time.Now()})
		}
		if records, total, err := repositories.NewAdminCallLogRepository(db).List(context.Background(), 1, 10, "both", "1", "", 0, 0); err != nil || total != 2 || len(records) != 2 {
			t.Fatalf("%d of %d records, %v", len(records), total, err)
		}
		if rec := send(workspace, "GET", "/calls/both?userId=5", ""); rec.Code != 200 || !strings.Contains(rec.Body.String(), `"userId":5`) {
			t.Fatal(rec.Code, rec.Body)
		}
		if rec := send(workspace, "DELETE", "/calls/both", ""); rec.Code != 400 {
			t.Fatal(rec.Code, rec.Body)
		}
		if rec := send(workspace, "DELETE", "/calls/both?userId=5", ""); rec.Code != 200 {
			t.Fatal(rec.Code, rec.Body)
		}
		for userID, code := range map[int]int{1: 200, 5: 404} {
			if rec := send(workspace, "GET", fmt.Sprintf("/calls/both?userId=%d", userID), ""); rec.Code != code {
				t.Errorf("user %d: status %d", userID, rec.Code)
			}
		}
	})

	t.Run("call log of one workspace for the platform", func(t *testing.T) {
		for _, id := range []uint{1, 2} {
			insert(&models.CloudCallLog{TenantID: id, UserID: id, CallID: "shared", Timestamp: time.Now(), DataUpdatedAt: time.Now()})
		}
		if rec := send(platform, "DELETE", "/calls/shared?tenantId=2&userId=2", ""); rec.Code != 200 {
			t.Fatal(rec.Code, rec.Body)
		}
		for tenantID, code := range map[int]int{1: 200, 2: 404} {
			if rec := send(platform, "GET", fmt.Sprintf("/calls/shared?tenantId=%d", tenantID), ""); rec.Code != code {
				t.Errorf("workspace %d: status %d", tenantID, rec.Code)
			}
		}
	})

	for path, body := range map[string]string{
		"/media": `{"name":"a","originalName":"a","type":"image","size":1,"url":"https://example.test/a","mimeType":"image/png","tenantId":"1","userId":"%d"}`,
		"/tags":  `{"name":"a","tenantId":"1","userId":"%d"}`,
	} {
		t.Run("create"+path, func(t *testing.T) {
			for id, found := range map[int]bool{1: true, 2: false} {
				if rec := send(workspace, "POST", path, fmt.Sprintf(body, id)); (rec.Code != 404) != found {
					t.Fatalf("user %d: status %d, body %s", id, rec.Code, rec.Body)
				}
			}
		})
	}
}

func TestAdminPathIDMySQL(t *testing.T) {
	db := openScopeTestDB(t)
	if err := db.AutoMigrate(&models.Tenant{}, &models.AdminUser{}, &models.AdminSession{}, &models.AdminRole{}, &models.AdminPermission{}, &models.CloudKnowledgeEntry{}); err != nil {
		t.Fatal(err)
	}
	for _, v := range []any{
		&models.Tenant{Name: "w"},
		&models.AdminUser{Username: "a", Email: "a@example.test"},
		&models.AdminSession{AdminUserID: 1, Token: "t", ExpiresAt: time.Now()},
		&models.AdminRole{Name: "r"},
		&models.AdminPermission{Name: "p"},
		&models.CloudKnowledgeEntry{Title: "k", DataUpdatedAt: time.Now()},
	} {
		if err := db.Create(v).Error; err != nil {
			t.Fatal(err)
		}
	}
	translator := i18n.NewManager("en")
	sessions, roles := NewAdminSessionHandler(db, translator), NewAdminRoleHandler(db, translator)
	permissions, knowledge := NewAdminPermissionHandler(db, translator), NewAdminKnowledgeHandler(db, translator)
	tenants := NewAdminTenantHandler(db, translator)
	router := gin.New()
	router.Use(func(c *gin.Context) {
		c.Set(string(middleware.AdminUserContextKey), &models.AdminUser{IsSuperAdmin: true})
	})
	for path, handlers := range map[string][3]gin.HandlerFunc{
		"/sessions/:id":    {sessions.GetSession, sessions.DeactivateSession, sessions.DeleteSession},
		"/roles/:id":       {roles.GetRole, roles.UpdateRole, roles.DeleteRole},
		"/permissions/:id": {permissions.GetPermission, permissions.UpdatePermission, permissions.DeletePermission},
		"/tenants/:id":     {tenants.GetTenant, tenants.UpdateTenant, tenants.DeleteTenant},
		"/knowledge/:id":   {knowledge.GetKnowledgeEntry, knowledge.UpdateKnowledgeEntry, knowledge.DeleteKnowledgeEntry},
	} {
		router.GET(path, handlers[0])
		router.PUT(path, handlers[1])
		router.DELETE(path, handlers[2])
		for _, method := range []string{"GET", "PUT", "DELETE"} {
			for id, code := range map[string]int{"abc": 400, "0": 400, "-1": 400, "9": 404} {
				rec := httptest.NewRecorder()
				router.ServeHTTP(rec, httptest.NewRequest(method, strings.Replace(path, ":id", id, 1), strings.NewReader("{}")))
				if rec.Code != code {
					t.Errorf("%s %s with %q: status %d, body %s", method, path, id, rec.Code, rec.Body)
				}
			}
		}
		rec := httptest.NewRecorder()
		router.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, strings.Replace(path, ":id", "1", 1), nil))
		if rec.Code != 200 {
			t.Errorf("%s: status %d, body %s", path, rec.Code, rec.Body)
		}
	}
}
