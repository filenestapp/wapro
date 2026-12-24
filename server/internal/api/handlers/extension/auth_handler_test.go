package extension

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/wa-plus/wa-plus-extension/server/internal/models"

	"github.com/wa-plus/wa-plus-extension/server/internal/services"
)

func TestIdentifyReturnsRestrictedGuestFreeModeWhenLegacyDisabled(t *testing.T) {
	gin.SetMode(gin.TestMode)
	authSvc := services.NewAuthService(nil, nil, nil, "secret", time.Hour, time.Hour, time.Minute)
	authSvc.SetAllowLegacyIdentify(false)

	h := NewAuthHandler(authSvc, nil)
	r := gin.New()
	r.POST("/api/auth/identify", h.Identify)

	w := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodPost, "/api/auth/identify", strings.NewReader(`{"user":{"id":"6580001111@c.us","name":"Tester"}}`))
	req.Header.Set("Content-Type", "application/json")
	r.ServeHTTP(w, req)

	if w.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d (%s)", w.Code, w.Body.String())
	}

	var parsed struct {
		Data struct {
			Guest        bool   `json:"guest"`
			RequiresAuth bool   `json:"requiresAuth"`
			Token        string `json:"token"`
			Permissions  struct {
				Pages map[string]bool `json:"pages"`
			} `json:"permissions"`
		} `json:"data"`
	}
	if err := json.Unmarshal(w.Body.Bytes(), &parsed); err != nil {
		t.Fatalf("failed to unmarshal response: %v", err)
	}
	if !parsed.Data.Guest || !parsed.Data.RequiresAuth {
		t.Fatalf("expected guest=true and requiresAuth=true, got %+v", parsed.Data)
	}
	if parsed.Data.Token != "" {
		t.Fatalf("expected empty token in guest mode, got %q", parsed.Data.Token)
	}
	if parsed.Data.Permissions.Pages["bulk-message"] {
		t.Fatalf("expected bulk-message to be locked in free guest mode")
	}
}

func TestRoleAvailabilityAuthPayloads(t *testing.T) {
	for _, blocked := range []bool{true, false} {
		p := &services.ExtensionPermissionSet{RoleUnavailable: blocked, Pages: map[string]bool{"contacts": false}, Operations: map[string]bool{"contacts:update": false}}
		result := &services.SelfServeAuthResult{User: &models.User{}, Tenant: &models.Tenant{}, Permissions: p}
		for _, payload := range []any{formatSelfServeAuthResponse(result), identifyResponse{Permissions: p}} {
			wire, err := json.Marshal(payload)
			if err != nil {
				t.Fatal(err)
			}
			var data struct {
				Permissions map[string]any `json:"permissions"`
			}
			if err = json.Unmarshal(wire, &data); err != nil {
				t.Fatal(err)
			}
			v, ok := data.Permissions["roleUnavailable"]
			if ok != blocked || (ok && v != true) || data.Permissions["pages"] == nil || data.Permissions["operations"] == nil {
				t.Errorf("unexpected permissions %+v", data.Permissions)
			}
		}
	}
}
