package models

import "time"

// BaseModel provides created/updated timestamps for all tables.
type BaseModel struct {
    ID        uint      `gorm:"primaryKey" json:"id"`
    CreatedAt time.Time `json:"createdAt"`
    UpdatedAt time.Time `json:"updatedAt"`
}

