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
	// comes back only if its file was uploaded again since, else Save returns ErrMediaDeleted. A file that the server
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
	Delete(ctx context.Context, media *models.CloudMedia) error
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
		query := tx.Select("id", "created_at", "version", "is_deleted")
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
		if err := keepFile(tx, media, stored.IsDeleted, limitBytes); err != nil {
			return err
		}
		media.IsDeleted = false
		return tx.Save(media).Error
	})
}

// keepFile makes sure that the file of an entry that is saved stays.
func keepFile(tx *gorm.DB, media *models.CloudMedia, wasDeleted bool, limitBytes int64) error {
	var file models.FileUpload
	found, err := takeOrNone(tx.Where("tenant_id = ? AND file_url = ?", media.TenantID, media.Url).Take(&file).Error)
	if err != nil {
		return err
	}
	// Deleting an entry releases its file, and an upload takes it back.
	uploaded := found && file.StoredAt != nil && file.ReleasedAt == nil && file.DeletingAt == nil
	if wasDeleted && !uploaded {
		return ErrMediaDeleted
	}
	if !found || uploaded {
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

func (r *cloudMediaRepository) Delete(ctx context.Context, media *models.CloudMedia) error {
	return r.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if err := lockTenantFiles(tx, media.TenantID); err != nil {
			return err
		}
		if err := tx.Model(&models.CloudMedia{}).Where("id = ? OR (tenant_id = ? AND user_id = ? AND url = ? AND url <> '')", media.ID, media.TenantID, media.UserID, media.Url).
			Where("is_deleted = ?", false).Updates(deletedEntry()).Error; err != nil {
			return err
		}
		// Nothing to release if the file was not uploaded by this workspace.
		return tx.Model(&models.FileUpload{}).
			Where("tenant_id = ? AND file_url = ? AND stored_at IS NOT NULL AND deleting_at IS NULL", media.TenantID, media.Url).
			Update("released_at", time.Now()).Error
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
func deletedEntry() map[string]any {
	return map[string]any{"is_deleted": true, "version": gorm.Expr("version + 1"), "data_updated_at": time.Now()}
}
