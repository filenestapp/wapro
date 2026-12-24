package services

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"

	"github.com/wa-plus/wa-plus-extension/server/internal/models"
	"github.com/wa-plus/wa-plus-extension/server/internal/repositories"
)

type AdminMediaService interface {
	ListMedia(ctx context.Context, page, limit int, search, tenantID, mediaType string) ([]models.CloudMedia, int64, error)
	GetMedia(ctx context.Context, id uint) (*models.CloudMedia, error)
	CreateMedia(ctx context.Context, create AdminMediaCreate) (*models.CloudMedia, error)
	UpdateMedia(ctx context.Context, id uint, update AdminMediaUpdate) (*models.CloudMedia, error)
	DeleteMedia(ctx context.Context, id uint) error
	GetMediaStats(ctx context.Context, tenantID string) (map[string]interface{}, error)
}

type adminMediaService struct {
	repo  repositories.CloudMediaRepository
	limit StorageLimit
}

func NewAdminMediaService(repo repositories.CloudMediaRepository, limit StorageLimit) AdminMediaService {
	return &adminMediaService{repo: repo, limit: limit}
}

type AdminMediaCreate struct {
	Name         string   `json:"name" binding:"required"`
	OriginalName string   `json:"originalName" binding:"required"`
	Type         string   `json:"type" binding:"required"`
	Size         int64    `json:"size" binding:"required"`
	Url          string   `json:"url" binding:"required"`
	LocalPath    *string  `json:"localPath"`
	MimeType     string   `json:"mimeType" binding:"required"`
	ChatId       *string  `json:"chatId"`
	MessageId    *string  `json:"messageId"`
	Width        *int     `json:"width"`
	Height       *int     `json:"height"`
	Duration     *float64 `json:"duration"`
	Tags         []string `json:"tags"`
	Description  *string  `json:"description"`
	ThumbnailUrl *string  `json:"thumbnailUrl"`
	Checksum     *string  `json:"checksum"`
	TenantID     string   `json:"tenantId" binding:"required"`
	UserID       string   `json:"userId" binding:"required"`
}

type AdminMediaUpdate struct {
	Name         *string  `json:"name"`
	Tags         []string `json:"tags"`
	Description  *string  `json:"description"`
	UsedCount    *int     `json:"usedCount"`
	ThumbnailUrl *string  `json:"thumbnailUrl"`
}

func (s *adminMediaService) ListMedia(ctx context.Context, page, limit int, search, tenantID, mediaType string) ([]models.CloudMedia, int64, error) {
	return s.repo.ListWithPagination(ctx, page, limit, search, tenantID, mediaType)
}

func (s *adminMediaService) GetMedia(ctx context.Context, id uint) (*models.CloudMedia, error) {
	return s.repo.FindByID(ctx, id)
}

func (s *adminMediaService) CreateMedia(ctx context.Context, create AdminMediaCreate) (*models.CloudMedia, error) {
	// Parse tenant and user IDs from strings
	tenantID, err := parseStringToUint(create.TenantID)
	if err != nil {
		return nil, fmt.Errorf("invalid tenant ID: %w", err)
	}

	userID, err := parseStringToUint(create.UserID)
	if err != nil {
		return nil, fmt.Errorf("invalid user ID: %w", err)
	}

	// Validate media type
	if !validateMediaType(create.Type) {
		return nil, ErrInvalidMediaType
	}

	// Convert tags to JSON
	tagsJSON, _ := json.Marshal(create.Tags)

	newMedia := &models.CloudMedia{
		TenantID:     tenantID,
		UserID:       userID,
		MediaID:      generateMediaID(), // Implement this function to generate unique media ID
		Name:         create.Name,
		OriginalName: create.OriginalName,
		Type:         create.Type,
		Size:         create.Size,
		Url:          create.Url,
		MimeType:     create.MimeType,
		Tags:         tagsJSON,
		Description:  "",
		UsedCount:    0,
		Version:      1,
		Source:       "admin",
		IsDeleted:    false,
	}

	// Set optional fields
	if create.LocalPath != nil {
		newMedia.LocalPath = *create.LocalPath
	}
	if create.ChatId != nil {
		newMedia.ChatID = *create.ChatId
	}
	if create.MessageId != nil {
		newMedia.MessageID = *create.MessageId
	}
	if create.Width != nil {
		newMedia.Width = *create.Width
	}
	if create.Height != nil {
		newMedia.Height = *create.Height
	}
	if create.Duration != nil {
		newMedia.Duration = *create.Duration
	}
	if create.Description != nil {
		newMedia.Description = *create.Description
	}
	if create.ThumbnailUrl != nil {
		newMedia.ThumbnailUrl = *create.ThumbnailUrl
	}
	if create.Checksum != nil {
		newMedia.Checksum = *create.Checksum
	}

	if err := s.save(ctx, newMedia); err != nil {
		return nil, err
	}

	return newMedia, nil
}

func (s *adminMediaService) UpdateMedia(ctx context.Context, id uint, update AdminMediaUpdate) (*models.CloudMedia, error) {
	existingMedia, err := s.repo.FindByID(ctx, id)
	if err != nil {
		return nil, err
	}
	if existingMedia == nil {
		return nil, ErrMediaNotFound
	}

	// Update fields if provided
	if update.Name != nil {
		existingMedia.Name = *update.Name
	}
	if update.Tags != nil {
		tagsJSON, _ := json.Marshal(update.Tags)
		existingMedia.Tags = tagsJSON
	}
	if update.Description != nil {
		existingMedia.Description = *update.Description
	}
	if update.UsedCount != nil {
		existingMedia.UsedCount = *update.UsedCount
	}
	if update.ThumbnailUrl != nil {
		existingMedia.ThumbnailUrl = *update.ThumbnailUrl
	}

	if err := s.save(ctx, existingMedia); err != nil {
		return nil, err
	}

	return existingMedia, nil
}

func (s *adminMediaService) save(ctx context.Context, media *models.CloudMedia) error {
	return saveMedia(ctx, s.repo, s.limit, media)
}

func (s *adminMediaService) DeleteMedia(ctx context.Context, id uint) error {
	existingMedia, err := s.repo.FindByID(ctx, id)
	if err != nil {
		return err
	}
	if existingMedia == nil {
		return errors.New("media not found")
	}

	return s.repo.Delete(ctx, existingMedia, nil)
}

func (s *adminMediaService) GetMediaStats(ctx context.Context, tenantID string) (map[string]interface{}, error) {
	return s.repo.GetMediaStats(ctx, tenantID)
}

// Helper function to generate unique media ID
func generateMediaID() string {
	// Implement media ID generation logic
	// This could use UUID, timestamp, or other unique generation method
	return "media_" + generateRandomString(16)
}
