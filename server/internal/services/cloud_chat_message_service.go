package services

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strconv"
	"strings"
	"time"

	"gorm.io/datatypes"

	"github.com/go-redis/redis/v8"
	"github.com/go-sql-driver/mysql"
	"github.com/wa-plus/wa-plus-extension/server/internal/logger"
	"github.com/wa-plus/wa-plus-extension/server/internal/models"
	"github.com/wa-plus/wa-plus-extension/server/internal/repositories"
)

type CloudChatMessageDTO struct {
	ID              string      `json:"id"` // This is the messageId
	UserID          uint        `json:"userId"`
	ChatID          string      `json:"chatId"`
	From            string      `json:"from"`
	To              string      `json:"to"`
	Body            string      `json:"body"`
	Type            string      `json:"type"`
	Timestamp       int64       `json:"timestamp"`
	IsFromMe        bool        `json:"isFromMe"`
	IsMedia         bool        `json:"isMedia"`
	Ack             int         `json:"ack"`
	HasReaction     bool        `json:"hasReaction"`
	IsForwarded     bool        `json:"isForwarded"`
	Extra           interface{} `json:"extra,omitempty"`
	UpdatedAt       time.Time   `json:"updatedAt"`
	Version         uint        `json:"version"`
	Deleted         bool        `json:"deleted"`
	Source          string      `json:"source"`
	QuotedMessageID string      `json:"quotedMessageId,omitempty"`
}

type CloudChatMessageUpsert = CloudChatMessageDTO

// Group message keyword search defaults and relation labels.
const (
	// DefaultGroupMessageSearchKeyword is intentionally empty for generic multi-tenant SaaS deployments.
	DefaultGroupMessageSearchKeyword = ""
	// GroupMessageReferencingLimit caps how many messages quoting one hit message are returned.
	GroupMessageReferencingLimit = 200
	// groupMessagePrecedingLimit is the fallback context size when a hit has no related message.
	groupMessagePrecedingLimit = 10

	// GroupMessageContextModeRelated means the item carries quoted/referencing messages.
	GroupMessageContextModeRelated = "related"
	// GroupMessageContextModePreceding means the item carries the preceding messages fallback.
	GroupMessageContextModePreceding = "preceding"
	// GroupMessageContextModeNone means neither related nor preceding messages exist.
	GroupMessageContextModeNone = "none"

	// GroupMessageRelationQuoted marks a message referenced by the hit message.
	GroupMessageRelationQuoted = "quoted"
	// GroupMessageRelationReferencing marks a message quoting the hit message.
	GroupMessageRelationReferencing = "referencing"
	// GroupMessageRelationPreceding marks a preceding context message of the fallback.
	GroupMessageRelationPreceding = "preceding"
)

// GroupMessageSearchRelatedDTO is a related message together with how it relates to the hit.
type GroupMessageSearchRelatedDTO struct {
	CloudChatMessageDTO
	Relation string `json:"relation"`
}

// GroupMessageSearchItemDTO is one keyword hit with its related messages or preceding context.
type GroupMessageSearchItemDTO struct {
	Message          CloudChatMessageDTO            `json:"message"`
	RelatedMessages  []GroupMessageSearchRelatedDTO `json:"relatedMessages"`
	ContextMode      string                         `json:"contextMode"`
	RelatedTruncated bool                           `json:"relatedTruncated"`
}

// groupMessageRelatedData holds pre-fetched relations keyed by hit message primary key.
type groupMessageRelatedData struct {
	QuotedByHit      map[uint]*models.CloudChatMessage
	ReferencingByHit map[uint][]*models.CloudChatMessage
	TruncatedByHit   map[uint]bool
	PrecedingByHit   map[uint][]*models.CloudChatMessage
}

type ChatListDTO struct {
	ChatID            string `json:"chatId"`
	LastMessageBody   string `json:"lastMessageBody"`
	LastMessageTime   int64  `json:"lastMessageTime"`
	UnreadCount       int64  `json:"unreadCount"`
	TotalMessageCount int64  `json:"totalMessageCount"`
}

type ChatPreviewHint struct {
	Timestamp int64
	MessageID string
}

type ChatTimestampRange struct {
	StartTimestamp int64
	EndTimestamp   int64
}

type PhoneChatMessagesResult struct {
	Phone    string                                       `json:"phone,omitempty"`
	UserID   uint                                         `json:"userId,omitempty"`
	Dates    map[string]map[string]PhoneChatMessagesEntry `json:"dates"`
	CallLogs map[string]map[string]PhoneChatCallLogsEntry `json:"callLogs"`
}

type PhoneChatMessagesEntry struct {
	Contact  *PhoneChatContactDTO  `json:"contact"`
	Messages []CloudChatMessageDTO `json:"messages"`
}

type PhoneChatCallLogsEntry struct {
	Contact *PhoneChatContactDTO `json:"contact"`
	Logs    []CallLogDTO         `json:"logs"`
}

type PhoneChatContactDTO struct {
	ID            uint           `json:"id"`
	TenantID      uint           `json:"tenantId"`
	UserID        uint           `json:"userId"`
	ExternalID    string         `json:"externalId"`
	DisplayName   string         `json:"displayName"`
	Phone         string         `json:"phone"`
	Server        string         `json:"server"`
	IsActive      bool           `json:"isActive"`
	ContactInfo   map[string]any `json:"contactInfo,omitempty"`
	CustomData    map[string]any `json:"customData,omitempty"`
	CreatedAt     time.Time      `json:"createdAt"`
	UpdatedAt     time.Time      `json:"updatedAt"`
	DataUpdatedAt time.Time      `json:"dataUpdatedAt"`
}

type CloudChatMessageService interface {
	Pull(ctx context.Context, tenant *models.Tenant, since time.Time) ([]CloudChatMessageDTO, error)
	Push(ctx context.Context, tenant *models.Tenant, user *models.User, inputs []CloudChatMessageUpsert) (map[string]string, error)
	List(ctx context.Context, tenant *models.Tenant, page, pageSize int) ([]CloudChatMessageDTO, int64, error)
	GetByChatID(ctx context.Context, tenantID uint, chatID string, page, pageSize int, ranges ...ChatTimestampRange) ([]CloudChatMessageDTO, int64, error)
	GetGroupMessagesByChatIDAndDateRange(ctx context.Context, tenantID uint, chatID string, startTimestamp, endTimestamp int64, page, pageSize int) ([]CloudChatMessageDTO, int64, error)
	SearchGroupMessagesByKeyword(ctx context.Context, tenantID uint, keyword string, startTimestamp, endTimestamp int64, page, pageSize int) ([]GroupMessageSearchItemDTO, int64, error)
	GetChatList(ctx context.Context, tenantID uint, page, pageSize int) ([]ChatListDTO, int64, error)
	BulkUpsert(ctx context.Context, tenant *models.Tenant, user *models.User, upserts []CloudChatMessageUpsert) (map[string]string, error)

	// User-based methods
	ListByUser(ctx context.Context, user *models.User, page, pageSize int) ([]CloudChatMessageDTO, int64, error)
	GetByChatIDByUser(ctx context.Context, user *models.User, chatID string, page, pageSize int, startTimestamp, endTimestamp int64, previewHints ...ChatPreviewHint) ([]CloudChatMessageDTO, int64, error)
	GetChatListByUser(ctx context.Context, user *models.User, page, pageSize int, chatID ...string) ([]ChatListDTO, int64, error)
	PullByUser(ctx context.Context, user *models.User, since time.Time) ([]CloudChatMessageDTO, error)
	PushByUser(ctx context.Context, user *models.User, inputs []CloudChatMessageUpsert) (map[string]string, error)

	// Event handling methods
	UpdateAckStatus(ctx context.Context, user *models.User, messageID string, ack int) error
	MarkAsRevoked(ctx context.Context, user *models.User, messageID, chatType string) error

	// Message lookup methods
	GetMessagesByContactsAndDateRange(ctx context.Context, contacts []models.CloudContact, startTimestamp, endTimestamp int64) (PhoneChatMessagesResult, error)

	// Redis chat list management
	RebuildChatList(ctx context.Context, user *models.User, chatID ...string) error
}

