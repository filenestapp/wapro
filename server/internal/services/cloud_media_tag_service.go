package services

import (
	"context"
	"errors"
	"time"

	"github.com/wa-plus/wa-plus-extension/server/internal/models"
	"github.com/wa-plus/wa-plus-extension/server/internal/repositories"
)

type CloudMediaTagService interface {
	Sync(ctx context.Context, tenant *models.Tenant, user *models.User, tags []CloudMediaTagDTO) ([]CloudMediaTagDTO, error)
	ListByUser(ctx context.Context, user *models.User) ([]CloudMediaTagDTO, error)
	CreateByUser(ctx context.Context, user *models.User, tag CloudMediaTagDTO) error
	UpdateByUser(ctx context.Context, user *models.User, tag CloudMediaTagDTO) error
	DeleteByUser(ctx context.Context, user *models.User, tagID string) error

	// Sync methods for extension handlers
	Pull(ctx context.Context, tenant *models.Tenant, since time.Time) ([]CloudMediaTagDTO, error)
	Push(ctx context.Context, tenant *models.Tenant, user *models.User, upserts []CloudMediaTagUpsert) (*CloudMediaTagSyncResult, error)
	ListMediaTagsByUserAndSince(ctx context.Context, user *models.User, since time.Time) ([]CloudMediaTagDTO, error)
}

type cloudMediaTagService struct {
	repo repositories.CloudMediaTagRepository
}

func NewCloudMediaTagService(repo repositories.CloudMediaTagRepository) CloudMediaTagService {
	return &cloudMediaTagService{repo: repo}
}

type CloudMediaTagDTO struct {
	ID         string    `json:"id"`
	Name       string    `json:"name"`
	Color      string    `json:"color"`
	UsageCount int       `json:"usageCount"`
	Version    uint      `json:"version"`
	UpdatedAt  time.Time `json:"updatedAt"`
	IsDeleted  bool      `json:"deleted"`
}

type CloudMediaTagUpsert struct {
	ID         string     `json:"id"`
	Name       string     `json:"name"`
	Color      *string    `json:"color"`
	UsageCount *int       `json:"usageCount"`
	UpdatedAt  time.Time  `json:"updatedAt"`
	Version    uint       `json:"version"`
	Deleted    bool       `json:"deleted"`
}

type CloudMediaTagSyncResult struct {
	Created int `json:"created"`
	Updated int `json:"updated"`
	Deleted int `json:"deleted"`
	Errors  int `json:"errors"`
}

func (s *cloudMediaTagService) Sync(ctx context.Context, tenant *models.Tenant, user *models.User, tags []CloudMediaTagDTO) ([]CloudMediaTagDTO, error) {
	// Fetch changes from server
	var serverTags []models.CloudMediaTag
	var err error

	if tenant != nil {
		serverTags, err = s.repo.ListSince(ctx, tenant.ID, time.Time{})
	} else {
		serverTags, err = s.repo.ListSinceByUserID(ctx, user.ID, time.Time{})
	}

	if err != nil {
		return nil, err
	}

	// Create a map of server tags by tagID for quick lookup
	serverTagMap := make(map[string]*models.CloudMediaTag)
	for i := range serverTags {
		serverTagMap[serverTags[i].TagID] = &serverTags[i]
	}

	// Process incoming tags from extension
	for _, incomingTag := range tags {
		serverTag, exists := serverTagMap[incomingTag.ID]

		if !exists {
			// Tag doesn't exist on server, create it
			newTag := &models.CloudMediaTag{
				TenantID:      user.TenantID,
				UserID:        user.ID,
				TagID:         incomingTag.ID,
				Name:          incomingTag.Name,
				Color:         incomingTag.Color,
				UsageCount:    incomingTag.UsageCount,
				Version:       incomingTag.Version,
				DataUpdatedAt: incomingTag.UpdatedAt,
				Source:        "extension",
				IsDeleted:     incomingTag.IsDeleted,
			}
			if err := s.repo.Create(ctx, newTag); err != nil {
				return nil, err
			}
		} else {
			// Tag exists on server, check versions for conflict resolution
			if incomingTag.UpdatedAt.After(serverTag.DataUpdatedAt) {
				// Extension has newer version, update server
				serverTag.Name = incomingTag.Name
				serverTag.Color = incomingTag.Color
				serverTag.UsageCount = incomingTag.UsageCount
				serverTag.Version = incomingTag.Version
				serverTag.DataUpdatedAt = incomingTag.UpdatedAt
				serverTag.IsDeleted = incomingTag.IsDeleted

				if err := s.repo.Update(ctx, serverTag); err != nil {
					return nil, err
				}
			}
		}
	}

	// Fetch all current server tags to return
	var allServerTags []models.CloudMediaTag
	if tenant != nil {
		allServerTags, err = s.repo.ListSince(ctx, tenant.ID, time.Time{})
	} else {
		allServerTags, err = s.repo.ListSinceByUserID(ctx, user.ID, time.Time{})
	}

	if err != nil {
		return nil, err
	}

	// Convert to DTOs
	var result []CloudMediaTagDTO
	for _, tag := range allServerTags {
		result = append(result, CloudMediaTagDTO{
			ID:         tag.TagID,
			Name:       tag.Name,
			Color:      tag.Color,
			UsageCount: tag.UsageCount,
			Version:    tag.Version,
			UpdatedAt:  tag.DataUpdatedAt,
			IsDeleted:  tag.IsDeleted,
		})
	}

	return result, nil
}

