package models

import (
	"time"

	"gorm.io/gorm"
)

// User belongs to a tenant and has role-based permissions.
type User struct {
	BaseModel
	TenantID        uint       `gorm:"index;uniqueIndex:idx_user_external_tenant" json:"tenantId"`
	ExternalID      string     `gorm:"size:191;uniqueIndex:idx_user_external_tenant" json:"externalId"`
	Email           string     `gorm:"size:191;index:idx_users_email" json:"email"`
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
	EmailVerified   bool       `gorm:"not null;default:false" json:"emailVerified"`
	// JoinedAt is when the user joined the workspace: created there or moved to it.
	JoinedAt *time.Time `json:"-"`
	// GoogleSub is compared exactly (binary collation), like the Google subject itself.
	GoogleSub *string `gorm:"type:varchar(255) COLLATE utf8mb4_bin;uniqueIndex:idx_users_google_sub" json:"-"`
	// CredentialVersion is embedded in extension JWTs as `cv`; bumping it (password reset,
	// account claim) invalidates every token issued for an earlier version.
	CredentialVersion uint `gorm:"not null;default:0" json:"-"`

	// Relationships
	WhatsAppRole *WhatsAppRole `gorm:"foreignKey:WhatsAppRoleID" json:"whatsappRole,omitempty"`
}

// BeforeCreate sets the join time.
func (u *User) BeforeCreate(*gorm.DB) error {
	if u.JoinedAt == nil {
		now := time.Now().Truncate(time.Millisecond)
		u.JoinedAt = &now
	}
	return nil
}

// IsAccountOwner reports whether u is the kind of user that holds a workspace's account email
// (issue #64): role exactly "owner" and a non-empty email. The repositories use the same rule
// in SQL (repositories.AccountOwnerCondition).
func IsAccountOwner(u *User) bool {
	return u != nil && u.Role == "owner" && u.Email != ""
}
