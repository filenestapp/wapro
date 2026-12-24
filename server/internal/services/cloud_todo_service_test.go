package services

import (
	"context"
	"encoding/json"
	"slices"
	"testing"
	"time"

	"gorm.io/datatypes"
	"gorm.io/gorm"

	"github.com/wa-plus/wa-plus-extension/server/internal/models"
	"github.com/wa-plus/wa-plus-extension/server/internal/repositories"
)

type todoStore struct {
	repositories.CloudTodoRepository
	row *models.CloudTodo
}

func (s *todoStore) FindByUserIDAndTodoID(context.Context, uint, string) (*models.CloudTodo, error) {
	if s.row == nil {
		return nil, gorm.ErrRecordNotFound
	}
	return s.row, nil
}
func (s *todoStore) ListByUserIDAndSince(context.Context, uint, time.Time) ([]models.CloudTodo, error) {
	return []models.CloudTodo{*s.row}, nil
}
func (s *todoStore) Create(_ context.Context, row *models.CloudTodo) error { s.row = row; return nil }
func (s *todoStore) Update(_ context.Context, row *models.CloudTodo) error { s.row = row; return nil }

func pushTodo(t *testing.T, store *todoStore, version uint, payload string) CloudTodoSyncResult {
	t.Helper()
	var fields map[string]any
	if err := json.Unmarshal([]byte(payload), &fields); err != nil {
		t.Fatal(err)
	}
	result, err := NewCloudTodoService(store).PushByUser(context.Background(), &models.User{},
		[]CloudTodoUpsert{{ID: "a", Version: version, UpdatedAt: time.Now(), Payload: fields}})
	if err != nil {
		t.Fatal(err)
	}
	return result
}

func plannedTodo() *todoStore {
	due := time.Date(2026, 12, 24, 1, 0, 0, 0, time.UTC)
	return &todoStore{row: &models.CloudTodo{
		TodoID: "a", Title: "Send quote", Version: 1, DueDate: &due, ContactIDs: datatypes.JSON(`["1@c.us"]`),
		AutoExecute: true, ExecutionConfig: datatypes.JSON(`{"type":"message"}`), MessageID: "m1",
	}}
}

func TestTodoPushKeepsFieldsAnOlderClientDoesNotSend(t *testing.T) {
	store := plannedTodo()
	result := pushTodo(t, store, 2, `{"title":"Send new quote","completed":false,"contactIds":["1@c.us"]}`)
	row := store.row
	if row.Title != "Send new quote" || row.Version != 2 || !row.AutoExecute || row.MessageID != "m1" ||
		string(row.ExecutionConfig) != `{"type":"message"}` || row.DueDate == nil {
		t.Fatalf("%+v", row)
	}
	if len(result.Synced) != 1 || result.Synced[0].Payload["autoExecute"] != true || result.Synced[0].Payload["messageId"] != "m1" {
		t.Fatalf("%+v", result)
	}
	var stored map[string]any
	if err := json.Unmarshal(row.LegacyPayload, &stored); err != nil || stored["autoExecute"] != true || stored["messageId"] != "m1" {
		t.Fatalf("%v %s", err, row.LegacyPayload)
	}
}

func TestTodoPushStoresAndClearsSentFields(t *testing.T) {
	store := &todoStore{}
	full := `{"title":"Send quote","completed":false,"contactIds":["1@c.us"],"dueDate":"2026-12-24T01:00:00Z",
		"autoExecute":true,"executionConfig":{"type":"message"},"messageId":"m1"}`
	pushTodo(t, store, 1, full)
	if !store.row.AutoExecute || store.row.MessageID != "m1" || string(store.row.ExecutionConfig) != `{"type":"message"}` {
		t.Fatalf("%+v", store.row)
	}
	pushTodo(t, store, 2, `{"title":"Send quote","completed":true,"contactIds":[],"dueDate":null,"autoExecute":false,"executionConfig":null,"messageId":""}`)
	row := store.row
	if !row.Completed || string(row.ContactIDs) != "[]" || row.DueDate != nil || row.AutoExecute || row.ExecutionConfig != nil || row.MessageID != "" {
		t.Fatalf("%+v", row)
	}
}

