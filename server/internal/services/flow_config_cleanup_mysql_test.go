package services

import (
	"context"
	"strings"
	"testing"
	"time"

	"github.com/wa-plus/wa-plus-extension/server/internal/models"
	"github.com/wa-plus/wa-plus-extension/server/internal/repositories"
)

func TestFlowConfigCleanupMySQL(t *testing.T) {
	db := newSeatDatabase(t)
	if err := db.AutoMigrate(&models.CloudAction{}); err != nil {
		t.Fatal(err)
	}
	tenant := models.Tenant{Code: "flows", ExternalID: "flows", IsActive: true}
	createCredentialFixtures(t, db, &tenant)
	user := models.User{TenantID: tenant.ID, ExternalID: "flows@c.us", Status: "active"}
	createCredentialFixtures(t, db, &user)
	ctx := context.Background()
	repo := repositories.NewCloudActionRepository(db)

	stored := func(id string) (row struct {
		Action    string
		Version   uint
		UpdatedAt time.Time
	}) {
		t.Helper()
		if err := db.Table("cloud_actions").Where("action_id = ?", id).Take(&row).Error; err != nil {
			t.Fatal(err)
		}
		return row
	}
	const old = `{"webhookUrl":"https://a.example/hook","token":"typed"}`
	for _, id := range []string{"one", "two", "deleted", "plain"} {
		action := &models.CloudAction{TenantID: tenant.ID, UserID: user.ID, ActionID: id, Name: id, Action: old, Version: 3,
			DataUpdatedAt: time.Now(), IsDeleted: id == "deleted"}
		if err := repo.Create(ctx, action); err != nil {
			t.Fatal(err)
		}
		if strings.Contains(stored(id).Action, "typed") {
			t.Fatal("a new flow was stored with the device setting")
		}
		if id != "plain" { // as saved before this rule
			if err := db.Table("cloud_actions").Where("action_id = ?", id).UpdateColumn("action", old).Error; err != nil {
				t.Fatal(err)
			}
		}
	}

	read, err := repo.FindByUserIDAndActionID(ctx, user.ID, "one")
	if err != nil || strings.Contains(read.Action, "typed") || !strings.Contains(read.Action, "a.example") {
		t.Fatalf("read = %+v, %v", read, err)
	}

	before := stored("one")
	for _, step := range []struct {
		apply bool
		want  FlowConfigCleanupResult
	}{
		{false, FlowConfigCleanupResult{Checked: 4, Affected: 3}},
		{true, FlowConfigCleanupResult{Checked: 4, Affected: 3, Changed: 3}},
		{true, FlowConfigCleanupResult{Checked: 4}},
	} {
		got, err := CleanStoredFlowConfigs(ctx, db, step.apply, 2)
		if err != nil || got != step.want {
			t.Fatalf("apply=%v: %+v, %v", step.apply, got, err)
		}
		if !step.apply && stored("one").Action != old {
			t.Fatal("a count changed a row")
		}
	}
	after := stored("one")
	if after.Action != `{"webhookUrl":"https://a.example/hook"}` || after.Version != before.Version || !after.UpdatedAt.Equal(before.UpdatedAt) {
		t.Fatalf("before %+v, after %+v", before, after)
	}
}
