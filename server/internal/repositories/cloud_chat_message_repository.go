package repositories

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"reflect"
	"sort"
	"strings"
	"time"

	mysql "github.com/go-sql-driver/mysql"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"

	"github.com/wa-plus/wa-plus-extension/server/internal/models"
)

type CloudChatMessageRepository interface {
	FindByTenantAndUser(ctx context.Context, tenantID, userID uint, limit, offset int) ([]*models.CloudChatMessage, int64, error)
	FindByChatID(ctx context.Context, tenantID uint, chatID string, limit, offset int) ([]*models.CloudChatMessage, int64, error)
	FindByChatIDAndTimestampRange(ctx context.Context, tenantID uint, chatID string, startTimestamp, endTimestamp int64, limit, offset int) ([]*models.CloudChatMessage, int64, error)
	FindGroupMessagesByChatIDAndTimestampRange(ctx context.Context, tenantID uint, chatID string, startTimestamp, endTimestamp int64, limit, offset int) ([]*models.CloudChatMessage, int64, error)
	SearchGroupMessagesByKeyword(ctx context.Context, tenantID uint, keyword string, startTimestamp, endTimestamp int64, limit, offset int) ([]*models.CloudChatMessage, int64, error)
	FindDedupByChatIDAndMessageIDs(ctx context.Context, tenantID uint, chatID string, messageIDs []string) ([]*models.CloudChatMessage, error)
	FindReferencingMessages(ctx context.Context, tenantID uint, chatID, quotedMessageID string, limit int) ([]*models.CloudChatMessage, bool, error)
	FindPrecedingMessages(ctx context.Context, tenantID uint, chatID string, beforeTimestamp int64, limit int) ([]*models.CloudChatMessage, error)
	FindByChatIDAndMessageIDs(ctx context.Context, tenantID uint, chatID string, messageIDs []string) ([]*models.CloudChatMessage, error)
	FindByMessageID(ctx context.Context, tenantID uint, messageID string) (*models.CloudChatMessage, error)
	Create(ctx context.Context, message *models.CloudChatMessage) error
	Update(ctx context.Context, message *models.CloudChatMessage) error
	Upsert(ctx context.Context, message *models.CloudChatMessage) (*models.CloudChatMessage, error)
	UpsertBatch(ctx context.Context, tenantID, userID uint, messages []*models.CloudChatMessage) error
	UpsertUserStates(ctx context.Context, states []*models.CloudChatMessageUserState) error
	ListSince(ctx context.Context, tenantID uint, since time.Time) ([]models.CloudChatMessage, error)
	GetChatList(ctx context.Context, tenantID uint, limit, offset int) ([]ChatListItem, int64, error)

	// User-based methods
	FindByUserID(ctx context.Context, userID uint, limit, offset int) ([]*models.CloudChatMessage, int64, error)
	FindByUserIDAndChatID(ctx context.Context, userID uint, chatID string, limit, offset int) ([]*models.CloudChatMessage, int64, error)
	FindByUserIDAndChatIDAndTimestampRange(ctx context.Context, userID uint, chatID string, startTimestamp, endTimestamp int64, limit, offset int) ([]*models.CloudChatMessage, int64, error)
	FindByUserIDAndChatIDFromTimestamp(ctx context.Context, userID uint, chatID string, timestamp int64) ([]*models.CloudChatMessage, error)
	FindByUserIDsChatIDsAndTimestampRange(ctx context.Context, userIDs []uint, chatIDs []string, startTimestamp, endTimestamp int64) ([]*models.CloudChatMessage, error)
	FindByUserIDAndMessageID(ctx context.Context, userID uint, messageID string) (*models.CloudChatMessage, error)
	ListSinceByUserID(ctx context.Context, userID uint, since time.Time) ([]models.CloudChatMessage, error)
	GetChatListByUserID(ctx context.Context, userID uint, limit, offset int) ([]ChatListItem, int64, error)

	// Event handling methods
	UpdateAckStatus(ctx context.Context, userID uint, messageID string, ack int) error
	MarkAsRevoked(ctx context.Context, userID uint, messageID string, chatType string) error

	// Batch methods for optimization
	FindByMessageIDs(ctx context.Context, userID uint, messageIDs []string) ([]*models.CloudChatMessage, error)
}

type ChatListItem struct {
	ChatID            string `json:"chatId"`
	LastMessageBody   string `json:"lastMessageBody"`
	LastMessageTime   int64  `json:"lastMessageTime"`
	UnreadCount       int64  `json:"unreadCount"`
	TotalMessageCount int64  `json:"totalMessageCount"`
}

type cloudChatMessageRepository struct {
	db *gorm.DB
}

func NewCloudChatMessageRepository(db *gorm.DB) CloudChatMessageRepository {
	return &cloudChatMessageRepository{db: db}
}

// sqlIsGroupChat is isGroupChatID in SQL. It is exact, unlike a comparison in the collation of the
// column, for which "a@ĝ.us" is a group too.
const sqlIsGroupChat = "chat_id LIKE _utf8mb4'%@g.us' COLLATE utf8mb4_bin"

func isGroupChatID(chatID string) bool {
	return strings.HasSuffix(chatID, "@g.us")
}

// dedupMessageRow carries the representative row id of a deduplicated message group.
type dedupMessageRow struct {
	ID        uint  `gorm:"column:id"`
	Timestamp int64 `gorm:"column:dedup_timestamp"`
}

