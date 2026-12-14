package models

import (
	"time"

	"gorm.io/datatypes"
)

// CloudCampaign stores campaign data in the SaaS backend.
type CloudCampaign struct {
	BaseModel
	TenantID       uint           `gorm:"index" json:"tenantId"`
	UserID         uint           `gorm:"index" json:"userId"`
	CampaignID     string         `gorm:"size:191;uniqueIndex:idx_campaign_tenant" json:"campaignId"`
	Name           string         `gorm:"size:255" json:"name"`
	MessageID      *string        `gorm:"size:255" json:"messageId"`
	ContactIDs     datatypes.JSON `gorm:"type:json" json:"contactIds"`
	Status         string         `gorm:"size:32" json:"status"`
	ScheduledAt    *time.Time     `json:"scheduledAt"`
	CompletedAt    *time.Time     `json:"completedAt"`
	SuccessCount   int            `json:"successCount"`
	FailedCount    int            `json:"failedCount"`
	MessageContent string         `gorm:"type:text" json:"messageContent"`
	MessageMedia   datatypes.JSON `gorm:"type:json" json:"messageMedia"`
	MessageDelay   int            `json:"messageDelay"`
	FailureReason  string         `gorm:"type:text" json:"failureReason"`
	FailedAt       *time.Time     `json:"failedAt"`
	PausedAt       *time.Time     `json:"pausedAt"`
	ResumedAt      *time.Time     `json:"resumedAt"`
	ContactResults datatypes.JSON `gorm:"type:json" json:"contactResults"`
	Version        uint           `json:"version"`
	DataUpdatedAt  time.Time      `gorm:"index" json:"dataUpdatedAt"`
	Source         string         `gorm:"size:32" json:"source"`
	IsDeleted      bool           `gorm:"index" json:"isDeleted"`
	LegacyPayload  datatypes.JSON `gorm:"column:payload;type:json" json:"-"`
}

func (CloudCampaign) TableName() string {
	return "cloud_campaigns"
}
