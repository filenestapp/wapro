package admin

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/gin-gonic/gin"

	"github.com/wa-plus/wa-plus-extension/server/internal/middleware"
	"github.com/wa-plus/wa-plus-extension/server/internal/models"
)

func TestTenantPublicConfigParseTenantIDAllowsGlobalForSuperAdmin(t *testing.T) {
	gin.SetMode(gin.TestMode)
	recorder := httptest.NewRecorder()
	ctx, _ := gin.CreateTestContext(recorder)
	ctx.Request = httptest.NewRequest(http.MethodGet, "/admin/tenant-public-configs/0", nil)
	ctx.Params = gin.Params{{Key: "tenantId", Value: "0"}}
	ctx.Set(string(middleware.AdminUserContextKey), &models.AdminUser{
		Role:         "super_admin",
		IsSuperAdmin: true,
	})

	handler := &TenantPublicConfigHandler{}
	tenantID, ok := handler.parseTenantID(ctx)
	if !ok {
		t.Fatalf("expected super admin to access global tenant public config")
	}
	if tenantID != 0 {
		t.Fatalf("expected tenantID 0, got %d", tenantID)
	}
}

func TestTenantPublicConfigNullableJSONHelpers(t *testing.T) {
	if got := normalizeNullableArrayJSON(json.RawMessage("null")); got != nil {
		t.Fatalf("expected JSON null to become SQL NULL, got %q", string(got))
	}
	if got := normalizeNullableArrayJSON(json.RawMessage("[]")); string(got) != "[]" {
		t.Fatalf("expected empty array to stay JSON array, got %q", string(got))
	}
	if got := mustNullableJSON([]string(nil)); got != nil {
		t.Fatalf("expected nil string slice to become SQL NULL, got %q", string(got))
	}
	if got := mustNullableJSON([]string{}); string(got) != "[]" {
		t.Fatalf("expected empty string slice to stay JSON array, got %q", string(got))
	}
}

func TestTenantPublicConfigParseTenantIDRejectsGlobalForTenantAdmin(t *testing.T) {
	gin.SetMode(gin.TestMode)
	recorder := httptest.NewRecorder()
	ctx, _ := gin.CreateTestContext(recorder)
	ctx.Request = httptest.NewRequest(http.MethodGet, "/admin/tenant-public-configs/0", nil)
	ctx.Params = gin.Params{{Key: "tenantId", Value: "0"}}
	tenantID := uint(3)
	ctx.Set(string(middleware.AdminUserContextKey), &models.AdminUser{
		Role:     "admin",
		TenantID: &tenantID,
	})

	handler := &TenantPublicConfigHandler{}
	if _, ok := handler.parseTenantID(ctx); ok {
		t.Fatalf("expected tenant admin to be forbidden from global tenant public config")
	}
	if recorder.Code != http.StatusForbidden {
		t.Fatalf("expected 403 response, got %d", recorder.Code)
	}
}
