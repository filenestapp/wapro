package models

import "time"

// CloudCustomTag stores custom tags in the cloud with sync metadata
type CloudCustomTag struct {
	BaseModel
	TenantID      uint      `gorm:"index" json:"tenantId"`
	UserID        uint      `gorm:"index" json:"userId"`
	TagID         string    `gorm:"size:191;uniqueIndex:idx_tag_tenant" json:"tagId"` // Unique ID from extension
	Name          string    `gorm:"type:varchar(100)" json:"name"`
	Color         string    `gorm:"size:20" json:"color"`
	Version       uint      `json:"version"`
	DataUpdatedAt time.Time `gorm:"index" json:"dataUpdatedAt"`
	Source        string    `gorm:"size:32" json:"source"`
	IsDeleted     bool      `gorm:"index" json:"isDeleted"`
}

func (CloudCustomTag) TableName() string {
	return "cloud_custom_tags"
}
