package repositories

import (
	"context"
	"errors"
	"time"

	"gorm.io/gorm"

	"github.com/wa-plus/wa-plus-extension/server/internal/models"
)

type CloudMediaRepository interface {
	// FindByMediaID also finds a deleted record of the user.
	FindByMediaID(ctx context.Context, tenantID, userID uint, mediaID string) (*models.CloudMedia, error)
	// Save creates or changes an entry that is not deleted. Its version gets newer than the stored one. A deleted entry
	// comes back only if the user uploaded its file again since, else Save returns ErrMediaDeleted. A file that the server
	// is about to delete needs room to be kept, else Save returns a *StorageLimitError.
	Save(ctx context.Context, media *models.CloudMedia, limitBytes int64) error

	// User-based methods
	// The entries of a user stay in the workspace when the user moves to another one.
	ListByUserID(ctx context.Context, tenantID, userID uint) ([]models.CloudMedia, error)
	// ListChanges returns what the server stored since then, by its own clock, with the deleted entries.
	ListChanges(ctx context.Context, tenantID, userID uint, since time.Time) ([]models.CloudMedia, error)

	// Admin methods
	ListWithPagination(ctx context.Context, page, limit int, search, tenantID, mediaType string) ([]models.CloudMedia, int64, error)
	FindByID(ctx context.Context, id uint) (*models.CloudMedia, error)
	// Delete gives the entry a newer version, so that the devices of the user delete it too. It also deletes other
	// entries of the user for the same file, which devices that sync at the same time can create, because the apps list
	// the file once. It releases the file of the entry, see FileUploadRepository.ClaimReleased.
	// An entry that is deleted already changes nothing, unless the user uploaded the file again.
	// With since, a deletion that arrives late, the entry stays if the user uploaded the file after that time, and is
	// listed as changed.
	Delete(ctx context.Context, media *models.CloudMedia, since *time.Time) error
	GetMediaStats(ctx context.Context, tenantID string) (map[string]interface{}, error)
	FindByChecksum(ctx context.Context, userID uint, checksum string) (*models.CloudMedia, error)
	FindByChatID(ctx context.Context, chatID string) ([]models.CloudMedia, error)
}

type cloudMediaRepository struct {
	db *gorm.DB
}

func NewCloudMediaRepository(db *gorm.DB) CloudMediaRepository {
	return &cloudMediaRepository{db: db}
}

func (r *cloudMediaRepository) FindByMediaID(ctx context.Context, tenantID, userID uint, mediaID string) (*models.CloudMedia, error) {
	var media models.CloudMedia
	if err := r.db.WithContext(ctx).
		Where("tenant_id = ? AND user_id = ? AND media_id = ?", tenantID, userID, mediaID).
		First(&media).Error; err != nil {
		if err == gorm.ErrRecordNotFound {
			return nil, nil
		}
		return nil, err
	}
	return &media, nil
}

// ErrMediaDeleted refuses a change to an entry whose file is deleted.
var ErrMediaDeleted = errors.New("media was deleted")

func (r *cloudMediaRepository) Save(ctx context.Context, media *models.CloudMedia, limitBytes int64) error {
	return r.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if err := lockTenantFiles(tx, media.TenantID); err != nil {
			return err
		}
		// What the caller has read can be out of date, and a creation may come twice.
		var stored models.CloudMedia
		query := tx.Select("id", "created_at", "version", "is_deleted", "removed_at")
		if media.ID != 0 {
			query = query.Where("id = ?", media.ID)
		} else {
			query = query.Where("tenant_id = ? AND user_id = ? AND media_id = ?", media.TenantID, media.UserID, media.MediaID)
		}
		found, err := takeOrNone(query.Order("is_deleted, id").Take(&stored).Error)
		if err != nil {
			return err
		}
		if found {
			media.ID, media.CreatedAt = stored.ID, stored.CreatedAt
			media.Version = max(media.Version, stored.Version+1)
		}
		if err := keepFile(tx, media, stored, limitBytes); err != nil {
			return err
		}
		media.IsDeleted, media.RemovedAt = false, nil
		return tx.Save(media).Error
	})
}

