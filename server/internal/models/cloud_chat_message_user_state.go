package models

import "time"

// CloudChatMessageUserState stores per-WAPro-user state for a globally deduped chat message.
type CloudChatMessageUserState struct {
	BaseModel
	TenantID      uint      `gorm:"uniqueIndex:idx_chat_message_user_state_unique,priority:1;index:idx_chat_message_user_state_chat" json:"tenantId"`
	UserID        uint      `gorm:"uniqueIndex:idx_chat_message_user_state_unique,priority:2;index:idx_chat_message_user_state_chat" json:"userId"`
	MessageID     string    `gorm:"size:191;uniqueIndex:idx_chat_message_user_state_unique,priority:3;index" json:"messageId"`
	ChatID        string    `gorm:"size:191;index:idx_chat_message_user_state_chat" json:"chatId"`
	Timestamp     int64     `gorm:"index:idx_chat_message_user_state_chat" json:"timestamp"`
	IsFromMe      bool      `gorm:"index" json:"isFromMe"`
	Ack           int       `json:"ack"`
	IsDeleted     bool      `gorm:"index" json:"isDeleted"`
	DataUpdatedAt time.Time `gorm:"index" json:"dataUpdatedAt"`
	Version       uint      `json:"version"`
	Source        string    `gorm:"size:32" json:"source"`
}

func (CloudChatMessageUserState) TableName() string {
	return "cloud_chat_message_user_states"
}
