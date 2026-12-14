package services

import (
	"context"
	"encoding/json"
	"errors"
	"time"

	"github.com/wa-plus/wa-plus-extension/server/internal/models"
	"github.com/wa-plus/wa-plus-extension/server/internal/repositories"
)

type CloudMediaService interface {
	Sync(ctx context.Context, tenant *models.Tenant, user *models.User, media []CloudMediaDTO) ([]CloudMediaDTO, error)
	ListByUser(ctx context.Context, user *models.User) ([]CloudMediaDTO, error)
	CreateByUser(ctx context.Context, user *models.User, media CloudMediaDTO) error
	UpdateByUser(ctx context.Context, user *models.User, media CloudMediaDTO) error
	DeleteByUser(ctx context.Context, user *models.User, mediaID string) error

	// Sync methods for extension handlers
	Pull(ctx context.Context, tenant *models.Tenant, since time.Time) ([]CloudMediaDTO, error)
	Push(ctx context.Context, tenant *models.Tenant, user *models.User, upserts []CloudMediaUpsert) (*CloudMediaSyncResult, error)
	ListMediaByUserAndSince(ctx context.Context, user *models.User, since time.Time) ([]CloudMediaDTO, error)
}

type cloudMediaService struct {
	repo repositories.CloudMediaRepository
}

func NewCloudMediaService(repo repositories.CloudMediaRepository) CloudMediaService {
	return &cloudMediaService{repo: repo}
}

type CloudMediaDTO struct {
	ID           string     `json:"id"`
	Name         string     `json:"name"`
	OriginalName string     `json:"originalName"`
	Type         string     `json:"type"`
	Size         int64      `json:"size"`
	Url          string     `json:"url"`
	LocalPath    *string    `json:"localPath"`
	MimeType     string     `json:"mimeType"`
	ChatId       *string    `json:"chatId"`
	MessageId    *string    `json:"messageId"`
	Width        *int       `json:"width"`
	Height       *int       `json:"height"`
	Duration     *float64   `json:"duration"`
	Tags         []string   `json:"tags"`
	Description  *string    `json:"description"`
	UsedCount    int        `json:"usedCount"`
	ThumbnailUrl *string    `json:"thumbnailUrl"`
	Checksum     *string    `json:"checksum"`
	Version      uint       `json:"version"`
	UpdatedAt    time.Time  `json:"updatedAt"`
	IsDeleted    bool       `json:"deleted"`
}

type CloudMediaUpsert struct {
	ID           string    `json:"id"`
	Name         string    `json:"name"`
	OriginalName string    `json:"originalName"`
	Type         string    `json:"type"`
	Size         int64     `json:"size"`
	Url          string    `json:"url"`
	LocalPath    *string   `json:"localPath"`
	MimeType     string    `json:"mimeType"`
	ChatId       *string   `json:"chatId"`
	MessageId    *string   `json:"messageId"`
	Width        *int      `json:"width"`
	Height       *int      `json:"height"`
	Duration     *float64  `json:"duration"`
	Tags         []string  `json:"tags"`
	Description  *string   `json:"description"`
	UsedCount    int       `json:"usedCount"`
	ThumbnailUrl *string   `json:"thumbnailUrl"`
	Checksum     *string   `json:"checksum"`
	UpdatedAt    time.Time `json:"updatedAt"`
	Version      uint      `json:"version"`
	Deleted      bool      `json:"deleted"`
}

type CloudMediaSyncResult struct {
	Created int `json:"created"`
	Updated int `json:"updated"`
	Deleted int `json:"deleted"`
	Errors  int `json:"errors"`
}

