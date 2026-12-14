package models

import "time"

// CloudMediaTag stores media tags in the cloud with sync metadata
type CloudMediaTag struct {
	BaseModel
	TenantID      uint      `gorm:"index" json:"tenantId"`
	UserID        uint      `gorm:"index" json:"userId"`
	TagID         string    `gorm:"size:191;uniqueIndex:idx_media_tag_tenant" json:"tagId"` // Unique ID from extension
	Name          string    `gorm:"type:varchar(255);not null" json:"name"`
	Color         string    `gorm:"size:20" json:"color"`
	UsageCount    int       `gorm:"default:0" json:"usageCount"`
	Version       uint      `json:"version"`
	DataUpdatedAt time.Time `gorm:"index" json:"dataUpdatedAt"`
	Source        string    `gorm:"size:32" json:"source"`
	IsDeleted     bool      `gorm:"index" json:"isDeleted"`
}

func (CloudMediaTag) TableName() string {
	return "cloud_media_tags"
}

// Relationships
func (c *CloudMediaTag) Tenant() *Tenant {
	return &Tenant{BaseModel: BaseModel{ID: c.TenantID}}
}

func (c *CloudMediaTag) User() *User {
	return &User{BaseModel: BaseModel{ID: c.UserID}}
}