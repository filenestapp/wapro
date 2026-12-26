package models

import (
	"time"

	"gorm.io/datatypes"
)

// CloudCampaign stores campaign data in the SaaS backend.
type CloudCampaign struct {
	BaseModel
	TenantID       uint           `gorm:"index" json:"tenantId"`
	UserID         uint           `gorm:"index;index:idx_cloud_campaigns_user_number,priority:1" json:"userId"`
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
	IsDeleted      bool           `gorm:"index;index:idx_cloud_campaigns_user_number,priority:3" json:"isDeleted"`
	// WhatsAppNumber is the external ID of the seat that stored the campaign. Empty for a seat without a number.
	WhatsAppNumber string `gorm:"column:whatsapp_number;size:191;not null;default:'';index:idx_cloud_campaigns_user_number,priority:2" json:"-"`
	// AssignedDeviceID names the only device that may send the campaign. Empty for a campaign of an older client.
	AssignedDeviceID    string `gorm:"size:64;not null;default:''" json:"-"`
	AssignedDeviceLabel string `gorm:"size:191;not null;default:''" json:"-"`
	// ActiveRunToken names the newest run of the device. It stays after the run, so it also tells that one has started.
	ActiveRunToken    string     `gorm:"size:64;not null;default:''" json:"-"`
	CancelRequestedAt *time.Time `json:"-"`
	// ForceCancelled: ended without an answer of the device, which may still be sending.
	ForceCancelled bool `gorm:"not null;default:false" json:"-"`
	// ControlVersion counts changes of status, device, time and cancel request, ProgressVersion those of the results.
	ControlVersion  uint           `gorm:"not null;default:0" json:"-"`
	ProgressVersion uint           `gorm:"not null;default:0" json:"-"`
	LegacyPayload   datatypes.JSON `gorm:"column:payload;type:json" json:"-"`
}

func (CloudCampaign) TableName() string {
	return "cloud_campaigns"
}
