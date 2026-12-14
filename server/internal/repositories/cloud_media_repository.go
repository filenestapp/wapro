package repositories

import (
	"context"
	"time"

	"gorm.io/gorm"

	"github.com/wa-plus/wa-plus-extension/server/internal/models"
)

type CloudMediaRepository interface {
	ListSince(ctx context.Context, tenantID uint, since time.Time) ([]models.CloudMedia, error)
	FindByMediaID(ctx context.Context, tenantID uint, mediaID string) (*models.CloudMedia, error)
	Create(ctx context.Context, media *models.CloudMedia) error
	Update(ctx context.Context, media *models.CloudMedia) error

	// User-based methods (no tenant dependency)
	ListSinceByUserID(ctx context.Context, userID uint, since time.Time) ([]models.CloudMedia, error)
	FindByUserIDAndMediaID(ctx context.Context, userID uint, mediaID string) (*models.CloudMedia, error)

	// Admin methods
	ListWithPagination(ctx context.Context, page, limit int, search, tenantID, mediaType string) ([]models.CloudMedia, int64, error)
	FindByID(ctx context.Context, id uint) (*models.CloudMedia, error)
	Delete(ctx context.Context, id uint) error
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

func (r *cloudMediaRepository) ListSince(ctx context.Context, tenantID uint, since time.Time) ([]models.CloudMedia, error) {
	query := r.db.WithContext(ctx).
		Where("tenant_id = ? AND data_updated_at > ? AND is_deleted = ?", tenantID, since, false).
		Order("data_updated_at ASC")

	var media []models.CloudMedia
	if err := query.Find(&media).Error; err != nil {
		return nil, err
	}
	return media, nil
}

func (r *cloudMediaRepository) FindByMediaID(ctx context.Context, tenantID uint, mediaID string) (*models.CloudMedia, error) {
	var media models.CloudMedia
	if err := r.db.WithContext(ctx).
		Where("tenant_id = ? AND media_id = ? AND is_deleted = ?", tenantID, mediaID, false).
		First(&media).Error; err != nil {
		if err == gorm.ErrRecordNotFound {
			return nil, nil
		}
		return nil, err
	}
	return &media, nil
}

func (r *cloudMediaRepository) Create(ctx context.Context, media *models.CloudMedia) error {
	return r.db.WithContext(ctx).Create(media).Error
}

func (r *cloudMediaRepository) Update(ctx context.Context, media *models.CloudMedia) error {
	return r.db.WithContext(ctx).Save(media).Error
}

func (r *cloudMediaRepository) ListSinceByUserID(ctx context.Context, userID uint, since time.Time) ([]models.CloudMedia, error) {
	query := r.db.WithContext(ctx).
		Where("user_id = ? AND data_updated_at > ? AND is_deleted = ?", userID, since, false).
		Order("data_updated_at ASC")

	var media []models.CloudMedia
	if err := query.Find(&media).Error; err != nil {
		return nil, err
	}
	return media, nil
}

func (r *cloudMediaRepository) FindByUserIDAndMediaID(ctx context.Context, userID uint, mediaID string) (*models.CloudMedia, error) {
	var media models.CloudMedia
	if err := r.db.WithContext(ctx).
		Where("user_id = ? AND media_id = ? AND is_deleted = ?", userID, mediaID, false).
		First(&media).Error; err != nil {
		if err == gorm.ErrRecordNotFound {
			return nil, nil
		}
		return nil, err
	}
	return &media, nil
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

func (r *cloudMediaRepository) Delete(ctx context.Context, id uint) error {
	return r.db.WithContext(ctx).
		Model(&models.CloudMedia{}).
		Where("id = ?", id).
		Update("is_deleted", true).Error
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