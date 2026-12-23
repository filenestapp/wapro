package services

import (
	"context"
	"os"
	"regexp"
	"slices"
	"strconv"
	"testing"
	"time"

	"github.com/wa-plus/wa-plus-extension/server/internal/models"
	"github.com/wa-plus/wa-plus-extension/server/internal/repositories"
)

func TestTodoSyncQueriesMySQL(t *testing.T) {
	db := newSeatDatabase(t)
	// The table of the migration, not of AutoMigrate: executed_at has whole seconds there.
	migration, err := os.ReadFile("../../migrations/000001_baseline_current_schema_mysql.sql")
	if err != nil {
		t.Fatal(err)
	}
	table := regexp.MustCompile("(?s)CREATE TABLE IF NOT EXISTS `cloud_todos` .*?;").FindString(string(migration))
	if table == "" {
		t.Fatal("no cloud_todos table in the migration")
	}
	if err := db.Exec(table).Error; err != nil {
		t.Fatal(err)
	}
	tenant := models.Tenant{Code: "todos", ExternalID: "todos", IsActive: true}
	createCredentialFixtures(t, db, &tenant)
	user := models.User{TenantID: tenant.ID, ExternalID: "todos@c.us", Status: "active"}
	other := models.User{TenantID: tenant.ID, ExternalID: "other@c.us", Status: "active"}
	createCredentialFixtures(t, db, &user, &other)
	ctx := context.Background()
	repo := repositories.NewCloudTodoRepository(db)
	service := NewCloudTodoService(repo)

	stored := func(id string) *models.CloudTodo {
		t.Helper()
		row, err := repo.FindByUserIDAndTodoID(ctx, user.ID, id)
		if err != nil {
			t.Fatal(id, err)
		}
		return row
	}
	since := func(at time.Time) []string {
		t.Helper()
		rows, err := repo.ListByUserIDAndSince(ctx, user.ID, at)
		if err != nil {
			t.Fatal(err)
		}
		ids := []string{}
		for _, row := range rows {
			ids = append(ids, row.TodoID)
		}
		slices.Sort(ids)
		return ids
	}
	expect := func(step string, got []string, want ...string) {
		t.Helper()
		if !slices.Equal(got, want) {
			t.Fatalf("%s: got %v, want %v", step, got, want)
		}
	}

	// The device keeps the time of the answer and compares it with later answers.
	for _, id := range []string{"kept", "removed", "admin"} {
		saved, err := service.UpsertTodoByUser(ctx, &user, TodoInput{ID: id, Title: id})
		if err != nil {
			t.Fatal(err)
		}
		if row := stored(id); !row.DataUpdatedAt.Equal(saved.UpdatedAt) {
			t.Fatalf("answered %v, stored %v", saved.UpdatedAt, row.DataUpdatedAt)
		}
	}
	edited, err := service.UpsertTodoByUser(ctx, &user, TodoInput{ID: "kept", Title: "edited"})
	if err != nil || !stored("kept").DataUpdatedAt.Equal(edited.UpdatedAt) {
		t.Fatalf("%v: answered %+v, stored %v", err, edited, stored("kept").DataUpdatedAt)
	}
	if _, err := service.UpsertTodoByUser(ctx, &other, TodoInput{ID: "other", Title: "other"}); err != nil {
		t.Fatal(err)
	}

	// A pushed time has milliseconds, and the same push again is not a conflict.
	at := time.Date(2026, 12, 23, 1, 2, 3, 456_000_000, time.UTC)
	executedAt := at.Truncate(time.Second)
	for _, step := range []string{"first push", "same push"} {
		result, err := service.PushByUser(ctx, &user, []CloudTodoUpsert{{ID: "pushed", Version: 1, UpdatedAt: at.Add(300 * time.Microsecond),
			Payload: map[string]any{"title": "pushed", "executed": true, "executedAt": executedAt.Format(time.RFC3339Nano)}}})
		if err != nil || len(result.Synced) != 1 || len(result.Conflicts) != 0 || !stored("pushed").DataUpdatedAt.Equal(at) {
			t.Fatalf("%s: %v %+v", step, err, result)
		}
	}

	if row := stored("pushed"); row.ExecutedAt == nil || !row.ExecutedAt.Equal(executedAt) {
		t.Fatalf("executed at %v, stored %v", executedAt, row.ExecutedAt)
	}

	// The ID of another user is skipped, and a user who moved to another workspace keeps the to-dos.
	moved := user
	moved.TenantID = tenant.ID + 100
	result, err := service.PushByUser(ctx, &moved, []CloudTodoUpsert{
		{ID: "other", Version: 9, UpdatedAt: at, Payload: map[string]any{"title": "not mine"}},
		{ID: "pushed", Version: 2, UpdatedAt: at, Payload: map[string]any{"title": "moved"}},
	})
	if err != nil || len(result.Synced) != 1 || result.Synced[0].ID != "pushed" || len(result.Conflicts) != 0 {
		t.Fatalf("%v %+v", err, result)
	}
	if row, err := repo.FindByUserIDAndTodoID(ctx, other.ID, "other"); err != nil || row.Title != "other" {
		t.Fatalf("%v %+v", err, row)
	}

	if err := service.DeleteTodoByUser(ctx, &user, "removed"); err != nil {
		t.Fatal(err)
	}
	before := stored("admin")
	admin := repositories.NewAdminTodoRepository(db)
	remove := func() *models.CloudTodo {
		t.Helper()
		time.Sleep(2 * time.Millisecond)
		if err := admin.DeleteTodo(ctx, strconv.FormatUint(uint64(before.ID), 10)); err != nil {
			t.Fatal(err)
		}
		return stored("admin")
	}
	deleted := remove()
	if !deleted.IsDeleted || deleted.Version != before.Version+1 || !deleted.DataUpdatedAt.After(before.DataUpdatedAt) || !deleted.UpdatedAt.After(before.UpdatedAt) {
		t.Fatalf("before %+v, after %+v", before, deleted)
	}
	if again := remove(); again.Version != deleted.Version || !again.DataUpdatedAt.Equal(deleted.DataUpdatedAt) || !again.UpdatedAt.Equal(deleted.UpdatedAt) {
		t.Fatalf("a second deletion changed %+v to %+v", deleted, again)
	}
	if !stored("removed").IsDeleted {
		t.Fatal("the deleted to-do was not found as deleted")
	}

	expect("without a time", since(time.Time{}), "kept", "pushed")
	expect("since the start", since(at.AddDate(-1, 0, 0)), "admin", "kept", "pushed", "removed")
	expect("since the last write", since(deleted.UpdatedAt), "admin")
	expect("after the last write", since(deleted.UpdatedAt.Add(time.Millisecond)))
}