func (s *cloudMediaService) Sync(ctx context.Context, tenant *models.Tenant, user *models.User, mediaItems []CloudMediaDTO) ([]CloudMediaDTO, error) {
	// Fetch changes from server
	var serverMedia []models.CloudMedia
	var err error

	if tenant != nil {
		serverMedia, err = s.repo.ListSince(ctx, tenant.ID, time.Time{})
	} else {
		serverMedia, err = s.repo.ListSinceByUserID(ctx, user.ID, time.Time{})
	}

	if err != nil {
		return nil, err
	}

	// Create a map of server media by mediaID for quick lookup
	serverMediaMap := make(map[string]*models.CloudMedia)
	for i := range serverMedia {
		serverMediaMap[serverMedia[i].MediaID] = &serverMedia[i]
	}

	// Process incoming media from extension
	for _, incomingMedia := range mediaItems {
		serverMediaItem, exists := serverMediaMap[incomingMedia.ID]

		if !exists {
			// Media doesn't exist on server, create it
			tagsJSON, _ := json.Marshal(incomingMedia.Tags)
			newMedia := &models.CloudMedia{
				TenantID:      user.TenantID,
				UserID:        user.ID,
				MediaID:       incomingMedia.ID,
				Name:          incomingMedia.Name,
				OriginalName:  incomingMedia.OriginalName,
				Type:          incomingMedia.Type,
				Size:          incomingMedia.Size,
				Url:           incomingMedia.Url,
				MimeType:      incomingMedia.MimeType,
				Tags:          tagsJSON,
				Description:   "",
				UsedCount:     incomingMedia.UsedCount,
				Version:       incomingMedia.Version,
				DataUpdatedAt: incomingMedia.UpdatedAt,
				Source:        "extension",
				IsDeleted:     incomingMedia.IsDeleted,
			}

			// Set optional fields
			if incomingMedia.LocalPath != nil {
				newMedia.LocalPath = *incomingMedia.LocalPath
			}
			if incomingMedia.ChatId != nil {
				newMedia.ChatID = *incomingMedia.ChatId
			}
			if incomingMedia.MessageId != nil {
				newMedia.MessageID = *incomingMedia.MessageId
			}
			if incomingMedia.Width != nil {
				newMedia.Width = *incomingMedia.Width
			}
			if incomingMedia.Height != nil {
				newMedia.Height = *incomingMedia.Height
			}
			if incomingMedia.Duration != nil {
				newMedia.Duration = *incomingMedia.Duration
			}
			if incomingMedia.Description != nil {
				newMedia.Description = *incomingMedia.Description
			}
			if incomingMedia.ThumbnailUrl != nil {
				newMedia.ThumbnailUrl = *incomingMedia.ThumbnailUrl
			}
			if incomingMedia.Checksum != nil {
				newMedia.Checksum = *incomingMedia.Checksum
			}

			if err := s.repo.Create(ctx, newMedia); err != nil {
				return nil, err
			}
		} else {
			// Media exists on server, check versions for conflict resolution
			if incomingMedia.UpdatedAt.After(serverMediaItem.DataUpdatedAt) {
				// Extension has newer version, update server
				serverMediaItem.Name = incomingMedia.Name
				serverMediaItem.OriginalName = incomingMedia.OriginalName
				serverMediaItem.Type = incomingMedia.Type
				serverMediaItem.Size = incomingMedia.Size
				serverMediaItem.Url = incomingMedia.Url
				serverMediaItem.MimeType = incomingMedia.MimeType
				serverMediaItem.UsedCount = incomingMedia.UsedCount
				serverMediaItem.Version = incomingMedia.Version
				serverMediaItem.DataUpdatedAt = incomingMedia.UpdatedAt
				serverMediaItem.IsDeleted = incomingMedia.IsDeleted

				// Update optional fields
				tagsJSON, _ := json.Marshal(incomingMedia.Tags)
				serverMediaItem.Tags = tagsJSON

				if incomingMedia.LocalPath != nil {
					serverMediaItem.LocalPath = *incomingMedia.LocalPath
				}
				if incomingMedia.ChatId != nil {
					serverMediaItem.ChatID = *incomingMedia.ChatId
				}
				if incomingMedia.MessageId != nil {
					serverMediaItem.MessageID = *incomingMedia.MessageId
				}
				if incomingMedia.Width != nil {
					serverMediaItem.Width = *incomingMedia.Width
				}
				if incomingMedia.Height != nil {
					serverMediaItem.Height = *incomingMedia.Height
				}
				if incomingMedia.Duration != nil {
					serverMediaItem.Duration = *incomingMedia.Duration
				}
				if incomingMedia.Description != nil {
					serverMediaItem.Description = *incomingMedia.Description
				}
				if incomingMedia.ThumbnailUrl != nil {
					serverMediaItem.ThumbnailUrl = *incomingMedia.ThumbnailUrl
				}
				if incomingMedia.Checksum != nil {
					serverMediaItem.Checksum = *incomingMedia.Checksum
				}

				if err := s.repo.Update(ctx, serverMediaItem); err != nil {
					return nil, err
				}
			}
		}
	}

	// Fetch all current server media to return
	var allServerMedia []models.CloudMedia
	if tenant != nil {
		allServerMedia, err = s.repo.ListSince(ctx, tenant.ID, time.Time{})
	} else {
		allServerMedia, err = s.repo.ListSinceByUserID(ctx, user.ID, time.Time{})
	}

	if err != nil {
		return nil, err
	}

	// Convert to DTOs
	var result []CloudMediaDTO
	for _, media := range allServerMedia {
		dto := CloudMediaDTO{
			ID:           media.MediaID,
			Name:         media.Name,
			OriginalName: media.OriginalName,
			Type:         media.Type,
			Size:         media.Size,
			Url:          media.Url,
			MimeType:     media.MimeType,
			UsedCount:    media.UsedCount,
			Version:      media.Version,
			UpdatedAt:    media.DataUpdatedAt,
			IsDeleted:    media.IsDeleted,
		}

		// Set optional fields
		if media.LocalPath != "" {
			dto.LocalPath = &media.LocalPath
		}
		if media.ChatID != "" {
			dto.ChatId = &media.ChatID
		}
		if media.MessageID != "" {
			dto.MessageId = &media.MessageID
		}
		if media.Width > 0 {
			dto.Width = &media.Width
		}
		if media.Height > 0 {
			dto.Height = &media.Height
		}
		if media.Duration > 0 {
			dto.Duration = &media.Duration
		}
		if media.Description != "" {
			dto.Description = &media.Description
		}
		if media.ThumbnailUrl != "" {
			dto.ThumbnailUrl = &media.ThumbnailUrl
		}
		if media.Checksum != "" {
			dto.Checksum = &media.Checksum
		}

		// Parse tags JSON
		if len(media.Tags) > 0 {
			var tags []string
			if err := json.Unmarshal(media.Tags, &tags); err == nil {
				dto.Tags = tags
			}
		}

		result = append(result, dto)
	}

	return result, nil
}

