package models

import (
	"time"

	"gorm.io/datatypes"
	"gorm.io/gorm"
)

// Log stores application logs in the database
type Log struct {
	ID        uint           `gorm:"primaryKey" json:"id"`
	Type      string         `gorm:"size:16;not null;index" json:"type"` // 'info', 'warning', 'error'
	Message   string         `gorm:"type:text;not null" json:"message"`
	Data      datatypes.JSON `gorm:"type:json" json:"data,omitempty"`
	TenantID  uint           `gorm:"index;not null" json:"tenantId"`
	UserID    uint           `gorm:"index;not null" json:"userId"`
	Timestamp time.Time      `gorm:"index;not null" json:"timestamp"`
	CreatedAt time.Time      `json:"createdAt"`
	UpdatedAt time.Time      `json:"updatedAt"`
	DeletedAt gorm.DeletedAt `gorm:"index" json:"deletedAt,omitempty"`
}

func (Log) TableName() string {
	return "logs"
}