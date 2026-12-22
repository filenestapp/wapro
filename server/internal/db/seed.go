package db

import (
	"encoding/json"
	"errors"
	"fmt"
	"slices"
	"strings"
	"time"

	"github.com/google/uuid"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"

	"github.com/wa-plus/wa-plus-extension/server/internal/models"
)

const (
	seedTenant = "default-tenant"
	seedUser   = "default-user"
	seedEmail  = "admin@example.com"
)

// SeedData populates the database with initial data for development/testing. It stores all of it or
// nothing, and running it again adds only what is missing.
func SeedData(db *gorm.DB) error {
	return db.Transaction(seedData)
}

func seedData(db *gorm.DB) error {
	// Create default tenant
	tenant := &models.Tenant{
		ExternalID:   seedTenant,
		Code:         uuid.NewString()[:8],
		Name:         "Default Tenant",
		Locale:       "en-US",
		IsActive:     true,
		BillingEmail: seedEmail,
	}

	if err := db.FirstOrCreate(tenant, "external_id = ?", tenant.ExternalID).Error; err != nil {
		return fmt.Errorf("failed to create default tenant: %w", err)
	}
	if err := checkSeedTenant(tenant); err != nil {
		return err
	}
	if tenant.Code == "" { // made by an older version
		if err := db.Model(tenant).Update("code", uuid.NewString()[:8]).Error; err != nil {
			return err
		}
	}

	// Create default user
	user := &models.User{
		TenantID:    tenant.ID,
		ExternalID:  seedUser,
		Email:       seedEmail,
		Role:        "admin",
		DisplayName: "Administrator",
		Locale:      "en-US",
		Status:      "active",
		Permissions: `{"pages": {"contacts": true, "messages": true, "campaigns": true, "todos": true, "knowledge": true}}`,
	}

	if err := db.FirstOrCreate(user, "external_id = ? AND tenant_id = ?", user.ExternalID, user.TenantID).Error; err != nil {
		return fmt.Errorf("failed to create default user: %w", err)
	}

	// Seed default message templates
	if err := seedMessageTemplates(db, tenant.ID, user.ID); err != nil {
		return err
	}

	// Seed default settings
	if err := seedSettings(db, tenant.ID, user.ID); err != nil {
		return err
	}

	// Seed sample knowledge entries
	if err := seedKnowledgeEntries(db, tenant.ID, user.ID); err != nil {
		return err
	}

	return nil
}

func seedMessageTemplates(db *gorm.DB, tenantID, userID uint) error {
	templates := []models.CloudMessage{
		{
			TenantID:      tenantID,
			UserID:        userID,
			MessageID:     "welcome-template",
			Template:      "Welcome",
			Subject:       "Welcome Message",
			Content:       "Welcome to our service! We're glad to have you here.",
			IsActive:      true,
			Version:       1,
			DataUpdatedAt: time.Now(),
			Source:        "system",
		},
		{
			TenantID:      tenantID,
			UserID:        userID,
			MessageID:     "follow-up-template",
			Template:      "Follow Up",
			Subject:       "Follow Up Message",
			Content:       "Just following up on our previous conversation. Please let me know if you need any assistance.",
			IsActive:      true,
			Version:       1,
			DataUpdatedAt: time.Now(),
			Source:        "system",
		},
	}

	for _, template := range templates {
		if err := db.FirstOrCreate(&template, "message_id = ? AND tenant_id = ?", template.MessageID, template.TenantID).Error; err != nil {
			return fmt.Errorf("failed to create message template %s: %w", template.MessageID, err)
		}
	}

	return nil
}

func seedSettings(db *gorm.DB, tenantID, userID uint) error {
	settings := []models.Setting{
		{
			Key:       "autoReplyEnabled",
			Value:     false,
			TenantID:  tenantID,
			UserID:    userID,
			UpdatedAt: time.Now(),
		},
		{
			Key:       "messageDelay",
			Value:     2000,
			TenantID:  tenantID,
			UserID:    userID,
			UpdatedAt: time.Now(),
		},
		{
			Key:       "batchSize",
			Value:     50,
			TenantID:  tenantID,
			UserID:    userID,
			UpdatedAt: time.Now(),
		},
		{
			Key:       "notificationsEnabled",
			Value:     true,
			TenantID:  tenantID,
			UserID:    userID,
			UpdatedAt: time.Now(),
		},
		{
			Key:       "autoSave",
			Value:     true,
			TenantID:  tenantID,
			UserID:    userID,
			UpdatedAt: time.Now(),
		},
		{
			Key:       "language",
			Value:     "en",
			TenantID:  tenantID,
			UserID:    userID,
			UpdatedAt: time.Now(),
		},
	}

	for _, setting := range settings {
		if err := db.FirstOrCreate(&setting, map[string]any{"key": setting.Key, "tenant_id": setting.TenantID, "user_id": setting.UserID}).Error; err != nil {
			return fmt.Errorf("failed to create setting %s: %w", setting.Key, err)
		}
	}

	return nil
}

