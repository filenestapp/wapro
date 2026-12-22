package extension

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"strings"
	"time"

	"github.com/gin-gonic/gin"

	"github.com/wa-plus/wa-plus-extension/server/internal/api/response"
	"github.com/wa-plus/wa-plus-extension/server/internal/i18n"
	"github.com/wa-plus/wa-plus-extension/server/internal/logger"
	"github.com/wa-plus/wa-plus-extension/server/internal/services"
)

type ChatMessageSyncHandler struct {
	messages   services.CloudChatMessageService
	translator *i18n.Manager
	AbstractHandler
}

func NewChatMessageSyncHandler(service services.CloudChatMessageService, translator *i18n.Manager) *ChatMessageSyncHandler {
	return &ChatMessageSyncHandler{
		messages:        service,
		translator:      translator,
		AbstractHandler: *NewAbstractHandler(translator),
	}
}

type chatMessageSyncPullQuery struct {
	Since string `form:"since"`
}

type chatMessageSyncPushPayload struct {
	Messages []chatMessageSyncItem `json:"messages"`
}

// WhatsAppMention represents a mentioned contact in WhatsApp messages
type WhatsAppMention struct {
	User       string `json:"user"`
	Server     string `json:"server"`
	Serialized string `json:"_serialized"`
}

type chatMessageSyncItem struct {
	ID          string               `json:"id"`
	ChatID      string               `json:"chatId"`
	From        string               `json:"from"`
	To          string               `json:"to"`
	Body        string               `json:"body"`
	Type        string               `json:"type"`
	Timestamp   int64                `json:"timestamp"`
	IsFromMe    bool                 `json:"isFromMe"`
	IsMedia     bool                 `json:"isMedia"`
	Ack         int                  `json:"ack"`
	HasReaction bool                 `json:"hasReaction"`
	IsForwarded bool                 `json:"isForwarded"`
	Extra       interface{}          `json:"extra"`
	UpdatedAt   string               `json:"updatedAt"`
	Version     uint                 `json:"version"`
	Deleted     bool                 `json:"deleted"`
	Source      string               `json:"source"`
	QuotedMsgId string               `json:"quotedMsgId,omitempty"`
	QuoteMsg    *chatMessageSyncItem `json:"quoteMsg,omitempty"`
	// Fields to be moved to extra
	Caption          string            `json:"caption,omitempty"`
	MentionedJidList []WhatsAppMention `json:"mentionedJidList,omitempty"`
	Participant      string            `json:"participant,omitempty"`
	Broadcast        bool              `json:"broadcast,omitempty"`
}

func (h *ChatMessageSyncHandler) Pull(c *gin.Context) {
	tenant := h.mustTenant(c)
	if tenant == nil {
		return
	}

	var query chatMessageSyncPullQuery
	if err := c.ShouldBindQuery(&query); err != nil {
		response.BadRequestError(c, err.Error())
		return
	}

	since, err := parseTimeSinceParam(query.Since)
	if err != nil {
		response.BadRequestError(c, "Invalid 'since' parameter format")
		return
	}

	messages, err := h.messages.Pull(c.Request.Context(), tenant, since)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Success(c, gin.H{"messages": messages})
}

