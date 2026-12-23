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

	"github.com/go-redis/redis/v8"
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

type chatScanPage struct {
	cursor uint64
	keys   []string
	next   uint64
	err    error
}

type chatListRedis struct {
	redis.Cmdable
	t      *testing.T
	pages  []chatScanPage
	scores map[string]float64
}

func (r *chatListRedis) Scan(ctx context.Context, cursor uint64, pattern string, count int64) *redis.ScanCmd {
	r.t.Helper()
	if len(r.pages) == 0 || cursor != r.pages[0].cursor || pattern != "cl:42:*" || count != 100 {
		r.t.Fatalf("unexpected SCAN %d MATCH %s COUNT %d", cursor, pattern, count)
	}
	page := r.pages[0]
	r.pages = r.pages[1:]
	cmd := redis.NewScanCmd(ctx, nil)
	cmd.SetVal(page.keys, page.next)
	cmd.SetErr(page.err)
	return cmd
}

func (r *chatListRedis) ZRevRangeWithScores(_ context.Context, key string, start, stop int64) *redis.ZSliceCmd {
	score, ok := r.scores[key]
	if !ok || start != 0 || stop != 0 {
		r.t.Fatalf("unexpected sorted set lookup for %q [%d,%d]", key, start, stop)
	}
	return redis.NewZSliceCmdResult([]redis.Z{{Member: "msg", Score: score}}, nil)
}

func (r *chatListRedis) ZCard(context.Context, string) *redis.IntCmd {
	return redis.NewIntResult(1, nil)
}

type chatListRepo struct {
	repositories.CloudChatMessageRepository
	fallbackCalls int
}

func (r *chatListRepo) FindByUserIDAndChatID(_ context.Context, userID uint, chatID string, limit, offset int) ([]*models.CloudChatMessage, int64, error) {
	return []*models.CloudChatMessage{{UserID: userID, ChatID: chatID, MessageID: "msg"}}, 1, nil
}

func (r *chatListRepo) GetChatListByUserID(_ context.Context, userID uint, limit, offset int) ([]repositories.ChatListItem, int64, error) {
	r.fallbackCalls++
	if userID != 42 || limit != 5 || offset != 5 {
		return nil, 0, errors.New("incorrect database fallback pagination")
	}
	return nil, 0, nil
}

func TestChatListScanPaginatesAcrossCursors(t *testing.T) {
	cache := &chatListRedis{
		t: t,
		pages: []chatScanPage{
			{cursor: 0, keys: []string{"cl:42:older", "cl:42:oldest"}, next: 91},
			{cursor: 91, next: 7},
			{cursor: 7, keys: []string{"cl:42:older", "cl:42:newest"}, next: 0},
		},
		scores: map[string]float64{"cl:42:older": 20, "cl:42:oldest": 10, "cl:42:newest": 30},
	}
	repo := &chatListRepo{}
	service := &cloudChatMessageService{redis: cache, repo: repo}
	user := &models.User{BaseModel: models.BaseModel{ID: 42}}
	items, total, err := service.GetChatListByUser(t.Context(), user, 1, 2)
	if err != nil || len(cache.pages) != 0 || repo.fallbackCalls != 0 {
		t.Fatalf("incomplete scan: err=%v remaining=%d fallbacks=%d", err, len(cache.pages), repo.fallbackCalls)
	}
	if total != 3 || len(items) != 2 || items[0].ChatID != "newest" || items[1].ChatID != "older" {
		t.Fatalf("expected two latest chats from three unique keys, got total=%d items=%+v", total, items)
	}
}

func TestChatListScanDatabaseFallback(t *testing.T) {
	for name, pages := range map[string][]chatScanPage{
		"empty":                       {{cursor: 0}},
		"all batches empty":           {{cursor: 0, next: 3}, {cursor: 3}},
		"error after partial results": {{cursor: 0, keys: []string{"cl:42:partial"}, next: 5}, {cursor: 5, err: errors.New("scan failed")}},
		"Redis disabled":              nil,
	} {
		t.Run(name, func(t *testing.T) {
			repo := &chatListRepo{}
			cache := &chatListRedis{t: t, pages: pages}
			service := NewCloudChatMessageService(repo, nil)
			if pages != nil {
				service = &cloudChatMessageService{repo: repo, redis: cache}
			}
			user := &models.User{BaseModel: models.BaseModel{ID: 42}}
			items, total, err := service.GetChatListByUser(t.Context(), user, 2, 5)
			if err != nil || len(cache.pages) != 0 || repo.fallbackCalls != 1 || items == nil || len(items) != 0 || total != 0 {
				t.Fatalf("expected empty database page, got items=%#v total=%d err=%v remaining=%d fallbacks=%d", items, total, err, len(cache.pages), repo.fallbackCalls)
			}
		})
	}
}