// likePattern builds a case-insensitive contains pattern with LIKE wildcards escaped.
func likePattern(keyword string) string {
	keyword = strings.TrimSpace(strings.ToLower(keyword))
	if keyword == "" {
		return ""
	}
	replacer := strings.NewReplacer(`\`, `\\`, `%`, `\%`, `_`, `\_`)
	return "%" + replacer.Replace(keyword) + "%"
}

func dedupIDs(rows []dedupMessageRow) []uint {
	ids := make([]uint, 0, len(rows))
	for _, row := range rows {
		ids = append(ids, row.ID)
	}
	return ids
}

// findByIDs loads messages by primary key and returns them in the given id order.
func (r *cloudChatMessageRepository) findByIDs(ctx context.Context, ids []uint) ([]*models.CloudChatMessage, error) {
	if len(ids) == 0 {
		return []*models.CloudChatMessage{}, nil
	}
	var messages []*models.CloudChatMessage
	if err := r.db.WithContext(ctx).Where("id IN ?", ids).Find(&messages).Error; err != nil {
		return nil, err
	}
	byID := make(map[uint]*models.CloudChatMessage, len(messages))
	for _, message := range messages {
		byID[message.ID] = message
	}
	ordered := make([]*models.CloudChatMessage, 0, len(ids))
	for _, id := range ids {
		if message, ok := byID[id]; ok {
			ordered = append(ordered, message)
		}
	}
	return ordered, nil
}

// dedupeMessagesByMessageID keeps the first occurrence of each message id.
func dedupeMessagesByMessageID(messages []*models.CloudChatMessage) []*models.CloudChatMessage {
	if len(messages) == 0 {
		return []*models.CloudChatMessage{}
	}
	seen := make(map[string]struct{}, len(messages))
	deduped := make([]*models.CloudChatMessage, 0, len(messages))
	for _, message := range messages {
		if message == nil {
			continue
		}
		if _, ok := seen[message.MessageID]; ok {
			continue
		}
		seen[message.MessageID] = struct{}{}
		deduped = append(deduped, message)
	}
	return deduped
}

func (r *cloudChatMessageRepository) FindByTenantAndUser(ctx context.Context, tenantID, userID uint, limit, offset int) ([]*models.CloudChatMessage, int64, error) {
	var messages []*models.CloudChatMessage
	var total int64

	query := r.db.WithContext(ctx)
	if tenantID != 0 {
		query = query.Where("tenant_id =?", tenantID).Order("timestamp DESC")
	}

	if userID != 0 {
		query = query.Where("user_id = ?", userID)
	}
	query = query.Where("is_deleted = ?", false).Order("timestamp DESC")

	if err := query.Model(&models.CloudChatMessage{}).Count(&total).Error; err != nil {
		return nil, 0, err
	}

	if err := query.Limit(limit).Offset(offset).Find(&messages).Error; err != nil {
		return nil, 0, err
	}

	return messages, total, nil
}

func (r *cloudChatMessageRepository) FindByChatID(ctx context.Context, tenantID uint, chatID string, limit, offset int) ([]*models.CloudChatMessage, int64, error) {
	return r.FindByChatIDAndTimestampRange(ctx, tenantID, chatID, 0, 0, limit, offset)
}

func (r *cloudChatMessageRepository) FindByChatIDAndTimestampRange(ctx context.Context, tenantID uint, chatID string, startTimestamp, endTimestamp int64, limit, offset int) ([]*models.CloudChatMessage, int64, error) {
	var messages []*models.CloudChatMessage
	var total int64

	query := r.db.WithContext(ctx)
	if tenantID != 0 {
		query = query.Where("tenant_id = ?", tenantID)
	}
	query = query.Where("chat_id = ? AND is_deleted = ?", chatID, false)
	if startTimestamp > 0 {
		query = query.Where("timestamp >= ?", startTimestamp)
	}
	if endTimestamp > 0 {
		query = query.Where("timestamp <= ?", endTimestamp)
	}
	query = query.Order("timestamp DESC, id DESC")

	if err := query.Model(&models.CloudChatMessage{}).Count(&total).Error; err != nil {
		return nil, 0, err
	}

	if err := query.Limit(limit).Offset(offset).Find(&messages).Error; err != nil {
		return nil, 0, err
	}

	return messages, total, nil
}

func (r *cloudChatMessageRepository) FindGroupMessagesByChatIDAndTimestampRange(ctx context.Context, tenantID uint, chatID string, startTimestamp, endTimestamp int64, limit, offset int) ([]*models.CloudChatMessage, int64, error) {
	var messages []*models.CloudChatMessage
	var total int64

	query := r.db.WithContext(ctx).
		Where("chat_id = ? AND is_deleted = ?", chatID, false)
	if tenantID != 0 {
		query = query.Where("tenant_id = ?", tenantID)
	}
	if startTimestamp > 0 {
		query = query.Where("timestamp >= ?", startTimestamp)
	}
	if endTimestamp > 0 {
		query = query.Where("timestamp <= ?", endTimestamp)
	}

	if err := query.Model(&models.CloudChatMessage{}).Count(&total).Error; err != nil {
		return nil, 0, err
	}

	if err := query.Order("timestamp ASC, id ASC").Limit(limit).Offset(offset).Find(&messages).Error; err != nil {
		return nil, 0, err
	}

	return messages, total, nil
}

// SearchGroupMessagesByKeyword returns group messages whose body contains the keyword inside the
// timestamp range. One WhatsApp message can be stored once per syncing user, so results are
// deduplicated by (tenant_id, chat_id, message_id) and the earliest inserted row represents it.
func (r *cloudChatMessageRepository) SearchGroupMessagesByKeyword(ctx context.Context, tenantID uint, keyword string, startTimestamp, endTimestamp int64, limit, offset int) ([]*models.CloudChatMessage, int64, error) {
	if limit <= 0 {
		limit = 100
	}
	if offset < 0 {
		offset = 0
	}

	var total int64
	countQuery := r.searchGroupMessagesBaseQuery(ctx, tenantID, keyword, startTimestamp, endTimestamp).
		Select("tenant_id, chat_id, message_id").
		Group("tenant_id, chat_id, message_id")
	if err := r.db.WithContext(ctx).Table("(?) AS deduped_chat_messages", countQuery).Count(&total).Error; err != nil {
		return nil, 0, err
	}

	var rows []dedupMessageRow
	if err := r.searchGroupMessagesBaseQuery(ctx, tenantID, keyword, startTimestamp, endTimestamp).
		Select("MIN(id) AS id, MIN(timestamp) AS dedup_timestamp").
		Group("tenant_id, chat_id, message_id").
		Order("dedup_timestamp ASC, id ASC").
		Limit(limit).
		Offset(offset).
		Scan(&rows).Error; err != nil {
		return nil, 0, err
	}

	messages, err := r.findByIDs(ctx, dedupIDs(rows))
	if err != nil {
		return nil, 0, err
	}
	return messages, total, nil
}

// searchGroupMessagesBaseQuery builds the keyword filter over group messages. The caller adds the
// deduplication grouping because counting and paging need different projections.
func (r *cloudChatMessageRepository) searchGroupMessagesBaseQuery(ctx context.Context, tenantID uint, keyword string, startTimestamp, endTimestamp int64) *gorm.DB {
	query := r.db.WithContext(ctx).
		Model(&models.CloudChatMessage{}).
		Where("is_deleted = ?", false).
		Where("chat_id LIKE ?", "%@g.us")
	if tenantID != 0 {
		query = query.Where("tenant_id = ?", tenantID)
	}
	if startTimestamp > 0 {
		query = query.Where("timestamp >= ?", startTimestamp)
	}
	if endTimestamp > 0 {
		query = query.Where("timestamp <= ?", endTimestamp)
	}
	if pattern := likePattern(keyword); pattern != "" {
		query = query.Where("LOWER(body) LIKE ?", pattern)
	}
	return query
}

// FindDedupByChatIDAndMessageIDs loads messages of one chat by WhatsApp message ids, keeping the
// earliest inserted copy when the same message was synced by several users.
func (r *cloudChatMessageRepository) FindDedupByChatIDAndMessageIDs(ctx context.Context, tenantID uint, chatID string, messageIDs []string) ([]*models.CloudChatMessage, error) {
	if len(messageIDs) == 0 {
		return []*models.CloudChatMessage{}, nil
	}

	query := r.db.WithContext(ctx).
		Where("chat_id = ? AND message_id IN ? AND is_deleted = ?", chatID, messageIDs, false)
	if tenantID != 0 {
		query = query.Where("tenant_id = ?", tenantID)
	}

	var messages []*models.CloudChatMessage
	if err := query.Order("id ASC").Find(&messages).Error; err != nil {
		return nil, err
	}
	return dedupeMessagesByMessageID(messages), nil
}

// FindReferencingMessages returns messages of one chat quoting the given message, newest first in
// the database query and ascending by time in the result. The second return value reports whether
// more than limit distinct messages exist.
func (r *cloudChatMessageRepository) FindReferencingMessages(ctx context.Context, tenantID uint, chatID, quotedMessageID string, limit int) ([]*models.CloudChatMessage, bool, error) {
	if quotedMessageID == "" {
		return []*models.CloudChatMessage{}, false, nil
	}
	if limit <= 0 {
		limit = 200
	}

	baseQuery := func() *gorm.DB {
		query := r.db.WithContext(ctx).
			Model(&models.CloudChatMessage{}).
			Where("chat_id = ? AND quoted_message_id = ? AND is_deleted = ?", chatID, quotedMessageID, false)
		if tenantID != 0 {
			query = query.Where("tenant_id = ?", tenantID)
		}
		return query
	}

	var rows []dedupMessageRow
	if err := baseQuery().
		Select("MIN(id) AS id, MAX(timestamp) AS dedup_timestamp").
		Group("tenant_id, message_id").
		Order("dedup_timestamp DESC, id DESC").
		Limit(limit + 1).
		Scan(&rows).Error; err != nil {
		return nil, false, err
	}

	truncated := len(rows) > limit
	if truncated {
		rows = rows[:limit]
	}

	messages, err := r.findByIDs(ctx, dedupIDs(rows))
	if err != nil {
		return nil, false, err
	}
	sortMessagesAscending(messages)
	return messages, truncated, nil
}

// FindPrecedingMessages returns up to limit distinct messages of one chat sent strictly before the
// given timestamp, ordered ascending by time.
func (r *cloudChatMessageRepository) FindPrecedingMessages(ctx context.Context, tenantID uint, chatID string, beforeTimestamp int64, limit int) ([]*models.CloudChatMessage, error) {
	if limit <= 0 {
		limit = 10
	}

	baseQuery := func() *gorm.DB {
		query := r.db.WithContext(ctx).
			Model(&models.CloudChatMessage{}).
			Where("chat_id = ? AND is_deleted = ? AND timestamp < ?", chatID, false, beforeTimestamp)
		if tenantID != 0 {
			query = query.Where("tenant_id = ?", tenantID)
		}
		return query
	}

	var rows []dedupMessageRow
	if err := baseQuery().
		Select("MIN(id) AS id, MAX(timestamp) AS dedup_timestamp").
		Group("tenant_id, message_id").
		Order("dedup_timestamp DESC, id DESC").
		Limit(limit).
		Scan(&rows).Error; err != nil {
		return nil, err
	}

	messages, err := r.findByIDs(ctx, dedupIDs(rows))
	if err != nil {
		return nil, err
	}
	sortMessagesAscending(messages)
	return messages, nil
}

func sortMessagesAscending(messages []*models.CloudChatMessage) {
	sort.SliceStable(messages, func(i, j int) bool {
		if messages[i].Timestamp == messages[j].Timestamp {
			return messages[i].ID < messages[j].ID
		}
		return messages[i].Timestamp < messages[j].Timestamp
	})
}

func (r *cloudChatMessageRepository) FindByChatIDAndMessageIDs(ctx context.Context, tenantID uint, chatID string, messageIDs []string) ([]*models.CloudChatMessage, error) {
	if len(messageIDs) == 0 {
		return []*models.CloudChatMessage{}, nil
	}

	query := r.db.WithContext(ctx).
		Where("chat_id = ? AND message_id IN ? AND is_deleted = ?", chatID, messageIDs, false)
	if tenantID != 0 {
		query = query.Where("tenant_id = ?", tenantID)
	}

	var messages []*models.CloudChatMessage
	if err := query.Find(&messages).Error; err != nil {
		return nil, err
	}
	return messages, nil
}

func (r *cloudChatMessageRepository) FindByMessageID(ctx context.Context, tenantID uint, messageID string) (*models.CloudChatMessage, error) {
	var message models.CloudChatMessage
	if err := r.db.WithContext(ctx).
		Where("tenant_id = ? AND message_id = ?", tenantID, messageID).
		First(&message).Error; err != nil {
		return nil, err
	}
	return &message, nil
}

func (r *cloudChatMessageRepository) Create(ctx context.Context, message *models.CloudChatMessage) error {
	return r.db.WithContext(ctx).Create(message).Error
}

func (r *cloudChatMessageRepository) Update(ctx context.Context, message *models.CloudChatMessage) error {
	updates := map[string]interface{}{
		"updated_at":        time.Now().UTC(),
		"data_updated_at":   message.DataUpdatedAt,
		"chat_id":           message.ChatID,
		"from":              message.From,
		"to":                message.To,
		"body":              message.Body,
		"type":              message.Type,
		"timestamp":         message.Timestamp,
		"is_media":          message.IsMedia,
		"ack":               message.Ack,
		"has_reaction":      message.HasReaction,
		"is_forwarded":      message.IsForwarded,
		"is_deleted":        message.IsDeleted,
		"extra":             message.Extra,
		"version":           message.Version,
		"source":            message.Source,
		"quoted_message_id": message.QuotedMessageID,
	}

	return r.db.WithContext(ctx).Model(&models.CloudChatMessage{}).Where("id = ?", message.ID).Updates(updates).Error
}

// UpsertUserStates inserts or updates the states in one statement.
func (r *cloudChatMessageRepository) UpsertUserStates(ctx context.Context, states []*models.CloudChatMessageUserState) error {
	if len(states) == 0 {
		return nil
	}
	return r.db.WithContext(ctx).Clauses(clause.OnConflict{
		DoUpdates: clause.AssignmentColumns([]string{
			"updated_at", "chat_id", "timestamp", "is_from_me", "ack", "is_deleted", "data_updated_at", "version", "source",
		}),
	}).Create(&states).Error
}

// UpsertBatch stores messages that all belong to one user of one tenant, without duplicates. It
// takes at most three statements: read the stored rows, add the new ones, update the changed ones.
// A failed statement stores none of its rows. The caller can then store the messages one by one
// with Upsert, which also settles a race with another writer.
func (r *cloudChatMessageRepository) UpsertBatch(ctx context.Context, tenantID, userID uint, messages []*models.CloudChatMessage) error {
	if len(messages) == 0 {
		return nil
	}
	ids := make([]string, len(messages))
	for i, message := range messages {
		ids[i] = message.MessageID
		message.ID = 0 // An earlier attempt that failed leaves the ID of a row that does not exist.
	}
	var rows []*models.CloudChatMessage
	if err := r.db.WithContext(ctx).Where("tenant_id = ? AND message_id IN ?", tenantID, ids).Find(&rows).Error; err != nil {
		return err
	}
	// The same identity as in findExistingForUpsert: a group message belongs to its chat, a private
	// one to its user.
	type identity struct {
		messageID, groupID string
	}
	identify := func(message *models.CloudChatMessage) identity {
		if isGroupChatID(message.ChatID) {
			return identity{message.MessageID, message.ChatID}
		}
		return identity{message.MessageID, ""}
	}
	stored := make(map[identity]*models.CloudChatMessage, len(rows))
	for _, row := range rows {
		if isGroupChatID(row.ChatID) || row.UserID == userID {
			stored[identify(row)] = row
		}
	}

	var added, changed []*models.CloudChatMessage
	for _, message := range messages {
		row := stored[identify(message)]
		if row == nil {
			added = append(added, message)
		} else if !sameChatMessageContent(row, message) {
			update := *message
			update.ID, update.UserID, update.CreatedAt = row.ID, row.UserID, row.CreatedAt
			changed = append(changed, &update)
		}
	}
	if len(added) > 0 {
		if err := r.db.WithContext(ctx).Create(&added).Error; err != nil {
			return err
		}
	}
	if len(changed) > 0 {
		// The primary key selects the rows, so this never reaches a row of another owner.
		return r.db.WithContext(ctx).Clauses(clause.OnConflict{
			DoUpdates: clause.AssignmentColumns([]string{
				"updated_at", "data_updated_at", "chat_id", "from", "to", "body", "type", "timestamp", "is_media", "ack",
				"has_reaction", "is_forwarded", "is_deleted", "extra", "version", "source", "quoted_message_id",
			}),
		}).Create(&changed).Error
	}
	return nil
}

// sameChatMessageContent reports whether storing next would change nothing but its update time.
func sameChatMessageContent(stored, next *models.CloudChatMessage) bool {
	var storedExtra, nextExtra any
	if json.Unmarshal(stored.Extra, &storedExtra) != nil || json.Unmarshal(next.Extra, &nextExtra) != nil {
		return false
	}
	return stored.ChatID == next.ChatID && stored.From == next.From && stored.To == next.To &&
		stored.Body == next.Body && stored.Type == next.Type && stored.Timestamp == next.Timestamp &&
		stored.IsMedia == next.IsMedia && stored.Ack == next.Ack && stored.HasReaction == next.HasReaction &&
		stored.IsForwarded == next.IsForwarded && stored.IsDeleted == next.IsDeleted &&
		stored.Version == next.Version && stored.Source == next.Source &&
		stored.QuotedMessageID == next.QuotedMessageID && reflect.DeepEqual(storedExtra, nextExtra)
}

func (r *cloudChatMessageRepository) Upsert(ctx context.Context, message *models.CloudChatMessage) (*models.CloudChatMessage, error) {
	if message.DataUpdatedAt.IsZero() {
		message.DataUpdatedAt = time.Now().UTC()
	}

	existing, err := r.findExistingForUpsert(ctx, message)
	if err != nil && err != gorm.ErrRecordNotFound {
		return nil, err
	}

	if existing != nil {
		return r.updateExistingForUpsert(ctx, existing, message)
	}

	if err := r.Create(ctx, message); err != nil {
		if !isDuplicateEntryError(err) {
			return nil, err
		}
		existing, findErr := r.findExistingAfterDuplicate(ctx, message)
		if findErr != nil {
			if findErr == gorm.ErrRecordNotFound {
				return nil, err
			}
			return nil, findErr
		}
		return r.updateExistingForUpsert(ctx, existing, message)
	}
	return message, nil
}

func (r *cloudChatMessageRepository) updateExistingForUpsert(ctx context.Context, existing, message *models.CloudChatMessage) (*models.CloudChatMessage, error) {
	existing.Ack = message.Ack
	existing.HasReaction = message.HasReaction
	existing.IsForwarded = message.IsForwarded
	existing.IsDeleted = message.IsDeleted
	existing.Extra = message.Extra
	existing.Version = message.Version
	existing.DataUpdatedAt = message.DataUpdatedAt
	existing.Source = message.Source
	existing.From = message.From
	existing.To = message.To
	existing.ChatID = message.ChatID
	existing.Body = message.Body
	existing.Type = message.Type
	existing.Timestamp = message.Timestamp
	existing.IsMedia = message.IsMedia
	existing.QuotedMessageID = message.QuotedMessageID

	if err := r.Update(ctx, existing); err != nil {
		return nil, err
	}
	return existing, nil
}

func (r *cloudChatMessageRepository) findExistingForUpsert(ctx context.Context, message *models.CloudChatMessage) (*models.CloudChatMessage, error) {
	var existing models.CloudChatMessage
	query := r.db.WithContext(ctx).Where("tenant_id = ?", message.TenantID)
	if isGroupChatID(message.ChatID) {
		query = query.Where("message_id = ? AND chat_id = ? AND "+sqlIsGroupChat, message.MessageID, message.ChatID)
	} else {
		query = query.Where("user_id = ? AND message_id = ? AND (chat_id IS NULL OR NOT "+sqlIsGroupChat+")", message.UserID, message.MessageID)
	}
	if err := query.First(&existing).Error; err != nil {
		return nil, err
	}
	return &existing, nil
}

// findExistingAfterDuplicate finds the row that refused the insert, if the message may update it. A
// private message never reaches the row of another user. A group message may have moved to a new chat.
func (r *cloudChatMessageRepository) findExistingAfterDuplicate(ctx context.Context, message *models.CloudChatMessage) (*models.CloudChatMessage, error) {
	existing, err := r.findExistingForUpsert(ctx, message)
	if err != gorm.ErrRecordNotFound || !isGroupChatID(message.ChatID) {
		return existing, err
	}
	existing = &models.CloudChatMessage{}
	if err := r.db.WithContext(ctx).Where("tenant_id = ? AND message_id = ? AND "+sqlIsGroupChat,
		message.TenantID, message.MessageID).First(existing).Error; err != nil {
		return nil, err
	}
	return existing, nil
}

// IsInvalidRowError reports whether MySQL refused a row for its values, so that storing the same
// row again cannot succeed.
func IsInvalidRowError(err error) bool {
	var mysqlErr *mysql.MySQLError
	// Class 22 is "data exception": too long, out of range, invalid JSON. 1366 (wrong characters)
	// has no class of its own.
	return errors.As(err, &mysqlErr) && (string(mysqlErr.SQLState[:2]) == "22" || mysqlErr.Number == 1366)
}

// IsRowError reports whether one row of a statement can be the reason that all of them failed.
func IsRowError(err error) bool {
	return IsInvalidRowError(err) || isDuplicateEntryError(err)
}

// IsLockError reports whether another writer was in the way, so that the statement can be repeated.
func IsLockError(err error) bool {
	return IsDeadlockError(err) || isMySQLError(err, 1205)
}

func IsDeadlockError(err error) bool {
	return isMySQLError(err, 1213)
}

func isMySQLError(err error, number uint16) bool {
	var mysqlErr *mysql.MySQLError
	return errors.As(err, &mysqlErr) && mysqlErr.Number == number
}

func isDuplicateEntryError(err error) bool {
	var mysqlErr *mysql.MySQLError
	if errors.As(err, &mysqlErr) {
		return mysqlErr.Number == 1062
	}
	message := err.Error()
	return strings.Contains(message, "Error 1062") || strings.Contains(message, "Duplicate entry")
}

func (r *cloudChatMessageRepository) ListSince(ctx context.Context, tenantID uint, since time.Time) ([]models.CloudChatMessage, error) {
	var messages []models.CloudChatMessage
	if err := r.db.WithContext(ctx).
		Where("tenant_id = ? AND data_updated_at > ?", tenantID, since).
		Order("data_updated_at ASC").
		Find(&messages).Error; err != nil {
		return nil, err
	}
	return messages, nil
}

func (r *cloudChatMessageRepository) GetChatList(ctx context.Context, tenantID uint, limit, offset int) ([]ChatListItem, int64, error) {
	var items []ChatListItem
	var total int64

	// Build base query
	baseQuery := r.db.WithContext(ctx).
		Table("cloud_chat_messages").
		Where("is_deleted = ?", false)

	if tenantID != 0 {
		baseQuery = baseQuery.Where("tenant_id = ?", tenantID)
	}

	// Get total unique chats
	if err := baseQuery.
		Select("COUNT(DISTINCT chat_id)").
		Scan(&total).Error; err != nil {
		return nil, 0, err
	}

	// Get chat list with aggregated data
	query := r.db.WithContext(ctx).
		Table("cloud_chat_messages").
		Select(`
			chat_id,
			MAX(body) as last_message_body,
			MAX(timestamp) as last_message_time,
			COUNT(CASE WHEN is_from_me = false AND ack < 3 THEN 1 END) as unread_count,
			COUNT(*) as total_message_count
		`).
		Where("is_deleted = ?", false)

	if tenantID != 0 {
		query = query.Where("tenant_id = ?", tenantID)
	}

	if err := query.
		Group("chat_id").
		Order("last_message_time DESC").
		Limit(limit).
		Offset(offset).
		Find(&items).Error; err != nil {
		return nil, 0, err
	}

	return items, total, nil
}

// User-based methods

func (r *cloudChatMessageRepository) hydrateMessagesForUserStates(ctx context.Context, states []*models.CloudChatMessageUserState) ([]*models.CloudChatMessage, error) {
	if len(states) == 0 {
		return []*models.CloudChatMessage{}, nil
	}

	messageIDsByTenant := make(map[uint][]string)
	chatIDsByTenant := make(map[uint][]string)
	for _, state := range states {
		if state == nil || state.MessageID == "" {
			continue
		}
		messageIDsByTenant[state.TenantID] = append(messageIDsByTenant[state.TenantID], state.MessageID)
		chatIDsByTenant[state.TenantID] = append(chatIDsByTenant[state.TenantID], state.ChatID)
	}

	messages := make([]*models.CloudChatMessage, 0, len(states))
	for tenantID, messageIDs := range messageIDsByTenant {
		var tenantMessages []*models.CloudChatMessage
		if err := r.db.WithContext(ctx).
			Where("tenant_id = ? AND message_id IN ? AND chat_id IN ?", tenantID, messageIDs, chatIDsByTenant[tenantID]).
			Find(&tenantMessages).Error; err != nil {
			return nil, err
		}
		messages = append(messages, tenantMessages...)
	}

	byMessageID := make(map[string]*models.CloudChatMessage, len(messages))
	for _, message := range messages {
		if message != nil {
			byMessageID[messageTenantChatKey(message.TenantID, message.ChatID, message.MessageID)] = message
		}
	}

	result := make([]*models.CloudChatMessage, 0, len(states))
	for _, state := range states {
		message := byMessageID[messageTenantChatKey(state.TenantID, state.ChatID, state.MessageID)]
		if message == nil {
			continue
		}
		cloned := *message
		cloned.UserID = state.UserID
		cloned.ChatID = state.ChatID
		cloned.Timestamp = state.Timestamp
		cloned.Ack = state.Ack
		cloned.IsFromMe = state.IsFromMe
		cloned.IsDeleted = state.IsDeleted
		cloned.DataUpdatedAt = state.DataUpdatedAt
		cloned.Version = state.Version
		if state.Source != "" {
			cloned.Source = state.Source
		}
		result = append(result, &cloned)
	}

	return result, nil
}

func messageTenantChatKey(tenantID uint, chatID, messageID string) string {
	return fmt.Sprintf("%d:%s:%s", tenantID, chatID, messageID)
}

func (r *cloudChatMessageRepository) findUserStates(ctx context.Context, userID uint, limit, offset int) ([]*models.CloudChatMessageUserState, int64, error) {
	var states []*models.CloudChatMessageUserState
	var total int64

	query := r.db.WithContext(ctx).
		Where("user_id = ? AND is_deleted = ?", userID, false).
		Order("timestamp DESC, id DESC")

	if err := query.Model(&models.CloudChatMessageUserState{}).Count(&total).Error; err != nil {
		return nil, 0, err
	}
	if err := query.Limit(limit).Offset(offset).Find(&states).Error; err != nil {
		return nil, 0, err
	}
	return states, total, nil
}

func (r *cloudChatMessageRepository) findUserStatesByChatID(ctx context.Context, userID uint, chatID string, limit, offset int) ([]*models.CloudChatMessageUserState, int64, error) {
	return r.findUserStatesByChatIDAndTimestampRange(ctx, userID, chatID, 0, 0, limit, offset)
}

func (r *cloudChatMessageRepository) findUserStatesByChatIDAndTimestampRange(ctx context.Context, userID uint, chatID string, startTimestamp, endTimestamp int64, limit, offset int) ([]*models.CloudChatMessageUserState, int64, error) {
	var states []*models.CloudChatMessageUserState
	var total int64

	query := r.db.WithContext(ctx).
		Where("user_id = ? AND chat_id = ? AND is_deleted = ?", userID, chatID, false)
	if startTimestamp > 0 {
		query = query.Where("timestamp >= ?", startTimestamp)
	}
	if endTimestamp > 0 {
		query = query.Where("timestamp <= ?", endTimestamp)
	}
	query = query.Order("timestamp DESC, id DESC")

	if err := query.Model(&models.CloudChatMessageUserState{}).Count(&total).Error; err != nil {
		return nil, 0, err
	}
	if err := query.Limit(limit).Offset(offset).Find(&states).Error; err != nil {
		return nil, 0, err
	}
	return states, total, nil
}

func (r *cloudChatMessageRepository) FindByUserID(ctx context.Context, userID uint, limit, offset int) ([]*models.CloudChatMessage, int64, error) {
	fetchLimit := limit + offset
	if fetchLimit <= 0 {
		fetchLimit = limit
	}

	directMessages, directTotal, err := r.findDirectMessagesByUser(ctx, userID, fetchLimit, 0)
	if err != nil {
		return nil, 0, err
	}

	states, stateTotal, err := r.findUserStates(ctx, userID, fetchLimit, 0)
	if err != nil {
		return nil, 0, err
	}
	groupMessages, err := r.hydrateMessagesForUserStates(ctx, states)
	if err != nil {
		return nil, 0, err
	}

	messages := append(directMessages, groupMessages...)
	sortMessagesDesc(messages)
	return paginateMessages(messages, limit, offset), directTotal + stateTotal, nil
}

func (r *cloudChatMessageRepository) FindByUserIDAndChatID(ctx context.Context, userID uint, chatID string, limit, offset int) ([]*models.CloudChatMessage, int64, error) {
	return r.FindByUserIDAndChatIDAndTimestampRange(ctx, userID, chatID, 0, 0, limit, offset)
}

func (r *cloudChatMessageRepository) FindByUserIDAndChatIDAndTimestampRange(ctx context.Context, userID uint, chatID string, startTimestamp, endTimestamp int64, limit, offset int) ([]*models.CloudChatMessage, int64, error) {
	if !isGroupChatID(chatID) {
		return r.findDirectMessagesByUserAndChatIDAndTimestampRange(ctx, userID, chatID, startTimestamp, endTimestamp, limit, offset)
	}

	states, total, err := r.findUserStatesByChatIDAndTimestampRange(ctx, userID, chatID, startTimestamp, endTimestamp, limit, offset)
	if err != nil {
		return nil, 0, err
	}
	messages, err := r.hydrateMessagesForUserStates(ctx, states)
	if err != nil {
		return nil, 0, err
	}
	return messages, total, nil
}

func (r *cloudChatMessageRepository) FindByUserIDAndChatIDFromTimestamp(ctx context.Context, userID uint, chatID string, timestamp int64) ([]*models.CloudChatMessage, error) {
	if !isGroupChatID(chatID) {
		var messages []*models.CloudChatMessage
		if err := r.db.WithContext(ctx).
			Where("user_id = ? AND chat_id = ? AND is_deleted = ? AND timestamp >= ?", userID, chatID, false, timestamp).
			Order("timestamp ASC, id ASC").
			Find(&messages).Error; err != nil {
			return nil, err
		}
		return messages, nil
	}

	var states []*models.CloudChatMessageUserState
	if err := r.db.WithContext(ctx).
		Where("user_id = ? AND chat_id = ? AND is_deleted = ? AND timestamp >= ?", userID, chatID, false, timestamp).
		Order("timestamp ASC, id ASC").
		Find(&states).Error; err != nil {
		return nil, err
	}
	return r.hydrateMessagesForUserStates(ctx, states)
}

func (r *cloudChatMessageRepository) FindByUserIDsChatIDsAndTimestampRange(ctx context.Context, userIDs []uint, chatIDs []string, startTimestamp, endTimestamp int64) ([]*models.CloudChatMessage, error) {
	if len(userIDs) == 0 || len(chatIDs) == 0 {
		return []*models.CloudChatMessage{}, nil
	}

	groupChatIDs, directChatIDs := splitGroupChatIDs(chatIDs)
	result := []*models.CloudChatMessage{}

	if len(directChatIDs) > 0 {
		query := r.db.WithContext(ctx).
			Where("user_id IN ? AND chat_id IN ? AND is_deleted = ?", userIDs, directChatIDs, false)
		if startTimestamp > 0 {
			query = query.Where("timestamp >= ?", startTimestamp)
		}
		if endTimestamp > 0 {
			query = query.Where("timestamp <= ?", endTimestamp)
		}

		var directMessages []*models.CloudChatMessage
		if err := query.Order("chat_id ASC, timestamp ASC, id ASC").Find(&directMessages).Error; err != nil {
			return nil, err
		}
		result = append(result, directMessages...)
	}

	if len(groupChatIDs) == 0 {
		sortMessagesAsc(result)
		return result, nil
	}

	var states []*models.CloudChatMessageUserState
	query := r.db.WithContext(ctx).
		Where("user_id IN ? AND chat_id IN ? AND is_deleted = ?", userIDs, groupChatIDs, false)
	if startTimestamp > 0 {
		query = query.Where("timestamp >= ?", startTimestamp)
	}
	if endTimestamp > 0 {
		query = query.Where("timestamp <= ?", endTimestamp)
	}
	if err := query.Order("chat_id ASC, timestamp ASC, id ASC").Find(&states).Error; err != nil {
		return nil, err
	}
	groupMessages, err := r.hydrateMessagesForUserStates(ctx, states)
	if err != nil {
		return nil, err
	}
	result = append(result, groupMessages...)
	sortMessagesAsc(result)
	return result, nil
}

func (r *cloudChatMessageRepository) FindByUserIDAndMessageID(ctx context.Context, userID uint, messageID string) (*models.CloudChatMessage, error) {
	var direct models.CloudChatMessage
	if err := r.db.WithContext(ctx).
		Where("user_id = ? AND message_id = ? AND is_deleted = ?", userID, messageID, false).
		First(&direct).Error; err == nil {
		return &direct, nil
	} else if err != gorm.ErrRecordNotFound {
		return nil, err
	}

	var state models.CloudChatMessageUserState
	if err := r.db.WithContext(ctx).
		Where("user_id = ? AND message_id = ? AND is_deleted = ?", userID, messageID, false).
		First(&state).Error; err != nil {
		return nil, err
	}
	messages, err := r.hydrateMessagesForUserStates(ctx, []*models.CloudChatMessageUserState{&state})
	if err != nil {
		return nil, err
	}
	if len(messages) == 0 {
		return nil, gorm.ErrRecordNotFound
	}
	return messages[0], nil
}

func (r *cloudChatMessageRepository) ListSinceByUserID(ctx context.Context, userID uint, since time.Time) ([]models.CloudChatMessage, error) {
	var direct []models.CloudChatMessage
	if err := r.db.WithContext(ctx).
		Where("user_id = ? AND data_updated_at > ? AND (chat_id NOT LIKE ? OR chat_id IS NULL)", userID, since, "%@g.us").
		Order("data_updated_at ASC").
		Find(&direct).Error; err != nil {
		return nil, err
	}

	var states []*models.CloudChatMessageUserState
	if err := r.db.WithContext(ctx).
		Where("user_id = ? AND data_updated_at > ?", userID, since).
		Order("data_updated_at ASC").
		Find(&states).Error; err != nil {
		return nil, err
	}
	messages, err := r.hydrateMessagesForUserStates(ctx, states)
	if err != nil {
		return nil, err
	}
	result := make([]models.CloudChatMessage, 0, len(direct)+len(messages))
	result = append(result, direct...)
	for _, message := range messages {
		if message != nil {
			result = append(result, *message)
		}
	}
	sort.Slice(result, func(i, j int) bool {
		return result[i].DataUpdatedAt.Before(result[j].DataUpdatedAt)
	})
	return result, nil
}

// useChatIndex goes after SELECT. For "the last message of a chat" MySQL otherwise walks back through
// the messages of all users by time, which takes minutes when a chat has been quiet for long. MySQL before 8.0.21 ignores the hint.
const useChatIndex = "/*+ SET_VAR(optimizer_switch='prefer_ordering_index=off') */"

func (r *cloudChatMessageRepository) GetChatListByUserID(ctx context.Context, userID uint, limit, offset int) ([]ChatListItem, int64, error) {
	items := []ChatListItem{}

	var directItems []ChatListItem
	if err := r.db.WithContext(ctx).Raw(`
		SELECT `+useChatIndex+`
			chat_id,
			(
				SELECT m2.body
				FROM cloud_chat_messages m2
				WHERE m2.chat_id = m.chat_id AND m2.user_id = ? AND m2.is_deleted = false
				  AND (m2.chat_id NOT LIKE ? OR m2.chat_id IS NULL)
				ORDER BY m2.timestamp DESC, m2.id DESC
				LIMIT 1
			) as last_message_body,
			MAX(timestamp) as last_message_time,
			SUM(CASE WHEN is_from_me = false AND ack < 3 THEN 1 ELSE 0 END) as unread_count,
			COUNT(*) as total_message_count
		FROM cloud_chat_messages m
		WHERE user_id = ? AND is_deleted = false AND (chat_id NOT LIKE ? OR chat_id IS NULL)
		GROUP BY chat_id
	`, userID, "%@g.us", userID, "%@g.us").Scan(&directItems).Error; err != nil {
		return nil, 0, err
	}
	items = append(items, directItems...)

	var groupItems []ChatListItem
	if err := r.db.WithContext(ctx).Raw(`
		SELECT `+useChatIndex+`
			s.chat_id,
			(
				SELECT m2.body
				FROM cloud_chat_message_user_states s2
				JOIN cloud_chat_messages m2
					ON m2.tenant_id = s2.tenant_id AND m2.message_id = s2.message_id
				WHERE s2.chat_id = s.chat_id AND s2.user_id = ? AND s2.is_deleted = false
				ORDER BY s2.timestamp DESC, s2.id DESC
				LIMIT 1
			) as last_message_body,
			MAX(s.timestamp) as last_message_time,
			SUM(CASE WHEN s.is_from_me = false AND s.ack < 3 THEN 1 ELSE 0 END) as unread_count,
			COUNT(*) as total_message_count
		FROM cloud_chat_message_user_states s
		WHERE s.user_id = ? AND s.is_deleted = false
		GROUP BY s.chat_id
	`, userID, userID).Scan(&groupItems).Error; err != nil {
		return nil, 0, err
	}
	items = append(items, groupItems...)
	sort.Slice(items, func(i, j int) bool {
		return items[i].LastMessageTime > items[j].LastMessageTime
	})

	total := int64(len(items))
	return paginateChatListItems(items, limit, offset), total, nil
}

func (r *cloudChatMessageRepository) findDirectMessagesByUser(ctx context.Context, userID uint, limit, offset int) ([]*models.CloudChatMessage, int64, error) {
	var messages []*models.CloudChatMessage
	var total int64

	query := r.db.WithContext(ctx).
		Where("user_id = ? AND is_deleted = ? AND (chat_id NOT LIKE ? OR chat_id IS NULL)", userID, false, "%@g.us").
		Order("timestamp DESC, id DESC")

	if err := query.Model(&models.CloudChatMessage{}).Count(&total).Error; err != nil {
		return nil, 0, err
	}
	if err := query.Limit(limit).Offset(offset).Find(&messages).Error; err != nil {
		return nil, 0, err
	}
	return messages, total, nil
}

func (r *cloudChatMessageRepository) findDirectMessagesByUserAndChatID(ctx context.Context, userID uint, chatID string, limit, offset int) ([]*models.CloudChatMessage, int64, error) {
	return r.findDirectMessagesByUserAndChatIDAndTimestampRange(ctx, userID, chatID, 0, 0, limit, offset)
}

func (r *cloudChatMessageRepository) findDirectMessagesByUserAndChatIDAndTimestampRange(ctx context.Context, userID uint, chatID string, startTimestamp, endTimestamp int64, limit, offset int) ([]*models.CloudChatMessage, int64, error) {
	var messages []*models.CloudChatMessage
	var total int64

	query := r.db.WithContext(ctx).
		Where("user_id = ? AND chat_id = ? AND is_deleted = ?", userID, chatID, false)
	if startTimestamp > 0 {
		query = query.Where("timestamp >= ?", startTimestamp)
	}
	if endTimestamp > 0 {
		query = query.Where("timestamp <= ?", endTimestamp)
	}
	query = query.Order("timestamp DESC, id DESC")

	if err := query.Model(&models.CloudChatMessage{}).Count(&total).Error; err != nil {
		return nil, 0, err
	}
	if err := query.Limit(limit).Offset(offset).Find(&messages).Error; err != nil {
		return nil, 0, err
	}
	return messages, total, nil
}

func splitGroupChatIDs(chatIDs []string) ([]string, []string) {
	groupChatIDs := make([]string, 0, len(chatIDs))
	directChatIDs := make([]string, 0, len(chatIDs))
	for _, chatID := range chatIDs {
		if isGroupChatID(chatID) {
			groupChatIDs = append(groupChatIDs, chatID)
		} else {
			directChatIDs = append(directChatIDs, chatID)
		}
	}
	return groupChatIDs, directChatIDs
}

func sortMessagesDesc(messages []*models.CloudChatMessage) {
	sort.Slice(messages, func(i, j int) bool {
		if messages[i].Timestamp == messages[j].Timestamp {
			return messages[i].ID > messages[j].ID
		}
		return messages[i].Timestamp > messages[j].Timestamp
	})
}

func sortMessagesAsc(messages []*models.CloudChatMessage) {
	sort.Slice(messages, func(i, j int) bool {
		if messages[i].ChatID == messages[j].ChatID {
			if messages[i].Timestamp == messages[j].Timestamp {
				return messages[i].ID < messages[j].ID
			}
			return messages[i].Timestamp < messages[j].Timestamp
		}
		return messages[i].ChatID < messages[j].ChatID
	})
}

func paginateMessages(messages []*models.CloudChatMessage, limit, offset int) []*models.CloudChatMessage {
	if offset >= len(messages) {
		return []*models.CloudChatMessage{}
	}
	end := offset + limit
	if limit <= 0 || end > len(messages) {
		end = len(messages)
	}
	return messages[offset:end]
}

func paginateChatListItems(items []ChatListItem, limit, offset int) []ChatListItem {
	if offset >= len(items) {
		return []ChatListItem{}
	}
	end := offset + limit
	if limit <= 0 || end > len(items) {
		end = len(items)
	}
	return items[offset:end]
}

// Event handling implementations

// UpdateAckStatus updates the acknowledgment status of a message
// Ack values: 0 = pending, 1 = sent, 2 = received, 3 = read
func (r *cloudChatMessageRepository) UpdateAckStatus(ctx context.Context, userID uint, messageID string, ack int) error {
	now := time.Now().UTC()
	result := r.db.WithContext(ctx).
		Model(&models.CloudChatMessage{}).
		Where("user_id = ? AND message_id = ? AND (chat_id NOT LIKE ? OR chat_id IS NULL)", userID, messageID, "%@g.us").
		Updates(map[string]interface{}{
			"ack":             ack,
			"updated_at":      now,
			"data_updated_at": now,
		})
	if result.Error != nil {
		return result.Error
	}
	if result.RowsAffected > 0 {
		return nil
	}

	var state models.CloudChatMessageUserState
	if err := r.db.WithContext(ctx).
		Where("user_id = ? AND message_id = ?", userID, messageID).
		First(&state).Error; err != nil {
		if err == gorm.ErrRecordNotFound {
			return nil
		}
		return err
	}
	if err := r.db.WithContext(ctx).
		Model(&models.CloudChatMessageUserState{}).
		Where("user_id = ? AND message_id = ?", userID, messageID).
		Updates(map[string]interface{}{
			"ack":             ack,
			"updated_at":      now,
			"data_updated_at": now,
		}).Error; err != nil {
		return err
	}
	return r.db.WithContext(ctx).
		Model(&models.CloudChatMessage{}).
		Where("tenant_id = ? AND message_id = ? AND chat_id = ?", state.TenantID, messageID, state.ChatID).
		Update("ack", ack).Error
}

// MarkAsRevoked marks a message as revoked by changing its type to "revoked"
// This preserves the message history but indicates it was revoked/deleted by user
func (r *cloudChatMessageRepository) MarkAsRevoked(ctx context.Context, userID uint, messageID string, chatType string) error {
	now := time.Now().UTC()
	result := r.db.WithContext(ctx).
		Model(&models.CloudChatMessage{}).
		Where("user_id = ? AND message_id = ? AND (chat_id NOT LIKE ? OR chat_id IS NULL)", userID, messageID, "%@g.us").
		Updates(map[string]interface{}{
			"type":            chatType,
			"data_updated_at": now,
			"updated_at":      now,
		})
	if result.Error != nil {
		return result.Error
	}
	if result.RowsAffected > 0 {
		return nil
	}

	var state models.CloudChatMessageUserState
	if err := r.db.WithContext(ctx).
		Where("user_id = ? AND message_id = ?", userID, messageID).
		First(&state).Error; err != nil {
		if err == gorm.ErrRecordNotFound {
			return nil
		}
		return err
	}
	if err := r.db.WithContext(ctx).
		Model(&models.CloudChatMessageUserState{}).
		Where("user_id = ? AND message_id = ?", userID, messageID).
		Updates(map[string]interface{}{
			"data_updated_at": now,
			"updated_at":      now,
		}).Error; err != nil {
		return err
	}
	return r.db.WithContext(ctx).
		Model(&models.CloudChatMessage{}).
		Where("tenant_id = ? AND message_id = ? AND chat_id = ?", state.TenantID, messageID, state.ChatID).
		Updates(map[string]interface{}{
			"type":            chatType,
			"data_updated_at": now,
		}).Error
}

// FindByMessageIDs finds multiple messages by their IDs for a specific user
func (r *cloudChatMessageRepository) FindByMessageIDs(ctx context.Context, userID uint, messageIDs []string) ([]*models.CloudChatMessage, error) {
	if len(messageIDs) == 0 {
		return []*models.CloudChatMessage{}, nil
	}

	var directMessages []*models.CloudChatMessage
	if err := r.db.WithContext(ctx).
		Where("user_id = ? AND message_id IN ? AND is_deleted = ? AND (chat_id NOT LIKE ? OR chat_id IS NULL)", userID, messageIDs, false, "%@g.us").
		Find(&directMessages).Error; err != nil {
		return nil, err
	}

	var states []*models.CloudChatMessageUserState
	if err := r.db.WithContext(ctx).
		Where("user_id = ? AND message_id IN ? AND is_deleted = ?", userID, messageIDs, false).
		Find(&states).Error; err != nil {
		return nil, err
	}
	groupMessages, err := r.hydrateMessagesForUserStates(ctx, states)
	if err != nil {
		return nil, err
	}
	return append(directMessages, groupMessages...), nil
}
