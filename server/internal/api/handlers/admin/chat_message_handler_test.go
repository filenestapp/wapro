package admin

import (
	"encoding/json"
	"net/http/httptest"
	"testing"

	"github.com/gin-gonic/gin"

	"github.com/wa-plus/wa-plus-extension/server/internal/i18n"
	"github.com/wa-plus/wa-plus-extension/server/internal/middleware"
	"github.com/wa-plus/wa-plus-extension/server/internal/models"
)

// Without a tenant, a platform administrator gets an empty list. The nil services would panic.
func TestChatMessagesWithoutTenantAreEmpty(t *testing.T) {
	handler := NewAdminChatMessageHandler(nil, nil, nil, nil, i18n.NewManager("en"))
	for name, handle := range map[string]gin.HandlerFunc{
		"messages": handler.ListMessages, "chats": handler.GetChatList, "chat": handler.GetMessagesByChatID,
	} {
		t.Run(name, func(t *testing.T) {
			rec := httptest.NewRecorder()
			c, _ := gin.CreateTestContext(rec)
			c.Set(string(middleware.AdminUserContextKey), &models.AdminUser{IsSuperAdmin: true})
			c.Params = gin.Params{{Key: "chatId", Value: "1@c.us"}}
			c.Request = httptest.NewRequest("GET", "/", nil)
			handle(c)
			var reply struct {
				Data json.RawMessage `json:"data"`
			}
			if err := json.Unmarshal(rec.Body.Bytes(), &reply); err != nil || rec.Code != 200 || string(reply.Data) != "[]" {
				t.Fatalf("status %d, body %s, error %v", rec.Code, rec.Body, err)
			}
		})
	}
}
