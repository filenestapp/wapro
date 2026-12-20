package admin

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"
	"github.com/wa-plus/wa-plus-extension/server/internal/middleware"
	"github.com/wa-plus/wa-plus-extension/server/internal/models"
	"github.com/wa-plus/wa-plus-extension/server/internal/services"
)

func TestMailboxChangeRequiresSessionAndExplicitRecovery(t *testing.T) {
	tenant := uint(12)
	admin := &models.AdminUser{BaseModel: models.BaseModel{ID: 1}, Role: "admin", TenantID: &tenant, IsActive: true}
	super := &models.AdminUser{BaseModel: models.BaseModel{ID: 2}, Role: "super_admin", IsSuperAdmin: true, IsActive: true}
	viewer := &models.AdminUser{BaseModel: models.BaseModel{ID: 3}, Role: "viewer", TenantID: &tenant, IsActive: true}
	for _, tc := range []struct {
		name    string
		actor   *models.AdminUser
		key     bool
		payload string
		status  int
	}{
		{"missing session", nil, false, `{}`, 401},
		{"workspace API key", admin, true, `{}`, 403},
		{"platform API key", super, true, `{}`, 403},
		{"viewer", viewer, false, `{"email":"new@example.test"}`, 403},
		{"blank code cannot restart", admin, false, `{"email":"new@example.test","code":"      "}`, 400},
		{"malformed code", admin, false, `{"email":"new@example.test","code":"12ab34"}`, 400},
		{"workspace supplied case", admin, false, `{"email":"new@example.test","tenantId":91,"caseReference":"CASE-11"}`, 403},
		{"operator missing case", super, false, `{"email":"new@example.test","tenantId":12}`, 400},
		{"operator missing target", super, false, `{"email":"new@example.test","caseReference":"CASE-12"}`, 400},
	} {
		t.Run(tc.name, func(t *testing.T) {
			w := httptest.NewRecorder()
			c, _ := gin.CreateTestContext(w)
			c.Request = httptest.NewRequest(http.MethodPost, "/admin/auth/email/transfer/send-code", strings.NewReader(tc.payload))
			if tc.actor != nil {
				c.Set(string(middleware.AdminUserContextKey), tc.actor)
			}
			if tc.key {
				c.Set(string(middleware.AdminAPIKeyContextKey), &models.AdminAPIKey{})
			}
			NewAccountEmailHandler(&services.AuthService{}).TransferSend(c)
			if w.Code != tc.status {
				t.Fatalf("status %d, expected %d", w.Code, tc.status)
			}
		})
	}
}
