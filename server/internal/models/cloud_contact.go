package models

import (
	"time"

	"gorm.io/datatypes"
)

// CloudContact stores the canonical contact data in the SaaS backend.
type CloudContact struct {
	BaseModel
	TenantID          uint           `gorm:"index;not null;uniqueIndex:uq_cloud_contacts_owner_external,priority:1" json:"tenantId"`
	UserID            uint           `gorm:"index;not null;uniqueIndex:uq_cloud_contacts_owner_external,priority:2" json:"userId"`
	ContactExternalID string         `gorm:"size:191;not null;index:idx_cloud_contacts_external_id;uniqueIndex:uq_cloud_contacts_owner_external,priority:3" json:"contactExternalId"`
	ContactInfo       datatypes.JSON `gorm:"type:json" json:"contactInfo"`
	CustomData        datatypes.JSON `gorm:"type:json" json:"customData"`
	Server            string         `gorm:"size:191" json:"server"`
	DisplayName       string         `gorm:"size:191" json:"displayName"`
	Phone             string         `gorm:"size:191" json:"phone"`
	IsActive          bool           `json:"isActive"`
	Version           uint           `json:"version"`
	DataUpdatedAt     time.Time      `gorm:"index" json:"dataUpdatedAt"`
	Source            string         `gorm:"size:32" json:"source"`
	IsDeleted         bool           `gorm:"index" json:"isDeleted"`
	LegacyPayload     datatypes.JSON `gorm:"column:payload;type:json" json:"-"`
}

// TableName customises the table name for CloudContact.
func (CloudContact) TableName() string {
	return "cloud_contacts"
}
