package extension

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"
	"github.com/wa-plus/wa-plus-extension/server/internal/middleware"
	"github.com/wa-plus/wa-plus-extension/server/internal/models"
)

func TestBuildScopedUploadFolder(t *testing.T) {
	user := &models.User{BaseModel: models.BaseModel{ID: 42}, TenantID: 7}

	folder, err := buildScopedUploadFolder(user, "avatars/2026")
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if folder != "tenants/7/users/42/avatars/2026" {
		t.Fatalf("unexpected scoped folder: %q", folder)
	}

	for _, bad := range []string{"../secrets", "desktop-updates/stable", "DESKTOP-UPDATES"} {
		if _, err := buildScopedUploadFolder(user, bad); err == nil {
			t.Fatalf("expected folder %q to be rejected", bad)
		}
	}
}

func TestUploadHandlerRejectsCrossTenantDeleteAndPresign(t *testing.T) {
	gin.SetMode(gin.TestMode)
	r := gin.New()
	r.Use(func(c *gin.Context) {
		c.Set(string(middleware.UserContextKey), &models.User{
			BaseModel: models.BaseModel{ID: 42},
			TenantID:  7,
		})
		c.Next()
	})
	h := NewUploadHandler(nil, nil, nil)
	r.DELETE("/api/upload", h.DeleteFile)
	r.POST("/api/upload/presigned-url", h.GetPresignedURL)

	for _, key := range []string{
		"desktop-updates/stable/1.0.0/app.dmg",
		"tenants/8/users/99/uploads/secret.png",
		"../etc/passwd",
	} {
		w := httptest.NewRecorder()
		req := httptest.NewRequest(http.MethodDelete, "/api/upload", strings.NewReader(`{"fileKey":"`+key+`"}`))
		req.Header.Set("Content-Type", "application/json")
		r.ServeHTTP(w, req)
		if w.Code != http.StatusForbidden {
			t.Fatalf("DELETE key %q expected 403, got %d (%s)", key, w.Code, w.Body.String())
		}

		w2 := httptest.NewRecorder()
		req2 := httptest.NewRequest(http.MethodPost, "/api/upload/presigned-url", strings.NewReader(`{"fileKey":"`+key+`"}`))
		req2.Header.Set("Content-Type", "application/json")
		r.ServeHTTP(w2, req2)
		if w2.Code != http.StatusForbidden {
			t.Fatalf("PRESIGN key %q expected 403, got %d (%s)", key, w2.Code, w2.Body.String())
		}
	}
}
