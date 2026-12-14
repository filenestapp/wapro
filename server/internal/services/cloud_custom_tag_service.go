package services

import (
	"context"
	"time"

	"github.com/wa-plus/wa-plus-extension/server/internal/models"
	"github.com/wa-plus/wa-plus-extension/server/internal/repositories"
)

type CloudCustomTagService interface {
	Sync(ctx context.Context, tenant *models.Tenant, user *models.User, tags []CloudCustomTagDTO) ([]CloudCustomTagDTO, error)
	ListByUser(ctx context.Context, user *models.User) ([]CloudCustomTagDTO, error)
	CreateByUser(ctx context.Context, user *models.User, tag CloudCustomTagDTO) error
	UpdateByUser(ctx context.Context, user *models.User, tag CloudCustomTagDTO) error
	DeleteByUser(ctx context.Context, user *models.User, tagID string) error
}

type cloudCustomTagService struct {
	repo repositories.CloudCustomTagRepository
}

func NewCloudCustomTagService(repo repositories.CloudCustomTagRepository) CloudCustomTagService {
	return &cloudCustomTagService{repo: repo}
}

func (s *cloudCustomTagService) Sync(ctx context.Context, tenant *models.Tenant, user *models.User, tags []CloudCustomTagDTO) ([]CloudCustomTagDTO, error) {

	// Find the earliest dataUpdatedAt from incoming tags
	// var earliestUpdate time.Time
	// for _, tag := range tags {
	// 	if earliestUpdate.IsZero() || tag.DataUpdatedAt.Before(earliestUpdate) {
	// 		earliestUpdate = tag.DataUpdatedAt
	// 	}
	// }

	// Fetch changes from server since the earliest update time
	var serverTags []models.CloudCustomTag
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
	serverTagMap := make(map[string]*models.CloudCustomTag)
	for i := range serverTags {
		serverTagMap[serverTags[i].TagID] = &serverTags[i]
	}

	// Process incoming tags from extension
	for _, incomingTag := range tags {
		serverTag, exists := serverTagMap[incomingTag.ID]

		if !exists {
			// Tag doesn't exist on server, create it
			newTag := &models.CloudCustomTag{
				TenantID:      user.TenantID,
				UserID:        user.ID,
				TagID:         incomingTag.ID,
				Name:          incomingTag.Name,
				Color:         incomingTag.Color,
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
				serverTag.Version = incomingTag.Version
				serverTag.DataUpdatedAt = incomingTag.UpdatedAt
				serverTag.IsDeleted = incomingTag.IsDeleted

				if err := s.repo.Update(ctx, serverTag); err != nil {
					return nil, err
				}
			}
			// If server version is newer or same, don't update
		}
	}

	// Fetch all current server tags to return
	var allServerTags []models.CloudCustomTag
	if tenant != nil {
		allServerTags, err = s.repo.ListSince(ctx, tenant.ID, time.Time{})
	} else {
		allServerTags, err = s.repo.ListSinceByUserID(ctx, user.ID, time.Time{})
	}

	if err != nil {
		return nil, err
	}

	// Convert to DTO
	var result []CloudCustomTagDTO
	for _, tag := range allServerTags {
		result = append(result, CloudCustomTagDTO{
			ID:        tag.TagID,
			Name:      tag.Name,
			Color:     tag.Color,
			Version:   tag.Version,
			UpdatedAt: tag.DataUpdatedAt,
			IsDeleted: tag.IsDeleted,
		})
	}

	return result, nil
}

func (s *cloudCustomTagService) ListByUser(ctx context.Context, user *models.User) ([]CloudCustomTagDTO, error) {
	tags, err := s.repo.ListSinceByUserID(ctx, user.ID, time.Time{})
	if err != nil {
		return nil, err
	}

	var result []CloudCustomTagDTO
	for _, tag := range tags {
		result = append(result, CloudCustomTagDTO{
			ID:        tag.TagID,
			Name:      tag.Name,
			Color:     tag.Color,
			Version:   tag.Version,
			UpdatedAt: tag.DataUpdatedAt,
			IsDeleted: tag.IsDeleted,
		})
	}

	return result, nil
}

func (s *cloudCustomTagService) CreateByUser(ctx context.Context, user *models.User, tag CloudCustomTagDTO) error {
	// serverTag, err := s.repo.FindByUserIDAndTagID(ctx, user.ID, tag.ID)
	// if err != nil {
	// 	return err
	// }
	// if serverTag != nil {
	// 	serverTag.Name = tag.Name
	// 	serverTag.Color = tag.Color
	// 	serverTag.Version = tag.Version
	// 	serverTag.DataUpdatedAt = tag.UpdatedAt
	// 	serverTag.IsDeleted = tag.IsDeleted

	// 	if err := s.repo.Update(ctx, serverTag); err != nil {
	// 		return err
	// 	}
	// 	return nil
	// }
	newTag := &models.CloudCustomTag{
		TenantID:      user.TenantID,
		UserID:        user.ID,
		TagID:         tag.ID,
		Name:          tag.Name,
		Color:         tag.Color,
		Version:       tag.Version,
		DataUpdatedAt: tag.UpdatedAt,
		Source:        "extension",
		IsDeleted:     tag.IsDeleted,
	}
	if err := s.repo.Create(ctx, newTag); err != nil {
		return err
	}
	return nil
}

func (s *cloudCustomTagService) UpdateByUser(ctx context.Context, user *models.User, tag CloudCustomTagDTO) error {
	serverTag, err := s.repo.FindByUserIDAndTagID(ctx, user.ID, tag.ID)
	if err != nil {
		return err
	}

	serverTag.Name = tag.Name
	serverTag.Color = tag.Color
	serverTag.Version = tag.Version
	serverTag.DataUpdatedAt = tag.UpdatedAt
	serverTag.IsDeleted = tag.IsDeleted

	if err := s.repo.Update(ctx, serverTag); err != nil {
		return err
	}
	return nil
}

func (s *cloudCustomTagService) DeleteByUser(ctx context.Context, user *models.User, tagID string) error {
	serverTag, err := s.repo.FindByUserIDAndTagID(ctx, user.ID, tagID)
	if err != nil {
		return err
	}

	if err := s.repo.Delete(ctx, serverTag.ID); err != nil {
		return err
	}
	return nil
}

type CloudCustomTagDTO struct {
	ID        string    `json:"id"`
	Name      string    `json:"name"`
	Color     string    `json:"color"`
	Version   uint      `json:"version"`
	UpdatedAt time.Time `json:"updatedAt"`
	IsDeleted bool      `json:"deleted"`
}
