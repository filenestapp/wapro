package services

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/go-sql-driver/mysql"
	"github.com/wa-plus/wa-plus-extension/server/internal/models"
	"github.com/wa-plus/wa-plus-extension/server/internal/repositories"
	"gorm.io/datatypes"
)

func TestCloudChatMessageDTOIncludesUserID(t *testing.T) {
	service := &cloudChatMessageService{}
	dto := service.modelToDTO(&models.CloudChatMessage{
		UserID:    42,
		MessageID: "msg-1",
		ChatID:    "6580844907@c.us",
	})

	if dto.UserID != 42 {
		t.Fatalf("expected dto userId 42, got %d", dto.UserID)
	}
}

func TestAppendPhoneChatMessageResultIncludesContactDetail(t *testing.T) {
	timestamp := time.Date(2026, 5, 13, 12, 0, 0, 0, time.Local).Unix()
	contactInfo, _ := json.Marshal(map[string]any{"displayName": "John Tan", "phone": "6580844907"})
	customData, _ := json.Marshal(map[string]any{"email": "john@example.com"})
	contact := models.CloudContact{
		BaseModel:         models.BaseModel{ID: 88},
		TenantID:          3,
		UserID:            309,
		ContactExternalID: "6580844907@c.us",
		DisplayName:       "John Tan",
		Phone:             "6580844907",
		Server:            "c.us",
		IsActive:          true,
		ContactInfo:       datatypes.JSON(contactInfo),
		CustomData:        datatypes.JSON(customData),
	}
	message := &models.CloudChatMessage{
		UserID:    309,
		ChatID:    "6580844907@c.us",
		MessageID: "msg-1",
		Timestamp: timestamp,
	}

	result := PhoneChatMessagesResult{}
	appendPhoneChatMessageResult(&result, buildPhoneChatContactIndex([]models.CloudContact{contact}), message, CloudChatMessageDTO{ID: "msg-1", UserID: 309})

	if result.UserID != 309 {
		t.Fatalf("expected result userId 309, got %d", result.UserID)
	}
	entry := result.Dates["2026-05-13"]["6580844907@c.us"]
	if entry.Contact == nil {
		t.Fatalf("expected contact detail in grouped result")
	}
	if entry.Contact.ID != 88 || entry.Contact.DisplayName != "John Tan" || entry.Contact.Phone != "6580844907" {
		t.Fatalf("unexpected contact detail: %#v", entry.Contact)
	}
	if len(entry.Messages) != 1 || entry.Messages[0].ID != "msg-1" {
		t.Fatalf("expected grouped messages, got %#v", entry.Messages)
	}
}

func TestAppendPhoneChatCallLogResultGroupsBesideDates(t *testing.T) {
	timestamp := time.Date(2026, 5, 13, 12, 0, 0, 0, time.Local)
	contact := models.CloudContact{
		BaseModel:         models.BaseModel{ID: 88},
		TenantID:          3,
		UserID:            309,
		ContactExternalID: "6580844907@c.us",
		DisplayName:       "John Tan",
		Phone:             "6580844907",
		Server:            "c.us",
		IsActive:          true,
	}
	log := CallLogDTO{
		ID:        "call-1",
		Remote:    "6580844907@c.us",
		Timestamp: timestamp,
		Type:      "voice",
	}

	result := PhoneChatMessagesResult{}
	appendPhoneChatCallLogResult(&result, buildPhoneChatContactIndex([]models.CloudContact{contact}), log, 309)

	entry := result.CallLogs["2026-05-13"]["6580844907@c.us"]
	if entry.Contact == nil {
		t.Fatalf("expected contact detail in call log grouped result")
	}
	if entry.Contact.ID != 88 || entry.Contact.DisplayName != "John Tan" {
		t.Fatalf("unexpected contact detail: %#v", entry.Contact)
	}
	if len(entry.Logs) != 1 || entry.Logs[0].ID != "call-1" {
		t.Fatalf("expected grouped call logs, got %#v", entry.Logs)
	}
}

type chatStoreRepo struct {
	repositories.CloudChatMessageRepository
}

func (chatStoreRepo) UpsertBatch(context.Context, uint, uint, []*models.CloudChatMessage) error {
	return nil
}

func (chatStoreRepo) UpsertUserStates(context.Context, []*models.CloudChatMessageUserState) error {
	return nil
}

type chatListRepo struct {
	repositories.CloudChatMessageRepository
}

