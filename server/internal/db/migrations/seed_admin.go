package migrations

import (
	"log"

	"gorm.io/gorm"

	"github.com/wa-plus/wa-plus-extension/server/internal/models"
)

// SeedAdminUser creates the initial admin user if no admin users exist
func SeedAdminUser(db *gorm.DB) error {
	// Check if any admin users exist
	var count int64
	if err := db.Model(&models.AdminUser{}).Count(&count).Error; err != nil {
		return err
	}

	// If admin users already exist, skip seeding
	if count > 0 {
		log.Println("Admin users already exist, skipping admin user seeding")
		return nil
	}

	// Create default admin user
	adminUser := &models.AdminUser{
		Username:     "admin",
		Email:        "admin@wa-plus.com",
		DisplayName:  "System Administrator",
		Role:         "super_admin",
		IsSuperAdmin: true,
		IsActive:     true,
	}

	// Set default password: "admin123"
	if err := adminUser.SetPassword("admin123"); err != nil {
		return err
	}

	// Create the admin user
	if err := db.Create(adminUser).Error; err != nil {
		return err
	}

	log.Println("Created default admin user - Username: admin, Password: admin123")
	log.Println("Please change the default password after first login")

	return nil
}
