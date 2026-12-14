package migrations

import (
	"database/sql"
	"encoding/json"
	"fmt"
	"log"
	"time"

	"gorm.io/datatypes"
	"gorm.io/gorm"

	"github.com/wa-plus/wa-plus-extension/server/internal/models"
)

// OldTimeBasedReply represents the old table structure (time_based_replies)
type OldTimeBasedReply struct {
	ID         uint   `gorm:"primaryKey"`
	Name       string `gorm:"not null"`
	StartTime  string `gorm:"not null"`
	EndTime    string `gorm:"not null"`
	Message    string `gorm:"type:text;not null"`
	DaysOfWeek string `gorm:"type:json"` // Was stored as JSON string
	Enabled    bool   `gorm:"default:true"`
	TenantID   uint   `gorm:"index;not null"`
	UserID     uint   `gorm:"index;not null"`
	CreatedAt  time.Time
	UpdatedAt  time.Time
	DeletedAt  sql.NullTime `gorm:"index"`
}

func (OldTimeBasedReply) TableName() string {
	return "time_based_replies"
}

// MigrateTimeBasedRepliesToCloud migrates data from old time_based_replies table to cloud_time_based_replies
func MigrateTimeBasedRepliesToCloud(db *gorm.DB) error {
	// Check if old table exists
	if !db.Migrator().HasTable(&OldTimeBasedReply{}) {
		log.Println("Old time_based_replies table not found, skipping migration")
		return nil
	}

	// Check if already migrated by looking for records in the new table
	var count int64
	if err := db.Model(&models.CloudTimeBasedReply{}).Count(&count).Error; err == nil && count > 0 {
		log.Println("cloud_time_based_replies already has data, skipping migration")
		return nil
	}

	log.Println("Starting migration from time_based_replies to cloud_time_based_replies...")

	var oldReplies []OldTimeBasedReply
	if err := db.Find(&oldReplies).Error; err != nil {
		return fmt.Errorf("failed to read old time_based_replies: %w", err)
	}

	if len(oldReplies) == 0 {
		log.Println("No data to migrate from time_based_replies")
		return nil
	}

	log.Printf("Found %d records to migrate", len(oldReplies))

	// Migrate each record
	for i, old := range oldReplies {
		// Parse DaysOfWeek from JSON string to []int
		var daysOfWeek []int
		if old.DaysOfWeek != "" {
			if err := json.Unmarshal([]byte(old.DaysOfWeek), &daysOfWeek); err != nil {
				log.Printf("Warning: Failed to parse DaysOfWeek for record %d: %v", old.ID, err)
				daysOfWeek = []int{}
			}
		}

		// Convert []int to JSON for new table
		daysJSON, err := json.Marshal(daysOfWeek)
		if err != nil {
			log.Printf("Warning: Failed to marshal DaysOfWeek for record %d: %v", old.ID, err)
			daysJSON = []byte("[]")
		}

		// Create new CloudTimeBasedReply record
		newReply := models.CloudTimeBasedReply{
			TenantID:      old.TenantID,
			UserID:        old.UserID,
			ReplyID:       fmt.Sprintf("migrated-%d", old.ID), // Generate unique ReplyID
			Name:          old.Name,
			StartTime:     old.StartTime,
			EndTime:       old.EndTime,
			Message:       old.Message,
			DaysOfWeek:    datatypes.JSON(daysJSON),
			Enabled:       old.Enabled,
			Version:       1,
			DataUpdatedAt: old.UpdatedAt,
			Source:        "migration",
			IsDeleted:     old.DeletedAt.Valid,
		}

		// Manually set BaseModel fields
		newReply.ID = 0 // Let database generate new ID
		newReply.CreatedAt = old.CreatedAt
		newReply.UpdatedAt = old.UpdatedAt

		if err := db.Create(&newReply).Error; err != nil {
			return fmt.Errorf("failed to create new record for old ID %d: %w", old.ID, err)
		}

		if (i+1)%10 == 0 || i == len(oldReplies)-1 {
			log.Printf("Migrated %d/%d records", i+1, len(oldReplies))
		}
	}

	log.Printf("Successfully migrated %d records to cloud_time_based_replies", len(oldReplies))

	// Optionally rename old table to keep as backup
	oldTableName := "time_based_replies_backup_" + time.Now().Format("20060102_150405")
	if err := db.Migrator().RenameTable(&OldTimeBasedReply{}, oldTableName); err != nil {
		log.Printf("Warning: Failed to rename old table to %s: %v", oldTableName, err)
	} else {
		log.Printf("Renamed old table to %s", oldTableName)
	}

	return nil
}
