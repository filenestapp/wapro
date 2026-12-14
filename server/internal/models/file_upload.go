package models

import (
	"time"
)

// FileUpload stores information about uploaded files for deduplication
type FileUpload struct {
	BaseModel
	TenantID    uint      `gorm:"index" json:"tenantId"`
	UserID      uint      `gorm:"index" json:"userId"`
	FileKey     string    `gorm:"size:500;index" json:"fileKey"`
	FileName    string    `gorm:"size:255" json:"fileName"`
	FileURL     string    `gorm:"size:1000" json:"fileUrl"`
	FileSize    int64     `json:"fileSize"`
	Checksum    string    `gorm:"size:64;index" json:"checksum"` // SHA-256 hash
	ContentType string   `gorm:"size:255" json:"contentType"`
	Folder      string    `gorm:"size:255;index" json:"folder"`
	UploadCount int       `gorm:"default:1" json:"uploadCount"` // How many times this file has been uploaded
	LastUploadAt time.Time `gorm:"index" json:"lastUploadAt"`
}

func (FileUpload) TableName() string {
	return "file_uploads"
}