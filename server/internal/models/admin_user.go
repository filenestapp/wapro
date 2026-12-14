package models

import (
	"time"

	"golang.org/x/crypto/bcrypt"
	"gorm.io/gorm"
)

// AdminUser represents an admin user with role-based permissions
type AdminUser struct {
	BaseModel
	TenantID     *uint      `gorm:"index" json:"tenantId,omitempty"`
	Username     string     `gorm:"size:191;uniqueIndex;not null" json:"username"`
	Email        string     `gorm:"size:191;uniqueIndex;not null" json:"email"`
	PasswordHash string     `gorm:"size:255;not null" json:"-"`
	DisplayName  string     `gorm:"size:255" json:"displayName"`
	Role         string     `gorm:"size:50;not null;default:'admin'" json:"role"`
	IsSuperAdmin bool       `gorm:"default:false;index" json:"isSuperAdmin"`
	IsActive     bool       `gorm:"default:true" json:"isActive"`
	LastLoginAt  *time.Time `json:"lastLoginAt"`
	CreatedBy    *uint      `json:"createdBy"`
	UpdatedBy    *uint      `json:"updatedBy"`
	Tenant       *Tenant    `gorm:"foreignKey:TenantID;constraint:OnUpdate:CASCADE,OnDelete:SET NULL" json:"tenant,omitempty"`
}

// AdminRole represents different admin roles with their permissions
type AdminRole struct {
	BaseModel
	TenantID    *uint   `gorm:"index:idx_admin_roles_tenant_name,priority:1" json:"tenantId,omitempty"`
	Name        string  `gorm:"size:50;index:idx_admin_roles_tenant_name,priority:2;not null" json:"name"`
	DisplayName string  `gorm:"size:255;not null" json:"displayName"`
	Description string  `gorm:"type:text" json:"description"`
	Permissions string  `gorm:"type:text" json:"permissions"`
	IsActive    bool    `gorm:"default:true" json:"isActive"`
	Tenant      *Tenant `gorm:"foreignKey:TenantID;constraint:OnUpdate:CASCADE,OnDelete:SET NULL" json:"tenant,omitempty"`
}

// AdminPermission represents individual permissions
type AdminPermission struct {
	BaseModel
	Name        string `gorm:"size:100;uniqueIndex;not null" json:"name"`
	DisplayName string `gorm:"size:255;not null" json:"displayName"`
	Resource    string `gorm:"size:100;not null" json:"resource"`
	Action      string `gorm:"size:50;not null" json:"action"`
	Description string `gorm:"type:text" json:"description"`
}

// AdminSession represents admin login sessions
type AdminSession struct {
	BaseModel
	AdminUserID uint      `gorm:"not null;index" json:"adminUserId"`
	Token       string    `gorm:"size:255;uniqueIndex;not null" json:"-"`
	ExpiresAt   time.Time `gorm:"not null" json:"expiresAt"`
	IPAddress   string    `gorm:"size:45" json:"ipAddress"`
	UserAgent   string    `gorm:"type:text" json:"userAgent"`
	IsActive    bool      `gorm:"default:true" json:"isActive"`
	AdminUser   AdminUser `gorm:"constraint:OnDelete:CASCADE" json:"adminUser,omitempty"`
}

// AdminAPIKey represents a scoped machine credential for admin APIs.
type AdminAPIKey struct {
	BaseModel
	TenantID    *uint      `gorm:"index" json:"tenantId,omitempty"`
	AdminUserID uint       `gorm:"not null;index" json:"adminUserId"`
	Name        string     `gorm:"size:191;not null" json:"name"`
	KeyHash     string     `gorm:"size:64;uniqueIndex;not null" json:"-"`
	KeyPrefix   string     `gorm:"size:32;index;not null" json:"keyPrefix"`
	Permissions string     `gorm:"type:text" json:"permissions"`
	IsActive    bool       `gorm:"default:true;index" json:"isActive"`
	LastUsedAt  *time.Time `json:"lastUsedAt"`
	ExpiresAt   *time.Time `json:"expiresAt"`
	CreatedBy   *uint      `json:"createdBy"`
	UpdatedBy   *uint      `json:"updatedBy"`
	Tenant      *Tenant    `gorm:"foreignKey:TenantID;constraint:OnUpdate:CASCADE,OnDelete:SET NULL" json:"tenant,omitempty"`
	AdminUser   AdminUser  `gorm:"constraint:OnUpdate:CASCADE,OnDelete:CASCADE" json:"adminUser,omitempty"`
}

// SetPassword hashes and sets the password
func (u *AdminUser) SetPassword(password string) error {
	hash, err := bcrypt.GenerateFromPassword([]byte(password), bcrypt.DefaultCost)
	if err != nil {
		return err
	}
	u.PasswordHash = string(hash)
	return nil
}

// CheckPassword verifies the password
func (u *AdminUser) CheckPassword(password string) bool {
	err := bcrypt.CompareHashAndPassword([]byte(u.PasswordHash), []byte(password))
	return err == nil
}

// BeforeCreate hook
func (u *AdminUser) BeforeCreate(tx *gorm.DB) error {
	if u.Role == "super_admin" {
		u.IsSuperAdmin = true
		u.TenantID = nil
	}
	if u.Role == "" {
		u.Role = "admin"
	}
	return nil
}

// TableName for AdminUser
func (AdminUser) TableName() string {
	return "admin_users"
}

// TableName for AdminRole
func (AdminRole) TableName() string {
	return "admin_roles"
}

// TableName for AdminPermission
func (AdminPermission) TableName() string {
	return "admin_permissions"
}

// TableName for AdminSession
func (AdminSession) TableName() string {
	return "admin_sessions"
}

// TableName for AdminAPIKey
func (AdminAPIKey) TableName() string {
	return "admin_api_keys"
}