type cloudChatMessageService struct {
	repo  repositories.CloudChatMessageRepository
	redis redis.Cmdable
}

func NewCloudChatMessageService(repo repositories.CloudChatMessageRepository, redisClient *redis.Client) CloudChatMessageService {
	service := &cloudChatMessageService{repo: repo}
	// Keep the interface nil when Redis is disabled.
	if redisClient != nil {
		service.redis = redisClient
	}
	return service
}

// chatInfo represents information about a chat for sorting purposes
type chatInfo struct {
	chatID    string
	lastScore float64
}

func firstChatTimestampRange(ranges []ChatTimestampRange) ChatTimestampRange {
	if len(ranges) == 0 {
		return ChatTimestampRange{}
	}
	return ranges[0]
}

func (s *cloudChatMessageService) Pull(ctx context.Context, tenant *models.Tenant, since time.Time) ([]CloudChatMessageDTO, error) {
	records, err := s.repo.ListSince(ctx, tenant.ID, since)
	if err != nil {
		return nil, fmt.Errorf("failed to list messages since %v: %w", since, err)
	}

	dtos := make([]CloudChatMessageDTO, 0, len(records))
	for i := range records {
		dto := s.modelToDTO(&records[i])
		dtos = append(dtos, dto)
	}
	return dtos, nil
}

func (s *cloudChatMessageService) Push(ctx context.Context, tenant *models.Tenant, user *models.User, inputs []CloudChatMessageUpsert) (map[string]string, error) {
	return s.BulkUpsert(ctx, tenant, user, inputs)
}

func (s *cloudChatMessageService) List(ctx context.Context, tenant *models.Tenant, page, pageSize int) ([]CloudChatMessageDTO, int64, error) {
	offset := (page - 1) * pageSize
	tenantID := uint(0)
	if tenant != nil {
		tenantID = tenant.ID
	}
	messages, total, err := s.repo.FindByTenantAndUser(ctx, tenantID, 0, pageSize, offset)
	if err != nil {
		return nil, 0, fmt.Errorf("failed to list messages: %w", err)
	}

	dtos := make([]CloudChatMessageDTO, 0, len(messages))
	for _, message := range messages {
		dto := s.modelToDTO(message)
		dtos = append(dtos, dto)
	}
	return dtos, total, nil
}

func (s *cloudChatMessageService) GetByChatID(ctx context.Context, tenantID uint, chatID string, page, pageSize int, ranges ...ChatTimestampRange) ([]CloudChatMessageDTO, int64, error) {
	timeRange := firstChatTimestampRange(ranges)
	if s.redis != nil && isGroupChatID(chatID) {
		messages, total, err := s.getGroupChatMessagesFromRedis(ctx, tenantID, chatID, page, pageSize, timeRange.StartTimestamp, timeRange.EndTimestamp)
		if err == nil {
			return messages, total, nil
		}
		fmt.Printf("Warning: failed to get group chat messages from Redis for chat %s: %v\n", logger.Content(chatID), logger.SafeErrorText(err))
	}

	offset := (page - 1) * pageSize
	messages, total, err := s.repo.FindByChatIDAndTimestampRange(ctx, tenantID, chatID, timeRange.StartTimestamp, timeRange.EndTimestamp, pageSize, offset)
	if err != nil {
		return nil, 0, fmt.Errorf("failed to get messages by chat ID: %w", err)
	}

	dtos := make([]CloudChatMessageDTO, 0, len(messages))
	for _, message := range messages {
		dto := s.modelToDTO(message)
		dtos = append(dtos, dto)
	}
	return dtos, total, nil
}

func (s *cloudChatMessageService) GetGroupMessagesByChatIDAndDateRange(ctx context.Context, tenantID uint, chatID string, startTimestamp, endTimestamp int64, page, pageSize int) ([]CloudChatMessageDTO, int64, error) {
	offset := (page - 1) * pageSize
	messages, total, err := s.repo.FindGroupMessagesByChatIDAndTimestampRange(ctx, tenantID, chatID, startTimestamp, endTimestamp, pageSize, offset)
	if err != nil {
		return nil, 0, fmt.Errorf("failed to get group messages by chat ID: %w", err)
	}

	dtos := make([]CloudChatMessageDTO, 0, len(messages))
	for _, message := range messages {
		dto := s.modelToDTO(message)
		dtos = append(dtos, dto)
	}
	return dtos, total, nil
}

func (s *cloudChatMessageService) SearchGroupMessagesByKeyword(ctx context.Context, tenantID uint, keyword string, startTimestamp, endTimestamp int64, page, pageSize int) ([]GroupMessageSearchItemDTO, int64, error) {
	if page < 1 {
		page = 1
	}
	if pageSize < 1 || pageSize > 200 {
		pageSize = 100
	}
	keyword = strings.TrimSpace(keyword)
	if keyword == "" {
		keyword = DefaultGroupMessageSearchKeyword
	}

	offset := (page - 1) * pageSize
	hits, total, err := s.repo.SearchGroupMessagesByKeyword(ctx, tenantID, keyword, startTimestamp, endTimestamp, pageSize, offset)
	if err != nil {
		return nil, 0, fmt.Errorf("failed to search group messages: %w", err)
	}
	if len(hits) == 0 {
		return []GroupMessageSearchItemDTO{}, total, nil
	}

	related := groupMessageRelatedData{
		QuotedByHit:      make(map[uint]*models.CloudChatMessage, len(hits)),
		ReferencingByHit: make(map[uint][]*models.CloudChatMessage, len(hits)),
		TruncatedByHit:   make(map[uint]bool, len(hits)),
		PrecedingByHit:   make(map[uint][]*models.CloudChatMessage, len(hits)),
	}

	for _, hit := range hits {
		if hit == nil {
			continue
		}

		var quotedCount int
		if hit.QuotedMessageID != "" {
			quoted, err := s.repo.FindDedupByChatIDAndMessageIDs(ctx, tenantID, hit.ChatID, []string{hit.QuotedMessageID})
			if err != nil {
				return nil, 0, fmt.Errorf("failed to load quoted message %s: %w", hit.QuotedMessageID, err)
			}
			if len(quoted) > 0 && quoted[0].MessageID != hit.MessageID {
				related.QuotedByHit[hit.ID] = quoted[0]
				quotedCount = 1
			}
		}

		referencing, truncated, err := s.repo.FindReferencingMessages(ctx, tenantID, hit.ChatID, hit.MessageID, GroupMessageReferencingLimit)
		if err != nil {
			return nil, 0, fmt.Errorf("failed to load referencing messages for %s: %w", hit.MessageID, err)
		}
		related.ReferencingByHit[hit.ID] = referencing
		related.TruncatedByHit[hit.ID] = truncated

		if quotedCount+len(referencing) > 0 {
			continue
		}

		preceding, err := s.repo.FindPrecedingMessages(ctx, tenantID, hit.ChatID, hit.Timestamp, groupMessagePrecedingLimit)
		if err != nil {
			return nil, 0, fmt.Errorf("failed to load preceding messages for %s: %w", hit.MessageID, err)
		}
		related.PrecedingByHit[hit.ID] = preceding
	}

	return s.buildGroupMessageSearchItems(hits, related), total, nil
}

