package db

import (
	"log"
	"sync"

	"gorm.io/driver/mysql"
	"gorm.io/gorm"

	"github.com/wa-plus/wa-plus-extension/server/internal/config"
	applogger "github.com/wa-plus/wa-plus-extension/server/internal/logger"
)

var (
	once     sync.Once
	instance *gorm.DB
)

// Connect initializes a singleton Gorm database connection using the supplied config.
func Connect(cfg *config.Config) (*gorm.DB, error) {
	var err error
	once.Do(func() {
		// Use custom GORM logger that outputs to our logger system
		customLogger := applogger.NewGormLogger(applogger.GetLogger())

		gormCfg := &gorm.Config{
			Logger: customLogger,
		}
		db, openErr := gorm.Open(mysql.Open(cfg.Database.DSN), gormCfg)
		if openErr != nil {
			err = openErr
			return
		}

		sqlDB, sqlErr := db.DB()
		if sqlErr != nil {
			err = sqlErr
			return
		}
		sqlDB.SetMaxIdleConns(cfg.Database.MaxIdleConns)
		sqlDB.SetMaxOpenConns(cfg.Database.MaxOpenConns)
		sqlDB.SetConnMaxLifetime(cfg.Database.ConnMaxLifetime)

		instance = db
	})

	return instance, err
}

// MustConnect wraps Connect and panics on failure.
func MustConnect(cfg *config.Config) *gorm.DB {
	db, err := Connect(cfg)
	if err != nil {
		log.Fatalf("failed to connect to database: %v", err)
	}
	return db
}
