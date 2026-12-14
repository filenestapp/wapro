package services

import (
	"context"
	"errors"
	"fmt"

	"github.com/wa-plus/wa-plus-extension/server/internal/models"
	"github.com/wa-plus/wa-plus-extension/server/internal/repositories"
)

type AdminMediaTagService interface {
	ListMediaTags(ctx context.Context, page, limit int, search, tenantID string) ([]models.CloudMediaTag, int64, error)
	GetMediaTag(ctx context.Context, id uint) (*models.CloudMediaTag, error)
	CreateMediaTag(ctx context.Context, create AdminMediaTagCreate) (*models.CloudMediaTag, error)
	UpdateMediaTag(ctx context.Context, id uint, update AdminMediaTagUpdate) (*models.CloudMediaTag, error)
	DeleteMediaTag(ctx context.Context, id uint) error
	GetPopularMediaTags(ctx context.Context, tenantID string, limit int) ([]models.CloudMediaTag, error)
}

type adminMediaTagService struct {
	repo repositories.CloudMediaTagRepository
}

func NewAdminMediaTagService(repo repositories.CloudMediaTagRepository) AdminMediaTagService {
	return &adminMediaTagService{repo: repo}
}

type AdminMediaTagCreate struct {
	Name     string  `json:"name" binding:"required"`
	Color    *string `json:"color"`
	TenantID string  `json:"tenantId" binding:"required"`
	UserID   string  `json:"userId" binding:"required"`
}

type AdminMediaTagUpdate struct {
	Name       *string `json:"name"`
	Color      *string `json:"color"`
	UsageCount *int    `json:"usageCount"`
}

func (s *adminMediaTagService) ListMediaTags(ctx context.Context, page, limit int, search, tenantID string) ([]models.CloudMediaTag, int64, error) {
	return s.repo.ListWithPagination(ctx, page, limit, search, tenantID)
}

func (s *adminMediaTagService) GetMediaTag(ctx context.Context, id uint) (*models.CloudMediaTag, error) {
	return s.repo.FindByID(ctx, id)
}

func (s *adminMediaTagService) CreateMediaTag(ctx context.Context, create AdminMediaTagCreate) (*models.CloudMediaTag, error) {
	// Parse tenant and user IDs from strings
	tenantID, err := parseStringToUint(create.TenantID)
	if err != nil {
		return nil, fmt.Errorf("invalid tenant ID: %w", err)
	}

	userID, err := parseStringToUint(create.UserID)
	if err != nil {
		return nil, fmt.Errorf("invalid user ID: %w", err)
	}

	newTag := &models.CloudMediaTag{
		TenantID:   tenantID,
		UserID:     userID,
		TagID:      generateTagID(), // Implement this function to generate unique tag ID
		Name:       create.Name,
		Color:      "", // Set if provided
		UsageCount: 0,
		Version:    1,
		Source:     "admin",
		IsDeleted:  false,
	}

	if create.Color != nil {
		newTag.Color = *create.Color
	}

	if err := s.repo.Create(ctx, newTag); err != nil {
		return nil, err
	}

	return newTag, nil
}

func (s *adminMediaTagService) UpdateMediaTag(ctx context.Context, id uint, update AdminMediaTagUpdate) (*models.CloudMediaTag, error) {
	existingTag, err := s.repo.FindByID(ctx, id)
	if err != nil {
		return nil, err
	}
	if existingTag == nil {
		return nil, ErrMediaTagNotFound
	}

	// Update fields if provided
	if update.Name != nil {
		existingTag.Name = *update.Name
	}
	if update.Color != nil {
		existingTag.Color = *update.Color
	}
	if update.UsageCount != nil {
		existingTag.UsageCount = *update.UsageCount
	}

	if err := s.repo.Update(ctx, existingTag); err != nil {
		return nil, err
	}

	return existingTag, nil
}

func (s *adminMediaTagService) DeleteMediaTag(ctx context.Context, id uint) error {
	existingTag, err := s.repo.FindByID(ctx, id)
	if err != nil {
		return err
	}
	if existingTag == nil {
		return errors.New("media tag not found")
	}

	return s.repo.Delete(ctx, id)
}

func (s *adminMediaTagService) GetPopularMediaTags(ctx context.Context, tenantID string, limit int) ([]models.CloudMediaTag, error) {
	return s.repo.GetPopularByUsageCount(ctx, tenantID, limit)
}

// Helper function to generate unique tag ID
func generateTagID() string {
	// Implement tag ID generation logic
	// This could use UUID, timestamp, or other unique generation method
	return "tag_" + generateRandomString(16)
}