// buildGroupMessageSearchItems assembles hits with their related messages. A hit without any
// quoted/referencing message falls back to its preceding messages. Relations are deduplicated per
// hit by WhatsApp message id, and the hit itself is never repeated as a related message.
func (s *cloudChatMessageService) buildGroupMessageSearchItems(hits []*models.CloudChatMessage, related groupMessageRelatedData) []GroupMessageSearchItemDTO {
	items := make([]GroupMessageSearchItemDTO, 0, len(hits))
	for _, hit := range hits {
		if hit == nil {
			continue
		}

		item := GroupMessageSearchItemDTO{
			Message:         s.modelToDTO(hit),
			RelatedMessages: make([]GroupMessageSearchRelatedDTO, 0, 4),
			ContextMode:     GroupMessageContextModeNone,
		}
		seen := map[string]struct{}{hit.MessageID: {}}

		if quoted := related.QuotedByHit[hit.ID]; quoted != nil {
			if _, duplicated := seen[quoted.MessageID]; !duplicated {
				seen[quoted.MessageID] = struct{}{}
				item.RelatedMessages = append(item.RelatedMessages, GroupMessageSearchRelatedDTO{
					CloudChatMessageDTO: s.modelToDTO(quoted),
					Relation:            GroupMessageRelationQuoted,
				})
			}
		}

		for _, message := range related.ReferencingByHit[hit.ID] {
			if message == nil {
				continue
			}
			if _, duplicated := seen[message.MessageID]; duplicated {
				continue
			}
			seen[message.MessageID] = struct{}{}
			item.RelatedMessages = append(item.RelatedMessages, GroupMessageSearchRelatedDTO{
				CloudChatMessageDTO: s.modelToDTO(message),
				Relation:            GroupMessageRelationReferencing,
			})
		}

		if len(item.RelatedMessages) > 0 {
			item.ContextMode = GroupMessageContextModeRelated
			item.RelatedTruncated = related.TruncatedByHit[hit.ID]
			items = append(items, item)
			continue
		}

		for _, message := range related.PrecedingByHit[hit.ID] {
			if message == nil {
				continue
			}
			if _, duplicated := seen[message.MessageID]; duplicated {
				continue
			}
			seen[message.MessageID] = struct{}{}
			item.RelatedMessages = append(item.RelatedMessages, GroupMessageSearchRelatedDTO{
				CloudChatMessageDTO: s.modelToDTO(message),
				Relation:            GroupMessageRelationPreceding,
			})
		}
		if len(item.RelatedMessages) > 0 {
			item.ContextMode = GroupMessageContextModePreceding
		}
		items = append(items, item)
	}
	return items
}

func (s *cloudChatMessageService) GetChatList(ctx context.Context, tenantID uint, page, pageSize int) ([]ChatListDTO, int64, error) {
	offset := (page - 1) * pageSize
	items, total, err := s.repo.GetChatList(ctx, tenantID, pageSize, offset)
	if err != nil {
		return nil, 0, fmt.Errorf("failed to get chat list: %w", err)
	}

	dtos := make([]ChatListDTO, 0, len(items))
	for _, item := range items {
		dtos = append(dtos, ChatListDTO{
			ChatID:            item.ChatID,
			LastMessageBody:   item.LastMessageBody,
			LastMessageTime:   item.LastMessageTime,
			UnreadCount:       item.UnreadCount,
			TotalMessageCount: item.TotalMessageCount,
		})
	}
	return dtos, total, nil
}

func (s *cloudChatMessageService) BulkUpsert(ctx context.Context, tenant *models.Tenant, user *models.User, upserts []CloudChatMessageUpsert) (map[string]string, error) {
	return s.storeMessages(ctx, tenant.ID, user, upserts), nil
}

// Limits of one SQL statement. MySQL refuses a statement over max_allowed_packet, 4 MB on some servers.
const (
	chatMessageStoreBatch = 200
	chatMessageStoreBytes = 1 << 20
)

// Results never carry the text of a database error, which can quote the message.
const (
	chatMessageTooLong    = "invalid payload: a value is too long"
	chatMessageNotAllowed = "invalid payload: a value is not accepted"
	chatMessageNotStored  = "upsert failed: try again later"
)

// storeMessages stores the messages and reports a result for each message ID: "ok", "deleted",
// "invalid payload: ..." (sending it again cannot help) or "upsert failed: ..." (it may help).
func (s *cloudChatMessageService) storeMessages(ctx context.Context, tenantID uint, user *models.User, upserts []CloudChatMessageUpsert) map[string]string {
	results := make(map[string]string, len(upserts))
	records := make([]*models.CloudChatMessage, 0, len(upserts))
	position := make(map[string]int, len(upserts))
	for _, upsert := range upserts {
		record, err := s.dtoToModel(upsert, tenantID, user.ID)
		if err != nil {
			results[upsert.ID] = chatMessageNotAllowed
			continue
		}
		if record.Source == "" {
			record.Source = "client"
		}
		// The last copy of a message counts, as if they were stored one after another.
		if i, repeated := position[record.MessageID]; repeated {
			records[i] = record
			continue
		}
		position[record.MessageID] = len(records)
		records = append(records, record)
	}

	for len(records) > 0 {
		size := chatMessageBatchSize(records)
		stored, err := s.storeRecords(ctx, tenantID, user.ID, records[:size], results)
		records = records[size:]
		for _, record := range stored {
			if record.IsDeleted {
				results[record.MessageID] = "deleted"
			} else {
				results[record.MessageID] = "ok"
			}
		}
		s.updateChatListsInRedis(ctx, user, stored)
		if err != nil {
			for _, record := range records {
				results[record.MessageID] = storeFailure(err)
			}
			break
		}
	}
	return results
}

// chatMessageBatchSize returns how many of the first records go into one statement, at least one.
func chatMessageBatchSize(records []*models.CloudChatMessage) int {
	bytes := 0
	for i, record := range records {
		bytes += len(record.Body) + len(record.Extra)
		if i == chatMessageStoreBatch || i > 0 && bytes > chatMessageStoreBytes {
			return i
		}
	}
	return len(records)
}

// storeRecords stores the records and returns the stored ones. The others get their result here. An
// error means that the database, not a message, is the problem: storing more would fail too.
func (s *cloudChatMessageService) storeRecords(ctx context.Context, tenantID, userID uint, records []*models.CloudChatMessage, results map[string]string) ([]*models.CloudChatMessage, error) {
	err := s.storeBatch(ctx, tenantID, userID, records)
	if repositories.IsLockError(err) {
		err = s.storeBatch(ctx, tenantID, userID, records)
	}
	if err == nil {
		return records, nil
	}

	// One message can spoil the statement for all. Find it by storing them one by one. Any other
	// error would only come back for each of them.
	var stored []*models.CloudChatMessage
	oneByOne := repositories.IsRowError(err) || repositories.IsDeadlockError(err)
	for _, record := range records {
		if oneByOne {
			err = s.storeOne(ctx, record)
			if err == nil {
				stored = append(stored, record)
				continue
			}
			oneByOne = repositories.IsRowError(err) || repositories.IsDeadlockError(err)
		}
		results[record.MessageID] = storeFailure(err)
	}
	if oneByOne {
		return stored, nil
	}
	return stored, err
}

func storeFailure(err error) string {
	var mysqlErr *mysql.MySQLError
	switch {
	case errors.As(err, &mysqlErr) && mysqlErr.Number == 1406:
		return chatMessageTooLong
	case repositories.IsInvalidRowError(err):
		return chatMessageNotAllowed
	}
	return chatMessageNotStored
}

func (s *cloudChatMessageService) storeBatch(ctx context.Context, tenantID, userID uint, records []*models.CloudChatMessage) error {
	if err := s.repo.UpsertBatch(ctx, tenantID, userID, records); err != nil {
		return err
	}
	var states []*models.CloudChatMessageUserState
	for _, record := range records {
		if isGroupChatID(record.ChatID) {
			states = append(states, s.userStateFromRecord(record))
		}
	}
	return s.repo.UpsertUserStates(ctx, states)
}

func (s *cloudChatMessageService) storeOne(ctx context.Context, record *models.CloudChatMessage) error {
	// A failed batch insert leaves IDs of rows that do not exist.
	message := *record
	message.ID = 0
	if _, err := s.repo.Upsert(ctx, &message); err != nil {
		return err
	}
	if !isGroupChatID(record.ChatID) {
		return nil
	}
	return s.repo.UpsertUserStates(ctx, []*models.CloudChatMessageUserState{s.userStateFromRecord(record)})
}

