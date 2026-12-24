package extension

import (
	"testing"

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
