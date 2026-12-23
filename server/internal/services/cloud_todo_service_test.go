package services

import (
	"context"
	"encoding/json"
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

func (s *todoStore) FindByTodoID(context.Context, uint, string) (*models.CloudTodo, error) {
	if s.row == nil {
		return nil, gorm.ErrRecordNotFound
	}
	return s.row, nil
}
func (s *todoStore) FindByUserIDAndTodoID(ctx context.Context, _ uint, id string) (*models.CloudTodo, error) {
	return s.FindByTodoID(ctx, 0, id)
}
func (s *todoStore) Create(_ context.Context, row *models.CloudTodo) error { s.row = row; return nil }
func (s *todoStore) Update(_ context.Context, row *models.CloudTodo) error { s.row = row; return nil }

func pushTodo(t *testing.T, store *todoStore, version uint, payload string) CloudTodoSyncResult {
	t.Helper()
	var fields map[string]any
	if err := json.Unmarshal([]byte(payload), &fields); err != nil {
		t.Fatal(err)
	}
	result, err := NewCloudTodoService(store).Push(context.Background(), &models.Tenant{}, &models.User{},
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
