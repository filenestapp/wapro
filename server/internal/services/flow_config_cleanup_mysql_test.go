package services

import (
	"context"
	"fmt"
	"strings"
	"testing"
	"time"

	"gorm.io/gorm"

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
		Action        string
		Version       uint
		UpdatedAt     time.Time
		DataUpdatedAt time.Time
	}) {
		t.Helper()
		if err := db.Table("cloud_actions").Where("action_id = ?", id).Take(&row).Error; err != nil {
			t.Fatal(err)
		}
		return row
	}
	models.SetCleanStoredFlows(true)
	t.Cleanup(func() { models.SetCleanStoredFlows(false) })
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

	for name, list := range map[string]func() ([]models.CloudAction, error){
		"ListByUserID":      func() ([]models.CloudAction, error) { return repo.ListByUserID(ctx, user.ID) },
		"ListSinceByUserID": func() ([]models.CloudAction, error) { return repo.ListSinceByUserID(ctx, user.ID, time.Unix(1, 0)) },
	} {
		flows, err := list()
		if err != nil || len(flows) == 0 {
			t.Fatalf("%s: %d flows, %v", name, len(flows), err)
		}
		for _, flow := range flows {
			if strings.Contains(flow.Action, "typed") {
				t.Fatalf("%s returned the device setting", name)
			}
		}
	}

	models.SetCleanStoredFlows(false)
	if raw, err := repo.FindByUserIDAndActionID(ctx, user.ID, "one"); err != nil || raw.Action != old {
		t.Fatalf("while off, a flow must be read as stored: %+v, %v", raw, err)
	}
	plain, err := repo.FindByUserIDAndActionID(ctx, user.ID, "plain")
	if err != nil {
		t.Fatal(err)
	}
	for _, on := range []bool{false, true} {
		models.SetCleanStoredFlows(on)
		plain.Action = old
		if err := repo.Update(ctx, plain); err != nil {
			t.Fatal(err)
		}
		if strings.Contains(stored("plain").Action, "typed") == on {
			t.Fatalf("on=%v: stored %s", on, stored("plain").Action)
		}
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
	if after.Action != `{"webhookUrl":"https://a.example/hook"}` || after.Version != before.Version || !after.UpdatedAt.Equal(before.UpdatedAt) ||
		!after.DataUpdatedAt.Equal(before.DataUpdatedAt) {
		t.Fatalf("before %+v, after %+v", before, after)
	}

	// An edit that is being saved while the command runs is kept, and cleaned too.
	setAction := func(tx *gorm.DB, action string) {
		t.Helper()
		if err := tx.Table("cloud_actions").Where("action_id = ?", "one").UpdateColumn("action", action).Error; err != nil {
			t.Fatal(err)
		}
	}
	setAction(db, old)
	edit := db.Begin()
	defer edit.Rollback()
	setAction(edit, `{"webhookUrl":"https://b.example/hook","token":"typed"}`)
	done := make(chan error, 1)
	go func() {
		got, err := CleanStoredFlowConfigs(ctx, db, true, 0)
		if err == nil && got.Changed != 1 {
			err = fmt.Errorf("%+v", got)
		}
		done <- err
	}()
	select {
	case err := <-done:
		t.Fatalf("the command did not wait for the edit: %v", err)
	case <-time.After(300 * time.Millisecond):
	}
	if err := edit.Commit().Error; err != nil {
		t.Fatal(err)
	}
	if err := <-done; err != nil || stored("one").Action != `{"webhookUrl":"https://b.example/hook"}` {
		t.Fatalf("after a concurrent edit: %s, %v", stored("one").Action, err)
	}

	stopped, cancel := context.WithCancel(ctx)
	cancel()
	if _, err := CleanStoredFlowConfigs(stopped, db, true, 2); err == nil {
		t.Fatal("a stopped run must report it")
	}
}