func (s *cloudChatMessageService) modelToDTO(message *models.CloudChatMessage) CloudChatMessageDTO {
	var extra interface{}
	if len(message.Extra) > 0 {
		json.Unmarshal(message.Extra, &extra)
	}

	return CloudChatMessageDTO{
		ID:              message.MessageID,
		UserID:          message.UserID,
		ChatID:          message.ChatID,
		From:            message.From,
		To:              message.To,
		Body:            message.Body,
		Type:            message.Type,
		Timestamp:       message.Timestamp,
		IsFromMe:        message.IsFromMe,
		IsMedia:         message.IsMedia,
		Ack:             message.Ack,
		HasReaction:     message.HasReaction,
		IsForwarded:     message.IsForwarded,
		Extra:           extra,
		UpdatedAt:       message.DataUpdatedAt,
		Version:         message.Version,
		Deleted:         message.IsDeleted,
		Source:          message.Source,
		QuotedMessageID: message.QuotedMessageID,
	}
}

func (s *cloudChatMessageService) userStateFromRecord(record *models.CloudChatMessage) *models.CloudChatMessageUserState {
	return &models.CloudChatMessageUserState{
		TenantID:      record.TenantID,
		UserID:        record.UserID,
		MessageID:     record.MessageID,
		ChatID:        record.ChatID,
		Timestamp:     record.Timestamp,
		IsFromMe:      record.IsFromMe,
		Ack:           record.Ack,
		IsDeleted:     record.IsDeleted,
		DataUpdatedAt: record.DataUpdatedAt,
		Version:       record.Version,
		Source:        record.Source,
	}
}

func (s *cloudChatMessageService) dtoToModel(dto CloudChatMessageDTO, tenantID, userID uint) (*models.CloudChatMessage, error) {
	extraJSON, err := json.Marshal(dto.Extra)
	if err != nil {
		return nil, fmt.Errorf("failed to marshal extra: %w", err)
	}

	// Other spellings of the group suffix would be a private chat here and a group in SQL.
	chatID := dto.ChatID
	if at := strings.LastIndexByte(chatID, '@'); at >= 0 && strings.EqualFold(chatID[at:], "@g.us") {
		chatID = chatID[:at] + "@g.us"
	}

	updatedAt := dto.UpdatedAt
	if updatedAt.IsZero() {
		updatedAt = time.Now().UTC()
	}

	version := dto.Version
	if version == 0 {
		version = 1
	}

	record := &models.CloudChatMessage{
		TenantID:        tenantID,
		UserID:          userID,
		MessageID:       dto.ID,
		ChatID:          chatID,
		From:            dto.From,
		To:              dto.To,
		Body:            dto.Body,
		Type:            dto.Type,
		Timestamp:       dto.Timestamp,
		IsFromMe:        dto.IsFromMe,
		IsMedia:         dto.IsMedia,
		Ack:             dto.Ack,
		HasReaction:     dto.HasReaction,
		IsForwarded:     dto.IsForwarded,
		Extra:           datatypes.JSON(extraJSON),
		Version:         version,
		DataUpdatedAt:   updatedAt,
		Source:          dto.Source,
		IsDeleted:       dto.Deleted,
		QuotedMessageID: dto.QuotedMessageID,
	}
	return record, nil
}

func isGroupChatID(chatID string) bool {
	return strings.HasSuffix(chatID, "@g.us")
}

// User-based methods implementation

func (s *cloudChatMessageService) ListByUser(ctx context.Context, user *models.User, page, pageSize int) ([]CloudChatMessageDTO, int64, error) {
	offset := (page - 1) * pageSize
	messages, total, err := s.repo.FindByUserID(ctx, user.ID, pageSize, offset)
	if err != nil {
		return nil, 0, fmt.Errorf("failed to list messages by user: %w", err)
	}

	dtos := make([]CloudChatMessageDTO, 0, len(messages))
	for _, message := range messages {
		dto := s.modelToDTO(message)
		dtos = append(dtos, dto)
	}
	return dtos, total, nil
}

func (s *cloudChatMessageService) GetByChatIDByUser(ctx context.Context, user *models.User, chatID string, page, pageSize int, startTimestamp, endTimestamp int64, previewHints ...ChatPreviewHint) ([]CloudChatMessageDTO, int64, error) {
	if s.redis != nil {
		if err := s.ensureChatListCurrent(ctx, user, chatID); err != nil {
			fmt.Printf("Warning: failed to refresh chat list incrementally for chat %s: %v\n", logger.Content(chatID), logger.SafeErrorText(err))
		}
		// Try to get from Redis first
		return s.getChatMessagesFromRedis(ctx, user, chatID, page, pageSize, startTimestamp, endTimestamp)
	}

	// Fallback to database if Redis is not available
	return s.getChatMessagesFromDatabase(ctx, user, chatID, page, pageSize, startTimestamp, endTimestamp)
}

// getChatMessagesFromRedis gets paginated chat messages using Redis sorted sets (optimized)
func (s *cloudChatMessageService) getChatMessagesFromRedis(ctx context.Context, user *models.User, chatID string, page, pageSize int, startTimestamp, endTimestamp int64) ([]CloudChatMessageDTO, int64, error) {
	key := s.generateChatListKey(user.TenantID, user.ID, chatID)

	total, err := s.countRedisChatMessages(ctx, key, startTimestamp, endTimestamp)
	if err != nil {
		fmt.Printf("Warning: failed to get total count for chat %s: %v\n", logger.Content(chatID), logger.SafeErrorText(err))
		return s.getChatMessagesFromDatabase(ctx, user, chatID, page, pageSize, startTimestamp, endTimestamp)
	}

	if total == 0 {
		// No messages in Redis, check if chat exists in database
		return s.checkAndFallbackToDatabase(ctx, user, chatID, page, pageSize, startTimestamp, endTimestamp)
	}

	members, err := s.rangeRedisChatMessages(ctx, key, page, pageSize, startTimestamp, endTimestamp)
	if err != nil {
		fmt.Printf("Warning: failed to get message IDs from Redis for chat %s: %v\n", logger.Content(chatID), logger.SafeErrorText(err))
		return s.getChatMessagesFromDatabase(ctx, user, chatID, page, pageSize, startTimestamp, endTimestamp)
	}

	if len(members) == 0 {
		return []CloudChatMessageDTO{}, total, nil
	}

	// Extract message IDs in the order they should be displayed
	messageIDs := make([]string, 0, len(members))
	for _, member := range members {
		if messageID, ok := member.Member.(string); ok {
			messageIDs = append(messageIDs, messageID)
		}
	}

	// Get message details from database using the new optimized FindByMessageIDs method
	messages, err := s.repo.FindByMessageIDs(ctx, user.ID, messageIDs)
	if err != nil {
		fmt.Printf("Warning: failed to get message details from database: %v\n", logger.SafeErrorText(err))
		return s.getChatMessagesFromDatabase(ctx, user, chatID, page, pageSize, startTimestamp, endTimestamp)
	}

	// Create a map for quick lookup to maintain Redis order
	messageMap := make(map[string]*models.CloudChatMessage)
	for i := range messages {
		messageMap[messages[i].MessageID] = messages[i]
	}

	// Build DTOs in the correct order (from Redis order)
	dtos := make([]CloudChatMessageDTO, 0, len(members))
	for _, member := range members {
		if messageID, ok := member.Member.(string); ok {
			if message, exists := messageMap[messageID]; exists {
				dto := s.modelToDTO(message)
				dtos = append(dtos, dto)
			}
		}
	}

	return dtos, total, nil
}