func TestTodoPushNeverUndoesAnExecution(t *testing.T) {
	store := plannedTodo()
	pushTodo(t, store, 2, `{"title":"Send quote","completed":true,"executed":true,"executedAt":"2026-12-24T01:00:05Z","executionError":"offline"}`)
	pushTodo(t, store, 3, `{"title":"Edited elsewhere","completed":false,"executed":false,"executedAt":null,"executionError":""}`)
	row := store.row
	if row.Title != "Edited elsewhere" || !row.Completed || !row.Executed || row.ExecutedAt == nil || row.ExecutionError != "offline" {
		t.Fatalf("%+v", row)
	}
	// A device that knows the execution can open the to-do again.
	pushTodo(t, store, 4, `{"title":"Send quote","completed":false,"executed":true}`)
	if store.row.Completed {
		t.Fatalf("%+v", store.row)
	}
}

func TestTodoEditNeverUndoesAnExecution(t *testing.T) {
	store := plannedTodo()
	at := time.Date(2026, 12, 24, 1, 0, 5, 0, time.UTC)
	store.row.Completed, store.row.Executed, store.row.ExecutedAt, store.row.ExecutionError = true, true, &at, "offline"
	edited, err := NewCloudTodoService(store).UpsertTodoByUser(context.Background(), &models.User{}, TodoInput{ID: "a", Title: "Edited elsewhere", AutoExecute: true})
	if err != nil || edited.Title != "Edited elsewhere" || !edited.Completed || !edited.Executed || edited.ExecutedAt == nil || edited.ExecutionError != "offline" {
		t.Fatalf("%v %+v", err, edited)
	}
}

func TestDeletedTodoReachesOtherDevicesAndStaysDeleted(t *testing.T) {
	ctx, user, store := context.Background(), &models.User{}, plannedTodo()
	service := NewCloudTodoService(store)
	if err := service.DeleteTodoByUser(ctx, user, "a"); err != nil || !store.row.IsDeleted || store.row.Version != 2 {
		t.Fatalf("%v %+v", err, store.row)
	}
	deletedAt := store.row.DataUpdatedAt
	list, err := service.ListTodosByUserAndSince(ctx, user, time.Time{})
	if err != nil || len(list) != 1 || !list[0].Deleted {
		t.Fatalf("%v %+v", err, list)
	}

	// A second deletion and a late request of another device change nothing.
	if err := service.DeleteTodoByUser(ctx, user, "a"); err != nil || store.row.Version != 2 {
		t.Fatalf("%v %+v", err, store.row)
	}
	edited, err := service.UpsertTodoByUser(ctx, user, TodoInput{ID: "a", Title: "Late", Version: 9})
	if err != nil || !edited.Deleted || !store.row.IsDeleted || store.row.Title != "Send quote" {
		t.Fatalf("%v %+v", err, store.row)
	}

	push := func(at time.Time) CloudTodoSyncResult {
		result, err := service.PushByUser(ctx, user, []CloudTodoUpsert{{ID: "a", Version: 9, UpdatedAt: at, Payload: map[string]any{"title": "Edited"}}})
		if err != nil {
			t.Fatal(err)
		}
		return result
	}
	if result := push(deletedAt.Add(-time.Minute)); len(result.Conflicts) != 1 || !result.Conflicts[0].Deleted || !store.row.IsDeleted {
		t.Fatalf("%+v %+v", result, store.row)
	}
	if result := push(deletedAt.Add(time.Minute)); len(result.Synced) != 1 || store.row.IsDeleted || store.row.Title != "Edited" {
		t.Fatalf("%+v %+v", result, store.row)
	}
}