func TestChatListScanCanceled(t *testing.T) {
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	repo := &chatListRepo{}
	service := &cloudChatMessageService{redis: &chatListRedis{t: t}, repo: repo}
	_, _, err := service.GetChatListByUser(ctx, &models.User{}, 1, 5)
	if !errors.Is(err, context.Canceled) || repo.fallbackCalls != 0 {
		t.Fatalf("expected cancellation without fallback, got err=%v fallbacks=%d", err, repo.fallbackCalls)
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

type chatStoreRedis struct {
	redis.Cmdable
	calls []string
}

func (r *chatStoreRedis) ZAdd(_ context.Context, key string, members ...*redis.Z) *redis.IntCmd {
	call := "add " + key
	for _, member := range members {
		call += fmt.Sprintf(" %v@%v", member.Member, member.Score)
	}
	r.calls = append(r.calls, call)
	return redis.NewIntResult(0, errors.New("cache is down"))
}

func (r *chatStoreRedis) ZRem(_ context.Context, key string, members ...interface{}) *redis.IntCmd {
	r.calls = append(r.calls, fmt.Sprint("remove ", key, members))
	return redis.NewIntResult(0, nil)
}

// One command per chat, not per message. A cache failure does not fail the messages.
func TestPushByUserUpdatesChatListsPerChat(t *testing.T) {
	cache := &chatStoreRedis{}
	service := &cloudChatMessageService{repo: chatStoreRepo{}, redis: cache}
	results, err := service.PushByUser(t.Context(), &models.User{BaseModel: models.BaseModel{ID: 42}, TenantID: 1}, []CloudChatMessageUpsert{
		{ID: "a", ChatID: "1@c.us", Timestamp: 10}, {ID: "b", ChatID: "1@c.us", Timestamp: 20},
		{ID: "c", ChatID: "2@g.us", Timestamp: 30}, {ID: "d", ChatID: "1@c.us", Deleted: true},
	})
	slices.Sort(cache.calls)
	want := []string{"add cl:42:1@c.us a@10 b@20", "add cl:42:2@g.us c@30", "remove cl:42:1@c.us[d]"}
	if err != nil || !slices.Equal(cache.calls, want) {
		t.Fatalf("commands %q, error %v", cache.calls, err)
	}
	if results["a"] != "ok" || results["c"] != "ok" || results["d"] != "deleted" {
		t.Fatalf("results %v", results)
	}
}

// Each member of a group has an own list, so that one member's deletion leaves the others alone.
func TestGroupChatListsBelongToOneUser(t *testing.T) {
	cache := &chatStoreRedis{}
	service := &cloudChatMessageService{repo: chatStoreRepo{}, redis: cache}
	for _, push := range []struct {
		user, tenant uint
		deleted      bool
	}{{user: 42, tenant: 1}, {user: 43, tenant: 1}, {user: 44, tenant: 2}, {user: 42, tenant: 1, deleted: true}} {
		user := &models.User{BaseModel: models.BaseModel{ID: push.user}, TenantID: push.tenant}
		if _, err := service.PushByUser(t.Context(), user, []CloudChatMessageUpsert{
			{ID: "a", ChatID: "2@g.us", Timestamp: 10, Deleted: push.deleted},
		}); err != nil {
			t.Fatal(err)
		}
	}
	want := []string{"add cl:42:2@g.us a@10", "add cl:43:2@g.us a@10", "add cl:44:2@g.us a@10", "remove cl:42:2@g.us[a]"}
	if !slices.Equal(cache.calls, want) {
		t.Fatalf("commands %q", cache.calls)
	}
}

type tenantChatRepo struct {
	repositories.CloudChatMessageRepository
}

func (tenantChatRepo) FindByChatIDAndTimestampRange(_ context.Context, tenantID uint, chatID string, start, end int64, limit, offset int) ([]*models.CloudChatMessage, int64, error) {
	if tenantID != 1 || chatID != "2@g.us" || start != 5 || end != 50 || limit != 10 || offset != 10 {
		return nil, 0, errors.New("unexpected query")
	}
	return []*models.CloudChatMessage{{MessageID: "a", ChatID: chatID}}, 11, nil
}

// The messages of a group for a whole tenant come from the database. The cache would panic here.
func TestGetByChatIDReadsGroupsFromDatabase(t *testing.T) {
	service := &cloudChatMessageService{repo: tenantChatRepo{}, redis: &chatStoreRedis{}}
	messages, total, err := service.GetByChatID(t.Context(), 1, "2@g.us", 2, 10, ChatTimestampRange{StartTimestamp: 5, EndTimestamp: 50})
	if err != nil || total != 11 || len(messages) != 1 || messages[0].ID != "a" {
		t.Fatalf("messages %+v, total %d, error %v", messages, total, err)
	}
}

type failingStoreRepo struct {
	chatStoreRepo
	errs          []error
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
