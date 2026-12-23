package models

import (
	"time"

	"gorm.io/gorm"
)

// CloudAction represents an action configuration stored in the cloud (for backward compatibility)
type CloudAction struct {
	BaseModel
	TenantID         uint      `gorm:"index;not null" json:"tenantId"`
	UserID           uint      `gorm:"index;not null" json:"userId"`
	ActionID         string    `gorm:"size:50;not null;index" json:"actionId"`
	Name             string    `gorm:"size:100;not null" json:"name"`
	Action           string    `gorm:"type:text" json:"action"`
	Checked          int       `gorm:"default:0" json:"checked"`
	Icon             string    `gorm:"size:50" json:"icon"`
	Label            string    `gorm:"size:200" json:"label"`
	Description      string    `gorm:"size:500" json:"description"`
	IsDefault        bool      `gorm:"default:false" json:"isDefault"`
	Priority         int       `gorm:"default:0" json:"priority"`
	Version          uint      `gorm:"default:1" json:"version"`
	DataUpdatedAt    time.Time `gorm:"not null" json:"dataUpdatedAt"`
	Source           string    `gorm:"size:50;default:'extension'" json:"source"`
	IsDeleted        bool      `gorm:"default:false" json:"isDeleted"`

	// Indexes
	Tenant *Tenant `gorm:"foreignKey:TenantID;constraint:OnUpdate:CASCADE,OnDelete:CASCADE" json:"-"`
	User   *User   `gorm:"foreignKey:UserID;constraint:OnUpdate:CASCADE,OnDelete:CASCADE" json:"-"`
}

func (CloudAction) TableName() string {
	return "cloud_actions"
}

// BeforeSave and AfterFind apply CleanFlowConfig on every route while SetCleanStoredFlows is on. GORM
// does not call BeforeSave for updates from a map or of a single column.
func (a *CloudAction) BeforeSave(*gorm.DB) error {
	a.cleanConfig()
	return nil
}

func (a *CloudAction) AfterFind(*gorm.DB) error {
	a.cleanConfig()
	return nil
}

func (a *CloudAction) cleanConfig() {
	if cleanStoredFlows.Load() {
		a.Action, _ = CleanFlowConfig(a.Action)
	}
}
