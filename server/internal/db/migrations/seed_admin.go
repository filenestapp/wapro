package migrations

import (
	"errors"
	"log"
	"os"
	"unicode/utf8"

	"gorm.io/gorm"

	"github.com/wa-plus/wa-plus-extension/server/internal/models"
)

// initialAdminPasswordEnv holds the password for the first administrator of an empty database.
const initialAdminPasswordEnv = "ADMIN_INITIAL_PASSWORD"

// SeedAdminUser creates the first administrator when none exists and the operator supplied a password.
// The password is never logged.
func SeedAdminUser(db *gorm.DB) error {
	var count int64
	if err := db.Model(&models.AdminUser{}).Count(&count).Error; err != nil {
		return err
	}
	if count > 0 {
		log.Println("Admin users already exist, skipping admin user seeding")
		return nil
	}

	password := os.Getenv(initialAdminPasswordEnv)
	if password == "" {
		log.Printf("No admin user exists and none was created. Set %s and restart to create one.", initialAdminPasswordEnv)
		return nil
	}
	// bcrypt accepts at most 72 bytes.
	if utf8.RuneCountInString(password) < 12 || len(password) > 72 {
		return errors.New(initialAdminPasswordEnv + " must have at least 12 characters and at most 72 bytes")
	}

	adminUser := &models.AdminUser{
		Username:     "admin",
		Email:        "admin@wa-plus.com",
		DisplayName:  "System Administrator",
		Role:         "super_admin",
		IsSuperAdmin: true,
		IsActive:     true,
	}
	if err := adminUser.SetPassword(password); err != nil {
		return err
	}
	if err := db.Create(adminUser).Error; err != nil {
		return err
	}

	log.Printf("Created the first admin user. Remove %s from the environment now.", initialAdminPasswordEnv)
	return nil
}
