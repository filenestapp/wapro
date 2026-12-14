package repositories

import (
	"context"
	"time"

	"gorm.io/gorm"

	"github.com/wa-plus/wa-plus-extension/server/internal/models"
)

type CloudMediaTagRepository interface {
	ListSince(ctx context.Context, tenantID uint, since time.Time) ([]models.CloudMediaTag, error)
	FindByTagID(ctx context.Context, tenantID uint, tagID string) (*models.CloudMediaTag, error)
	Create(ctx context.Context, tag *models.CloudMediaTag) error
	Update(ctx context.Context, tag *models.CloudMediaTag) error

	// User-based methods (no tenant dependency)
	ListSinceByUserID(ctx context.Context, userID uint, since time.Time) ([]models.CloudMediaTag, error)
	FindByUserIDAndTagID(ctx context.Context, userID uint, tagID string) (*models.CloudMediaTag, error)

	// Admin methods
	ListWithPagination(ctx context.Context, page, limit int, search, tenantID string) ([]models.CloudMediaTag, int64, error)
	FindByID(ctx context.Context, id uint) (*models.CloudMediaTag, error)
	Delete(ctx context.Context, id uint) error
	GetPopularByUsageCount(ctx context.Context, tenantID string, limit int) ([]models.CloudMediaTag, error)
}

type cloudMediaTagRepository struct {
	db *gorm.DB
}

func NewCloudMediaTagRepository(db *gorm.DB) CloudMediaTagRepository {
	return &cloudMediaTagRepository{db: db}
}

func (r *cloudMediaTagRepository) ListSince(ctx context.Context, tenantID uint, since time.Time) ([]models.CloudMediaTag, error) {
	query := r.db.WithContext(ctx).
		Where("tenant_id = ? AND data_updated_at > ? AND is_deleted = ?", tenantID, since, false).
		Order("data_updated_at ASC")

	var tags []models.CloudMediaTag
	if err := query.Find(&tags).Error; err != nil {
		return nil, err
	}
	return tags, nil
}

func (r *cloudMediaTagRepository) FindByTagID(ctx context.Context, tenantID uint, tagID string) (*models.CloudMediaTag, error) {
	var tag models.CloudMediaTag
	if err := r.db.WithContext(ctx).
		Where("tenant_id = ? AND tag_id = ? AND is_deleted = ?", tenantID, tagID, false).
		First(&tag).Error; err != nil {
		if err == gorm.ErrRecordNotFound {
			return nil, nil
		}
		return nil, err
	}
	return &tag, nil
}

func (r *cloudMediaTagRepository) Create(ctx context.Context, tag *models.CloudMediaTag) error {
	return r.db.WithContext(ctx).Create(tag).Error
}

func (r *cloudMediaTagRepository) Update(ctx context.Context, tag *models.CloudMediaTag) error {
	return r.db.WithContext(ctx).Save(tag).Error
}

func (r *cloudMediaTagRepository) ListSinceByUserID(ctx context.Context, userID uint, since time.Time) ([]models.CloudMediaTag, error) {
	query := r.db.WithContext(ctx).
		Where("user_id = ? AND data_updated_at > ? AND is_deleted = ?", userID, since, false).
		Order("data_updated_at ASC")

	var tags []models.CloudMediaTag
	if err := query.Find(&tags).Error; err != nil {
		return nil, err
	}
	return tags, nil
}

func (r *cloudMediaTagRepository) FindByUserIDAndTagID(ctx context.Context, userID uint, tagID string) (*models.CloudMediaTag, error) {
	var tag models.CloudMediaTag
	if err := r.db.WithContext(ctx).
		Where("user_id = ? AND tag_id = ? AND is_deleted = ?", userID, tagID, false).
		First(&tag).Error; err != nil {
		if err == gorm.ErrRecordNotFound {
			return nil, nil
		}
		return nil, err
	}
	return &tag, nil
}

func (r *cloudMediaTagRepository) ListWithPagination(ctx context.Context, page, limit int, search, tenantID string) ([]models.CloudMediaTag, int64, error) {
	offset := (page - 1) * limit

	query := r.db.WithContext(ctx).Model(&models.CloudMediaTag{}).Where("is_deleted = ?", false)

	// Add tenant filter if provided
	if tenantID != "" {
		query = query.Where("tenant_id = ?", tenantID)
	}

	// Add search filter if provided
	if search != "" {
		query = query.Where("name LIKE ?", "%"+search+"%")
	}

	var total int64
	if err := query.Count(&total).Error; err != nil {
		return nil, 0, err
	}

	var tags []models.CloudMediaTag
	if err := query.Order("usage_count DESC, name ASC").
		Offset(offset).
		Limit(limit).
		Find(&tags).Error; err != nil {
		return nil, 0, err
	}

	return tags, total, nil
}

func (r *cloudMediaTagRepository) FindByID(ctx context.Context, id uint) (*models.CloudMediaTag, error) {
	var tag models.CloudMediaTag
	if err := r.db.WithContext(ctx).
		Where("id = ? AND is_deleted = ?", id, false).
		First(&tag).Error; err != nil {
		if err == gorm.ErrRecordNotFound {
			return nil, nil
		}
		return nil, err
	}
	return &tag, nil
}

func (r *cloudMediaTagRepository) Delete(ctx context.Context, id uint) error {
	return r.db.WithContext(ctx).
		Model(&models.CloudMediaTag{}).
		Where("id = ?", id).
		Update("is_deleted", true).Error
}

func (r *cloudMediaTagRepository) GetPopularByUsageCount(ctx context.Context, tenantID string, limit int) ([]models.CloudMediaTag, error) {
	query := r.db.WithContext(ctx).
		Model(&models.CloudMediaTag{}).
		Where("is_deleted = ? AND usage_count > 0", false)

	// Add tenant filter if provided
	if tenantID != "" {
		query = query.Where("tenant_id = ?", tenantID)
	}

	var tags []models.CloudMediaTag
	if err := query.Order("usage_count DESC, name ASC").
		Limit(limit).
		Find(&tags).Error; err != nil {
		return nil, err
	}

	return tags, nil
}