func (s *cloudChatMessageService) getGroupChatMessagesFromRedis(ctx context.Context, tenantID uint, chatID string, page, pageSize int, startTimestamp, endTimestamp int64) ([]CloudChatMessageDTO, int64, error) {
	key := s.generateChatListKey(0, 0, chatID)
	total, err := s.countRedisChatMessages(ctx, key, startTimestamp, endTimestamp)
	if err != nil {
		return nil, 0, err
	}
	if total == 0 {
		return nil, 0, fmt.Errorf("group chat cache is empty")
	}

	members, err := s.rangeRedisChatMessages(ctx, key, page, pageSize, startTimestamp, endTimestamp)
	if err != nil {
		return nil, 0, err
	}
	messageIDs := make([]string, 0, len(members))
	for _, member := range members {
		if messageID, ok := member.Member.(string); ok {
			messageIDs = append(messageIDs, messageID)
		}
	}

	messages, err := s.repo.FindByChatIDAndMessageIDs(ctx, tenantID, chatID, messageIDs)
	if err != nil {
		return nil, 0, err
	}
	messageMap := make(map[string]*models.CloudChatMessage, len(messages))
	for _, message := range messages {
		if message != nil {
			messageMap[message.MessageID] = message
		}
	}

	dtos := make([]CloudChatMessageDTO, 0, len(members))
	for _, member := range members {
		if messageID, ok := member.Member.(string); ok {
			if message, exists := messageMap[messageID]; exists {
				dtos = append(dtos, s.modelToDTO(message))
			}
		}
	}
	return dtos, total, nil
}

func (s *cloudChatMessageService) countRedisChatMessages(ctx context.Context, key string, startTimestamp, endTimestamp int64) (int64, error) {
	if startTimestamp <= 0 && endTimestamp <= 0 {
		return s.redis.ZCard(ctx, key).Result()
	}
	min, max := redisTimestampBounds(startTimestamp, endTimestamp)
	return s.redis.ZCount(ctx, key, min, max).Result()
}

func (s *cloudChatMessageService) rangeRedisChatMessages(ctx context.Context, key string, page, pageSize int, startTimestamp, endTimestamp int64) ([]redis.Z, error) {
	offset := int64((page - 1) * pageSize)
	if startTimestamp <= 0 && endTimestamp <= 0 {
		endIndex := offset + int64(pageSize) - 1
		return s.redis.ZRevRangeWithScores(ctx, key, offset, endIndex).Result()
	}
	min, max := redisTimestampBounds(startTimestamp, endTimestamp)
	return s.redis.ZRevRangeByScoreWithScores(ctx, key, &redis.ZRangeBy{
		Min:    min,
		Max:    max,
		Offset: offset,
		Count:  int64(pageSize),
	}).Result()
}

func redisTimestampBounds(startTimestamp, endTimestamp int64) (string, string) {
	min := "-inf"
	max := "+inf"
	if startTimestamp > 0 {
		min = strconv.FormatInt(startTimestamp, 10)
	}
	if endTimestamp > 0 {
		max = strconv.FormatInt(endTimestamp, 10)
	}
	return min, max
}

// checkAndFallbackToDatabase checks if chat exists in database and falls back if needed
func (s *cloudChatMessageService) checkAndFallbackToDatabase(ctx context.Context, user *models.User, chatID string, page, pageSize int, startTimestamp, endTimestamp int64) ([]CloudChatMessageDTO, int64, error) {
	// Check if chat has any messages in database
	// We'll use FindByUserIDAndChatID with limit 1 to check if messages exist
	messages, _, err := s.repo.FindByUserIDAndChatID(ctx, user.ID, chatID, 1, 0)
	if err != nil {
		return s.getChatMessagesFromDatabase(ctx, user, chatID, page, pageSize, startTimestamp, endTimestamp)
	}

	if len(messages) == 0 {
		// No messages in either Redis or database
		return []CloudChatMessageDTO{}, 0, nil
	}

	// Messages exist in database but not in Redis, fallback to database
	return s.getChatMessagesFromDatabase(ctx, user, chatID, page, pageSize, startTimestamp, endTimestamp)
}

// getChatMessagesFromDatabase gets paginated chat messages from database (fallback method)
func (s *cloudChatMessageService) getChatMessagesFromDatabase(ctx context.Context, user *models.User, chatID string, page, pageSize int, startTimestamp, endTimestamp int64) ([]CloudChatMessageDTO, int64, error) {
	offset := (page - 1) * pageSize
	messages, total, err := s.repo.FindByUserIDAndChatIDAndTimestampRange(ctx, user.ID, chatID, startTimestamp, endTimestamp, pageSize, offset)
	if err != nil {
		return nil, 0, fmt.Errorf("failed to get messages by chat ID for user: %w", err)
	}

	dtos := make([]CloudChatMessageDTO, 0, len(messages))
	for _, message := range messages {
		dto := s.modelToDTO(message)
		dtos = append(dtos, dto)
	}

	// If Redis is available and we got data, trigger background rebuild
	if s.redis != nil && len(messages) > 0 {
		go func() {
			defer func() {
				if r := recover(); r != nil {
					fmt.Printf("Panic recovered in background rebuild for chat %s: %v\n", logger.Content(chatID), logger.PanicSummary(r))
				}
			}()

			ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
			defer cancel()

			err := s.rebuildSingleChat(ctx, user, chatID)
			if err != nil {
				fmt.Printf("Warning: background rebuild failed for chat %s: %v\n", logger.Content(chatID), logger.SafeErrorText(err))
			}
		}()
	}

	return dtos, total, nil
}

func (s *cloudChatMessageService) GetChatListByUser(ctx context.Context, user *models.User, page, pageSize int, chatID ...string) ([]ChatListDTO, int64, error) {
	// If chatID is provided, return only that specific chat
	if len(chatID) > 0 && chatID[0] != "" {
		if s.redis != nil {
			return s.getSingleChatFromRedis(ctx, user, chatID[0])
		}
		return s.getSingleChatFromDatabase(ctx, user, chatID[0])
	}

	// Otherwise return all chats
	if s.redis != nil {
		// Try to get from Redis first
		return s.getChatListByUserFromRedis(ctx, user, page, pageSize)
	}

	// Fallback to database if Redis is not available
	return s.getChatListByUserFromDatabase(ctx, user, page, pageSize)
}

const chatListScanCount = 100

// scanChatListKeys counts each key once even if Redis returns it in multiple
// batches. An empty batch can still have a nonzero continuation cursor.
func (s *cloudChatMessageService) scanChatListKeys(ctx context.Context, userID uint) ([]string, error) {
	pattern := fmt.Sprintf("cl:%d:*", userID)
	seen := make(map[string]struct{})
	var keys []string
	var cursor uint64
	for {
		if err := ctx.Err(); err != nil {
			return nil, err
		}
		batch, next, err := s.redis.Scan(ctx, cursor, pattern, chatListScanCount).Result()
		if err != nil {
			return nil, err
		}
		for _, key := range batch {
			if _, exists := seen[key]; !exists {
				seen[key] = struct{}{}
				keys = append(keys, key)
			}
		}
		if next == 0 {
			return keys, nil
		}
		cursor = next
	}
}

