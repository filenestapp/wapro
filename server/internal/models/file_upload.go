package models

import (
	"time"
)

// FileUpload is a stored file of a workspace. Files with the same content are stored once.
type FileUpload struct {
	BaseModel
	TenantID uint `gorm:"index" json:"tenantId"`
	// UserID uploaded it first, or again after the others had deleted it. After a deletion that arrived late it can also be
	// the last uploader.
	UserID      uint   `gorm:"index" json:"userId"`
	FileKey     string `gorm:"size:500;index" json:"fileKey"`
	FileName    string `gorm:"size:255" json:"fileName"`
	FileURL     string `gorm:"size:1000" json:"fileUrl"`
	FileSize    int64  `json:"fileSize"`
	Checksum    string `gorm:"size:64;index" json:"checksum"` // SHA-256 hash
	ContentType string `gorm:"size:255" json:"contentType"`
	Folder      string `gorm:"size:255;index" json:"folder"`
	UploadCount int    `gorm:"default:1" json:"uploadCount"` // How many times this file has been uploaded
	// LastUploadAt is also when the storage of a file that is not stored yet was reserved.
	LastUploadAt time.Time `gorm:"index" json:"lastUploadAt"`
	// StoredAt is empty while the file is being stored.
	StoredAt *time.Time `json:"-"`
	// ReleasedAt is when an entry of the file in the media library was deleted. Without another entry the file does
	// not count any more, and is deleted later.
	ReleasedAt *time.Time `json:"-"`
	// DeletingAt is when the deletion was last tried. The file is not used any more from the first time on.
	DeletingAt *time.Time `json:"-"`
}

func (FileUpload) TableName() string {
	return "file_uploads"
}

// FileUploadUser is when a user of the workspace last uploaded a file. An entry that the user deleted comes back only
// after a later upload by the same user, also when others use the file.
type FileUploadUser struct {
	FileUploadID uint      `gorm:"primaryKey;autoIncrement:false"`
	UserID       uint      `gorm:"primaryKey;autoIncrement:false"`
	UploadedAt   time.Time `gorm:"type:datetime(6);not null"`
}

func (FileUploadUser) TableName() string {
	return "file_upload_users"
}
