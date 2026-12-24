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
	Sync(ctx context.Context, user *models.User, media []CloudMediaDTO) ([]CloudMediaDTO, error)
	ListByUser(ctx context.Context, user *models.User) ([]CloudMediaDTO, error)
	CreateByUser(ctx context.Context, user *models.User, media CloudMediaDTO) error
	// CreateByUser and UpdateByUser fail with ErrMediaNotFound for an entry whose file is deleted, and with a
	// *repositories.StorageLimitError if there is no room to keep it.
	UpdateByUser(ctx context.Context, user *models.User, media CloudMediaDTO) error
	// DeleteByUser accepts an entry that is deleted already.
	// DeleteByUser takes when the user deleted the entry, if that was earlier. A later upload of the file wins.
	DeleteByUser(ctx context.Context, user *models.User, mediaID string, since *time.Time) error

	// Push stores what is newer than the stored entries. It does not bring a deleted one back, unless its file was
	// uploaded again since.
	Push(ctx context.Context, tenant *models.Tenant, user *models.User, upserts []CloudMediaUpsert) (*CloudMediaSyncResult, error)
	// ListMediaByUserAndSince returns what the server stored since then, by its own clock, with the deleted entries.
	ListMediaByUserAndSince(ctx context.Context, user *models.User, since time.Time) ([]CloudMediaDTO, error)
}

type cloudMediaService struct {
	repo  repositories.CloudMediaRepository
	limit StorageLimit
}

func NewCloudMediaService(repo repositories.CloudMediaRepository, limit StorageLimit) CloudMediaService {
	return &cloudMediaService{repo: repo, limit: limit}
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

func (s *cloudMediaService) Sync(ctx context.Context, user *models.User, mediaItems []CloudMediaDTO) ([]CloudMediaDTO, error) {
	upserts := make([]CloudMediaUpsert, len(mediaItems))
	for i, media := range mediaItems {
		upserts[i] = CloudMediaUpsert{
			ID: media.ID, Name: media.Name, OriginalName: media.OriginalName, Type: media.Type, Size: media.Size, Url: media.Url,
			LocalPath: media.LocalPath, MimeType: media.MimeType, ChatId: media.ChatId, MessageId: media.MessageId,
			Width: media.Width, Height: media.Height, Duration: media.Duration, Tags: media.Tags, Description: media.Description,
			UsedCount: media.UsedCount, ThumbnailUrl: media.ThumbnailUrl, Checksum: media.Checksum, UpdatedAt: media.UpdatedAt,
			Version: media.Version, Deleted: media.IsDeleted,
		}
	}
	tenant := &models.Tenant{BaseModel: models.BaseModel{ID: user.TenantID}}
	if _, err := s.Push(ctx, tenant, user, upserts); err != nil {
		return nil, err
	}
	return s.ListByUser(ctx, user)
}

func (s *cloudMediaService) ListByUser(ctx context.Context, user *models.User) ([]CloudMediaDTO, error) {
	mediaItems, err := s.repo.ListByUserID(ctx, user.TenantID, user.ID)
	if err != nil {
		return nil, err
	}

	return s.convertModelsToDTOs(mediaItems)
}

func (s *cloudMediaService) save(ctx context.Context, media *models.CloudMedia) error {
	return saveMedia(ctx, s.repo, s.limit, media)
}

func saveMedia(ctx context.Context, repo repositories.CloudMediaRepository, limit StorageLimit, media *models.CloudMedia) error {
	limitBytes, err := limit(ctx, media.TenantID)
	if err != nil {
		return err
	}
	if err = repo.Save(ctx, media, limitBytes); errors.Is(err, repositories.ErrMediaDeleted) {
		return ErrMediaNotFound
	}
	return err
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

	return s.save(ctx, newMedia)
}

func (s *cloudMediaService) UpdateByUser(ctx context.Context, user *models.User, media CloudMediaDTO) error {
	existingMedia, err := s.repo.FindByMediaID(ctx, user.TenantID, user.ID, media.ID)
	if err != nil {
		return err
	}
	if existingMedia == nil {
		return ErrMediaNotFound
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
		existingMedia.Version = max(existingMedia.Version+1, media.Version)
	}

	// Else a sync that still has the former entry with the same version would look newer than this change.
	existingMedia.DataUpdatedAt = time.Now()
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

	return s.save(ctx, existingMedia)
}

func (s *cloudMediaService) DeleteByUser(ctx context.Context, user *models.User, mediaID string, since *time.Time) error {
	existingMedia, err := s.repo.FindByMediaID(ctx, user.TenantID, user.ID, mediaID)
	if err != nil {
		return err
	}
	if existingMedia == nil {
		return ErrMediaNotFound
	}
	// Also if it is deleted already: the user can have uploaded the file again and not saved the entry.
	return s.repo.Delete(ctx, existingMedia, since)
}

func (s *cloudMediaService) Push(ctx context.Context, tenant *models.Tenant, user *models.User, upserts []CloudMediaUpsert) (*CloudMediaSyncResult, error) {
	result := &CloudMediaSyncResult{}

	for _, upsert := range upserts {
		existingMedia, err := s.repo.FindByMediaID(ctx, tenant.ID, user.ID, upsert.ID)
		if err != nil {
			result.Errors++
			continue
		}

		if existingMedia != nil && upsert.Deleted {
			if !existingMedia.IsDeleted {
				if err := s.repo.Delete(ctx, existingMedia, nil); err != nil {
					result.Errors++
					continue
				}
				result.Deleted++
			}
			continue
		}

		if existingMedia == nil {
			if upsert.Deleted {
				continue
			}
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

			if err := s.save(ctx, newMedia); err != nil {
				result.Errors++
				continue
			}
			result.Created++
		} else {
			// The device has not seen the stored version yet, and gets it with the next pull.
			// Of two changes with the same version the later one stays. The database stores the time in seconds.
			if !existingMedia.IsDeleted && (upsert.Version < existingMedia.Version ||
				upsert.Version == existingMedia.Version && upsert.UpdatedAt.Sub(existingMedia.DataUpdatedAt) < time.Second) {
				continue
			}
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

			if err := s.save(ctx, existingMedia); errors.Is(err, ErrMediaNotFound) {
				continue // The device deletes it with the next pull.
			} else if err != nil {
				result.Errors++
				continue
			}
			result.Updated++
		}
	}

	return result, nil
}

func (s *cloudMediaService) ListMediaByUserAndSince(ctx context.Context, user *models.User, since time.Time) ([]CloudMediaDTO, error) {
	mediaItems, err := s.repo.ListChanges(ctx, user.TenantID, user.ID, since)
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