// getChatListByUserFromRedis gets chat list using Redis sorted sets
func (s *cloudChatMessageService) getChatListByUserFromRedis(ctx context.Context, user *models.User, page, pageSize int) ([]ChatListDTO, int64, error) {
	keys, err := s.scanChatListKeys(ctx, user.ID)
	if err != nil {
		if ctx.Err() != nil {
			return nil, 0, ctx.Err()
		}
		fmt.Printf("Warning: failed to scan Redis keys for user %d: %v\n", user.ID, logger.SafeErrorText(err))
		return s.getChatListByUserFromDatabase(ctx, user, page, pageSize)
	}

	if len(keys) == 0 {
		// No Redis data, fallback to database
		return s.getChatListByUserFromDatabase(ctx, user, page, pageSize)
	}

	var chatListItems []ChatListDTO
	total := int64(len(keys))

	// Sort keys by last message time (we'll need to get the latest message from each chat)
	var chats []chatInfo

	// Get the latest message timestamp from each chat's sorted set
	for _, key := range keys {
		parts := strings.SplitN(key, ":", 3)
		if len(parts) < 3 {
			continue
		}
		chatID := parts[2]

		if err := s.ensureChatListCurrent(ctx, user, chatID); err != nil {
			fmt.Printf("Warning: failed to refresh chat list incrementally for chat %s: %v\n", logger.Content(chatID), logger.SafeErrorText(err))
		}

		// Get the member with highest score (latest message)
		members, err := s.redis.ZRevRangeWithScores(ctx, key, 0, 0).Result()
		if err != nil {
			fmt.Printf("Warning: failed to get latest message for key %s: %v\n", logger.Content(key), logger.SafeErrorText(err))
			continue
		}

		if len(members) > 0 {
			chats = append(chats, chatInfo{
				chatID:    chatID,
				lastScore: members[0].Score,
			})
		}
	}

	// Sort chats by latest message time
	sortChatsByTime(chats)

	// Apply pagination
	start := (page - 1) * pageSize
	end := start + pageSize
	if start > len(chats) {
		start = len(chats)
	}
	if end > len(chats) {
		end = len(chats)
	}

	if start >= end {
		return []ChatListDTO{}, total, nil
	}

	paginatedChats := chats[start:end]

	// Get detailed chat information for each chat
	for _, chat := range paginatedChats {
		key := s.generateChatListKey(user.TenantID, user.ID, chat.chatID)

		// Get the latest message
		latestMembers, err := s.redis.ZRevRangeWithScores(ctx, key, 0, 0).Result()
		if err != nil {
			fmt.Printf("Warning: failed to get latest message for chat %s: %v\n", logger.Content(chat.chatID), logger.SafeErrorText(err))
			continue
		}

		if len(latestMembers) == 0 {
			continue
		}

		// Get message details from database (we need more than just the ID)
		_, ok := latestMembers[0].Member.(string)
		if !ok {
			continue
		}

		messages, _, err := s.repo.FindByUserIDAndChatID(ctx, user.ID, chat.chatID, 1, 0)
		if err != nil || len(messages) == 0 {
			continue
		}

		message := s.modelToDTO(messages[0])
		totalCount, err := s.redis.ZCard(ctx, key).Result()
		if err != nil {
			totalCount = 0
		}

		chatListItems = append(chatListItems, ChatListDTO{
			ChatID:            chat.chatID,
			LastMessageBody:   s.truncateMessage(message.Body),
			LastMessageTime:   int64(latestMembers[0].Score),
			UnreadCount:       0, // TODO: Implement unread count logic
			TotalMessageCount: totalCount,
		})
	}

	return chatListItems, total, nil
}

// getSingleChatFromRedis gets a single chat information from Redis
func (s *cloudChatMessageService) getSingleChatFromRedis(ctx context.Context, user *models.User, chatID string) ([]ChatListDTO, int64, error) {
	key := s.generateChatListKey(user.TenantID, user.ID, chatID)

	// Check if the chat exists in Redis
	exists, err := s.redis.Exists(ctx, key).Result()
	if err != nil {
		fmt.Printf("Warning: failed to check key existence for chat %s: %v\n", logger.Content(chatID), logger.SafeErrorText(err))
		return s.getSingleChatFromDatabase(ctx, user, chatID)
	}

	if exists == 0 {
		// Chat not found in Redis, fallback to database
		return s.getSingleChatFromDatabase(ctx, user, chatID)
	}

	// Get the latest message from the sorted set
	latestMembers, err := s.redis.ZRevRangeWithScores(ctx, key, 0, 0).Result()
	if err != nil {
		fmt.Printf("Warning: failed to get latest message for chat %s: %v\n", logger.Content(chatID), logger.SafeErrorText(err))
		return s.getSingleChatFromDatabase(ctx, user, chatID)
	}

	if len(latestMembers) == 0 {
		return []ChatListDTO{}, 1, nil
	}

	// Get message details from database
	messages, _, err := s.repo.FindByUserIDAndChatID(ctx, user.ID, chatID, 1, 0)
	if err != nil || len(messages) == 0 {
		fmt.Printf("Warning: failed to get message details for chat %s: %v\n", logger.Content(chatID), logger.SafeErrorText(err))
		return []ChatListDTO{}, 1, nil
	}

	message := s.modelToDTO(messages[0])
	totalCount, err := s.redis.ZCard(ctx, key).Result()
	if err != nil {
		totalCount = int64(len(messages))
	}
	chatListItems := []ChatListDTO{
		{
			ChatID:            chatID,
			LastMessageBody:   s.truncateMessage(message.Body),
			LastMessageTime:   int64(latestMembers[0].Score),
			UnreadCount:       0, // TODO: Implement unread count logic
			TotalMessageCount: totalCount,
		},
	}

	return chatListItems, 1, nil
}

// getSingleChatFromDatabase gets a single chat information from database
func (s *cloudChatMessageService) getSingleChatFromDatabase(ctx context.Context, user *models.User, chatID string) ([]ChatListDTO, int64, error) {
	messages, _, err := s.repo.FindByUserIDAndChatID(ctx, user.ID, chatID, 1, 0)
	if err != nil {
		return nil, 0, fmt.Errorf("failed to get chat from database: %w", err)
	}

	if len(messages) == 0 {
		return []ChatListDTO{}, 0, nil
	}

	message := s.modelToDTO(messages[0])

	// Get total count for this chat
	chatListItems := []ChatListDTO{
		{
			ChatID:            chatID,
			LastMessageBody:   s.truncateMessage(message.Body),
			LastMessageTime:   message.Timestamp,
			UnreadCount:       0, // TODO: Implement unread count logic
			TotalMessageCount: int64(len(messages)),
		},
	}

	return chatListItems, 1, nil
}

// getChatListByUserFromDatabase gets chat list from database (fallback method)
func (s *cloudChatMessageService) getChatListByUserFromDatabase(ctx context.Context, user *models.User, page, pageSize int) ([]ChatListDTO, int64, error) {
	offset := (page - 1) * pageSize
	items, total, err := s.repo.GetChatListByUserID(ctx, user.ID, pageSize, offset)
	if err != nil {
		return nil, 0, fmt.Errorf("failed to get chat list for user: %w", err)
	}

	dtos := make([]ChatListDTO, 0, len(items))
	for _, item := range items {
		dtos = append(dtos, ChatListDTO{
			ChatID:            item.ChatID,
			LastMessageBody:   item.LastMessageBody,
			LastMessageTime:   item.LastMessageTime,
			UnreadCount:       item.UnreadCount,
			TotalMessageCount: item.TotalMessageCount,
		})
	}
	return dtos, total, nil
}

// Helper functions
func sortChatsByTime(chats []chatInfo) {
	for i := 0; i < len(chats)-1; i++ {
		for j := i + 1; j < len(chats); j++ {
			if chats[i].lastScore < chats[j].lastScore {
				chats[i], chats[j] = chats[j], chats[i]
			}
		}
	}
}

func (s *cloudChatMessageService) truncateMessage(body string) string {
	if len(body) > 50 {
		return body[:47] + "..."
	}
	return body
}

func (s *cloudChatMessageService) PullByUser(ctx context.Context, user *models.User, since time.Time) ([]CloudChatMessageDTO, error) {
	records, err := s.repo.ListSinceByUserID(ctx, user.ID, since)
	if err != nil {
		return nil, fmt.Errorf("failed to pull messages by user since %v: %w", since, err)
	}

	dtos := make([]CloudChatMessageDTO, 0, len(records))
	for i := range records {
		dto := s.modelToDTO(&records[i])
		dtos = append(dtos, dto)
	}
	return dtos, nil
}

func (s *cloudChatMessageService) PushByUser(ctx context.Context, user *models.User, inputs []CloudChatMessageUpsert) (map[string]string, error) {
	return s.storeMessages(ctx, user.TenantID, user, inputs), nil
}

// Event handling implementations

// UpdateAckStatus updates the acknowledgment status of a message
func (s *cloudChatMessageService) UpdateAckStatus(ctx context.Context, user *models.User, messageID string, ack int) error {
	return s.repo.UpdateAckStatus(ctx, user.ID, messageID, ack)
}

// MarkAsRevoked marks a message as revoked (changes type to "revoked")
func (s *cloudChatMessageService) MarkAsRevoked(ctx context.Context, user *models.User, messageID, chatType string) error {
	return s.repo.MarkAsRevoked(ctx, user.ID, messageID, chatType)
}

