package models

import (
	"time"

	"gorm.io/datatypes"
)

// CloudTodo stores todo items in the SaaS backend.
type CloudTodo struct {
	BaseModel
	TenantID      uint           `gorm:"index" json:"tenantId"`
	UserID        uint           `gorm:"index;uniqueIndex:uq_cloud_todos_user_todo,priority:1" json:"userId"`
	TodoID        string         `gorm:"size:191;uniqueIndex:uq_cloud_todos_user_todo,priority:2" json:"todoId"`
	Title         string         `gorm:"type:text" json:"title"`
	Completed     bool           `json:"completed"`
	ContactIDs    datatypes.JSON `gorm:"type:json" json:"contactIds"`
	DueDate       *time.Time     `json:"dueDate"`
	Version       uint           `json:"version"`
	DataUpdatedAt time.Time      `gorm:"index" json:"dataUpdatedAt"`
	Source        string         `gorm:"size:32" json:"source"`
	IsDeleted     bool           `gorm:"index" json:"isDeleted"`
	LegacyPayload datatypes.JSON `gorm:"column:payload;type:json" json:"-"`
	// Auto-execution fields
	AutoExecute      bool           `json:"autoExecute"`
	ExecutionConfig  datatypes.JSON `gorm:"type:json" json:"executionConfig"`
	Executed         bool           `json:"executed"`
	ExecutedAt       *time.Time     `json:"executedAt"`
	ExecutionError   string         `gorm:"type:text" json:"executionError"`
	// Message link field
	MessageID        string         `gorm:"size:191;index" json:"messageId"`
}

func (CloudTodo) TableName() string {
	return "cloud_todos"
}
