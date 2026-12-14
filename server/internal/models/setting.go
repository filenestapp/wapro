package models

import (
	"time"

	"gorm.io/gorm"
)

type Setting struct {
	ID        uint           `json:"id" gorm:"primaryKey;autoIncrement"`
	TenantID  uint           `json:"tenantId" gorm:"index;not null"`
	UserID    uint           `json:"userId" gorm:"uniqueIndex:idx_user_key;not null"`
	Key       string         `json:"key" gorm:"type:varchar(255);uniqueIndex:idx_user_key;not null"`
	Value     interface{}    `json:"value" gorm:"serializer:json"`
	CreatedAt time.Time      `json:"createdAt"`
	UpdatedAt time.Time      `json:"updatedAt"`
	DeletedAt gorm.DeletedAt `json:"deletedAt,omitempty" gorm:"index"`
}

func (Setting) TableName() string {
	return "settings"
}