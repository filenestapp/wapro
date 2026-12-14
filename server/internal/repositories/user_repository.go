package repositories

import (
	"context"

	"gorm.io/gorm"

	"github.com/wa-plus/wa-plus-extension/server/internal/models"
)

type UserRepository interface {
	FindByExternalID(ctx context.Context, externalID string) (*models.User, error)
	FindByExternalIDAndTenant(ctx context.Context, externalID string, tenantID uint) (*models.User, error)
	FindByID(ctx context.Context, id uint) (*models.User, error)
	Create(ctx context.Context, user *models.User) error
	Update(ctx context.Context, user *models.User) error
	ListByTenant(ctx context.Context, tenantID uint) ([]*models.User, error)
}

type userRepository struct {
	db *gorm.DB
}

func NewUserRepository(db *gorm.DB) UserRepository {
	return &userRepository{db: db}
}

func (r *userRepository) FindByExternalID(ctx context.Context, externalID string) (*models.User, error) {
	var user models.User
	result := r.db.WithContext(ctx).Where("external_id = ? AND status = ?", externalID, "active").First(&user)
	if result.Error != nil {
		return nil, result.Error
	}
	return &user, nil
}

func (r *userRepository) FindByExternalIDAndTenant(ctx context.Context, externalID string, tenantID uint) (*models.User, error) {
	var user models.User
	result := r.db.WithContext(ctx).Where("external_id = ? AND tenant_id = ? AND status = ?", externalID, tenantID, "active").First(&user)
	if result.Error != nil {
		return nil, result.Error
	}
	return &user, nil
}

func (r *userRepository) FindByID(ctx context.Context, id uint) (*models.User, error) {
	var user models.User
	result := r.db.WithContext(ctx).Where("id = ? AND status = ?", id, "active").First(&user)
	if result.Error != nil {
		return nil, result.Error
	}
	return &user, nil
}

func (r *userRepository) Create(ctx context.Context, user *models.User) error {
	return r.db.WithContext(ctx).Create(user).Error
}

func (r *userRepository) Update(ctx context.Context, user *models.User) error {
	return r.db.WithContext(ctx).Save(user).Error
}

func (r *userRepository) ListByTenant(ctx context.Context, tenantID uint) ([]*models.User, error) {
	var users []*models.User
	result := r.db.WithContext(ctx).Where("tenant_id = ? AND status = ?", tenantID, "active").Find(&users)
	if result.Error != nil {
		return nil, result.Error
	}
	return users, nil
}
