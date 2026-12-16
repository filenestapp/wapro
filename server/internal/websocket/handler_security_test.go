package websocket

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"
	"github.com/wa-plus/wa-plus-extension/server/internal/middleware"
	"github.com/wa-plus/wa-plus-extension/server/internal/models"
)

func TestWebSocketHTTPBridgeBlocksCrossUserCommands(t *testing.T) {
	gin.SetMode(gin.TestMode)
	r := gin.New()
	r.Use(func(c *gin.Context) {
		c.Set(string(middleware.UserContextKey), &models.User{
			BaseModel: models.BaseModel{ID: 10},
			TenantID:  1,
		})
		c.Next()
	})

	h := NewHandler(nil, r)
	r.POST("/api/ws/whatsapp-command", h.SendWhatsAppCommandToUser)
	r.POST("/api/ws/task-push", h.SendTaskPushToUser)

	w1 := httptest.NewRecorder()
	req1 := httptest.NewRequest(http.MethodPost, "/api/ws/whatsapp-command", strings.NewReader(`{"userId":"999","namespace":"chat","function":"sendTextMessage"}`))
	req1.Header.Set("Content-Type", "application/json")
	r.ServeHTTP(w1, req1)
	if w1.Code != http.StatusForbidden {
		t.Fatalf("whatsapp-command expected 403 for cross-user target, got %d", w1.Code)
	}

	w2 := httptest.NewRecorder()
	req2 := httptest.NewRequest(http.MethodPost, "/api/ws/task-push", strings.NewReader(`{"userId":"999","task":{"title":"test"}}`))
	req2.Header.Set("Content-Type", "application/json")
	r.ServeHTTP(w2, req2)
	if w2.Code != http.StatusForbidden {
		t.Fatalf("task-push expected 403 for cross-user target, got %d", w2.Code)
	}
}
