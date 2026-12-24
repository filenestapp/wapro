package models

import (
	"time"

	"gorm.io/datatypes"
)

// CloudKnowledgeEntry stores knowledge base items in the SaaS backend.
type CloudKnowledgeEntry struct {
	BaseModel
	TenantID      uint           `gorm:"index" json:"tenantId"`
	UserID        uint           `gorm:"index;uniqueIndex:uq_cloud_knowledge_entries_user_entry,priority:1" json:"userId"`
	EntryID       string         `gorm:"size:191;uniqueIndex:uq_cloud_knowledge_entries_user_entry,priority:2" json:"entryId"`
	Title         string         `gorm:"type:text" json:"title"`
	Answer        string         `gorm:"type:text" json:"answer"`
	Tags          datatypes.JSON `gorm:"type:json" json:"tags"`
	Version       uint           `json:"version"`
	DataUpdatedAt time.Time      `gorm:"index" json:"dataUpdatedAt"`
	Source        string         `gorm:"size:32" json:"source"`
	AnswerType    string         `gorm:"size:50" json:"answerType"`
	WorkflowID    string         `gorm:"size:191;index" json:"workflowId"`
	IsDeleted     bool           `gorm:"index" json:"isDeleted"`
	LegacyPayload datatypes.JSON `gorm:"column:payload;type:json" json:"-"`
}

func (CloudKnowledgeEntry) TableName() string {
	return "cloud_knowledge_entries"
}
