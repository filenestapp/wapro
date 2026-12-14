package services

import (
	"encoding/json"
	"testing"
	"time"

	"github.com/wa-plus/wa-plus-extension/server/internal/models"
)

func TestUpdateAdminAPIKeyRequestDecodesClearExpiresAt(t *testing.T) {
	var req UpdateAdminAPIKeyRequest
	if err := json.Unmarshal([]byte(`{"clearExpiresAt":true}`), &req); err != nil {
		t.Fatalf("unmarshal request: %v", err)
	}

	if !req.ClearExpiresAt {
		t.Fatal("expected clearExpiresAt to decode as true")
	}
	if req.ExpiresAt != nil {
		t.Fatal("clear-only request should not set expiresAt")
	}
}

func TestApplyAPIKeyExpirationUpdateClearsBeforeSettingExpiresAt(t *testing.T) {
	existing := time.Now().Add(24 * time.Hour).UTC()
	replacement := time.Now().Add(48 * time.Hour).UTC()
	apiKey := &models.AdminAPIKey{ExpiresAt: &existing}

	applyAPIKeyExpirationUpdate(apiKey, UpdateAdminAPIKeyRequest{
		ExpiresAt:      &replacement,
		ClearExpiresAt: true,
	})

	if apiKey.ExpiresAt != nil {
		t.Fatalf("expected expiresAt to be cleared, got %v", apiKey.ExpiresAt)
	}
}

func TestEnsureAPIKeyCanGrantPermissionsRejectsBroaderPermissions(t *testing.T) {
	service := &AdminAuthService{}
	currentAPIKey := &models.AdminAPIKey{
		Permissions: `["api_keys:create","users:read"]`,
	}

	if err := service.ensureAPIKeyCanGrantPermissions(currentAPIKey, []string{"users:delete"}); err == nil {
		t.Fatal("expected broader permission grant to be rejected")
	}
}

func TestEnsureAPIKeyCanGrantPermissionsAllowsSubset(t *testing.T) {
	service := &AdminAuthService{}
	currentAPIKey := &models.AdminAPIKey{
		Permissions: `["api_keys:create","users:read"]`,
	}

	if err := service.ensureAPIKeyCanGrantPermissions(currentAPIKey, []string{"users:list", "users:get"}); err != nil {
		t.Fatalf("expected read-like subset permissions to be allowed: %v", err)
	}
}

func TestEnsureAPIKeyCanManageAPIKeyRejectsBroaderTarget(t *testing.T) {
	service := &AdminAuthService{}
	currentAPIKey := &models.AdminAPIKey{
		Permissions: `["api_keys:update","users:read"]`,
	}
	targetAPIKey := &models.AdminAPIKey{
		Permissions: `["api_keys:update","users:delete"]`,
	}

	if err := service.ensureAPIKeyCanManageAPIKey(currentAPIKey, targetAPIKey); err == nil {
		t.Fatal("expected broader target API key to be rejected")
	}
}

func TestEnsureAPIKeyCanManageAPIKeyAllowsSubsetTarget(t *testing.T) {
	service := &AdminAuthService{}
	currentAPIKey := &models.AdminAPIKey{
		Permissions: `["api_keys:update","users:read"]`,
	}
	targetAPIKey := &models.AdminAPIKey{
		Permissions: `["users:list","users:get"]`,
	}

	if err := service.ensureAPIKeyCanManageAPIKey(currentAPIKey, targetAPIKey); err != nil {
		t.Fatalf("expected subset target API key to be allowed: %v", err)
	}
}
