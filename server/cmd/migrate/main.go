package main

import (
	"flag"
	"fmt"
	"log"
	"os"

	"github.com/wa-plus/wa-plus-extension/server/internal/config"
	"github.com/wa-plus/wa-plus-extension/server/internal/db"
	"github.com/wa-plus/wa-plus-extension/server/internal/db/migrations"
)

func main() {
	var (
		action = flag.String("action", "migrate", "Action to perform: migrate, create-admin, reset, seed, validate")
		force  = flag.Bool("force", false, "Force the action (for reset)")
	)
	flag.Parse()

	// Load configuration
	cfg := config.Load()

	// Connect to database
	database, err := db.Connect(cfg)
	if err != nil {
		log.Fatalf("Failed to connect to database: %v", err)
	}

	sqlDB, err := database.DB()
	if err != nil {
		log.Fatalf("Failed to get underlying sql.DB: %v", err)
	}
	defer sqlDB.Close()

	switch *action {
	case "migrate":
		fmt.Println("Running database migrations...")
		if err := db.AutoMigrate(database); err != nil {
			log.Fatalf("Migration failed: %v", err)
		}
		fmt.Println("Migration completed successfully")

	case "create-admin":
		// Changes no tables, so it can run at any time. It reports what it did.
		if err := migrations.SeedAdminUser(database); err != nil {
			log.Fatalf("Creating the platform administrator failed: %v", err)
		}

	case "reset":
		if !*force {
			fmt.Println("Reset action requires --force flag to prevent accidental data loss")
			os.Exit(1)
		}
		fmt.Println("Resetting database (WARNING: This will delete all data)...")
		if err := db.ResetDatabase(database); err != nil {
			log.Fatalf("Database reset failed: %v", err)
		}
		fmt.Println("Database reset completed successfully")

	case "seed":
		fmt.Println("Seeding database with initial data...")
		if err := db.SeedData(database); err != nil {
			log.Fatalf("Database seeding failed: %v", err)
		}
		fmt.Println("Database seeding completed successfully")

	case "validate":
		fmt.Println("Validating database schema...")
		if err := db.ValidateSchema(database); err != nil {
			log.Fatalf("Schema validation failed: %v", err)
		}
		fmt.Printf("Schema validation successful (version %d)\n", db.GetSchemaVersion())

	case "init":
		fmt.Println("Initializing database...")
		if _, err := db.Initialize(cfg); err != nil {
			log.Fatalf("Database initialization failed: %v", err)
		}
		fmt.Println("Database initialization completed successfully")

	case "clear-seed":
		fmt.Println("Clearing seed data...")
		if err := db.ClearSeedData(database); err != nil {
			log.Fatalf("Failed to clear seed data: %v", err)
		}
		fmt.Println("Seed data cleared successfully")

	default:
		fmt.Printf("Unknown action: %s\n", *action)
		fmt.Println("Available actions: migrate, create-admin, reset, seed, validate, init, clear-seed")
		os.Exit(1)
	}
}