func TestTodoPushWithTheVersionOfTheCloud(t *testing.T) {
	stored := time.Date(2026, 12, 23, 1, 0, 0, 0, time.UTC)
	for name, test := range map[string]struct {
		storedDeleted, deleted bool
		at                     time.Time
		conflict               bool
	}{
		"the same request again":              {at: stored},
		"another edit":                        {at: stored.Add(time.Minute), conflict: true},
		"an edit against a deletion":          {storedDeleted: true, at: stored.Add(time.Minute), conflict: true},
		"an edit at the time of the deletion": {storedDeleted: true, at: stored, conflict: true},
		"a deletion against an edit":          {deleted: true, at: stored.Add(time.Minute), conflict: true},
		"the same deletion again":             {storedDeleted: true, deleted: true, at: stored},
	} {
		t.Run(name, func(t *testing.T) {
			store := plannedTodo()
			store.row.Version, store.row.DataUpdatedAt, store.row.IsDeleted = 2, stored, test.storedDeleted
			result, err := NewCloudTodoService(store).PushByUser(context.Background(), &models.User{},
				[]CloudTodoUpsert{{ID: "a", Version: 2, UpdatedAt: test.at, Deleted: test.deleted, Payload: map[string]any{"title": "Pushed"}}})
			if err != nil || (len(result.Conflicts) == 1) != test.conflict || len(result.Synced)+len(result.Conflicts) != 1 {
				t.Fatalf("%v %+v", err, result)
			}
			if store.row.Title != "Send quote" || store.row.IsDeleted != test.storedDeleted {
				t.Fatalf("%+v", store.row)
			}
		})
	}
}

type usersTodos struct {
	repositories.CloudTodoRepository
	created []string
}

func (s *usersTodos) FindByUserIDAndTodoID(context.Context, uint, string) (*models.CloudTodo, error) {
	return nil, gorm.ErrRecordNotFound
}
func (s *usersTodos) Create(_ context.Context, row *models.CloudTodo) error {
	if row.TodoID == "taken" {
		return gorm.ErrDuplicatedKey
	}
	s.created = append(s.created, row.TodoID)
	return nil
}

// The store only finds a to-do by user and ID.
func TestTodoPushByUserLeavesTodosOfOthersAloneAndGoesOn(t *testing.T) {
	store := &usersTodos{}
	fields := map[string]any{"title": "Mine"}
	result, err := NewCloudTodoService(store).PushByUser(context.Background(), &models.User{TenantID: 4},
		[]CloudTodoUpsert{{ID: "taken", Version: 1, UpdatedAt: time.Now(), Payload: fields}, {ID: "mine", Version: 1, UpdatedAt: time.Now(), Payload: fields}})
	if err != nil || len(result.Synced) != 1 || result.Synced[0].ID != "mine" || len(result.Conflicts) != 0 || len(result.Skipped) != 0 || len(store.created) != 1 {
		t.Fatalf("%v %+v", err, result)
	}
}

func TestTodoPushNamesTheTodosThatCannotBeStored(t *testing.T) {
	result, err := NewCloudTodoService(&usersTodos{}).PushByUser(context.Background(), &models.User{}, []CloudTodoUpsert{
		{ID: " ", Version: 1, Payload: map[string]any{"title": "No ID"}}, {ID: "untitled", Version: 1}, {ID: "mine", Version: 1, Payload: map[string]any{"title": "Mine"}}})
	if err != nil || len(result.Synced) != 1 || !slices.Equal(result.Skipped, []string{" ", "untitled"}) {
		t.Fatalf("%v %+v", err, result)
	}
}

func TestDeletingATodoThatTheCloudDoesNotHaveIsDone(t *testing.T) {
	if err := NewCloudTodoService(&todoStore{}).DeleteTodoByUser(context.Background(), &models.User{}, "gone"); err != nil {
		t.Fatal(err)
	}
}
