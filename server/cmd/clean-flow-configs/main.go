// Command clean-flow-configs applies the current rules for stored flow settings to flows saved
// earlier. It only counts unless -apply is given, and prints numbers, never settings.
//
// Release the panel version that keeps these settings on the device before using -apply. Take a
// database backup first.
package main

import (
	"context"
	"flag"
	"fmt"
	"log"

	"github.com/go-sql-driver/mysql"

	"github.com/wa-plus/wa-plus-extension/server/internal/config"
	"github.com/wa-plus/wa-plus-extension/server/internal/db"
	"github.com/wa-plus/wa-plus-extension/server/internal/services"
)

func main() {
	apply := flag.Bool("apply", false, "Change the stored flows. Without it nothing is changed")
	flag.Parse()
	if flag.NArg() > 0 {
		log.Fatalf("unexpected argument %q", flag.Arg(0))
	}

	cfg := config.Load()
	target, err := mysql.ParseDSN(cfg.Database.DSN)
	if err != nil {
		log.Fatal("DATABASE_DSN is not valid")
	}
	fmt.Printf("database: %s at %s\n", target.DBName, target.Addr)

	database, err := db.Connect(cfg)
	if err != nil {
		log.Fatalf("Failed to connect to database: %v", err)
	}
	sqlDB, err := database.DB()
	if err != nil {
		log.Fatalf("Failed to get underlying sql.DB: %v", err)
	}
	defer sqlDB.Close()

	result, err := services.CleanStoredFlowConfigs(context.Background(), database, *apply, 200)
	fmt.Printf("checked: %d, to clean: %d, cleaned: %d\n", result.Checked, result.Affected, result.Changed)
	if err != nil {
		log.Fatalf("Stopped early: %v. It is safe to run it again", err)
	}
	if !*apply && result.Affected > 0 {
		fmt.Println("Nothing was changed. Run again with -apply to clean them")
	}
}
