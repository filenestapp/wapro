package models

import (
	"time"

	"gorm.io/datatypes"
)

// CloudContact stores the canonical contact data in the SaaS backend.
type CloudContact struct {
	BaseModel
	TenantID          uint           `gorm:"index" json:"tenantId"`
	UserID            uint           `gorm:"index" json:"userId"`
	ContactExternalID string         `gorm:"size:191;uniqueIndex:idx_cloud_contact_external" json:"contactExternalId"`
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