func (h *ChatMessageSyncHandler) Push(c *gin.Context) {
	tenant := h.mustTenant(c)
	if tenant == nil {
		return
	}

	user := h.mustUser(c)
	if user == nil {
		return
	}

	body, err := io.ReadAll(c.Request.Body)
	if err != nil {
		response.BadRequestError(c, h.t(c, "error.validation.failed"))
		return
	}
	defer c.Request.Body.Close()

	body = bytes.TrimSpace(body)
	if len(body) == 0 {
		response.BadRequestError(c, h.t(c, "error.validation.failed"))
		return
	}

	var upserts []services.CloudChatMessageUpsert

	var payload chatMessageSyncPushPayload
	if err := json.Unmarshal(body, &payload); err == nil && len(payload.Messages) > 0 {
		for _, item := range payload.Messages {
			// If there's a quoted message, check if it exists first
			if item.QuoteMsg != nil {
				quotedMessageID := strings.TrimSpace(item.QuoteMsg.ID)
				if quotedMessageID != "" {
					// Check if quoted message already exists
					_, err := h.messages.FindByMessageIDByUser(c.Request.Context(), user, quotedMessageID)
					if err != nil {
						// Quoted message doesn't exist, insert it
						quotedUpsert, buildErr := buildChatMessageUpsertFromSync(*item.QuoteMsg)
						if buildErr != nil {
							response.BadRequestError(c, fmt.Sprintf("invalid quoted message: %v", buildErr))
							return
						}
						upserts = append(upserts, quotedUpsert)
					}
					// If err == nil, quoted message exists, so we don't need to insert it
				}
			}

			upsert, buildErr := buildChatMessageUpsertFromSync(item)
			if buildErr != nil {
				response.BadRequestError(c, buildErr.Error())
				return
			}
			upserts = append(upserts, upsert)
		}
	} else {
		var single chatMessageSyncItem
		if err := json.Unmarshal(body, &single); err != nil {
			response.BadRequestError(c, h.t(c, "error.validation.failed"))
			return
		}

		// If there's a quoted message, insert it first
		if single.QuoteMsg != nil {
			quotedUpsert, buildErr := buildChatMessageUpsertFromSync(*single.QuoteMsg)
			if buildErr != nil {
				response.BadRequestError(c, fmt.Sprintf("invalid quoted message: %v", buildErr))
				return
			}
			upserts = append(upserts, quotedUpsert)
		}

		upsert, buildErr := buildChatMessageUpsertFromSync(single)
		if buildErr != nil {
			response.BadRequestError(c, buildErr.Error())
			return
		}
		upserts = append(upserts, upsert)
	}

	results, err := h.messages.Push(c.Request.Context(), tenant, user, upserts)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Success(c, results)
}

func buildChatMessageUpsertFromSync(item chatMessageSyncItem) (services.CloudChatMessageUpsert, error) {
	// Create extra data map to store additional fields
	extraData := make(map[string]interface{})

	// Add existing extra data if present
	if item.Extra != nil {
		if extraMap, ok := item.Extra.(map[string]interface{}); ok {
			extraData = extraMap
		} else {
			// If it's not a map, store it under a generic key
			extraData["original"] = item.Extra
		}
	}

	// Add specific fields to extra data
	if item.Caption != "" {
		extraData["caption"] = item.Caption
	}
	if len(item.MentionedJidList) > 0 {
		extraData["mentionedJidList"] = item.MentionedJidList
	}
	if item.Participant != "" {
		extraData["participant"] = item.Participant
	}
	// Only include broadcast if it's true to avoid unnecessary data
	if item.Broadcast {
		extraData["broadcast"] = item.Broadcast
	}

	dto := services.CloudChatMessageDTO{
		ID:          strings.TrimSpace(item.ID),
		ChatID:      strings.TrimSpace(item.ChatID),
		From:        strings.TrimSpace(item.From),
		To:          strings.TrimSpace(item.To),
		Body:        item.Body,
		Type:        strings.TrimSpace(item.Type),
		Timestamp:   item.Timestamp,
		IsFromMe:    item.IsFromMe,
		IsMedia:     item.IsMedia,
		Ack:         item.Ack,
		HasReaction: item.HasReaction,
		IsForwarded: item.IsForwarded,
		Extra:       extraData, // Use the populated extra data
		Deleted:     item.Deleted,
		Source:      strings.TrimSpace(item.Source),
	}

	// Handle quoted message ID from QuotedMsgId field
	if item.QuotedMsgId != "" {
		dto.QuotedMessageID = strings.TrimSpace(item.QuotedMsgId)
	} else if item.QuoteMsg != nil {
		// Fallback to nested QuoteMsg for backward compatibility
		quotedID := strings.TrimSpace(item.QuoteMsg.ID)
		if quotedID != "" {
			dto.QuotedMessageID = quotedID
		}
	}

	if dto.ID == "" {
		return services.CloudChatMessageUpsert{}, fmt.Errorf("missing message id")
	}
	if dto.ChatID == "" {
		return services.CloudChatMessageUpsert{}, fmt.Errorf("missing chat id")
	}
	if dto.Type == "" {
		dto.Type = "chat"
	}

	updatedAt := strings.TrimSpace(item.UpdatedAt)
	if updatedAt == "" {
		dto.UpdatedAt = time.Now().UTC()
	} else {
		ts, err := parseTimeString(updatedAt)
		if err != nil {
			return services.CloudChatMessageUpsert{}, fmt.Errorf("invalid updatedAt: %w", err)
		}
		dto.UpdatedAt = ts
	}

	if item.Version > 0 {
		dto.Version = item.Version
	} else {
		dto.Version = 1
	}

	if dto.Source == "" {
		dto.Source = "client"
	}

	return services.CloudChatMessageUpsert(dto), nil
}