func (chatListRepo) GetChatListByUserID(_ context.Context, userID uint, limit, offset int) ([]repositories.ChatListItem, int64, error) {
	if userID != 42 || limit != 5 || offset != 5 {
		return nil, 0, errors.New("unexpected query")
	}
	return []repositories.ChatListItem{
		{ChatID: "1@c.us", LastMessageBody: strings.Repeat("长", 51), LastMessageTime: 9, UnreadCount: 2, TotalMessageCount: 7},
		{ChatID: "2@g.us", LastMessageBody: strings.Repeat("长", 50)},
	}, 7, nil
}

func TestGetChatListByUser(t *testing.T) {
	service := NewCloudChatMessageService(chatListRepo{})
	items, total, err := service.GetChatListByUser(t.Context(), &models.User{BaseModel: models.BaseModel{ID: 42}}, 2, 5)
	want := []ChatListDTO{
		{ChatID: "1@c.us", LastMessageBody: strings.Repeat("长", 47) + "...", LastMessageTime: 9, UnreadCount: 2, TotalMessageCount: 7},
		{ChatID: "2@g.us", LastMessageBody: strings.Repeat("长", 50)},
	}
	if err != nil || total != 7 || !slices.Equal(items, want) {
		t.Fatalf("items %+v, total %d, error %v", items, total, err)
	}
}

type failingStoreRepo struct {
	chatStoreRepo
	errs          []error
	rowErrs       []error
	batches, rows int
}

func (r *failingStoreRepo) UpsertBatch(context.Context, uint, uint, []*models.CloudChatMessage) error {
	r.batches++
	if len(r.errs) == 0 {
		return nil
	}
	err := r.errs[0]
	r.errs = r.errs[1:]
	return err
}

func (r *failingStoreRepo) Upsert(_ context.Context, message *models.CloudChatMessage) (*models.CloudChatMessage, error) {
	r.rows++
	if len(r.rowErrs) > 0 {
		err := r.rowErrs[0]
		r.rowErrs = r.rowErrs[1:]
		return nil, err
	}
	if message.MessageID == "long" {
		return nil, &mysql.MySQLError{Number: 1406, SQLState: [5]byte([]byte("22001")), Message: "Data too long: secret"}
	}
	if message.MessageID == "lost" {
		return nil, errors.New("secret")
	}
	return message, nil
}

func TestStoreMessagesFailures(t *testing.T) {
	failure := func(number uint16, state string) error {
		return &mysql.MySQLError{Number: number, SQLState: [5]byte([]byte(state)), Message: "secret"}
	}
	tooLong, deadlock, timeout := failure(1406, "22001"), failure(1213, "40001"), failure(1205, "HY000")
	for name, test := range map[string]struct {
		errs          []error
		batches, rows int
		short, long   string
	}{
		"stored":               {nil, 1, 0, "ok", "ok"},
		"one bad message":      {[]error{tooLong}, 1, 2, "ok", chatMessageTooLong},
		"one deadlock":         {[]error{deadlock}, 2, 0, "ok", "ok"},
		"two deadlocks":        {[]error{deadlock, deadlock}, 2, 2, "ok", chatMessageTooLong},
		"another writer waits": {[]error{timeout, timeout}, 2, 0, chatMessageNotStored, chatMessageNotStored},
		"lost connection":      {[]error{errors.New("secret")}, 1, 0, chatMessageNotStored, chatMessageNotStored},
	} {
		t.Run(name, func(t *testing.T) {
			repo := &failingStoreRepo{errs: test.errs}
			service := &cloudChatMessageService{repo: repo}
			results, err := service.PushByUser(t.Context(), &models.User{TenantID: 1}, []CloudChatMessageUpsert{
				{ID: "short", ChatID: "1@c.us"}, {ID: "long", ChatID: "1@c.us"},
			})
			if err != nil || results["short"] != test.short || results["long"] != test.long {
				t.Errorf("results %v, error %v", results, err)
			}
			if repo.batches != test.batches || repo.rows != test.rows {
				t.Errorf("%d batches and %d rows, want %d and %d", repo.batches, repo.rows, test.batches, test.rows)
			}
		})
	}
}

