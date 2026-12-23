package models

import (
	"time"

	"gorm.io/datatypes"
)

// CloudChatMessage stores WhatsApp chat message data in the SaaS backend.
// A group message is stored once per tenant, a private one once per user. The unique key for that
// uses a generated column that only exists in SQL: see uq_chat_message_owner in server/migrations.
type CloudChatMessage struct {
	BaseModel
	TenantID        uint           `gorm:"index:idx_chat_message_tenant_chat" json:"tenantId"`
	UserID          uint           `gorm:"index" json:"userId"`
	MessageID       string         `gorm:"size:191;index:idx_chat_message_message_id" json:"messageId"`                     // message id from WhatsApp
	ChatID          string         `gorm:"size:191;index:idx_chat_message_tenant_chat,idx_chat_message_chat" json:"chatId"` // chat/conversation id (phone number or group id)
	From            string         `gorm:"size:191;index" json:"from"`
	To              string         `gorm:"size:191;index" json:"to"`
	Body            string         `gorm:"type:mediumtext" json:"body"`
	Type            string         `gorm:"size:32;index" json:"type"`                         // chat, image, video, audio, document, etc.
	Timestamp       int64          `gorm:"index:idx_chat_message_timestamp" json:"timestamp"` // Unix timestamp
	IsFromMe        bool           `gorm:"index" json:"isFromMe"`
	IsMedia         bool           `json:"isMedia"`
	Ack             int            `json:"ack"` // 0: pending, 1: sent, 2: delivered, 3: read
	HasReaction     bool           `json:"hasReaction"`
	IsForwarded     bool           `json:"isForwarded"`
	IsDeleted       bool           `gorm:"index" json:"isDeleted"`
	Extra           datatypes.JSON `gorm:"type:json" json:"extra"` // Store all other fields as JSON
	DataUpdatedAt   time.Time      `gorm:"index" json:"dataUpdatedAt"`
	Version         uint           `json:"version"`
	Source          string         `gorm:"size:32" json:"source"`                 // client or server
	QuotedMessageID string         `gorm:"size:191;index" json:"quotedMessageId"` // referenced/quoted message id
}

func (CloudChatMessage) TableName() string {
	return "cloud_chat_messages"
}