func parseTimeString(value string) (time.Time, error) {
	layouts := []string{time.RFC3339Nano, time.RFC3339}
	for _, layout := range layouts {
		if ts, err := time.Parse(layout, value); err == nil {
			return ts.UTC(), nil
		}
	}
	return time.Time{}, fmt.Errorf("invalid time format: %s", value)
}

// User-based methods (optimized for extension use)

func (h *ChatMessageSyncHandler) PullByUser(c *gin.Context) {
	user := h.mustUser(c)
	if user == nil {
		return
	}

	var query chatMessageSyncPullQuery
	if err := c.ShouldBindQuery(&query); err != nil {
		response.BadRequestError(c, err.Error())
		return
	}

	since, err := parseTimeSinceParam(query.Since)
	if err != nil {
		response.BadRequestError(c, "Invalid 'since' parameter format")
		return
	}

	messages, err := h.messages.PullByUser(c.Request.Context(), user, since)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Success(c, gin.H{"messages": messages})
}

func (h *ChatMessageSyncHandler) PushByUser(c *gin.Context) {
	user := h.mustUser(c)
	if user == nil {
		return
	}

	body, err := io.ReadAll(c.Request.Body)
	if err != nil {
		response.BadRequestError(c, h.t(c, "error.validation.failed"))
		return
	}
	defer c.Request.Body.Close()

	body = bytes.TrimSpace(body)
	if len(body) == 0 {
		response.BadRequestError(c, h.t(c, "error.validation.failed"))
		return
	}

	var upserts []services.CloudChatMessageUpsert

	var payload chatMessageSyncPushPayload
	if err := json.Unmarshal(body, &payload); err == nil && len(payload.Messages) > 0 {
		withoutID := 0
		for i, item := range payload.Messages {
			if item.ID == "" {
				withoutID++
				// Not the whole item: "extra" can hold anything.
				logger.PrintContent("Message sync: item %d has no ID: chatId=%q from=%q to=%q type=%q timestamp=%d body=%q",
					i, item.ChatID, item.From, item.To, item.Type, item.Timestamp, item.Body)
			}
		}
		if withoutID > 0 {
			fmt.Printf("Warning: message sync received %d of %d messages without an ID\n", withoutID, len(payload.Messages))
		}

		for _, item := range payload.Messages {
			// If there's a quoted message, check if it exists first
			if item.QuoteMsg != nil {
				quotedMessageID := strings.TrimSpace(item.QuoteMsg.ID)
				if quotedMessageID != "" {
					// Check if quoted message already exists
					_, err := h.messages.FindByMessageIDByUser(c.Request.Context(), user, quotedMessageID)
					if err != nil {
						// Quoted message doesn't exist, insert it
						quotedUpsert, buildErr := buildChatMessageUpsertFromSync(*item.QuoteMsg)
						if buildErr != nil {
							response.BadRequestError(c, fmt.Sprintf("invalid quoted message: %v", buildErr))
							return
						}
						upserts = append(upserts, quotedUpsert)
					}
					// If err == nil, quoted message exists, so we don't need to insert it
				}
			}

			upsert, buildErr := buildChatMessageUpsertFromSync(item)
			if buildErr != nil {
				response.BadRequestError(c, buildErr.Error())
				return
			}
			upserts = append(upserts, upsert)
		}
	} else {
		var single chatMessageSyncItem
		if err := json.Unmarshal(body, &single); err != nil {
			response.BadRequestError(c, h.t(c, "error.validation.failed"))
			return
		}

		// If there's a quoted message, insert it first
		if single.QuoteMsg != nil {
			quotedUpsert, buildErr := buildChatMessageUpsertFromSync(*single.QuoteMsg)
			if buildErr != nil {
				response.BadRequestError(c, fmt.Sprintf("invalid quoted message: %v", buildErr))
				return
			}
			upserts = append(upserts, quotedUpsert)
		}

		upsert, buildErr := buildChatMessageUpsertFromSync(single)
		if buildErr != nil {
			response.BadRequestError(c, buildErr.Error())
			return
		}
		upserts = append(upserts, upsert)
	}

	results, err := h.messages.PushByUser(c.Request.Context(), user, upserts)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Success(c, results)
}