func (s *cloudMediaTagService) ListByUser(ctx context.Context, user *models.User) ([]CloudMediaTagDTO, error) {
	tags, err := s.repo.ListSinceByUserID(ctx, user.ID, time.Time{})
	if err != nil {
		return nil, err
	}

	var result []CloudMediaTagDTO
	for _, tag := range tags {
		result = append(result, CloudMediaTagDTO{
			ID:         tag.TagID,
			Name:       tag.Name,
			Color:      tag.Color,
			UsageCount: tag.UsageCount,
			Version:    tag.Version,
			UpdatedAt:  tag.DataUpdatedAt,
			IsDeleted:  tag.IsDeleted,
		})
	}

	return result, nil
}

func (s *cloudMediaTagService) CreateByUser(ctx context.Context, user *models.User, tag CloudMediaTagDTO) error {
	newTag := &models.CloudMediaTag{
		TenantID:      user.TenantID,
		UserID:        user.ID,
		TagID:         tag.ID,
		Name:          tag.Name,
		Color:         tag.Color,
		UsageCount:    tag.UsageCount,
		Version:       tag.Version,
		DataUpdatedAt: tag.UpdatedAt,
		Source:        "user",
		IsDeleted:     tag.IsDeleted,
	}

	return s.repo.Create(ctx, newTag)
}

func (s *cloudMediaTagService) UpdateByUser(ctx context.Context, user *models.User, tag CloudMediaTagDTO) error {
	existingTag, err := s.repo.FindByUserIDAndTagID(ctx, user.ID, tag.ID)
	if err != nil {
		return err
	}
	if existingTag == nil {
		return errors.New("tag not found")
	}

	// PATCH语义：只更新提供的非零值字段
	if tag.Name != "" {
		existingTag.Name = tag.Name
	}
	if tag.Color != "" {
		existingTag.Color = tag.Color
	}

	// UsageCount可以是0，所以我们通过版本字段来判断是否是 intentional update
	if tag.Version > 0 {
		existingTag.UsageCount = tag.UsageCount
		existingTag.Version = tag.Version
	}

	if !tag.UpdatedAt.IsZero() {
		existingTag.DataUpdatedAt = tag.UpdatedAt
	}

	return s.repo.Update(ctx, existingTag)
}

func (s *cloudMediaTagService) DeleteByUser(ctx context.Context, user *models.User, tagID string) error {
	existingTag, err := s.repo.FindByUserIDAndTagID(ctx, user.ID, tagID)
	if err != nil {
		return err
	}
	if existingTag == nil {
		return errors.New("tag not found")
	}

	return s.repo.Delete(ctx, existingTag.ID)
}

func (s *cloudMediaTagService) Pull(ctx context.Context, tenant *models.Tenant, since time.Time) ([]CloudMediaTagDTO, error) {
	tags, err := s.repo.ListSince(ctx, tenant.ID, since)
	if err != nil {
		return nil, err
	}

	var result []CloudMediaTagDTO
	for _, tag := range tags {
		result = append(result, CloudMediaTagDTO{
			ID:         tag.TagID,
			Name:       tag.Name,
			Color:      tag.Color,
			UsageCount: tag.UsageCount,
			Version:    tag.Version,
			UpdatedAt:  tag.DataUpdatedAt,
			IsDeleted:  tag.IsDeleted,
		})
	}

	return result, nil
}

func (s *cloudMediaTagService) Push(ctx context.Context, tenant *models.Tenant, user *models.User, upserts []CloudMediaTagUpsert) (*CloudMediaTagSyncResult, error) {
	result := &CloudMediaTagSyncResult{}

	for _, upsert := range upserts {
		existingTag, err := s.repo.FindByTagID(ctx, tenant.ID, upsert.ID)
		if err != nil {
			result.Errors++
			continue
		}

		if existingTag == nil {
			// Create new tag
			newTag := &models.CloudMediaTag{
				TenantID:      tenant.ID,
				UserID:        user.ID,
				TagID:         upsert.ID,
				Name:          upsert.Name,
				Color:         "", // Will be set below if provided
				UsageCount:    0, // Will be set below if provided
				Version:       upsert.Version,
				DataUpdatedAt: upsert.UpdatedAt,
				Source:        "extension",
				IsDeleted:     upsert.Deleted,
			}

			if upsert.Color != nil {
				newTag.Color = *upsert.Color
			}
			if upsert.UsageCount != nil {
				newTag.UsageCount = *upsert.UsageCount
			}

			if err := s.repo.Create(ctx, newTag); err != nil {
				result.Errors++
				continue
			}
			result.Created++
		} else {
			// Update existing tag
			existingTag.Name = upsert.Name
			existingTag.Version = upsert.Version
			existingTag.DataUpdatedAt = upsert.UpdatedAt
			existingTag.IsDeleted = upsert.Deleted

			if upsert.Color != nil {
				existingTag.Color = *upsert.Color
			}
			if upsert.UsageCount != nil {
				existingTag.UsageCount = *upsert.UsageCount
			}

			if err := s.repo.Update(ctx, existingTag); err != nil {
				result.Errors++
				continue
			}
			result.Updated++
		}
	}

	return result, nil
}

func (s *cloudMediaTagService) ListMediaTagsByUserAndSince(ctx context.Context, user *models.User, since time.Time) ([]CloudMediaTagDTO, error) {
	tags, err := s.repo.ListSinceByUserID(ctx, user.ID, since)
	if err != nil {
		return nil, err
	}

	var result []CloudMediaTagDTO
	for _, tag := range tags {
		result = append(result, CloudMediaTagDTO{
			ID:         tag.TagID,
			Name:       tag.Name,
			Color:      tag.Color,
			UsageCount: tag.UsageCount,
			Version:    tag.Version,
			UpdatedAt:  tag.DataUpdatedAt,
			IsDeleted:  tag.IsDeleted,
		})
	}

	return result, nil
}