func (s *cloudMediaService) ListByUser(ctx context.Context, user *models.User) ([]CloudMediaDTO, error) {
	mediaItems, err := s.repo.ListSinceByUserID(ctx, user.ID, time.Time{})
	if err != nil {
		return nil, err
	}

	return s.convertModelsToDTOs(mediaItems)
}

func (s *cloudMediaService) CreateByUser(ctx context.Context, user *models.User, media CloudMediaDTO) error {
	tagsJSON, _ := json.Marshal(media.Tags)

	newMedia := &models.CloudMedia{
		TenantID:      user.TenantID,
		UserID:        user.ID,
		MediaID:       media.ID,
		Name:          media.Name,
		OriginalName:  media.OriginalName,
		Type:          media.Type,
		Size:          media.Size,
		Url:           media.Url,
		MimeType:      media.MimeType,
		Tags:          tagsJSON,
		Description:   "",
		UsedCount:     media.UsedCount,
		Version:       media.Version,
		DataUpdatedAt: media.UpdatedAt,
		Source:        "user",
		IsDeleted:     media.IsDeleted,
	}

	// Set optional fields
	if media.LocalPath != nil {
		newMedia.LocalPath = *media.LocalPath
	}
	if media.ChatId != nil {
		newMedia.ChatID = *media.ChatId
	}
	if media.MessageId != nil {
		newMedia.MessageID = *media.MessageId
	}
	if media.Width != nil {
		newMedia.Width = *media.Width
	}
	if media.Height != nil {
		newMedia.Height = *media.Height
	}
	if media.Duration != nil {
		newMedia.Duration = *media.Duration
	}
	if media.Description != nil {
		newMedia.Description = *media.Description
	}
	if media.ThumbnailUrl != nil {
		newMedia.ThumbnailUrl = *media.ThumbnailUrl
	}
	if media.Checksum != nil {
		newMedia.Checksum = *media.Checksum
	}

	return s.repo.Create(ctx, newMedia)
}

