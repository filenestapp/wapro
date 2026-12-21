package db

import (
	"fmt"

	"gorm.io/gorm"

	"github.com/wa-plus/wa-plus-extension/server/internal/db/migrations"
	"github.com/wa-plus/wa-plus-extension/server/internal/models"
)

// AutoMigrate runs database auto-migration for all models
func AutoMigrate(db *gorm.DB) error {
	// First, run GORM auto-migration for all models
	err := db.AutoMigrate(
		// Core models
		&models.Tenant{},
		&models.User{},
		&models.EmailVerificationCode{},
		&models.AccountEmailBudget{},
		&models.AccountEmailRecovery{}, &models.AccountEmailChange{},

		// Cloud sync models
		&models.CloudContact{},
		&models.CloudMessage{},
		&models.CloudCampaign{},
		&models.CloudTodo{},
		&models.CloudKnowledgeEntry{},
		&models.CloudTimeBasedReply{},
		&models.CloudAction{},
		&models.CloudChatMessage{},
		&models.CloudCallLog{},
		&models.CloudCustomTag{},
		&models.CloudAIPrompt{},
		&models.CloudAIAnalysisReport{},
		&models.CloudPlugin{},
		&models.TenantPublicConfig{},

		// Settings and configurations
		&models.Setting{},

		// Permission and role models
		&models.CommonAction{},
		&models.WhatsAppRole{},
		&models.WhatsAppRolePermission{},
		&models.UserWhatsAppRole{},
		&models.WhatsAppRoleAction{},
		&models.UserAction{},

		// Admin models
		&models.AdminUser{},
		&models.AdminRole{},
		&models.AdminPermission{},
		&models.AdminSession{},
		&models.AdminAPIKey{},

		// WhatsApp message tasks (open API delivery queue)
		&models.WhatsAppMessageTask{},
		&models.WhatsAppMessageTaskFailure{},

		// Commercialization & Stripe billing models
		&models.Plan{},
		&models.Subscription{},
		&models.UsagePeriod{},
		&models.UsageLedger{},
		&models.BillingEvent{},

		// Legacy models
		&models.Log{},
		&models.CustomTag{},
		&models.ExtensionPermission{},
	)

	if err != nil {
		return fmt.Errorf("failed to auto-migrate: %w", err)
	}

	// Run custom data migrations
	if err := migrations.Run(db); err != nil {
		return fmt.Errorf("failed to run custom migrations: %w", err)
	}

	return nil
}

// CreateTables creates all tables if they don't exist
func CreateTables(db *gorm.DB) error {
	return AutoMigrate(db)
}

// DropTables drops all tables (use with caution)
func DropTables(db *gorm.DB) error {
	return db.Migrator().DropTable(
		// New models first (to handle FK constraints)
		&models.ExtensionPermission{},
		&models.EmailVerificationCode{},
		&models.AccountEmailBudget{},
		&models.AccountEmailRecovery{}, &models.AccountEmailChange{},
		&models.CustomTag{},
		&models.UserAction{},
		&models.WhatsAppMessageTask{},
		// Original models
		&models.Log{},
		&models.Setting{},
		&models.CloudTimeBasedReply{},
		&models.CloudKnowledgeEntry{},
		&models.CloudTodo{},
		&models.CloudCampaign{},
		&models.CloudChatMessage{},
		&models.CloudCustomTag{},
		&models.CloudMessage{},
		&models.CloudContact{},
		&models.CloudPlugin{},
		&models.TenantPublicConfig{},
		&models.User{},
		&models.Tenant{},
	)
}

// ResetDatabase drops and recreates all tables
func ResetDatabase(db *gorm.DB) error {
	if err := DropTables(db); err != nil {
		return fmt.Errorf("failed to drop tables: %w", err)
	}
	return CreateTables(db)
}
