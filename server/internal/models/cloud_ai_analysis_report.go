package models

import (
	"database/sql/driver"
	"encoding/json"
	"time"

	"gorm.io/gorm"
)

// JSON type for MySQL JSON fields
type JSON json.RawMessage

// Scan implements sql.Scanner interface for MySQL compatibility
func (j *JSON) Scan(value interface{}) error {
	if value == nil {
		*j = nil
		return nil
	}

	switch v := value.(type) {
	case []byte:
		// MySQL driver often returns []byte for JSON fields
		if len(v) == 0 {
			*j = nil
			return nil
		}
		*j = JSON(v)
		return nil
	case string:
		// Sometimes MySQL driver returns string
		if len(v) == 0 {
			*j = nil
			return nil
		}
		*j = JSON(v)
		return nil
	default:
		// For other types, try to marshal and unmarshal
		if tempBytes, err := json.Marshal(value); err == nil {
			*j = JSON(tempBytes)
			return nil
		}
		*j = nil
	}
	return nil
}

// Value implements driver.Valuer interface
func (j JSON) Value() (driver.Value, error) {
	if len(j) == 0 {
		return nil, nil
	}
	return json.RawMessage(j).MarshalJSON()
}

// CloudAIAnalysisReport stores AI analysis reports in the cloud with sync metadata
type CloudAIAnalysisReport struct {
	BaseModel
	TenantID        uint           `gorm:"index" json:"tenantId"`
	UserID          uint           `gorm:"index" json:"userId"`
	ExternalID      string         `gorm:"size:191;uniqueIndex:idx_ai_report_tenant" json:"externalId"` // Unique ID from extension
	Title           string         `gorm:"size:255;not null" json:"title"`
	Description     string         `gorm:"type:text" json:"description"`
	PromptID        string         `gorm:"size:191;index" json:"promptId"`
	PromptName      string         `gorm:"size:255" json:"promptName"`
	PromptType      string         `gorm:"size:50" json:"promptType"`
	Contacts        JSON           `gorm:"type:json" json:"contacts"` // JSON array of contact info
	MessageCount    int            `gorm:"default:0" json:"messageCount"`
	Results         JSON           `gorm:"type:json" json:"results"`         // JSON object with analysis results
	ContactDetails  JSON           `gorm:"type:json" json:"contactDetails"`  // JSON array of detailed contact data
	MarkdownContent string         `gorm:"type:text" json:"markdownContent"` // Markdown formatted analysis content
	Status          string         `gorm:"size:50;default:'completed'" json:"status"`
	Error           string         `gorm:"type:text" json:"error"`
	Version         uint           `json:"version"`
	DeletedAt       gorm.DeletedAt `gorm:"index" json:"deletedAt,omitempty"`
	IsDeleted       bool           `json:"isDeleted"`
	DataUpdatedAt   time.Time      `gorm:"index" json:"dataUpdatedAt"` // Soft delete support
}

func (CloudAIAnalysisReport) TableName() string {
	return "cloud_ai_analysis_reports"
}
