package models

// CustomTag represents user-defined tags for contacts (legacy model)
type CustomTag struct {
	BaseModel
	TenantID uint   `gorm:"not null;index" json:"tenantId"`
	UserID   uint   `gorm:"not null;index" json:"userId"`
	Name     string `gorm:"size:100;not null" json:"name"`
	Color    string `gorm:"size:20" json:"color"`
	IsActive bool   `gorm:"default:true" json:"isActive"`

	// Relationships
	Tenant *Tenant `gorm:"foreignKey:TenantID" json:"tenant,omitempty"`
	User   *User   `gorm:"foreignKey:UserID" json:"user,omitempty"`
}

func (CustomTag) TableName() string {
	return "custom_tags"
}