// keepFile makes sure that the file of an entry that is saved stays.
func keepFile(tx *gorm.DB, media *models.CloudMedia, stored models.CloudMedia, limitBytes int64) error {
	var file models.FileUpload
	found, err := takeOrNone(tx.Where("tenant_id = ? AND file_url = ?", media.TenantID, media.Url).Take(&file).Error)
	if err != nil {
		return err
	}
	stays := found && file.StoredAt != nil && file.DeletingAt == nil
	if stored.IsDeleted {
		if !stays {
			return ErrMediaDeleted
		}
		if uploaded, err := uploadedSince(tx, media, stored.RemovedAt); err != nil {
			return err
		} else if !uploaded {
			return ErrMediaDeleted
		}
	}
	// Deleting an entry releases its file, and an upload takes it back. A colleague can have deleted it after the upload.
	if !found || stays && file.ReleasedAt == nil {
		return nil
	}
	released, err := isReleased(tx, file.ID)
	if err != nil || !released {
		return err
	}
	if file.DeletingAt != nil {
		return ErrMediaDeleted
	}
	used, err := storageUsed(tx, file.TenantID, time.Now())
	if err != nil {
		return err
	}
	if used+file.FileSize > limitBytes {
		return &StorageLimitError{UsedBytes: used, LimitBytes: limitBytes}
	}
	return tx.Model(&file).Update("released_at", nil).Error
}

// uploadedSince tells whether the user of an entry uploaded its file after that time.
func uploadedSince(tx *gorm.DB, media *models.CloudMedia, since *time.Time) (bool, error) {
	query := tx.Model(&models.FileUploadUser{}).
		Joins("JOIN file_uploads ON file_uploads.id = file_upload_users.file_upload_id").
		Where("file_uploads.tenant_id = ? AND file_uploads.file_url = ? AND file_upload_users.user_id = ?", media.TenantID, media.Url, media.UserID)
	if since != nil {
		query = query.Where("file_upload_users.uploaded_at > ?", *since)
	}
	var uploads int64
	err := query.Count(&uploads).Error
	return uploads > 0, err
}

func takeOrNone(err error) (found bool, _ error) {
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return false, nil
	}
	return err == nil, err
}

func (r *cloudMediaRepository) ListByUserID(ctx context.Context, tenantID, userID uint) ([]models.CloudMedia, error) {
	var media []models.CloudMedia
	err := r.db.WithContext(ctx).Where("tenant_id = ? AND user_id = ? AND is_deleted = ?", tenantID, userID, false).
		Order("data_updated_at, id").Find(&media).Error
	return media, err
}

func (r *cloudMediaRepository) ListChanges(ctx context.Context, tenantID, userID uint, since time.Time) ([]models.CloudMedia, error) {
	var media []models.CloudMedia
	err := r.db.WithContext(ctx).Where("tenant_id = ? AND user_id = ? AND updated_at >= ?", tenantID, userID, since).
		Order("updated_at, id").Find(&media).Error
	return media, err
}

func (r *cloudMediaRepository) ListWithPagination(ctx context.Context, page, limit int, search, tenantID, mediaType string) ([]models.CloudMedia, int64, error) {
	offset := (page - 1) * limit

	query := r.db.WithContext(ctx).Model(&models.CloudMedia{}).Where("is_deleted = ?", false)

	// Add tenant filter if provided
	if tenantID != "" {
		query = query.Where("tenant_id = ?", tenantID)
	}

	// Add media type filter if provided
	if mediaType != "" {
		query = query.Where("type = ?", mediaType)
	}

	// Add search filter if provided
	if search != "" {
		query = query.Where("name LIKE ? OR original_name LIKE ? OR description LIKE ?",
			"%"+search+"%", "%"+search+"%", "%"+search+"%")
	}

	var total int64
	if err := query.Count(&total).Error; err != nil {
		return nil, 0, err
	}

	var media []models.CloudMedia
	if err := query.Order("created_at DESC").
		Offset(offset).
		Limit(limit).
		Find(&media).Error; err != nil {
		return nil, 0, err
	}

	return media, total, nil
}

func (r *cloudMediaRepository) FindByID(ctx context.Context, id uint) (*models.CloudMedia, error) {
	var media models.CloudMedia
	if err := r.db.WithContext(ctx).
		Where("id = ? AND is_deleted = ?", id, false).
		First(&media).Error; err != nil {
		if err == gorm.ErrRecordNotFound {
			return nil, nil
		}
		return nil, err
	}
	return &media, nil
}

