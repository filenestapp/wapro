package services

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"

	"gorm.io/datatypes"

	"github.com/go-sql-driver/mysql"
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
	GetByChatIDByUser(ctx context.Context, user *models.User, chatID string, page, pageSize int, startTimestamp, endTimestamp int64) ([]CloudChatMessageDTO, int64, error)
	GetChatListByUser(ctx context.Context, user *models.User, page, pageSize int) ([]ChatListDTO, int64, error)
	PullByUser(ctx context.Context, user *models.User, since time.Time) ([]CloudChatMessageDTO, error)
	PushByUser(ctx context.Context, user *models.User, inputs []CloudChatMessageUpsert) (map[string]string, error)

	// Event handling methods
	UpdateAckStatus(ctx context.Context, user *models.User, messageID string, ack int) error
	MarkAsRevoked(ctx context.Context, user *models.User, messageID, chatType string) error

	// Message lookup methods
	GetMessagesByContactsAndDateRange(ctx context.Context, contacts []models.CloudContact, startTimestamp, endTimestamp int64) (PhoneChatMessagesResult, error)
}

type cloudChatMessageService struct {
	repo repositories.CloudChatMessageRepository
}

func NewCloudChatMessageService(repo repositories.CloudChatMessageRepository) CloudChatMessageService {
	return &cloudChatMessageService{repo: repo}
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

// GetByChatID returns the messages of a chat for the whole tenant.
func (s *cloudChatMessageService) GetByChatID(ctx context.Context, tenantID uint, chatID string, page, pageSize int, ranges ...ChatTimestampRange) ([]CloudChatMessageDTO, int64, error) {
	timeRange := firstChatTimestampRange(ranges)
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
	items, total, err := s.repo.GetChatList(ctx, tenantID, pageSize, (page-1)*pageSize)
	if err != nil {
		return nil, 0, fmt.Errorf("failed to get chat list: %w", err)
	}
	return chatListDTOs(items), total, nil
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

// GetByChatIDByUser returns a page of the messages that the user has in a chat, the newest first.
func (s *cloudChatMessageService) GetByChatIDByUser(ctx context.Context, user *models.User, chatID string, page, pageSize int, startTimestamp, endTimestamp int64) ([]CloudChatMessageDTO, int64, error) {
	offset := (page - 1) * pageSize
	messages, total, err := s.repo.FindByUserIDAndChatIDAndTimestampRange(ctx, user.ID, chatID, startTimestamp, endTimestamp, pageSize, offset)
	if err != nil {
		return nil, 0, fmt.Errorf("failed to get messages by chat ID for user: %w", err)
	}

	dtos := make([]CloudChatMessageDTO, 0, len(messages))
	for _, message := range messages {
		dtos = append(dtos, s.modelToDTO(message))
	}
	return dtos, total, nil
}

func (s *cloudChatMessageService) GetChatListByUser(ctx context.Context, user *models.User, page, pageSize int) ([]ChatListDTO, int64, error) {
	items, total, err := s.repo.GetChatListByUserID(ctx, user.ID, pageSize, (page-1)*pageSize)
	if err != nil {
		return nil, 0, fmt.Errorf("failed to get chat list for user: %w", err)
	}
	return chatListDTOs(items), total, nil
}

func chatListDTOs(items []repositories.ChatListItem) []ChatListDTO {
	dtos := make([]ChatListDTO, 0, len(items))
	for _, item := range items {
		dtos = append(dtos, ChatListDTO{
			ChatID:            item.ChatID,
			LastMessageBody:   shortenPreview(item.LastMessageBody),
			LastMessageTime:   item.LastMessageTime,
			UnreadCount:       item.UnreadCount,
			TotalMessageCount: item.TotalMessageCount,
		})
	}
	return dtos
}

// shortenPreview keeps at most 50 characters. The repository reads one more than that.
func shortenPreview(body string) string {
	if characters := []rune(body); len(characters) > 50 {
		return string(characters[:47]) + "..."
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
	dateKey := time.Unix(normalizeTimestampSeconds(message.Timestamp), 0).In(time.Local).Format("2006-01-02")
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

func normalizeTimestampSeconds(timestamp int64) int64 {
	if timestamp <= 0 {
		return 0
	}
	if timestamp > 1_000_000_000_000 {
		return timestamp / 1000
	}
	return timestamp
}