func (s *cloudChatMessageService) GetMessagesByContactsAndDateRange(ctx context.Context, contacts []models.CloudContact, startTimestamp, endTimestamp int64) (PhoneChatMessagesResult, error) {
	result := PhoneChatMessagesResult{
		Dates:    map[string]map[string]PhoneChatMessagesEntry{},
		CallLogs: map[string]map[string]PhoneChatCallLogsEntry{},
	}
	if len(contacts) == 0 {
		return result, nil
	}
	result.UserID = contacts[0].UserID

	contactIndex := buildPhoneChatContactIndex(contacts)
	userIDSet := make(map[uint]struct{})
	chatIDSet := make(map[string]struct{})
	for _, contact := range contacts {
		if contact.UserID > 0 {
			userIDSet[contact.UserID] = struct{}{}
		}
		if strings.TrimSpace(contact.ContactExternalID) != "" {
			chatIDSet[contact.ContactExternalID] = struct{}{}
		}
	}

	userIDs := make([]uint, 0, len(userIDSet))
	for userID := range userIDSet {
		userIDs = append(userIDs, userID)
	}
	chatIDs := make([]string, 0, len(chatIDSet))
	for chatID := range chatIDSet {
		chatIDs = append(chatIDs, chatID)
	}

	messages, err := s.repo.FindByUserIDsChatIDsAndTimestampRange(ctx, userIDs, chatIDs, startTimestamp, endTimestamp)
	if err != nil {
		return PhoneChatMessagesResult{}, fmt.Errorf("failed to find chat messages by phone contacts: %w", err)
	}

	for _, message := range messages {
		if message == nil {
			continue
		}
		appendPhoneChatMessageResult(&result, contactIndex, message, s.modelToDTO(message))
	}

	return result, nil
}

func AddCallLogsToPhoneChatMessagesResult(result *PhoneChatMessagesResult, contacts []models.CloudContact, logs []CallLogDTO, userID uint) {
	if result == nil {
		return
	}
	contactIndex := buildPhoneChatContactIndex(contacts)
	for _, log := range logs {
		appendPhoneChatCallLogResult(result, contactIndex, log, userID)
	}
}

func buildPhoneChatContactIndex(contacts []models.CloudContact) map[string]PhoneChatContactDTO {
	index := make(map[string]PhoneChatContactDTO, len(contacts))
	for _, contact := range contacts {
		if contact.UserID == 0 || strings.TrimSpace(contact.ContactExternalID) == "" {
			continue
		}
		index[phoneChatContactKey(contact.ContactExternalID, contact.UserID)] = buildPhoneChatContactDTO(contact)
	}
	return index
}

func appendPhoneChatMessageResult(result *PhoneChatMessagesResult, contactIndex map[string]PhoneChatContactDTO, message *models.CloudChatMessage, dto CloudChatMessageDTO) {
	if message == nil {
		return
	}
	if result.Dates == nil {
		result.Dates = map[string]map[string]PhoneChatMessagesEntry{}
	}
	if result.UserID == 0 {
		result.UserID = message.UserID
	}
	chatID := message.ChatID
	dateKey := time.Unix(normalizePreviewTimestampSeconds(message.Timestamp), 0).In(time.Local).Format("2006-01-02")
	if _, ok := result.Dates[dateKey]; !ok {
		result.Dates[dateKey] = map[string]PhoneChatMessagesEntry{}
	}
	entry := result.Dates[dateKey][chatID]
	if entry.Contact == nil {
		if contact, ok := contactIndex[phoneChatContactKey(chatID, message.UserID)]; ok {
			contactCopy := contact
			entry.Contact = &contactCopy
		}
	}
	entry.Messages = append(entry.Messages, dto)
	result.Dates[dateKey][chatID] = entry
}

func appendPhoneChatCallLogResult(result *PhoneChatMessagesResult, contactIndex map[string]PhoneChatContactDTO, log CallLogDTO, userID uint) {
	if result == nil || log.Timestamp.IsZero() {
		return
	}
	if result.CallLogs == nil {
		result.CallLogs = map[string]map[string]PhoneChatCallLogsEntry{}
	}
	if result.UserID == 0 {
		result.UserID = userID
	}

	chatID := normalizePhoneChatCallLogRemote(log.Remote)
	dateKey := log.Timestamp.In(time.Local).Format("2006-01-02")
	if _, ok := result.CallLogs[dateKey]; !ok {
		result.CallLogs[dateKey] = map[string]PhoneChatCallLogsEntry{}
	}

	entry := result.CallLogs[dateKey][chatID]
	if entry.Contact == nil {
		if contact, ok := contactIndex[phoneChatContactKey(chatID, userID)]; ok {
			contactCopy := contact
			entry.Contact = &contactCopy
		}
	}
	entry.Logs = append(entry.Logs, log)
	result.CallLogs[dateKey][chatID] = entry
}

func normalizePhoneChatCallLogRemote(remote string) string {
	return strings.TrimSpace(remote)
}

func phoneChatContactKey(chatID string, userID uint) string {
	return fmt.Sprintf("%s:%d", strings.TrimSpace(chatID), userID)
}

func buildPhoneChatContactDTO(contact models.CloudContact) PhoneChatContactDTO {
	return PhoneChatContactDTO{
		ID:            contact.ID,
		TenantID:      contact.TenantID,
		UserID:        contact.UserID,
		ExternalID:    contact.ContactExternalID,
		DisplayName:   contact.DisplayName,
		Phone:         contact.Phone,
		Server:        contact.Server,
		IsActive:      contact.IsActive,
		ContactInfo:   parseJSONMap(contact.ContactInfo),
		CustomData:    parseJSONMap(contact.CustomData),
		CreatedAt:     contact.CreatedAt,
		UpdatedAt:     contact.UpdatedAt,
		DataUpdatedAt: contact.DataUpdatedAt,
	}
}

func parseJSONMap(raw []byte) map[string]any {
	if len(raw) == 0 {
		return nil
	}
	var data map[string]any
	if err := json.Unmarshal(raw, &data); err != nil || len(data) == 0 {
		return nil
	}
	return data
}

// Redis chat list management methods

// generateChatListKey generates the Redis key for chat list storage
func (s *cloudChatMessageService) generateChatListKey(tenantID, userID uint, chatID string) string {
	if isGroupChatID(chatID) {
		return fmt.Sprintf("cl:g:%s", chatID)
	}
	return fmt.Sprintf("cl:%d:%s", userID, chatID)
}

// updateChatListsInRedis adds stored messages to the sorted sets of their chats and takes deleted
// ones out. The sets are only a cache: a failure is logged and does not fail the messages.
func (s *cloudChatMessageService) updateChatListsInRedis(ctx context.Context, user *models.User, records []*models.CloudChatMessage) {
	if s.redis == nil {
		return
	}
	added := make(map[string][]*redis.Z)
	deleted := make(map[string][]interface{})
	for _, record := range records {
		key := s.generateChatListKey(user.TenantID, user.ID, record.ChatID)
		if record.IsDeleted {
			deleted[key] = append(deleted[key], record.MessageID)
		} else {
			// The timestamp sorts the set. The member is the message ID, as in rebuildSingleChat.
			added[key] = append(added[key], &redis.Z{Score: float64(record.Timestamp), Member: record.MessageID})
		}
	}
	// No expiration - data persists until explicitly deleted
	for key, members := range added {
		if err := s.redis.ZAdd(ctx, key, members...).Err(); err != nil {
			fmt.Printf("Warning: failed to add %d messages to chat list %s: %v\n", len(members), logger.Content(key), logger.SafeErrorText(err))
		}
	}
	for key, members := range deleted {
		if err := s.redis.ZRem(ctx, key, members...).Err(); err != nil {
			fmt.Printf("Warning: failed to remove %d messages from chat list %s: %v\n", len(members), logger.Content(key), logger.SafeErrorText(err))
		}
	}
}

