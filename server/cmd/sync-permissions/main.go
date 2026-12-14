package main

import (
	"context"
	"fmt"
	"log"

	"github.com/joho/godotenv"

	"github.com/wa-plus/wa-plus-extension/server/internal/config"
	"github.com/wa-plus/wa-plus-extension/server/internal/db"
	"github.com/wa-plus/wa-plus-extension/server/internal/services"
)

func main() {
	// Load .env file if it exists
	if err := godotenv.Load(); err != nil {
		log.Printf("Warning: .env file not found")
	}

	// Load configuration
	cfg := config.Load()

	// Connect to database
	database := db.MustConnect(cfg)

	// Get database connection for cleanup
	sqlDB, err := database.DB()
	if err != nil {
		log.Fatalf("Failed to get database connection: %v", err)
	}
	defer sqlDB.Close()

	// Create permission sync service
	permSyncService := services.NewPermissionSyncService(database)

	// Sync permissions
	fmt.Println("=" + repeat("=", 70))
	fmt.Println("  Syncing Admin Permissions from routes_admin.go")
	fmt.Println("=" + repeat("=", 70))
	fmt.Println()

	ctx := context.Background()
	if err := permSyncService.SyncAdminPermissions(ctx); err != nil {
		log.Fatalf("Failed to sync admin permissions: %v", err)
	}

	fmt.Println()
	fmt.Println("=" + repeat("=", 70))
	fmt.Println("  Permission Sync Completed Successfully!")
	fmt.Println("=" + repeat("=", 70))
	fmt.Println()

	// Query and display all permissions
	type PermissionSummary struct {
		Name        string
		DisplayName string
		Resource    string
		Action      string
	}

	var permissions []PermissionSummary
	if err := database.Table("admin_permissions").
		Select("name, display_name, resource, action").
		Order("resource ASC, action ASC").
		Find(&permissions).Error; err != nil {
		log.Printf("Warning: Failed to query permissions: %v", err)
	} else {
		fmt.Printf("Total Permissions in Database: %d\n\n", len(permissions))
		fmt.Printf("%-40s %-30s %-20s %-10s\n", "Permission", "Display Name", "Resource", "Action")
		fmt.Println(repeat("-", 100))

		currentResource := ""
		for _, perm := range permissions {
			if perm.Resource != currentResource {
				if currentResource != "" {
					fmt.Println()
				}
				currentResource = perm.Resource
			}
			fmt.Printf("%-40s %-30s %-20s %-10s\n",
				perm.Name,
				perm.DisplayName,
				perm.Resource,
				perm.Action,
			)
		}
	}
}

func repeat(s string, count int) string {
	result := ""
	for i := 0; i < count; i++ {
		result += s
	}
	return result
}
