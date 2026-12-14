package models

// CloudContactMapping maps every known WhatsApp identifier for a contact to the
// canonical cloud_contacts row.
type CloudContactMapping struct {
	BaseModel
	TenantID          uint         `gorm:"index;not null;uniqueIndex:idx_cloud_contact_mapping_lookup" json:"tenantId"`
	UserID            uint         `gorm:"index;not null;uniqueIndex:idx_cloud_contact_mapping_lookup" json:"userId"`
	ContactID         uint         `gorm:"index;not null" json:"contactId"`
	LookupValue       string       `gorm:"size:191;not null;uniqueIndex:idx_cloud_contact_mapping_lookup" json:"lookupValue"`
	LookupType        string       `gorm:"size:32;not null" json:"lookupType"`
	ContactExternalID string       `gorm:"size:191;not null" json:"contactExternalId"`
	Phone             string       `gorm:"size:191" json:"phone"`
	Contact           CloudContact `gorm:"foreignKey:ContactID" json:"contact,omitempty"`
}

func (CloudContactMapping) TableName() string {
	return "cloud_contact_mappings"
}
