package repositories

import (
	"context"
	"time"

	"gorm.io/gorm"

	"github.com/wa-plus/wa-plus-extension/server/internal/models"
)

type CloudPluginRepository interface {
	// Tenant-based methods
	ListSince(ctx context.Context, tenantID uint, since time.Time) ([]models.CloudPlugin, error)
	FindByPluginID(ctx context.Context, tenantID uint, pluginID string) (*models.CloudPlugin, error)
	Create(ctx context.Context, plugin *models.CloudPlugin) error
	Update(ctx context.Context, plugin *models.CloudPlugin) error
	Delete(ctx context.Context, tenantID uint, pluginID string) error

	// User-based methods (no tenant dependency)
	ListByUserID(ctx context.Context, userID uint) ([]models.CloudPlugin, error)
	ListSinceByUserID(ctx context.Context, userID uint, since time.Time) ([]models.CloudPlugin, error)
	FindByUserIDAndPluginID(ctx context.Context, userID uint, pluginID string) (*models.CloudPlugin, error)
}

type cloudPluginRepository struct {
	db *gorm.DB
}

func NewCloudPluginRepository(db *gorm.DB) CloudPluginRepository {
	return &cloudPluginRepository{db: db}
}

// Tenant-based methods implementation

func (r *cloudPluginRepository) ListSince(ctx context.Context, tenantID uint, since time.Time) ([]models.CloudPlugin, error) {
	query := r.db.WithContext(ctx).
		Where("tenant_id = ? AND data_updated_at > ?", tenantID, since).
		Order("data_updated_at ASC")

	var plugins []models.CloudPlugin
	if err := query.Find(&plugins).Error; err != nil {
		return nil, err
	}
	return plugins, nil
}

func (r *cloudPluginRepository) FindByPluginID(ctx context.Context, tenantID uint, pluginID string) (*models.CloudPlugin, error) {
	var plugin models.CloudPlugin
	if err := r.db.WithContext(ctx).
		Where("tenant_id = ? AND plugin_id = ?", tenantID, pluginID).
		First(&plugin).Error; err != nil {
		return nil, err
	}
	return &plugin, nil
}

func (r *cloudPluginRepository) Create(ctx context.Context, plugin *models.CloudPlugin) error {
	return r.db.WithContext(ctx).Create(plugin).Error
}

func (r *cloudPluginRepository) Update(ctx context.Context, plugin *models.CloudPlugin) error {
	return r.db.WithContext(ctx).Save(plugin).Error
}

func (r *cloudPluginRepository) Delete(ctx context.Context, tenantID uint, pluginID string) error {
	return r.db.WithContext(ctx).
		Where("tenant_id = ? AND plugin_id = ?", tenantID, pluginID).
		Delete(&models.CloudPlugin{}).Error
}

// User-based methods implementation

func (r *cloudPluginRepository) ListByUserID(ctx context.Context, userID uint) ([]models.CloudPlugin, error) {
	query := r.db.WithContext(ctx).
		Where("user_id = ? AND is_deleted = ?", userID, false).
		Order("created_at ASC")

	var plugins []models.CloudPlugin
	if err := query.Find(&plugins).Error; err != nil {
		return nil, err
	}
	return plugins, nil
}

func (r *cloudPluginRepository) ListSinceByUserID(ctx context.Context, userID uint, since time.Time) ([]models.CloudPlugin, error) {
	query := r.db.WithContext(ctx).
		Where("user_id = ? AND data_updated_at > ?", userID, since).
		Order("data_updated_at ASC")

	var plugins []models.CloudPlugin
	if err := query.Find(&plugins).Error; err != nil {
		return nil, err
	}
	return plugins, nil
}

func (r *cloudPluginRepository) FindByUserIDAndPluginID(ctx context.Context, userID uint, pluginID string) (*models.CloudPlugin, error) {
	var plugin models.CloudPlugin
	if err := r.db.WithContext(ctx).
		Where("user_id = ? AND plugin_id = ?", userID, pluginID).
		First(&plugin).Error; err != nil {
		return nil, err
	}
	return &plugin, nil
}
