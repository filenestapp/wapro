package services

import (
	"context"
	"testing"
	"time"

	"github.com/wa-plus/wa-plus-extension/server/internal/models"
	"github.com/wa-plus/wa-plus-extension/server/internal/repositories"
)

func TestFlowConfigRulesOnSaveMySQL(t *testing.T) {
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

	const sent = `{"actionId":"act_1","webhookUrl":"https://a.example/hook","method":"POST","credentialId":"c","token":"typed"}`
	const want = `{"actionId":"act_1"}`
	check := func(step string) {
		t.Helper()
		var stored string
		if err := db.Table("cloud_actions").Where("action_id = ?", "one").Select("action").Take(&stored).Error; err != nil || stored != want {
			t.Fatalf("%s: stored %s, %v", step, stored, err)
		}
	}
	action := &models.CloudAction{TenantID: tenant.ID, UserID: user.ID, ActionID: "one", Name: "one", Action: sent, Version: 1, DataUpdatedAt: time.Now()}
	if err := repo.Create(ctx, action); err != nil {
		t.Fatal(err)
	}
	check("create")
	action.Action = sent
	if err := repo.Update(ctx, action); err != nil {
		t.Fatal(err)
	}
	check("update")
}
