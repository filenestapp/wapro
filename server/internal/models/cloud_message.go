package models

import (
	"time"

	"gorm.io/datatypes"
)

// CloudMessage stores message templates in the SaaS backend.
type CloudMessage struct {
	BaseModel
	TenantID      uint           `gorm:"index" json:"tenantId"`
	UserID        uint           `gorm:"index" json:"userId"`
	MessageID     string         `gorm:"size:191;uniqueIndex:idx_message_tenant" json:"messageId"`
	Template      string         `gorm:"type:text" json:"template"`
	Subject       string         `gorm:"type:text" json:"subject"`
	Content       string         `gorm:"type:text" json:"content"`
	IsActive      bool           `json:"isActive"`
	WorkflowID    string         `gorm:"size:191" json:"workflowId"`
	Version       uint           `json:"version"`
	DataUpdatedAt time.Time      `gorm:"index" json:"dataUpdatedAt"`
	Source        string         `gorm:"size:32" json:"source"`
	IsDeleted     bool           `gorm:"index" json:"isDeleted"`
	LegacyPayload datatypes.JSON `gorm:"column:payload;type:json" json:"-"`
}

func (CloudMessage) TableName() string {
	return "cloud_messages"
}
