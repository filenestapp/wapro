package models

import (
	"time"

	"gorm.io/datatypes"
)

// CloudTimeBasedReply stores time-based auto-reply rules in the SaaS backend.
type CloudTimeBasedReply struct {
	BaseModel
	TenantID      uint           `gorm:"index" json:"tenantId"`
	UserID        uint           `gorm:"index" json:"userId"`
	ReplyID       string         `gorm:"size:191;uniqueIndex:idx_reply_tenant" json:"replyId"`
	Name          string         `gorm:"type:text" json:"name"`
	StartTime     string         `gorm:"size:5" json:"startTime"`     // HH:MM format
	EndTime       string         `gorm:"size:5" json:"endTime"`       // HH:MM format
	Message       string         `gorm:"type:text" json:"message"`
	DaysOfWeek    datatypes.JSON `gorm:"type:json" json:"daysOfWeek"` // Array of weekday numbers (0=Sunday, 6=Saturday)
	Enabled       bool           `json:"enabled"`
	Version       uint           `json:"version"`
	DataUpdatedAt time.Time      `gorm:"index" json:"dataUpdatedAt"`
	Source        string         `json:"source"`
	IsDeleted     bool           `gorm:"index" json:"isDeleted"`
}

func (CloudTimeBasedReply) TableName() string {
	return "cloud_time_based_replies"
}