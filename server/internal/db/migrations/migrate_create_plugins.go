package migrations

import (
	"fmt"
	"log"
	"time"

	"gorm.io/gorm"

	"github.com/wa-plus/wa-plus-extension/server/internal/models"
)

// CreateCloudPluginsTable creates the cloud_plugins table
func CreateCloudPluginsTable(db *gorm.DB) error {
	log.Println("Creating cloud_plugins table...")

	// Check if table already exists
	if db.Migrator().HasTable(&models.CloudPlugin{}) {
		log.Println("cloud_plugins table already exists, skipping creation")
		return nil
	}

	// Create the table
	if err := db.AutoMigrate(&models.CloudPlugin{}); err != nil {
		return err
	}

	log.Println("Successfully created cloud_plugins table")
	return nil
}

// InitCloudPlugins initializes default plugins if needed
func InitCloudPlugins(db *gorm.DB) error {
	log.Println("Initializing default plugins...")

	// Check if any plugins already exist
	var count int64
	if err := db.Model(&models.CloudPlugin{}).Where("is_deleted = ?", false).Count(&count).Error; err != nil {
		return err
	}

	if count > 0 {
		log.Printf("Found %d existing plugins, skipping initialization", count)
		return nil
	}

	// No default plugins needed for now
	// Plugins are user-configured, not system defaults

	log.Println("Plugin initialization completed")
	return nil
}

// MigratePluginsToCloud migrates from old plugins table (if it exists) to cloud_plugins
func MigratePluginsToCloud(db *gorm.DB) error {
	// Check if old plugins table exists
	oldTableName := "plugins"
	if !db.Migrator().HasTable(oldTableName) {
		log.Println("Old plugins table not found, skipping migration")
		return nil
	}

	// Check if already migrated by looking for records in the new table
	var newCount int64
	if err := db.Model(&models.CloudPlugin{}).Count(&newCount).Error; err == nil && newCount > 0 {
		log.Println("cloud_plugins already has data, skipping migration from old table")
		return nil
	}

	log.Println("Starting migration from plugins to cloud_plugins...")

	// Define old plugin structure
	type OldPlugin struct {
		ID           uint      `gorm:"primaryKey"`
		Name         string    `gorm:"not null"`
		Icon         string    `gorm:"size:200"`
		WebhookURL   string    `gorm:"not null"`
		CredentialID *string   `gorm:"size:100"`
		Scope        string    `gorm:"size:20;not null;default:'all'"`
		Position     string    `gorm:"size:20;not null;default:'right-of-name'"`
		Enabled      bool      `gorm:"default:true"`
		UserID       uint      `gorm:"column:user_id"`
		TenantID     uint      `gorm:"column:tenant_id"`
		CreatedAt    time.Time
		UpdatedAt    time.Time
	}

	// Set table name
	if !db.Migrator().HasTable(oldTableName) {
		log.Println("Old plugins table exists but has no records or check failed")
	}

	var oldPlugins []OldPlugin
	if err := db.Table(oldTableName).Find(&oldPlugins).Error; err != nil {
		return err
	}

	if len(oldPlugins) == 0 {
		log.Println("No data to migrate from plugins table")
		return nil
	}

	log.Printf("Found %d plugins to migrate", len(oldPlugins))

	// Migrate each record
	for i, old := range oldPlugins {
		credentialID := ""
		if old.CredentialID != nil {
			credentialID = *old.CredentialID
		}

		newPlugin := models.CloudPlugin{
			TenantID:      old.TenantID,
			UserID:        old.UserID,
			PluginID:      generatePluginIDFromID(old.ID),
			Name:          old.Name,
			Icon:          old.Icon,
			WebhookUrl:    old.WebhookURL,
			CredentialID:  credentialID,
			Scope:         old.Scope,
			Position:      old.Position,
			Enabled:       old.Enabled,
			Version:       1,
			DataUpdatedAt: old.UpdatedAt,
			Source:        "migration",
			IsDeleted:     false,
		}

		// Set BaseModel fields
		newPlugin.ID = 0
		newPlugin.CreatedAt = old.CreatedAt
		newPlugin.UpdatedAt = old.UpdatedAt

		if err := db.Create(&newPlugin).Error; err != nil {
			log.Printf("Warning: Failed to migrate plugin %d: %v", old.ID, err)
			continue
		}

		if (i+1)%10 == 0 || i == len(oldPlugins)-1 {
			log.Printf("Migrated %d/%d plugins", i+1, len(oldPlugins))
		}
	}

	log.Printf("Successfully migrated %d plugins to cloud_plugins", len(oldPlugins))

	// Rename old table as backup
	backupTableName := "plugins_backup_" + time.Now().Format("20060102_150405")
	if err := db.Migrator().RenameTable(oldTableName, backupTableName); err != nil {
		log.Printf("Warning: Failed to rename old table: %v", err)
	} else {
		log.Printf("Renamed old plugins table to %s", backupTableName)
	}

	return nil
}

// Helper function to generate plugin ID
func generatePluginIDFromID(id uint) string {
	return fmt.Sprintf("plugin_migrated_%d", id)
}

func init() {
	// Register this migration
	// This will be called from the main migrations.Run() function
}