func seedKnowledgeEntries(db *gorm.DB, tenantID, userID uint) error {
	tags1, _ := json.Marshal([]string{"general", "faq"})
	tags2, _ := json.Marshal([]string{"support", "technical"})

	entries := []models.CloudKnowledgeEntry{
		{
			TenantID:      tenantID,
			UserID:        userID,
			EntryID:       "faq-hours",
			Title:         "Business Hours",
			Answer:        "Our business hours are Monday to Friday, 9 AM to 6 PM. We're closed on weekends and public holidays.",
			Tags:          tags1,
			Version:       1,
			DataUpdatedAt: time.Now(),
			Source:        "system",
		},
		{
			TenantID:      tenantID,
			UserID:        userID,
			EntryID:       "faq-contact",
			Title:         "How to Contact Support",
			Answer:        "You can contact our support team via email at support@example.com or through our live chat on the website.",
			Tags:          tags2,
			Version:       1,
			DataUpdatedAt: time.Now(),
			Source:        "system",
		},
	}

	for _, entry := range entries {
		if err := db.FirstOrCreate(&entry, "entry_id = ? AND tenant_id = ?", entry.EntryID, entry.TenantID).Error; err != nil {
			return fmt.Errorf("failed to create knowledge entry %s: %w", entry.EntryID, err)
		}
	}

	return nil
}

// checkSeedTenant refuses a workspace that has the same external ID but was not made by SeedData.
func checkSeedTenant(tenant *models.Tenant) error {
	if tenant.BillingEmail != seedEmail {
		return fmt.Errorf("the workspace %q was not created by seed; nothing was changed", seedTenant)
	}
	return nil
}

// ClearSeedData removes the workspace that SeedData creates, with its user and sample rows. It is meant
// for a development database: it changes nothing when there is another workspace or any other data.
func ClearSeedData(db *gorm.DB) error {
	return db.Transaction(func(tx *gorm.DB) error {
		locked := func() *gorm.DB { return tx.Clauses(clause.Locking{Strength: "UPDATE"}) }
		var tenants []models.Tenant
		if err := locked().Order("id").Find(&tenants).Error; err != nil {
			return err
		}
		if !slices.ContainsFunc(tenants, func(t models.Tenant) bool { return t.ExternalID == seedTenant }) {
			return nil
		}
		if len(tenants) > 1 {
			return errors.New("the database has other workspaces; nothing was changed")
		}
		tenant := tenants[0]
		if err := checkSeedTenant(&tenant); err != nil {
			return err
		}
		var user models.User
		if err := locked().Where("tenant_id = ? AND external_id = ?", tenant.ID, seedUser).Limit(1).Find(&user).Error; err != nil {
			return err
		}

		if user.ID != 0 {
			seeded := func() *gorm.DB { return tx.Unscoped().Where("tenant_id = ? AND user_id = ?", tenant.ID, user.ID) }
			if err := seeded().Where("entry_id IN ?", []string{"faq-hours", "faq-contact"}).Delete(&models.CloudKnowledgeEntry{}).Error; err != nil {
				return err
			}
			if err := seeded().Where("message_id IN ?", []string{"welcome-template", "follow-up-template"}).Delete(&models.CloudMessage{}).Error; err != nil {
				return err
			}
			if err := seeded().Where(map[string]any{"key": []string{
				"autoReplyEnabled", "messageDelay", "batchSize", "notificationsEnabled", "autoSave", "language",
			}}).Delete(&models.Setting{}).Error; err != nil {
				return err
			}
		}
		// Before the user goes, because some tables delete their rows together with the user.
		if err := refuseOtherData(tx, tenant.ID, user.ID); err != nil {
			return err
		}
		if user.ID != 0 {
			if err := tx.Delete(&user).Error; err != nil {
				return err
			}
		}
		return tx.Delete(&tenant).Error
	})
}

// refuseOtherData fails when a table has rows of the workspace or of its user, found by column name.
func refuseOtherData(tx *gorm.DB, tenantID, userID uint) error {
	var tables []struct{ Name, Columns string }
	if err := tx.Raw("SELECT c.TABLE_NAME AS name, GROUP_CONCAT(c.COLUMN_NAME) AS columns FROM information_schema.COLUMNS c " +
		"JOIN information_schema.TABLES t ON t.TABLE_SCHEMA = c.TABLE_SCHEMA AND t.TABLE_NAME = c.TABLE_NAME " +
		"WHERE c.TABLE_SCHEMA = DATABASE() AND t.TABLE_TYPE = 'BASE TABLE' AND c.DATA_TYPE = 'bigint' " +
		"AND c.COLUMN_NAME IN ('tenant_id', 'user_id') GROUP BY c.TABLE_NAME ORDER BY c.TABLE_NAME").Scan(&tables).Error; err != nil {
		return err
	}
	var used []string
	check := func(table string, query *gorm.DB) error {
		var count int64
		err := query.Table(table).Count(&count).Error
		if count > 0 {
			used = append(used, table)
		}
		return err
	}
	for _, table := range tables {
		owned := tx.Where("1 = 0")
		if strings.Contains(table.Columns, "tenant_id") {
			owned = owned.Or("tenant_id = ?", tenantID)
		}
		if strings.Contains(table.Columns, "user_id") && userID != 0 {
			owned = owned.Or("user_id = ?", userID)
		}
		query := tx.Where(owned)
		if table.Name == "users" {
			query = query.Where("id <> ?", userID)
		}
		if err := check(table.Name, query); err != nil {
			return err
		}
	}
	// Tasks name users in text columns. With a single workspace every task belongs to it.
	if err := check("whats_app_message_tasks", tx); err != nil {
		return err
	}
	if len(used) > 0 {
		return fmt.Errorf("the workspace %q has other data in %s; nothing was changed", seedTenant, strings.Join(used, ", "))
	}
	return nil
}