func (s *cloudMediaService) UpdateByUser(ctx context.Context, user *models.User, media CloudMediaDTO) error {
	existingMedia, err := s.repo.FindByUserIDAndMediaID(ctx, user.ID, media.ID)
	if err != nil {
		return err
	}
	if existingMedia == nil {
		return errors.New("media not found")
	}

	// PATCH语义：只更新提供的非零值字段
	if media.Name != "" {
		existingMedia.Name = media.Name
	}
	if media.OriginalName != "" {
		existingMedia.OriginalName = media.OriginalName
	}
	if media.Type != "" {
		existingMedia.Type = media.Type
	}
	if media.Size != 0 {
		existingMedia.Size = media.Size
	}
	if media.Url != "" {
		existingMedia.Url = media.Url
	}
	if media.MimeType != "" {
		existingMedia.MimeType = media.MimeType
	}

	// UsedCount可以是0，所以我们通过版本字段来判断是否是 intentional update
	if media.Version > 0 {
		existingMedia.UsedCount = media.UsedCount
		existingMedia.Version = media.Version
	}

	if !media.UpdatedAt.IsZero() {
		existingMedia.DataUpdatedAt = media.UpdatedAt
	}

	// Update tags if provided
	if media.Tags != nil {
		tagsJSON, _ := json.Marshal(media.Tags)
		existingMedia.Tags = tagsJSON
	}

	// Update optional pointer fields if provided
	if media.LocalPath != nil {
		existingMedia.LocalPath = *media.LocalPath
	}
	if media.ChatId != nil {
		existingMedia.ChatID = *media.ChatId
	}
	if media.MessageId != nil {
		existingMedia.MessageID = *media.MessageId
	}
	if media.Width != nil {
		existingMedia.Width = *media.Width
	}
	if media.Height != nil {
		existingMedia.Height = *media.Height
	}
	if media.Duration != nil {
		existingMedia.Duration = *media.Duration
	}
	if media.Description != nil {
		existingMedia.Description = *media.Description
	}
	if media.ThumbnailUrl != nil {
		existingMedia.ThumbnailUrl = *media.ThumbnailUrl
	}
	if media.Checksum != nil {
		existingMedia.Checksum = *media.Checksum
	}

	return s.repo.Update(ctx, existingMedia)
}

func (s *cloudMediaService) DeleteByUser(ctx context.Context, user *models.User, mediaID string) error {
	existingMedia, err := s.repo.FindByUserIDAndMediaID(ctx, user.ID, mediaID)
	if err != nil {
		return err
	}
	if existingMedia == nil {
		return errors.New("media not found")
	}

	return s.repo.Delete(ctx, existingMedia.ID)
}

func (s *cloudMediaService) Pull(ctx context.Context, tenant *models.Tenant, since time.Time) ([]CloudMediaDTO, error) {
	mediaItems, err := s.repo.ListSince(ctx, tenant.ID, since)
	if err != nil {
		return nil, err
	}

	return s.convertModelsToDTOs(mediaItems)
}

