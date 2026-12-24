package services

import (
	"gorm.io/gorm"

	"github.com/wa-plus/wa-plus-extension/server/internal/repositories"
)

// BootstrapMediaServices initializes all media-related services
func BootstrapMediaServices(db *gorm.DB, limit StorageLimit) (CloudMediaTagService, CloudMediaService, AdminMediaTagService, AdminMediaService, error) {
	// Initialize repositories
	mediaTagRepo := repositories.NewCloudMediaTagRepository(db)
	mediaRepo := repositories.NewCloudMediaRepository(db)

	// Initialize services
	cloudMediaTagService := NewCloudMediaTagService(mediaTagRepo)
	cloudMediaService := NewCloudMediaService(mediaRepo, limit)
	adminMediaTagService := NewAdminMediaTagService(mediaTagRepo)
	adminMediaService := NewAdminMediaService(mediaRepo, limit)

	return cloudMediaTagService, cloudMediaService, adminMediaTagService, adminMediaService, nil
}

// This file should be used in your main application bootstrap or dependency injection setup
// Example usage:
//
// func setupDependencies(config *config.Config, db *gorm.DB) (api.Dependencies, error) {
//     // ... other service initializations
//
//     cloudMediaTags, cloudMedia, adminMediaTags, adminMedia, err := services.BootstrapMediaServices(db, services.NewStorageLimit(billing))
//     if err != nil {
//         return api.Dependencies{}, err
//     }
//
//     deps := api.Dependencies{
//         // ... other dependencies
//         CloudMediaTags:      cloudMediaTags,
//         CloudMedia:         cloudMedia,
//         AdminMediaTagService: adminMediaTags,
//         AdminMediaService:   adminMedia,
//         Database:           db,
//     }
//
//     return deps, nil
// }