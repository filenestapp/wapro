package repositories

import (
	"context"
	"strings"

	"gorm.io/gorm"
	gormlogger "gorm.io/gorm/logger"

	"github.com/wa-plus/wa-plus-extension/server/internal/models"
)

type UserRepository interface {
	FindByExternalID(ctx context.Context, externalID string) (*models.User, error)
	FindByExternalIDAndTenant(ctx context.Context, externalID string, tenantID uint) (*models.User, error)
	FindByEmail(ctx context.Context, email string) (*models.User, error)
	FindByID(ctx context.Context, id uint) (*models.User, error)
	Create(ctx context.Context, user *models.User) error
	Update(ctx context.Context, user *models.User) error
	ListByTenant(ctx context.Context, tenantID uint) ([]*models.User, error)
	CountBoundWhatsAppSeatsByTenant(ctx context.Context, tenantID uint) (int64, error)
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

func (r *userRepository) FindByEmail(ctx context.Context, email string) (*models.User, error) {
	normalized := strings.ToLower(strings.TrimSpace(email))
	if normalized == "" {
		return nil, gorm.ErrRecordNotFound
	}
	var user models.User
	result := r.db.WithContext(ctx).Where("LOWER(email) = ? AND status = ?", normalized, "active").First(&user)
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

// The insert can carry a password hash and Google subject, so its SQL is never logged.
func (r *userRepository) Create(ctx context.Context, user *models.User) error {
	return r.db.WithContext(ctx).Session(&gorm.Session{Logger: gormlogger.Discard}).Create(user).Error
}

// credentialColumns are only written through AuthIdentityRepository's conditional updates, so a
// stale full-row save (e.g. a concurrent last-login update) cannot restore an old password or erase
// a Google link.
var credentialColumns = []string{"password", "google_sub", "email_verified", "credential_version"}

func (r *userRepository) Update(ctx context.Context, user *models.User) error {
	return r.db.WithContext(ctx).Omit(credentialColumns...).Save(user).Error
}

func (r *userRepository) ListByTenant(ctx context.Context, tenantID uint) ([]*models.User, error) {
	var users []*models.User
	result := r.db.WithContext(ctx).Where("tenant_id = ? AND status = ?", tenantID, "active").Find(&users)
	if result.Error != nil {
		return nil, result.Error
	}
	return users, nil
}

func (r *userRepository) CountBoundWhatsAppSeatsByTenant(ctx context.Context, tenantID uint) (int64, error) {
	var count int64
	err := r.db.WithContext(ctx).
		Model(&models.User{}).
		Where("tenant_id = ? AND status = ? AND external_id <> '' AND external_id NOT LIKE 'acct:%'", tenantID, "active").
		Count(&count).Error
	if err != nil {
		return 0, err
	}
	return count, nil
}