func (r *cloudMediaRepository) Delete(ctx context.Context, media *models.CloudMedia, since *time.Time) error {
	return r.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if err := lockTenantFiles(tx, media.TenantID); err != nil {
			return err
		}
		if since != nil {
			// The upload can have changed the link since the caller read it.
			if err := tx.Select("url").Where("id = ?", media.ID).Take(media).Error; err != nil {
				return err
			}
			if uploaded, err := uploadedSince(tx, media, since); err != nil {
				return err
			} else if uploaded {
				return tx.Model(&models.CloudMedia{}).Where("id = ?", media.ID).Update("updated_at", time.Now()).Error
			}
		}
		listed := tx.Model(&models.CloudMedia{}).Where("id = ? OR (tenant_id = ? AND user_id = ? AND url = ? AND url <> '')", media.ID, media.TenantID, media.UserID, media.Url).
			Where("is_deleted = ?", false).Updates(deletedEntry())
		if listed.Error != nil {
			return listed.Error
		}
		if listed.RowsAffected == 0 {
			// Deleted before. Without an upload of the user since then there is nothing to take back.
			var former models.CloudMedia
			if err := tx.Select("removed_at").Where("id = ?", media.ID).Take(&former).Error; err != nil {
				return err
			}
			if uploaded, err := uploadedSince(tx, media, former.RemovedAt); err != nil || !uploaded {
				return err
			}
		}
		if err := deletedAgain(tx, media); err != nil {
			return err
		}
		// Nothing to release if the file was not uploaded by this workspace.
		var file models.FileUpload
		found, err := takeOrNone(tx.Select("id").
			Where("tenant_id = ? AND file_url = ? AND stored_at IS NOT NULL AND deleting_at IS NULL", media.TenantID, media.Url).Take(&file).Error)
		if err != nil || !found {
			return err
		}
		if since != nil {
			// A colleague can have uploaded it after the deletion and not saved the entry yet. Then it is their file.
			var later models.FileUploadUser
			found, err := takeOrNone(tx.Where("file_upload_id = ? AND uploaded_at > ?", file.ID, *since).Order("uploaded_at DESC").Take(&later).Error)
			if err != nil {
				return err
			}
			if found {
				return tx.Model(&file).Update("user_id", later.UserID).Error
			}
		}
		return tx.Model(&file).Update("released_at", time.Now()).Error
	})
}

func (r *cloudMediaRepository) GetMediaStats(ctx context.Context, tenantID string) (map[string]interface{}, error) {
	query := r.db.WithContext(ctx).Model(&models.CloudMedia{}).Where("is_deleted = ?", false)

	// Add tenant filter if provided
	if tenantID != "" {
		query = query.Where("tenant_id = ?", tenantID)
	}

	var totalMedia int64
	if err := query.Count(&totalMedia).Error; err != nil {
		return nil, err
	}

	var totalSize int64
	if err := query.Select("COALESCE(SUM(size), 0)").Scan(&totalSize).Error; err != nil {
		return nil, err
	}

	// Get media type breakdown
	var typeStats []struct {
		Type  string `json:"type"`
		Count int64  `json:"count"`
		Size  int64  `json:"size"`
	}
	if err := query.Select("type, COUNT(*) as count, COALESCE(SUM(size), 0) as size").
		Group("type").
		Scan(&typeStats).Error; err != nil {
		return nil, err
	}

	stats := map[string]interface{}{
		"totalMedia": totalMedia,
		"totalSize":  totalSize,
		"typeStats":  typeStats,
	}

	return stats, nil
}

func (r *cloudMediaRepository) FindByChecksum(ctx context.Context, userID uint, checksum string) (*models.CloudMedia, error) {
	var media models.CloudMedia
	if err := r.db.WithContext(ctx).
		Where("user_id = ? AND checksum = ? AND is_deleted = ?", userID, checksum, false).
		First(&media).Error; err != nil {
		if err == gorm.ErrRecordNotFound {
			return nil, nil
		}
		return nil, err
	}
	return &media, nil
}

func (r *cloudMediaRepository) FindByChatID(ctx context.Context, chatID string) ([]models.CloudMedia, error) {
	var media []models.CloudMedia
	if err := r.db.WithContext(ctx).
		Where("chat_id = ? AND is_deleted = ?", chatID, false).
		Order("created_at DESC").
		Find(&media).Error; err != nil {
		return nil, err
	}
	return media, nil
}

// deletedAgain is for the entries of the user that were deleted before: an upload since then does not count any more.
func deletedAgain(tx *gorm.DB, media *models.CloudMedia) error {
	return tx.Model(&models.CloudMedia{}).
		Where("tenant_id = ? AND user_id = ? AND url = ? AND url <> '' AND is_deleted = ?", media.TenantID, media.UserID, media.Url, true).
		UpdateColumn("removed_at", time.Now()).Error
}

func deletedEntry() map[string]any {
	return map[string]any{"is_deleted": true, "version": gorm.Expr("version + 1"), "data_updated_at": time.Now(), "removed_at": time.Now()}
}
