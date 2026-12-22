package main

import (
	"errors"
	"flag"
	"fmt"
	"log"

	"github.com/go-sql-driver/mysql"

	"github.com/wa-plus/wa-plus-extension/server/internal/config"
	"github.com/wa-plus/wa-plus-extension/server/internal/db"
	"github.com/wa-plus/wa-plus-extension/server/internal/db/migrations"
)

func main() {
	var (
		action = flag.String("action", "", "Action to perform: create-admin, seed, clear-seed, validate")
	)
	// Old instructions run -action=reset -force. Without this flag they end in a usage error.
	flag.Bool("force", false, "Ignored")
	flag.Parse()

	if err := checkAction(*action); err != nil {
		log.Fatal(err)
	}

	// Load configuration
	cfg := config.Load()

	// The same line as in run-migrations.sh, so that the operator can compare the targets.
	target, err := mysql.ParseDSN(cfg.Database.DSN)
	if err != nil {
		log.Fatal("DATABASE_DSN is not valid")
	}
	fmt.Printf("database: %s at %s\n", target.DBName, target.Addr)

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
	case "create-admin":
		// Changes no tables, so it can run at any time. It reports what it did.
		if err := migrations.SeedAdminUser(database); err != nil {
			log.Fatalf("Creating the platform administrator failed: %v", err)
		}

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

	case "clear-seed":
		fmt.Println("Clearing seed data...")
		if err := db.ClearSeedData(database); err != nil {
			log.Fatalf("Failed to clear seed data: %v", err)
		}
		fmt.Println("Seed data cleared successfully")

	}
}

// checkAction runs before the database connection. The schema comes only from server/migrations: what
// GORM would create differs from it and breaks a database that was made from those files.
func checkAction(action string) error {
	switch action {
	case "create-admin", "seed", "clear-seed", "validate":
		return nil
	case "", "migrate", "init", "reset":
		return errors.New("this command no longer changes the schema. To create or update it, run server/scripts/run-migrations.sh. Actions: create-admin, seed, clear-seed, validate")
	}
	return fmt.Errorf("unknown action %q. Actions: create-admin, seed, clear-seed, validate", action)
}
