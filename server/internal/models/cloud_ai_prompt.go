package models

import (
	"time"

	"gorm.io/gorm"
)

// CloudAIPrompt stores AI prompts in the cloud with sync metadata
type CloudAIPrompt struct {
	BaseModel
	TenantID      uint           `gorm:"index" json:"tenantId"`
	UserID        uint           `gorm:"index" json:"userId"`
	ExternalID    string         `gorm:"size:191;uniqueIndex:idx_ai_prompt_tenant" json:"externalId"` // Unique ID from extension
	Name          string         `gorm:"size:255;not null" json:"name"`
	Content       string         `gorm:"type:text;not null" json:"content"`
	Type          string         `gorm:"size:50;default:'custom'" json:"type"`
	Description   string         `gorm:"type:text" json:"description"`
	IsBuiltIn     bool           `gorm:"default:false" json:"isBuiltIn"`
	IsActive      bool           `gorm:"default:true" json:"isActive"`
	UsageCount    int            `gorm:"default:0" json:"usageCount"`
	Version       uint           `json:"version"`
	DeletedAt     gorm.DeletedAt `gorm:"index" json:"deletedAt,omitempty"`
	IsDeleted     bool           `json:"isDeleted"`
	DataUpdatedAt time.Time      `gorm:"index" json:"dataUpdatedAt"` // Soft delete support
}

func (CloudAIPrompt) TableName() string {
	return "cloud_ai_prompts"
}
