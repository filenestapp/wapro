package services

import (
	"context"
	"encoding/json"
	"errors"
	"testing"
	"time"

	"github.com/go-redis/redis/v8"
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
