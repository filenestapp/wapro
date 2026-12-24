package models

import (
	"time"
)

// CloudPlugin represents a plugin configuration stored in the cloud
type CloudPlugin struct {
	BaseModel
	TenantID      uint      `gorm:"index;not null" json:"tenantId"`
	UserID        uint      `gorm:"index;not null" json:"userId"`
	PluginID      string    `gorm:"size:50;not null;index" json:"pluginId"`
	Name          string    `gorm:"size:100;not null" json:"name"`
	Icon          string    `gorm:"size:200" json:"icon"`
	ActionID      string    `gorm:"size:40;not null" json:"actionId"`                         // integration action that fills the card
	SyncActionID  string    `gorm:"size:40;not null;default:''" json:"syncActionId"`          // integration action behind the Sync button, if any
	Scope         string    `gorm:"size:20;not null;default:'all'" json:"scope"`              // all, individual, group
	Position      string    `gorm:"size:20;not null;default:'right-of-name'" json:"position"` // right-of-name, below-name
	Enabled       bool      `gorm:"default:true" json:"enabled"`
	Version       uint      `gorm:"default:1" json:"version"`
	DataUpdatedAt time.Time `gorm:"not null" json:"dataUpdatedAt"`
	Source        string    `gorm:"size:50;default:'extension'" json:"source"`
	IsDeleted     bool      `gorm:"default:false" json:"isDeleted"`

	// Indexes
	Tenant *Tenant `gorm:"foreignKey:TenantID;constraint:OnUpdate:CASCADE,OnDelete:CASCADE" json:"-"`
	User   *User   `gorm:"foreignKey:UserID;constraint:OnUpdate:CASCADE,OnDelete:CASCADE" json:"-"`
}

func (CloudPlugin) TableName() string {
	return "cloud_plugins"
}
