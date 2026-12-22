package migrations

import (
	"errors"
	"fmt"
	"log"
	"os"
	"regexp"

	"gorm.io/gorm"

	"github.com/wa-plus/wa-plus-extension/server/internal/models"
)

// initialAdminPasswordEnv holds the password for the first platform administrator.
const initialAdminPasswordEnv = "ADMIN_INITIAL_PASSWORD"

// Only characters that every .env parser and shell keeps as typed, up to the 72 bytes bcrypt accepts.
var initialAdminPassword = regexp.MustCompile(`\A[A-Za-z0-9_-]{12,72}\z`)

// SeedAdminUser creates the first platform administrator when none exists and the operator supplied a
// password. Workspace administrators do not count, because customers create them by registering.
// The password is never logged. The migrate command calls this, the HTTP server does not.
func SeedAdminUser(db *gorm.DB) error {
	var candidates []models.AdminUser
	if err := db.Where("is_super_admin = ? OR role = ?", true, "super_admin").Find(&candidates).Error; err != nil {
		return err
	}
	for _, user := range candidates {
		// MySQL ignores the case of role, sign-in does not.
		if user.IsSuperAdmin || user.Role == "super_admin" {
			log.Println("A platform administrator already exists, skipping")
			return nil
		}
	}

	password := os.Getenv(initialAdminPasswordEnv)
	if password == "" {
		log.Printf("No platform administrator exists and none was created. To create one, set %s and run the migrate command with -action=create-admin.", initialAdminPasswordEnv)
		return nil
	}
	if !initialAdminPassword.MatchString(password) {
		return errors.New(initialAdminPasswordEnv + " must have 12 to 72 characters: only letters A-Z and a-z, digits, - and _")
	}

	adminUser := &models.AdminUser{
		Username:     "admin",
		Email:        "admin@wa-plus.com",
		DisplayName:  "System Administrator",
		Role:         "super_admin",
		IsSuperAdmin: true,
		IsActive:     true,
	}
	var taken int64
	if err := db.Model(&models.AdminUser{}).Where("username = ? OR email = ?", adminUser.Username, adminUser.Email).Count(&taken).Error; err != nil {
		return err
	}
	if taken > 0 {
		return fmt.Errorf("a workspace administrator already uses the user name %q or the email %q, nothing was changed", adminUser.Username, adminUser.Email)
	}
	if err := adminUser.SetPassword(password); err != nil {
		return err
	}
	if err := db.Create(adminUser).Error; err != nil {
		return err
	}

	log.Printf("Created the platform administrator. Remove %s from the environment now.", initialAdminPasswordEnv)
	return nil
}
