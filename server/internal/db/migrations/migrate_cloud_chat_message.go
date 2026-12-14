package migrations

import (
	"github.com/wa-plus/wa-plus-extension/server/internal/models"
	"gorm.io/gorm"
)

func init() {
	migrationsList = append(migrationsList, func(db *gorm.DB) error {
		return db.AutoMigrate(&models.CloudChatMessage{})
	})
}
