package admin

import (
	"encoding/json"
	"net/http/httptest"
	"testing"

	"github.com/DATA-DOG/go-sqlmock"
	"github.com/gin-gonic/gin"
	"gorm.io/driver/mysql"
	"gorm.io/gorm"

	"github.com/wa-plus/wa-plus-extension/server/internal/i18n"
	"github.com/wa-plus/wa-plus-extension/server/internal/middleware"
	"github.com/wa-plus/wa-plus-extension/server/internal/models"
	"github.com/wa-plus/wa-plus-extension/server/internal/repositories"
	"github.com/wa-plus/wa-plus-extension/server/internal/services"
)

func queryPhoneHistory(t *testing.T, db *gorm.DB, admin *models.AdminUser, query string, wantStatus int) services.PhoneChatMessagesResult {
	t.Helper()
	repo := repositories.NewCloudContactRepository(db)
	handler := NewAdminChatMessageHandler(
		services.NewCloudChatMessageService(repositories.NewCloudChatMessageRepository(db), nil),
		services.NewCloudContactService(repo), nil, services.NewAdminContactService(db, repo), i18n.NewManager("en"))
	rec := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(rec)
	c.Set(string(middleware.AdminUserContextKey), admin)
	c.Request = httptest.NewRequest("GET", "/admin/chat-messages/by-phone?"+query, nil)
	handler.GetMessagesByPhone(c)
	if rec.Code != wantStatus {
		t.Fatalf("status %d, body %s", rec.Code, rec.Body)
	}
	var response struct {
		Data services.PhoneChatMessagesResult `json:"data"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &response); err != nil {
		t.Fatal(err)
	}
	return response.Data
}

func TestPhoneHistoryUsesMatchedSeatTenant(t *testing.T) {
	tenant := uint(23)
	scoped := &models.AdminUser{TenantID: &tenant}
	platform := &models.AdminUser{IsSuperAdmin: true}
	for _, tc := range []struct {
		name   string
		admin  *models.AdminUser
		query  string
		status int
	}{
		{"workspace", scoped, "phone=12345678", 200},
		{"platform", platform, "phone=12345678", 200},
		{"platformWithScope", platform, "phone=12345678&tenantId=23", 200},
		{"missing", scoped, "phone=87654321", 200},
		{"forbidden", scoped, "phone=12345678&tenantId=42", 403},
	} {
		t.Run(tc.name, func(t *testing.T) {
			conn, mock, err := sqlmock.New()
			if err != nil {
				t.Fatal(err)
			}
			defer conn.Close()
			db, err := gorm.Open(mysql.New(mysql.Config{Conn: conn, SkipInitializeWithVersion: true}), &gorm.Config{})
			if err != nil {
				t.Fatal(err)
			}
			if tc.status == 200 {
				users := sqlmock.NewRows([]string{"id", "tenant_id"})
				if tc.name != "missing" {
					users.AddRow(7, tenant)
				}
				lookup := mock.ExpectQuery("SELECT .* FROM .*users.* WHERE ")
				switch tc.name {
				case "platform":
					lookup.WithArgs("12345678", "12345678", 1)
				case "missing":
					lookup.WithArgs(tenant, "87654321", "87654321", 1)
				default:
					lookup.WithArgs(tenant, "12345678", "12345678", 1)
				}
				lookup.WillReturnRows(users)
				if tc.name != "missing" {
					mock.ExpectQuery("FROM .*cloud_contacts.* WHERE tenant_id = [?] AND user_id = [?] AND is_deleted = [?]").
						WithArgs(tenant, 7, false).WillReturnRows(sqlmock.NewRows([]string{"id", "tenant_id", "user_id", "contact_external_id"}).AddRow(9, tenant, 7, "10@lid"))
					mock.ExpectQuery("FROM .*cloud_chat_messages.* WHERE user_id IN").
						WithArgs(7, "10@lid", false).WillReturnRows(sqlmock.NewRows([]string{"id", "user_id", "chat_id", "timestamp"}).AddRow(4, 7, "10@lid", 1700000000))
				}
			}
			got := queryPhoneHistory(t, db, tc.admin, tc.query, tc.status)
			if err := mock.ExpectationsWereMet(); err != nil {
				t.Fatal(err)
			}
			if tc.name == "missing" || tc.status != 200 {
				if got.UserID != 0 || len(got.Dates) != 0 {
					t.Fatal("unexpected history")
				}
				return
			}
			if got.UserID != 7 || len(got.Dates) != 1 {
				t.Fatal("missing chat history")
			}
			for _, date := range got.Dates {
				entry := date["10@lid"]
				if entry.Contact == nil || entry.Contact.TenantID != tenant || len(entry.Messages) != 1 {
					t.Fatal("wrong contact or messages")
				}
			}
		})
	}
}
