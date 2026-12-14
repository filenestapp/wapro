package models

import "encoding/json"

// ExtensionPermission represents user permissions for WhatsApp extension features
type ExtensionPermission struct {
	BaseModel
	TenantID uint   `gorm:"not null;index" json:"tenantId"`
	UserID   uint   `gorm:"not null;index;uniqueIndex:idx_user_permission" json:"userId"`
	// Feature permissions
	SmartReply       bool `gorm:"default:true" json:"smartReply"`
	Translate        bool `gorm:"default:true" json:"translate"`
	Screenshot       bool `gorm:"default:true" json:"screenshot"`
	QuickReply       bool `gorm:"default:true" json:"quickReply"`
	MessageFunctions bool `gorm:"default:true" json:"messageFunctions"`
	// Page permissions as JSON
	PagesJSON string `gorm:"type:text;column:pages" json:"-"`

	// Relationships
	Tenant *Tenant `gorm:"foreignKey:TenantID" json:"tenant,omitempty"`
	User   *User   `gorm:"foreignKey:UserID" json:"user,omitempty"`
}

// Pages returns the pages permissions as map
func (ep *ExtensionPermission) Pages() map[string]bool {
	if ep.PagesJSON == "" {
		return ep.getDefaultPages()
	}

	var pages map[string]bool
	if err := json.Unmarshal([]byte(ep.PagesJSON), &pages); err != nil {
		return ep.getDefaultPages()
	}

	return pages
}

// SetPages sets the pages permissions from map
func (ep *ExtensionPermission) SetPages(pages map[string]bool) error {
	data, err := json.Marshal(pages)
	if err != nil {
		return err
	}
	ep.PagesJSON = string(data)
	return nil
}

// getDefaultPages returns default page permissions
func (ep *ExtensionPermission) getDefaultPages() map[string]bool {
	return map[string]bool{
		"dashboard":     true,
		"contacts":      true,
		"bulk-message":  true,
		"knowledge-base": true,
		"todolist":      true,
		"settings":      true,
	}
}

// PermissionMap returns all permissions in the format expected by extension
func (ep *ExtensionPermission) PermissionMap() map[string]interface{} {
	return map[string]interface{}{
		"smartReply":       ep.SmartReply,
		"translate":        ep.Translate,
		"screenshot":       ep.Screenshot,
		"quickReply":       ep.QuickReply,
		"messageFunctions": ep.MessageFunctions,
		"pages":           ep.Pages(),
	}
}

func (ExtensionPermission) TableName() string {
	return "extension_permissions"
}