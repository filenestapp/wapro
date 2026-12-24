package services

import (
	"context"
	"os"
	"strings"
	"testing"
	"time"

	"gorm.io/gorm"

	"github.com/wa-plus/wa-plus-extension/server/internal/models"
	"github.com/wa-plus/wa-plus-extension/server/internal/repositories"
)

// The longest values that the sync accepts fit the tables of the migration.
func TestLongestSyncedFlowAndPluginFitMySQL(t *testing.T) {
	db := newSeatDatabase(t)
	createBaselineTables(t, db, "cloud_actions", "cloud_plugins")
	change, err := os.ReadFile("../../migrations/20261223_004_plugin_actions_mysql.sql")
	if err != nil {
		t.Fatal(err)
	}
	// The migration keeps its statement in a session variable, so it needs one connection.
	if err := db.Connection(func(tx *gorm.DB) error {
		for _, statement := range strings.Split(string(change), ";\n") {
			if strings.TrimSpace(statement) == "" {
				continue
			}
			if err := tx.Exec(statement).Error; err != nil {
				return err
			}
		}
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	user := &models.User{TenantID: 1}
	user.ID = 1
	ctx, at := context.Background(), time.Date(9998, 12, 31, 23, 59, 59, 999_999_999, time.UTC)
	text := func(size int) string { return strings.Repeat("名", size) }

	actions := NewCloudActionService(repositories.NewCloudActionRepository(db))
	flow := CloudActionUpsert{ID: text(50), Name: text(100), Icon: text(50), Label: text(200), Description: text(500),
		Action: strings.Repeat("a", 65535), UpdatedAt: at, Version: 1}
	flows, err := actions.PushByUser(ctx, user, []CloudActionUpsert{flow})
	if err != nil || len(flows.Synced) != 1 || len(flows.Rejected) != 0 {
		t.Fatal(err, len(flows.Synced), len(flows.Rejected))
	}

	plugins := NewCloudPluginService(repositories.NewCloudPluginRepository(db))
	plugin := CloudPluginUpsert{ID: text(50), Name: text(100), Icon: text(200), ActionID: text(40), SyncActionID: text(40),
		Scope: "individual", Position: "right-of-name", UpdatedAt: at, Version: 1}
	stored, err := plugins.PushByUser(ctx, user, []CloudPluginUpsert{plugin})
	if err != nil || len(stored.Synced) != 1 || len(stored.Rejected) != 0 {
		t.Fatal(err, stored.Rejected)
	}
}