// Only a deadlock of a single message is worth another try, and a message that keeps failing does not stop the others.
func TestStoreMessagesTriesASingleMessageAgainAfterADeadlock(t *testing.T) {
	deadlock := &mysql.MySQLError{Number: 1213, SQLState: [5]byte([]byte("40001"))}
	timeout := &mysql.MySQLError{Number: 1205, SQLState: [5]byte([]byte("HY000"))}
	for name, test := range map[string]struct {
		rowErrs       []error
		rows          int
		first, second string
	}{
		"twice":              {[]error{deadlock, deadlock}, 4, "ok", "ok"},
		"each time":          {[]error{deadlock, deadlock, deadlock}, 4, chatMessageNotStored, "ok"},
		"then a longer wait": {[]error{deadlock, timeout}, 2, chatMessageNotStored, chatMessageNotStored},
	} {
		t.Run(name, func(t *testing.T) {
			repo := &failingStoreRepo{errs: []error{deadlock, deadlock}, rowErrs: test.rowErrs}
			results, err := (&cloudChatMessageService{repo: repo}).PushByUser(t.Context(), &models.User{TenantID: 1}, []CloudChatMessageUpsert{
				{ID: "first", ChatID: "1@c.us"}, {ID: "second", ChatID: "1@c.us"},
			})
			if err != nil || results["first"] != test.first || results["second"] != test.second || repo.rows != test.rows {
				t.Errorf("results %v, %d rows, error %v", results, repo.rows, err)
			}
		})
	}
}

// When the database is the problem, neither the rest of the batch nor the next batch is tried.
func TestStoreMessagesStopsOnDatabaseError(t *testing.T) {
	var messages []CloudChatMessageUpsert
	for i := range 3 * chatMessageStoreBatch {
		messages = append(messages, CloudChatMessageUpsert{ID: fmt.Sprint(i), ChatID: "1@c.us"})
	}
	messages[2].ID = "lost"
	bad := &mysql.MySQLError{Number: 1406, SQLState: [5]byte([]byte("22001"))}
	for name, test := range map[string]struct {
		err          error
		rows, stored int
	}{
		"in the batch":        {errors.New("secret"), 0, 0},
		"between single rows": {bad, 3, 2},
	} {
		t.Run(name, func(t *testing.T) {
			repo := &failingStoreRepo{errs: []error{test.err}}
			results, err := (&cloudChatMessageService{repo: repo}).PushByUser(t.Context(), &models.User{TenantID: 1}, messages)
			stored := 0
			for id, result := range results {
				if result == "ok" {
					stored++
				} else if result != chatMessageNotStored {
					t.Errorf("%s: %q", id, result)
				}
			}
			if err != nil || len(results) != len(messages) || stored != test.stored || repo.batches != 1 || repo.rows != test.rows {
				t.Errorf("%d results, %d stored, %d batches, %d rows, %v", len(results), stored, repo.batches, repo.rows, err)
			}
		})
	}
}

// A bad message at the end of a batch does not stop the next batch.
func TestStoreMessagesGoesOnAfterRowError(t *testing.T) {
	var messages []CloudChatMessageUpsert
	for i := range chatMessageStoreBatch + 1 {
		messages = append(messages, CloudChatMessageUpsert{ID: fmt.Sprint(i), ChatID: "1@c.us"})
	}
	messages[chatMessageStoreBatch-1].ID = "long"
	repo := &failingStoreRepo{errs: []error{&mysql.MySQLError{Number: 1406, SQLState: [5]byte([]byte("22001"))}}}
	results, err := (&cloudChatMessageService{repo: repo}).PushByUser(t.Context(), &models.User{TenantID: 1}, messages)
	if err != nil || len(results) != len(messages) || repo.batches != 2 {
		t.Fatalf("%d results, %d batches, %v", len(results), repo.batches, err)
	}
	for id, result := range results {
		if want := map[bool]string{true: chatMessageTooLong, false: "ok"}[id == "long"]; result != want {
			t.Errorf("%s: %q, want %q", id, result, want)
		}
	}
}

func TestChatMessageBatchSize(t *testing.T) {
	records := func(count, bytes int) []*models.CloudChatMessage {
		list := make([]*models.CloudChatMessage, count)
		for i := range list {
			list[i] = &models.CloudChatMessage{Body: strings.Repeat("x", bytes)}
		}
		return list
	}
	for _, test := range []struct{ count, bytes, want int }{
		{5, 10, 5}, {200, 10, 200}, {201, 10, 200}, {200, 1 << 16, 16}, {3, 2 << 20, 1},
	} {
		if got := chatMessageBatchSize(records(test.count, test.bytes)); got != test.want {
			t.Errorf("%d messages of %d bytes: %d, want %d", test.count, test.bytes, got, test.want)
		}
	}
}