func (s *cloudMediaService) Push(ctx context.Context, tenant *models.Tenant, user *models.User, upserts []CloudMediaUpsert) (*CloudMediaSyncResult, error) {
	result := &CloudMediaSyncResult{}

	for _, upsert := range upserts {
		existingMedia, err := s.repo.FindByMediaID(ctx, tenant.ID, upsert.ID)
		if err != nil {
			result.Errors++
			continue
		}

		if existingMedia == nil {
			// Create new media
			tagsJSON, _ := json.Marshal(upsert.Tags)
			newMedia := &models.CloudMedia{
				TenantID:      tenant.ID,
				UserID:        user.ID,
				MediaID:       upsert.ID,
				Name:          upsert.Name,
				OriginalName:  upsert.OriginalName,
				Type:          upsert.Type,
				Size:          upsert.Size,
				Url:           upsert.Url,
				MimeType:      upsert.MimeType,
				Tags:          tagsJSON,
				Description:   "",
				UsedCount:     upsert.UsedCount,
				Version:       upsert.Version,
				DataUpdatedAt: upsert.UpdatedAt,
				Source:        "extension",
				IsDeleted:     upsert.Deleted,
			}

			// Set optional fields
			if upsert.LocalPath != nil {
				newMedia.LocalPath = *upsert.LocalPath
			}
			if upsert.ChatId != nil {
				newMedia.ChatID = *upsert.ChatId
			}
			if upsert.MessageId != nil {
				newMedia.MessageID = *upsert.MessageId
			}
			if upsert.Width != nil {
				newMedia.Width = *upsert.Width
			}
			if upsert.Height != nil {
				newMedia.Height = *upsert.Height
			}
			if upsert.Duration != nil {
				newMedia.Duration = *upsert.Duration
			}
			if upsert.Description != nil {
				newMedia.Description = *upsert.Description
			}
			if upsert.ThumbnailUrl != nil {
				newMedia.ThumbnailUrl = *upsert.ThumbnailUrl
			}
			if upsert.Checksum != nil {
				newMedia.Checksum = *upsert.Checksum
			}

			if err := s.repo.Create(ctx, newMedia); err != nil {
				result.Errors++
				continue
			}
			result.Created++
		} else {
			// Update existing media
			existingMedia.Name = upsert.Name
			existingMedia.OriginalName = upsert.OriginalName
			existingMedia.Type = upsert.Type
			existingMedia.Size = upsert.Size
			existingMedia.Url = upsert.Url
			existingMedia.MimeType = upsert.MimeType
			existingMedia.UsedCount = upsert.UsedCount
			existingMedia.Version = upsert.Version
			existingMedia.DataUpdatedAt = upsert.UpdatedAt
			existingMedia.IsDeleted = upsert.Deleted

			// Update optional fields
			tagsJSON, _ := json.Marshal(upsert.Tags)
			existingMedia.Tags = tagsJSON

			if upsert.LocalPath != nil {
				existingMedia.LocalPath = *upsert.LocalPath
			}
			if upsert.ChatId != nil {
				existingMedia.ChatID = *upsert.ChatId
			}
			if upsert.MessageId != nil {
				existingMedia.MessageID = *upsert.MessageId
			}
			if upsert.Width != nil {
				existingMedia.Width = *upsert.Width
			}
			if upsert.Height != nil {
				existingMedia.Height = *upsert.Height
			}
			if upsert.Duration != nil {
				existingMedia.Duration = *upsert.Duration
			}
			if upsert.Description != nil {
				existingMedia.Description = *upsert.Description
			}
			if upsert.ThumbnailUrl != nil {
				existingMedia.ThumbnailUrl = *upsert.ThumbnailUrl
			}
			if upsert.Checksum != nil {
				existingMedia.Checksum = *upsert.Checksum
			}

			if err := s.repo.Update(ctx, existingMedia); err != nil {
				result.Errors++
				continue
			}
			result.Updated++
		}
	}

	return result, nil
}

func (s *cloudMediaService) ListMediaByUserAndSince(ctx context.Context, user *models.User, since time.Time) ([]CloudMediaDTO, error) {
	mediaItems, err := s.repo.ListSinceByUserID(ctx, user.ID, since)
	if err != nil {
		return nil, err
	}

	return s.convertModelsToDTOs(mediaItems)
}

// Helper method to convert models to DTOs
func (s *cloudMediaService) convertModelsToDTOs(mediaItems []models.CloudMedia) ([]CloudMediaDTO, error) {
	var result []CloudMediaDTO
	for _, media := range mediaItems {
		dto := CloudMediaDTO{
			ID:           media.MediaID,
			Name:         media.Name,
			OriginalName: media.OriginalName,
			Type:         media.Type,
			Size:         media.Size,
			Url:          media.Url,
			MimeType:     media.MimeType,
			UsedCount:    media.UsedCount,
			Version:      media.Version,
			UpdatedAt:    media.DataUpdatedAt,
			IsDeleted:    media.IsDeleted,
		}

		// Set optional fields
		if media.LocalPath != "" {
			dto.LocalPath = &media.LocalPath
		}
		if media.ChatID != "" {
			dto.ChatId = &media.ChatID
		}
		if media.MessageID != "" {
			dto.MessageId = &media.MessageID
		}
		if media.Width > 0 {
			dto.Width = &media.Width
		}
		if media.Height > 0 {
			dto.Height = &media.Height
		}
		if media.Duration > 0 {
			dto.Duration = &media.Duration
		}
		if media.Description != "" {
			dto.Description = &media.Description
		}
		if media.ThumbnailUrl != "" {
			dto.ThumbnailUrl = &media.ThumbnailUrl
		}
		if media.Checksum != "" {
			dto.Checksum = &media.Checksum
		}

		// Parse tags JSON
		if len(media.Tags) > 0 {
			var tags []string
			if err := json.Unmarshal(media.Tags, &tags); err == nil {
				dto.Tags = tags
			}
		}

		result = append(result, dto)
	}

	return result, nil
}