package models

import (
	"time"

	"gorm.io/datatypes"
)

// CloudMedia stores media files in the cloud with comprehensive metadata
type CloudMedia struct {
	BaseModel
	TenantID      uint           `gorm:"index" json:"tenantId"`
	UserID        uint           `gorm:"index" json:"userId"`
	MediaID       string         `gorm:"size:191;index" json:"mediaId"` // Unique ID from extension
	Name          string         `gorm:"type:varchar(500);not null" json:"name"`
	OriginalName  string         `gorm:"type:varchar(500);not null" json:"originalName"`
	Type          string         `gorm:"type:enum('image','video','audio','document','other');not null" json:"type"`
	Size          int64          `gorm:"not null" json:"size"`
	Url           string         `gorm:"type:varchar(1000);not null" json:"url"`
	LocalPath     string         `gorm:"type:varchar(1000)" json:"localPath"`
	MimeType      string         `gorm:"type:varchar(255);not null" json:"mimeType"`
	ChatID        string         `gorm:"size:255;index" json:"chatId"`
	MessageID     string         `gorm:"size:255" json:"messageId"`
	Width         int            `json:"width"`
	Height        int            `json:"height"`
	Duration      float64        `json:"duration"`
	Tags          datatypes.JSON `gorm:"type:json" json:"tags"`
	Description   string         `gorm:"type:text" json:"description"`
	UsedCount     int            `gorm:"default:0" json:"usedCount"`
	ThumbnailUrl  string         `gorm:"type:varchar(1000)" json:"thumbnailUrl"`
	Checksum      string         `gorm:"size:64;index" json:"checksum"`
	Version       uint           `json:"version"`
	DataUpdatedAt time.Time      `gorm:"index" json:"dataUpdatedAt"`
	Source        string         `gorm:"size:32" json:"source"`
	IsDeleted     bool           `gorm:"index" json:"isDeleted"`
	RemovedAt     *time.Time     `gorm:"type:datetime(6)" json:"-"` // when it was deleted
}

func (CloudMedia) TableName() string {
	return "cloud_media"
}

// Relationships
func (c *CloudMedia) Tenant() *Tenant {
	return &Tenant{BaseModel: BaseModel{ID: c.TenantID}}
}

func (c *CloudMedia) User() *User {
	return &User{BaseModel: BaseModel{ID: c.UserID}}
}