package db

import (
	"encoding/json"
	"fmt"
	"time"

	"gorm.io/gorm"

	"github.com/wa-plus/wa-plus-extension/server/internal/models"
)

// SeedData populates the database with initial data for development/testing
func SeedData(db *gorm.DB) error {
	// Create default tenant
	tenant := &models.Tenant{
		ExternalID:   "default-tenant",
		Name:         "Default Tenant",
		Locale:       "en-US",
		IsActive:     true,
		BillingEmail: "admin@example.com",
	}

	if err := db.FirstOrCreate(tenant, "external_id = ?", tenant.ExternalID).Error; err != nil {
		return fmt.Errorf("failed to create default tenant: %w", err)
	}

	// Create default user
	user := &models.User{
		TenantID:    tenant.ID,
		ExternalID:  "default-user",
		Email:       "admin@example.com",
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

	// Seed time-based replies
	if err := seedTimeBasedReplies(db, tenant.ID, user.ID); err != nil {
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
		if err := db.FirstOrCreate(&setting, "key = ? AND tenant_id = ? AND user_id = ?", setting.Key, setting.TenantID, setting.UserID).Error; err != nil {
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

func seedTimeBasedReplies(db *gorm.DB, tenantID, userID uint) error {
	return nil
	// Create weekdays (Monday to Friday)
	weekdays, _ := json.Marshal([]int{1, 2, 3, 4, 5})
	weekend, _ := json.Marshal([]int{0, 6})

	replies := []models.CloudTimeBasedReply{
		{
			Name:       "Out of Office",
			StartTime:  "18:00",
			EndTime:    "09:00",
			Message:    "Thank you for your message. Our office hours are 9 AM to 6 PM, Monday to Friday. We'll respond to your message during our next business hours.",
			DaysOfWeek: weekdays,
			Enabled:    false,
			TenantID:   tenantID,
			UserID:     userID,
		},
		{
			Name:       "Weekend Auto-Reply",
			StartTime:  "00:00",
			EndTime:    "23:59",
			Message:    "Thank you for contacting us. We're currently closed for the weekend. We'll get back to you on Monday.",
			DaysOfWeek: weekend, // Sunday and Saturday
			Enabled:    false,
			TenantID:   tenantID,
			UserID:     userID,
		},
	}

	for _, reply := range replies {
		if err := db.FirstOrCreate(&reply, "name = ? AND tenant_id = ? AND user_id = ?", reply.Name, reply.TenantID, reply.UserID).Error; err != nil {
			return fmt.Errorf("failed to create time-based reply %s: %w", reply.Name, err)
		}
	}

	return nil
}

// ClearSeedData removes all seeded data (useful for testing)
func ClearSeedData(db *gorm.DB) error {
	// Delete in reverse order of creation to respect foreign keys
	if err := db.Where("source = ?", "system").Delete(&models.CloudKnowledgeEntry{}).Error; err != nil {
		return err
	}

	if err := db.Where("source = ?", "system").Delete(&models.CloudMessage{}).Error; err != nil {
		return err
	}

	if err := db.Where("key IN ?", []string{
		"autoReplyEnabled", "messageDelay", "batchSize", "notificationsEnabled", "autoSave", "language",
	}).Delete(&models.Setting{}).Error; err != nil {
		return err
	}

	if err := db.Where("name IN ?", []string{
		"Out of Office", "Weekend Auto-Reply",
	}).Delete(&models.CloudTimeBasedReply{}).Error; err != nil {
		return err
	}

	if err := db.Where("external_id = ?", "default-user").Delete(&models.User{}).Error; err != nil {
		return err
	}

	if err := db.Where("external_id = ?", "default-tenant").Delete(&models.Tenant{}).Error; err != nil {
		return err
	}

	return nil
}
