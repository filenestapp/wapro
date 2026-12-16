package repositories

import (
	"context"

	"gorm.io/gorm"

	"github.com/wa-plus/wa-plus-extension/server/internal/models"
)

type TenantRepository interface {
	FindByExternalID(ctx context.Context, externalID string) (*models.Tenant, error)
	FindByCode(ctx context.Context, code string) (*models.Tenant, error)
	FindByID(ctx context.Context, id uint) (*models.Tenant, error)
	Create(ctx context.Context, tenant *models.Tenant) error
	Update(ctx context.Context, tenant *models.Tenant) error
}

type tenantRepository struct {
	db *gorm.DB
}

func NewTenantRepository(db *gorm.DB) TenantRepository {
	return &tenantRepository{db: db}
}

func (r *tenantRepository) FindByExternalID(ctx context.Context, externalID string) (*models.Tenant, error) {
	var tenant models.Tenant
	result := r.db.WithContext(ctx).Where("external_id = ? AND is_active = ?", externalID, true).First(&tenant)
	if result.Error != nil {
		return nil, result.Error
	}
	return &tenant, nil
}

func (r *tenantRepository) FindByCode(ctx context.Context, code string) (*models.Tenant, error) {
	var tenant models.Tenant
	result := r.db.WithContext(ctx).Where("code = ? AND is_active = ?", code, true).First(&tenant)
	if result.Error != nil {
		return nil, result.Error
	}
	return &tenant, nil
}

func (r *tenantRepository) FindByID(ctx context.Context, id uint) (*models.Tenant, error) {
	var tenant models.Tenant
	result := r.db.WithContext(ctx).First(&tenant, id)
	if result.Error != nil {
		return nil, result.Error
	}
	return &tenant, nil
}

func (r *tenantRepository) Create(ctx context.Context, tenant *models.Tenant) error {
	return r.db.WithContext(ctx).Create(tenant).Error
}

func (r *tenantRepository) Update(ctx context.Context, tenant *models.Tenant) error {
	return r.db.WithContext(ctx).Save(tenant).Error
}
