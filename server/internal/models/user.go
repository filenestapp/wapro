package models

import "time"

// User belongs to a tenant and has role-based permissions.
type User struct {
	BaseModel
	TenantID        uint       `gorm:"index;uniqueIndex:idx_user_external_tenant" json:"tenantId"`
	ExternalID      string     `gorm:"size:191;uniqueIndex:idx_user_external_tenant" json:"externalId"`
	Email           string     `gorm:"size:191;uniqueIndex:idx_user_email_tenant" json:"email"`
	Password        string     `json:"-"`
	Role            string     `json:"role"`
	WhatsAppRoleID  *uint      `gorm:"index" json:"whatsappRoleId,omitempty"` // New: Link to WhatsAppRole
	DisplayName     string     `json:"displayName"`
	Phone           string     `json:"phone"`
	Locale          string     `json:"locale"`
	Status          string     `json:"status"`
	Permissions     string     `gorm:"type:text" json:"permissions"` // Deprecated: use role-based permissions
	LastLoginAt     *time.Time `json:"lastLoginAt"`
	ProfileImage    string     `json:"profileImage"`
	AuthToken       string     `gorm:"index" json:"-"`

	// Relationships
	WhatsAppRole *WhatsAppRole `gorm:"foreignKey:WhatsAppRoleID" json:"whatsappRole,omitempty"`
}