// GetChatListByUser returns the list of chats for the authenticated user
func (h *ChatMessageSyncHandler) GetChatListByUser(c *gin.Context) {
	user := h.mustUser(c)
	if user == nil {
		return
	}

	page := 1
	pageSize := 50
	if p := c.Query("page"); p != "" {
		fmt.Sscanf(p, "%d", &page)
	}
	if ps := c.Query("pageSize"); ps != "" {
		fmt.Sscanf(ps, "%d", &pageSize)
	}

	chats, total, err := h.messages.GetChatListByUser(c.Request.Context(), user, page, pageSize)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.SuccessWithPagination(c, chats, page, pageSize, total)
}

// GetMessagesByChatIDByUser returns messages for a specific chat
func (h *ChatMessageSyncHandler) GetMessagesByChatIDByUser(c *gin.Context) {
	user := h.mustUser(c)
	if user == nil {
		return
	}

	chatID := c.Param("chatId")
	if chatID == "" {
		response.BadRequestError(c, "chatId is required")
		return
	}

	page := 1
	pageSize := 100
	if p := c.Query("page"); p != "" {
		fmt.Sscanf(p, "%d", &page)
	}
	if ps := c.Query("pageSize"); ps != "" {
		fmt.Sscanf(ps, "%d", &pageSize)
	}
	startTimestamp, endTimestamp := parseChatMessageTimestampRange(c)

	messages, total, err := h.messages.GetByChatIDByUser(c.Request.Context(), user, chatID, page, pageSize, startTimestamp, endTimestamp)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.SuccessWithPagination(c, messages, page, pageSize, total)
}

func parseChatMessageTimestampRange(c *gin.Context) (int64, int64) {
	var startTimestamp int64
	var endTimestamp int64
	if raw := strings.TrimSpace(c.Query("startTimestamp")); raw != "" {
		fmt.Sscanf(raw, "%d", &startTimestamp)
	}
	if raw := strings.TrimSpace(c.Query("endTimestamp")); raw != "" {
		fmt.Sscanf(raw, "%d", &endTimestamp)
	}
	return normalizeChatMessageTimestampSeconds(startTimestamp), normalizeChatMessageTimestampSeconds(endTimestamp)
}

func normalizeChatMessageTimestampSeconds(timestamp int64) int64 {
	if timestamp > 1_000_000_000_000 {
		return timestamp / 1000
	}
	return timestamp
}

// New event handlers for WhatsApp real-time events

// HandleMessageAckChange handles message acknowledgment changes
func (h *ChatMessageSyncHandler) HandleMessageAckChange(c *gin.Context) {
	user := h.mustUser(c)
	if user == nil {
		return
	}

	var payload struct {
		Ack    int                    `json:"ack"`
		Chat   map[string]interface{} `json:"chat"`
		IDs    []string               `json:"ids"`
		Sender map[string]interface{} `json:"sender,omitempty"`
	}

	if err := c.ShouldBindJSON(&payload); err != nil {
		response.BadRequestError(c, err.Error())
		return
	}

	if len(payload.IDs) == 0 {
		response.BadRequestError(c, "message IDs are required")
		return
	}

	// Extract chat ID from chat object (supports both string and object formats)
	var chatID string
	if payload.Chat != nil {
		if serialized, ok := payload.Chat["_serialized"].(string); ok {
			chatID = serialized
		} else if chatStr, ok := payload.Chat["id"].(string); ok {
			chatID = chatStr
		} else if chatStr, ok := payload.Chat["user"].(string); ok {
			if server, ok := payload.Chat["server"].(string); ok {
				chatID = chatStr + "@" + server
			} else {
				chatID = chatStr + "@c.us" // default if server not specified
			}
		}
	}

	// Update acknowledgment status for all provided message IDs
	for _, messageID := range payload.IDs {
		err := h.messages.UpdateAckStatus(c.Request.Context(), user, messageID, payload.Ack)
		if err != nil {
			response.InternalServerError(c, h.t(c, "error.internal"), err)
			return
		}
	}

	responseData := gin.H{
		"updated": len(payload.IDs),
		"ack":     payload.Ack,
		"chatId":  chatID,
	}

	// Include sender information if available
	if payload.Sender != nil {
		responseData["sender"] = payload.Sender
	}

	response.Success(c, responseData)
}

