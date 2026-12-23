// Command clean-flow-configs applies the current rules for stored flow settings to flows saved
// earlier in cloud_actions. It only counts unless -apply is given, and prints numbers, never settings.
//
//	FLOW_CLEANUP_DSN='user:password@tcp(host:3306)/name' clean-flow-configs
//	FLOW_CLEANUP_DSN=... clean-flow-configs -apply -database name
//
// It reads no .env file and no other setting, so it can't pick up a database by accident. Use -apply
// only when most users have the panel version that keeps these settings on the device, for the same
// reason as CLEAN_STORED_FLOWS (see models.SetCleanStoredFlows), and after a database backup.
package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"io"
	"os"
	"os/signal"
	"syscall"

	mysqldriver "github.com/go-sql-driver/mysql"
	"gorm.io/driver/mysql"
	"gorm.io/gorm"
	gormlogger "gorm.io/gorm/logger"

	"github.com/wa-plus/wa-plus-extension/server/internal/logger"
	"github.com/wa-plus/wa-plus-extension/server/internal/services"
)

func main() {
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	if err := run(ctx, os.Args[1:], os.Getenv("FLOW_CLEANUP_DSN"), os.Stdout); err != nil {
		if !errors.Is(err, flag.ErrHelp) {
			fmt.Fprintln(os.Stderr, err)
		}
		stop()
		os.Exit(1)
	}
}

func run(ctx context.Context, args []string, dsn string, out io.Writer) error {
	flags := flag.NewFlagSet("clean-flow-configs", flag.ContinueOnError)
	apply := flags.Bool("apply", false, "Change the stored flows. Without it nothing is changed")
	name := flags.String("database", "", "Name of the database to change. Required with -apply")
	if err := flags.Parse(args); err != nil {
		return err
	}
	if flags.NArg() > 0 {
		return fmt.Errorf("unexpected argument %q", flags.Arg(0))
	}
	if dsn == "" {
		return errors.New("set FLOW_CLEANUP_DSN to the database to check")
	}
	target, err := mysqldriver.ParseDSN(dsn)
	if err != nil || target.DBName == "" {
		return errors.New("FLOW_CLEANUP_DSN is not valid, or names no database")
	}
	fmt.Fprintf(out, "database: %s at %s\n", target.DBName, target.Addr)
	if *apply && *name != target.DBName {
		return errors.New("nothing was changed: -apply needs -database with the name shown above")
	}

	database, err := gorm.Open(mysql.Open(dsn), &gorm.Config{Logger: gormlogger.Discard})
	if err != nil {
		return fmt.Errorf("could not connect: %s", logger.SafeErrorText(err))
	}
	sqlDB, err := database.DB()
	if err != nil {
		return fmt.Errorf("could not connect: %s", logger.SafeErrorText(err))
	}
	defer sqlDB.Close()

	result, err := services.CleanStoredFlowConfigs(ctx, database, *apply, 200)
	fmt.Fprintf(out, "checked: %d, to clean: %d, cleaned: %d\n", result.Checked, result.Affected, result.Changed)
	if err != nil {
		return fmt.Errorf("stopped early: %s. It is safe to run it again", logger.SafeErrorText(err))
	}
	if !*apply && result.Affected > 0 {
		fmt.Fprintf(out, "Nothing was changed. Run again with -apply -database %s to clean them\n", target.DBName)
	}
	return nil
}
