package models

import "gorm.io/datatypes"

// TenantPublicConfig stores tenant-level configuration that can be pushed to
// extension clients as shared defaults.
type TenantPublicConfig struct {
	BaseModel
	TenantID          uint           `gorm:"uniqueIndex;not null" json:"tenantId"`
	Enabled           bool           `gorm:"default:false" json:"enabled"`
	AllowedContactIDs datatypes.JSON `gorm:"type:json" json:"allowedContactIds"`
	AllowedIPs        datatypes.JSON `gorm:"type:json" json:"allowedIps"`
	MessageTemplates  datatypes.JSON `gorm:"type:json" json:"messageTemplates"`
	KnowledgeBase     datatypes.JSON `gorm:"type:json" json:"knowledgeBase"`
	Tasks             datatypes.JSON `gorm:"type:json" json:"tasks"`
	Flows             datatypes.JSON `gorm:"type:json" json:"flows"`
	Plugins           datatypes.JSON `gorm:"type:json" json:"plugins"`
}

func (TenantPublicConfig) TableName() string {
	return "tenant_public_configs"
}
