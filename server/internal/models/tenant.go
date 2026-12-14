package models

// Tenant represents a customer workspace.
type Tenant struct {
    BaseModel
    AdminUserID  *uint  `gorm:"index" json:"adminUserId"`
    ExternalID   string `gorm:"size:191;uniqueIndex" json:"externalId"`
    Code         string `gorm:"size:32;uniqueIndex;not null" json:"code"`
    Name         string `json:"name"`
    Locale       string `json:"locale"`
    IsActive     bool   `json:"isActive"`
    BillingEmail string `json:"billingEmail"`

    // Relationships
    AdminUser *AdminUser `gorm:"foreignKey:AdminUserID" json:"adminUser,omitempty"`
}