func (s *cloudChatMessageService) addMessagesToChatListInRedis(ctx context.Context, user *models.User, messages []*models.CloudChatMessage) error {
	if s.redis == nil || len(messages) == 0 {
		return nil
	}

	for _, message := range messages {
		if message == nil || message.IsDeleted || message.MessageID == "" {
			continue
		}
		key := s.generateChatListKey(user.TenantID, user.ID, message.ChatID)
		if _, err := s.redis.ZAdd(ctx, key, &redis.Z{
			Score:  float64(message.Timestamp),
			Member: message.MessageID,
		}).Result(); err != nil {
			return fmt.Errorf("failed to add message %s to chat list in Redis: %w", message.MessageID, err)
		}
	}

	return nil
}

// RebuildChatList rebuilds the Redis chat list for a user from database
func (s *cloudChatMessageService) RebuildChatList(ctx context.Context, user *models.User, chatID ...string) error {
	if s.redis == nil {
		return fmt.Errorf("Redis client not available")
	}

	// If chatID is provided, rebuild only that specific chat
	if len(chatID) > 0 && chatID[0] != "" {
		return s.rebuildSingleChat(ctx, user, chatID[0])
	}

	// Otherwise rebuild all chats for the user
	return s.rebuildAllChats(ctx, user)
}

func (s *cloudChatMessageService) ensureChatListCurrent(ctx context.Context, user *models.User, chatID string) error {
	if s.redis == nil {
		return nil
	}

	dbLatestMessages, _, err := s.repo.FindByUserIDAndChatID(ctx, user.ID, chatID, 1, 0)
	if err != nil {
		return fmt.Errorf("failed to read latest database message: %w", err)
	}
	if len(dbLatestMessages) == 0 {
		return nil
	}

	dbLatest := dbLatestMessages[0]
	key := s.generateChatListKey(user.TenantID, user.ID, chatID)
	redisLatest, err := s.redis.ZRevRangeWithScores(ctx, key, 0, 0).Result()
	if err != nil {
		return fmt.Errorf("failed to read latest redis message: %w", err)
	}
	if len(redisLatest) == 0 {
		return s.rebuildSingleChat(ctx, user, chatID)
	}

	redisLatestTimestamp := int64(redisLatest[0].Score)
	if redisLatestTimestamp < dbLatest.Timestamp {
		messages, err := s.repo.FindByUserIDAndChatIDFromTimestamp(ctx, user.ID, chatID, redisLatestTimestamp+1)
		if err != nil {
			return fmt.Errorf("failed to read incremental database messages: %w", err)
		}
		return s.addMessagesToChatListInRedis(ctx, user, messages)
	}

	redisLatestID, _ := redisLatest[0].Member.(string)
	if redisLatestTimestamp == dbLatest.Timestamp && normalizePreviewMessageID(redisLatestID) != normalizePreviewMessageID(dbLatest.MessageID) {
		// Same-second messages can share a Redis score. Add every message from that
		// second so Redis catches up without forcing a full rebuild.
		messages, err := s.repo.FindByUserIDAndChatIDFromTimestamp(ctx, user.ID, chatID, redisLatestTimestamp)
		if err != nil {
			return fmt.Errorf("failed to read same-timestamp database messages: %w", err)
		}
		return s.addMessagesToChatListInRedis(ctx, user, messages)
	}

	return nil
}

func (s *cloudChatMessageService) refreshChatListByContactPreview(ctx context.Context, user *models.User, chatID string, preview ChatPreviewHint) error {
	if s.redis == nil || (preview.Timestamp <= 0 && strings.TrimSpace(preview.MessageID) == "") {
		return nil
	}

	previewTimestamp := normalizePreviewTimestampSeconds(preview.Timestamp)
	previewMessageID := normalizePreviewMessageID(preview.MessageID)
	key := s.generateChatListKey(user.TenantID, user.ID, chatID)
	latest, err := s.redis.ZRevRangeWithScores(ctx, key, 0, 0).Result()
	if err != nil {
		return fmt.Errorf("failed to read latest redis message score: %w", err)
	}

	if len(latest) == 0 || (previewTimestamp > 0 && int64(latest[0].Score) < previewTimestamp) {
		return s.rebuildSingleChat(ctx, user, chatID)
	}

	if previewMessageID != "" {
		latestMessageID, _ := latest[0].Member.(string)
		if normalizePreviewMessageID(latestMessageID) != previewMessageID {
			if previewTimestamp == 0 || int64(latest[0].Score) <= previewTimestamp {
				return s.rebuildSingleChat(ctx, user, chatID)
			}
		}
	}

	return nil
}

func normalizePreviewMessageID(messageID string) string {
	messageID = strings.TrimSpace(strings.TrimRight(messageID, "_"))
	if messageID == "" {
		return ""
	}
	parts := strings.Split(messageID, "_")
	if len(parts) >= 3 && (parts[0] == "true" || parts[0] == "false") {
		return parts[2]
	}
	return messageID
}

func normalizePreviewTimestampSeconds(timestamp int64) int64 {
	if timestamp <= 0 {
		return 0
	}
	if timestamp > 1_000_000_000_000 {
		return timestamp / 1000
	}
	return timestamp
}

// rebuildSingleChat rebuilds a single chat's Redis sorted set
func (s *cloudChatMessageService) rebuildSingleChat(ctx context.Context, user *models.User, chatID string) error {
	key := s.generateChatListKey(user.TenantID, user.ID, chatID)

	// Delete existing key
	_, err := s.redis.Del(ctx, key).Result()
	if err != nil {
		return fmt.Errorf("failed to delete existing key for chat %s: %w", chatID, err)
	}

	// Get all messages for this chat from database
	messages, _, err := s.repo.FindByUserIDAndChatID(ctx, user.ID, chatID, 10000, 0) // Get up to 10k messages
	if err != nil {
		return fmt.Errorf("failed to fetch messages for chat %s: %w", chatID, err)
	}

	if len(messages) == 0 {
		fmt.Printf("Info: No messages found for chat %s, key cleared\n", logger.Content(chatID))
		return nil
	}

	// Add all messages to sorted set
	for _, message := range messages {
		score := float64(message.Timestamp)
		member := message.MessageID

		_, err := s.redis.ZAdd(ctx, key, &redis.Z{
			Score:  score,
			Member: member,
		}).Result()

		if err != nil {
			fmt.Printf("Warning: failed to add message %d to chat list %s: %v\n", message.ID, logger.Content(key), logger.SafeErrorText(err))
		}
	}

	// No expiration - data persists until explicitly deleted

	fmt.Printf("Info: Successfully rebuilt chat list for chat %s with %d messages\n", logger.Content(chatID), len(messages))
	return nil
}

// rebuildAllChats rebuilds all chats for a user
func (s *cloudChatMessageService) rebuildAllChats(ctx context.Context, user *models.User) error {
	// Get all messages for the user from database
	messages, _, err := s.repo.FindByUserID(ctx, user.ID, 10000, 0) // Get up to 10k messages
	if err != nil {
		return fmt.Errorf("failed to fetch messages from database: %w", err)
	}

	// Group messages by chat ID
	chatGroups := make(map[string][]*models.CloudChatMessage)
	for i := range messages {
		chatID := messages[i].ChatID
		chatGroups[chatID] = append(chatGroups[chatID], messages[i])
	}

	// Rebuild each chat's sorted set
	totalChats := len(chatGroups)
	successCount := 0

	for chatID, chatMessages := range chatGroups {
		key := s.generateChatListKey(user.TenantID, user.ID, chatID)

		// Delete existing key
		s.redis.Del(ctx, key)

		// Add all messages to sorted set
		for _, message := range chatMessages {
			score := float64(message.Timestamp)
			member := message.MessageID

			_, err := s.redis.ZAdd(ctx, key, &redis.Z{
				Score:  score,
				Member: member,
			}).Result()

			if err != nil {
				fmt.Printf("Warning: failed to add message %d to chat list %s: %v\n", message.ID, logger.Content(key), logger.SafeErrorText(err))
			}
		}

		// No expiration - data persists until explicitly deleted

		successCount++
	}

	fmt.Printf("Info: Successfully rebuilt %d/%d chat lists for user %d\n", successCount, totalChats, user.ID)
	return nil
}
