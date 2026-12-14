package models

// CommonAction represents a common action configuration that can be managed in admin portal
type CommonAction struct {
	BaseModel
	ActionCode  string `gorm:"size:50;not null;unique;index;column:action_id" json:"actionId"`
	Name        string `gorm:"size:100;not null" json:"name"`
	Action      string `gorm:"type:text" json:"action"`
	Icon        string `gorm:"size:50" json:"icon"`
	Label       string `gorm:"size:200" json:"label"`
	Description string `gorm:"size:500" json:"description"`
	Priority    int    `gorm:"default:0" json:"priority"`
	IsActive    bool   `gorm:"default:true" json:"isActive"`
}

func (CommonAction) TableName() string {
	return "common_actions"
}

// WhatsAppRole represents a WhatsApp user role with specific permissions
type WhatsAppRole struct {
	BaseModel
	TenantID    uint   `gorm:"not null;index;uniqueIndex:idx_role_name_tenant" json:"tenantId"`
	Name        string `gorm:"size:100;not null;uniqueIndex:idx_role_name_tenant" json:"name"`
	Description string `gorm:"size:500" json:"description"`
	IsActive    bool   `gorm:"default:true" json:"isActive"`
	IsDefault   bool   `gorm:"default:false" json:"isDefault"`

	// Relationships
	Tenant *Tenant `gorm:"foreignKey:TenantID;constraint:OnUpdate:CASCADE,OnDelete:CASCADE" json:"tenant,omitempty"`
}

func (WhatsAppRole) TableName() string {
	return "whatsapp_roles"
}

// WhatsAppRolePermission represents permission settings for a role
type WhatsAppRolePermission struct {
	BaseModel
	RoleID uint `gorm:"not null;uniqueIndex:idx_role_permission_role" json:"roleId"`
	// Feature permissions
	SmartReply       bool   `gorm:"default:true" json:"smartReply"`
	Translate        bool   `gorm:"default:true" json:"translate"`
	Screenshot       bool   `gorm:"default:true" json:"screenshot"`
	QuickReply       bool   `gorm:"default:true" json:"quickReply"`
	MessageFunctions bool   `gorm:"default:true" json:"messageFunctions"`
	PagesJSON        string `gorm:"type:text;column:pages" json:"-"`
	OperationsJSON   string `gorm:"type:text;column:operations" json:"-"`

	// Foreign key constraints
	Role *WhatsAppRole `gorm:"foreignKey:RoleID;constraint:OnUpdate:CASCADE,OnDelete:CASCADE" json:"-"`
}

func (WhatsAppRolePermission) TableName() string {
	return "whatsapp_role_permissions"
}

// UserWhatsAppRole represents the mapping between users and WhatsApp roles (DEPRECATED - use User.WhatsAppRoleID instead)
type UserWhatsAppRole struct {
	BaseModel
	UserID uint `gorm:"index;not null" json:"userId"`
	RoleID uint `gorm:"index;not null" json:"roleId"`

	// Foreign key constraints
	User *User         `gorm:"foreignKey:UserID;constraint:OnUpdate:CASCADE,OnDelete:CASCADE" json:"-"`
	Role *WhatsAppRole `gorm:"foreignKey:RoleID;constraint:OnUpdate:CASCADE,OnDelete:CASCADE" json:"-"`
}

func (UserWhatsAppRole) TableName() string {
	return "user_whatsapp_roles"
}

// WhatsAppRoleAction represents the mapping between WhatsApp roles and actions
type WhatsAppRoleAction struct {
	BaseModel
	RoleID   uint `gorm:"index;not null" json:"roleId"`
	ActionID uint `gorm:"index;not null" json:"actionId"`
	Checked  int  `gorm:"default:0" json:"checked"` // 0=unchecked, 1=checked by default

	// Foreign key constraints
	Role   *WhatsAppRole `gorm:"foreignKey:RoleID;constraint:OnUpdate:CASCADE,OnDelete:CASCADE" json:"-"`
	Action *CommonAction `gorm:"foreignKey:ActionID;constraint:OnUpdate:CASCADE,OnDelete:CASCADE" json:"-"`
}

func (WhatsAppRoleAction) TableName() string {
	return "whatsapp_role_actions"
}

// UserAction represents user-specific actions/functions configuration (legacy)
type UserAction struct {
	BaseModel
	TenantID    uint   `gorm:"not null;index" json:"tenantId"`
	UserID      uint   `gorm:"not null;index" json:"userId"`
	Name        string `gorm:"size:100;not null" json:"name"`
	Action      string `gorm:"type:text" json:"action"`
	Checked     int    `gorm:"default:0" json:"checked"` // 0 or 1
	Icon        string `gorm:"size:100" json:"icon"`
	Label       string `gorm:"size:255" json:"label"`
	Description string `gorm:"type:text" json:"description"`
	IsActive    bool   `gorm:"default:true" json:"isActive"`

	// Relationships
	Tenant *Tenant `gorm:"foreignKey:TenantID" json:"tenant,omitempty"`
	User   *User   `gorm:"foreignKey:UserID" json:"user,omitempty"`
}

func (UserAction) TableName() string {
	return "user_actions"
}
