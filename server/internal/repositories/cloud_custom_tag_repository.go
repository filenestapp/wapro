package repositories

import (
	"context"
	"time"

	"gorm.io/gorm"

	"github.com/wa-plus/wa-plus-extension/server/internal/models"
)

type CloudCustomTagRepository interface {
	ListSince(ctx context.Context, tenantID uint, since time.Time) ([]models.CloudCustomTag, error)
	FindByTagID(ctx context.Context, tenantID uint, tagID string) (*models.CloudCustomTag, error)
	Create(ctx context.Context, tag *models.CloudCustomTag) error
	Update(ctx context.Context, tag *models.CloudCustomTag) error

	// User-based methods (no tenant dependency)
	ListSinceByUserID(ctx context.Context, userID uint, since time.Time) ([]models.CloudCustomTag, error)
	FindByUserIDAndTagID(ctx context.Context, userID uint, tagID string) (*models.CloudCustomTag, error)

	// Admin methods
	ListWithPagination(ctx context.Context, page, limit int, search, tenantID, userID string) ([]models.CloudCustomTag, int64, error)
	FindByID(ctx context.Context, id uint) (*models.CloudCustomTag, error)
	Delete(ctx context.Context, id uint) error
}

type cloudCustomTagRepository struct {
	db *gorm.DB
}

func NewCloudCustomTagRepository(db *gorm.DB) CloudCustomTagRepository {
	return &cloudCustomTagRepository{db: db}
}

func (r *cloudCustomTagRepository) ListSince(ctx context.Context, tenantID uint, since time.Time) ([]models.CloudCustomTag, error) {
	query := r.db.WithContext(ctx).
		Where("tenant_id = ? AND data_updated_at > ?", tenantID, since).
		Order("data_updated_at ASC")

	var tags []models.CloudCustomTag
	if err := query.Find(&tags).Error; err != nil {
		return nil, err
	}
	return tags, nil
}

func (r *cloudCustomTagRepository) FindByTagID(ctx context.Context, tenantID uint, tagID string) (*models.CloudCustomTag, error) {
	var tag models.CloudCustomTag
	if err := r.db.WithContext(ctx).
		Where("tenant_id = ? AND tag_id = ?", tenantID, tagID).
		First(&tag).Error; err != nil {
		return nil, err
	}
	return &tag, nil
}

func (r *cloudCustomTagRepository) Create(ctx context.Context, tag *models.CloudCustomTag) error {
	return r.db.WithContext(ctx).Create(tag).Error
}

func (r *cloudCustomTagRepository) Update(ctx context.Context, tag *models.CloudCustomTag) error {
	return r.db.WithContext(ctx).Save(tag).Error
}

// User-based methods implementation

func (r *cloudCustomTagRepository) ListSinceByUserID(ctx context.Context, userID uint, since time.Time) ([]models.CloudCustomTag, error) {
	query := r.db.WithContext(ctx).
		Where("user_id = ? AND data_updated_at > ?", userID, since).
		Order("data_updated_at ASC")

	var tags []models.CloudCustomTag
	if err := query.Find(&tags).Error; err != nil {
		return nil, err
	}
	return tags, nil
}

func (r *cloudCustomTagRepository) FindByUserIDAndTagID(ctx context.Context, userID uint, tagID string) (*models.CloudCustomTag, error) {
	var tag models.CloudCustomTag
	if err := r.db.WithContext(ctx).
		Where("user_id = ? AND tag_id = ?", userID, tagID).
		First(&tag).Error; err != nil {
		return nil, err
	}
	return &tag, nil
}

// Admin methods implementation

func (r *cloudCustomTagRepository) ListWithPagination(ctx context.Context, page, limit int, search, tenantID, userID string) ([]models.CloudCustomTag, int64, error) {
	var tags []models.CloudCustomTag
	var total int64

	offset := (page - 1) * limit

	query := r.db.WithContext(ctx).Model(&models.CloudCustomTag{}).
		Joins("LEFT JOIN tenants ON cloud_custom_tags.tenant_id = tenants.id").
		Joins("LEFT JOIN users ON cloud_custom_tags.user_id = users.id")

	if search != "" {
		query = query.Where("cloud_custom_tags.name ILIKE ?", "%"+search+"%")
	}

	if tenantID != "" {
		query = query.Where("cloud_custom_tags.tenant_id = ?", tenantID)
	}

	if userID != "" {
		query = query.Where("cloud_custom_tags.user_id = ?", userID)
	}

	if err := query.Count(&total).Error; err != nil {
		return nil, 0, err
	}

	if err := query.Offset(offset).Limit(limit).Order("cloud_custom_tags.created_at DESC").Find(&tags).Error; err != nil {
		return nil, 0, err
	}

	return tags, total, nil
}

func (r *cloudCustomTagRepository) FindByID(ctx context.Context, id uint) (*models.CloudCustomTag, error) {
	var tag models.CloudCustomTag
	if err := r.db.WithContext(ctx).
		Model(&models.CloudCustomTag{}).
		Joins("LEFT JOIN tenants ON cloud_custom_tags.tenant_id = tenants.id").
		Joins("LEFT JOIN users ON cloud_custom_tags.user_id = users.id").
		Where("cloud_custom_tags.id = ?", id).
		First(&tag).Error; err != nil {
		return nil, err
	}
	return &tag, nil
}

func (r *cloudCustomTagRepository) Delete(ctx context.Context, id uint) error {
	var tag models.CloudCustomTag
	if err := r.db.WithContext(ctx).First(&tag, id).Error; err != nil {
		return err
	}

	// Soft delete
	tag.IsDeleted = true
	tag.DataUpdatedAt = time.Now().UTC()

	return r.db.WithContext(ctx).Save(&tag).Error
}
