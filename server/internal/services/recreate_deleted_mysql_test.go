package services

import (
	"context"
	"errors"
	"testing"

	"github.com/wa-plus/wa-plus-extension/server/internal/models"
	"github.com/wa-plus/wa-plus-extension/server/internal/repositories"
)

// Importing a backup creates a deleted flow or plugin again with its former ID.
func TestRecreateDeletedFlowAndPluginMySQL(t *testing.T) {
	db := newSeatDatabase(t)
	if err := db.AutoMigrate(&models.CloudAction{}, &models.CloudPlugin{}); err != nil {
		t.Fatal(err)
	}
	tenant := models.Tenant{Code: "again", ExternalID: "again", IsActive: true}
	createCredentialFixtures(t, db, &tenant)
	user := models.User{TenantID: tenant.ID, ExternalID: "again@c.us", Status: "active"}
	other := models.User{TenantID: tenant.ID, ExternalID: "other@c.us", Status: "active"}
	createCredentialFixtures(t, db, &user)
	createCredentialFixtures(t, db, &other)
	ctx := context.Background()
	actions := NewCloudActionService(repositories.NewCloudActionRepository(db))
	plugins := NewCloudPluginService(repositories.NewCloudPluginRepository(db))

	name := "changed"
	flowInput := func(name string) CreateActionInput {
		return CreateActionInput{ActionID: "one", Name: name, Action: `{"customMessage":"` + name + `"}`}
	}
	pluginInput := func(name string) CreatePluginInput {
		return CreatePluginInput{PluginID: "one", Name: name, ActionID: "act_1", Scope: "all", Position: "below-name", Enabled: true}
	}
	kinds := []struct {
		table  string
		create func(user *models.User, name string) (uint, error)
		update func() (string, error)
		remove func() error
		list   func() (names []string, err error)
	}{
		{
			table: "cloud_actions",
			create: func(user *models.User, name string) (uint, error) {
				row, err := actions.CreateActionByUser(ctx, user, flowInput(name))
				if err != nil {
					return 0, err
				}
				return row.Version, nil
			},
			update: func() (string, error) {
				row, err := actions.UpdateActionByUser(ctx, &user, "one", UpdateActionInput{Name: &name})
				if err != nil {
					return "", err
				}
				return row.Name, nil
			},
			remove: func() error { return actions.DeleteActionByUser(ctx, &user, "one") },
			list: func() (names []string, err error) {
				rows, err := actions.ListActionsByUser(ctx, &user)
				for _, row := range rows {
					names = append(names, row.Name)
				}
				return names, err
			},
		},
		{
			table: "cloud_plugins",
			create: func(user *models.User, name string) (uint, error) {
				row, err := plugins.CreatePluginByUser(ctx, user, pluginInput(name))
				if err != nil {
					return 0, err
				}
				return row.Version, nil
			},
			update: func() (string, error) {
				row, err := plugins.UpdatePluginByUser(ctx, &user, "one", UpdatePluginInput{Name: &name})
				if err != nil {
					return "", err
				}
				return row.Name, nil
			},
			remove: func() error { return plugins.DeletePluginByUser(ctx, &user, "one") },
			list: func() (names []string, err error) {
				rows, err := plugins.ListPluginsByUser(ctx, &user)
				for _, row := range rows {
					names = append(names, row.Name)
				}
				return names, err
			},
		},
	}
	for _, kind := range kinds {
		t.Run(kind.table, func(t *testing.T) {
			shows := func(step string, want ...string) {
				t.Helper()
				names, err := kind.list()
				if err != nil || len(names) != len(want) || (len(want) == 1 && names[0] != want[0]) {
					t.Fatalf("%s: got %v, want %v, %v", step, names, want, err)
				}
				var rows int64
				if err := db.Table(kind.table).Where("user_id = ?", user.ID).Count(&rows).Error; err != nil || rows != 1 {
					t.Fatalf("%s: %d rows, %v", step, rows, err)
				}
			}
			check := func(step string, err error) {
				t.Helper()
				if err != nil {
					t.Fatalf("%s: %v", step, err)
				}
			}
			_, err := kind.create(&other, "of another user")
			check("another user", err)
			_, err = kind.create(&user, "first")
			check("create", err)
			shows("create", "first")
			check("delete", kind.remove())
			shows("delete")

			version, err := kind.create(&user, "imported")
			check("create again", err)
			if version != 3 {
				t.Fatalf("version after the deletion: %d", version)
			}
			shows("create again", "imported")
			got, err := kind.update()
			check("change", err)
			if got != name {
				t.Fatalf("change: %q", got)
			}
			shows("change", name)
			_, err = kind.create(&user, "repeated")
			check("repeated request", err)
			shows("repeated request", "repeated")
			check("delete again", kind.remove())
			shows("delete again")

			var others int64
			if err := db.Table(kind.table).Where("user_id = ? AND name = ? AND is_deleted = ?", other.ID, "of another user", false).Count(&others).Error; err != nil || others != 1 {
				t.Fatalf("the row of another user changed: %d, %v", others, err)
			}
		})
	}
	if _, err := actions.GetActionByUser(ctx, &user, "one"); !errors.Is(err, ErrCloudActionNotFound) {
		t.Fatalf("a deleted flow is still there: %v", err)
	}
}