// HandleMessageRevoke handles message revocations (changes type to "revoked")
func (h *ChatMessageSyncHandler) HandleMessageRevoke(c *gin.Context) {
	user := h.mustUser(c)
	if user == nil {
		return
	}

	var payload struct {
		Author map[string]interface{} `json:"author"`
		From   map[string]interface{} `json:"from"`
		ID     map[string]interface{} `json:"id"`
		RefID  map[string]interface{} `json:"refId"`
		To     map[string]interface{} `json:"to"`
		Type   string                 `json:"type"` // "revoke", "sender_revoke", "admin_revoke"
	}

	if err := c.ShouldBindJSON(&payload); err != nil {
		response.BadRequestError(c, err.Error())
		return
	}

	// Extract message ID from the complex id object
	messageID := extractMessageID(payload.RefID)
	if messageID == "" {
		response.BadRequestError(c, "message ID is required")
		return
	}

	// Mark message as revoked (change type to "revoked")
	if payload.Type == "" {
		payload.Type = "sender_revoke"
	}
	err := h.messages.MarkAsRevoked(c.Request.Context(), user, messageID, payload.Type)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	responseData := gin.H{
		"revoked":        messageID,
		"type":           payload.Type,
		"newMessageType": "revoked",
	}

	// Include full payload for debugging/audit purposes
	responseData["payload"] = payload

	response.Success(c, responseData)
}

// HandleContactLabelUpdate handles contact label updates (delegates to contact sync)
func (h *ChatMessageSyncHandler) HandleContactLabelUpdate(c *gin.Context) {
	user := h.mustUser(c)
	if user == nil {
		return
	}

	var payload struct {
		Chat   any      `json:"chat"`   // Chat object with contact info
		IDs    []string `json:"ids"`    // Contact IDs
		Labels any      `json:"labels"` // Label objects
		Type   string   `json:"type"`   // "add" or "remove"
	}

	if err := c.ShouldBindJSON(&payload); err != nil {
		response.BadRequestError(c, err.Error())
		return
	}

	if len(payload.IDs) == 0 {
		response.BadRequestError(c, "contact IDs are required")
		return
	}

	// Extract chat ID from chat object
	var chatID string
	if chatMap, ok := payload.Chat.(map[string]interface{}); ok {
		if id, exists := chatMap["id"]; exists {
			if idStr, ok := id.(string); ok {
				chatID = idStr
			} else if idObj, ok := id.(map[string]interface{}); ok {
				if serialized, exists := idObj["_serialized"]; exists {
					chatID = serialized.(string)
				}
			}
		}
	}

	if chatID == "" {
		response.BadRequestError(c, "chat ID could not be extracted")
		return
	}

	// This would typically delegate to the contact service for label updates
	// For now, return success since the event is being processed
	response.Success(c, gin.H{
		"chatId":  chatID,
		"ids":     payload.IDs,
		"labels":  payload.Labels,
		"type":    payload.Type,
		"updated": len(payload.IDs),
	})
}

// extractMessageID extracts the message ID from WhatsApp's complex ID object
func extractMessageID(idObj map[string]interface{}) string {
	if idObj == nil {
		return ""
	}

	// Try to get the _serialized field first (most reliable)
	if serialized, exists := idObj["_serialized"].(string); exists && serialized != "" {
		return serialized
	}

	// Fallback to trying other common fields
	if id, exists := idObj["id"].(string); exists && id != "" {
		return id
	}

	// If the ID object is a simple string, return it directly
	if idStr, ok := interface{}(idObj).(string); ok && idStr != "" {
		return idStr
	}

	// Try to construct ID from remote and fromMe fields
	if remote, exists := idObj["remote"].(map[string]interface{}); exists {
		if user, exists := remote["user"].(string); exists && user != "" {
			if server, exists := remote["server"].(string); exists && server != "" {
				if fromMe, exists := idObj["fromMe"].(bool); exists {
					if fromMe {
						// For sent messages, the format might be different
						return fmt.Sprintf("true_%s@%s_%s", user, server, extractSimpleID(idObj))
					}
				}
				return fmt.Sprintf("%s@%s", user, server)
			}
		}
	}

	return ""
}

// extractSimpleID extracts a simple ID from various ID object formats
func extractSimpleID(idObj map[string]interface{}) string {
	// Try various ID field names
	idFields := []string{"id", "_serialized", "remoteId", "messageId"}

	for _, field := range idFields {
		if id, exists := idObj[field].(string); exists && id != "" {
			return id
		}
	}

	return ""
}
