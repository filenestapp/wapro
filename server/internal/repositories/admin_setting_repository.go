package repositories

import (
	"context"

	"github.com/wa-plus/wa-plus-extension/server/internal/models"
	"gorm.io/gorm"
)

type AdminSettingRepository interface {
	ListSettings(ctx context.Context, page, pageSize int, search, tenantID string) ([]models.Setting, int64, error)
	GetSetting(ctx context.Context, key string) (*models.Setting, error)
	DeleteSetting(ctx context.Context, key string) error
}

type adminSettingRepository struct {
	db *gorm.DB
}

func NewAdminSettingRepository(db *gorm.DB) AdminSettingRepository {
	return &adminSettingRepository{db: db}
}

func (r *adminSettingRepository) ListSettings(ctx context.Context, page, pageSize int, search, tenantID string) ([]models.Setting, int64, error) {
	var settings []models.Setting
	var total int64

	offset := (page - 1) * pageSize

	query := r.db.WithContext(ctx).Model(&models.Setting{}).Joins("LEFT JOIN tenants ON settings.tenant_id = tenants.id").Joins("LEFT JOIN users ON settings.user_id = users.id")

	if search != "" {
		query = query.Where("settings.key ILIKE ?", "%"+search+"%")
	}

	if tenantID != "" {
		query = query.Where("settings.tenant_id = ?", tenantID)
	}

	if err := query.Count(&total).Error; err != nil {
		return nil, 0, err
	}

	if err := query.Offset(offset).Limit(pageSize).Order("settings.created_at DESC").Find(&settings).Error; err != nil {
		return nil, 0, err
	}

	return settings, total, nil
}

func (r *adminSettingRepository) GetSetting(ctx context.Context, key string) (*models.Setting, error) {
	var setting models.Setting
	if err := r.db.WithContext(ctx).Model(&models.Setting{}).Joins("LEFT JOIN tenants ON settings.tenant_id = tenants.id").Joins("LEFT JOIN users ON settings.user_id = users.id").Where("settings.key = ?", key).First(&setting).Error; err != nil {
		return nil, err
	}
	return &setting, nil
}

func (r *adminSettingRepository) DeleteSetting(ctx context.Context, key string) error {
	return r.db.WithContext(ctx).Model(&models.Setting{}).Where("key = ?", key).Update("is_deleted", true).Error
}
