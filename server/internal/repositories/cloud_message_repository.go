package repositories

import (
	"context"
	"time"

	"gorm.io/gorm"

	"github.com/wa-plus/wa-plus-extension/server/internal/models"
)

type CloudMessageRepository interface {
	ListSince(ctx context.Context, tenantID uint, since time.Time) ([]models.CloudMessage, error)
	ListAll(ctx context.Context, tenantID uint) ([]models.CloudMessage, error)
	FindByMessageID(ctx context.Context, tenantID uint, messageID string) (*models.CloudMessage, error)
	Create(ctx context.Context, message *models.CloudMessage) error
	Update(ctx context.Context, message *models.CloudMessage) error

	// User-based methods (no tenant dependency)
	ListSinceByUserID(ctx context.Context, userID uint, since time.Time) ([]models.CloudMessage, error)
	ListAllByUserID(ctx context.Context, userID uint) ([]models.CloudMessage, error)
	FindByUserIDAndMessageID(ctx context.Context, userID uint, messageID string) (*models.CloudMessage, error)
}

type cloudMessageRepository struct {
	db *gorm.DB
}

func NewCloudMessageRepository(db *gorm.DB) CloudMessageRepository {
	return &cloudMessageRepository{db: db}
}

func (r *cloudMessageRepository) ListSince(ctx context.Context, tenantID uint, since time.Time) ([]models.CloudMessage, error) {
	query := r.db.WithContext(ctx).
		Where("tenant_id = ? AND data_updated_at > ?", tenantID, since).
		Order("data_updated_at ASC")

	var messages []models.CloudMessage
	if err := query.Find(&messages).Error; err != nil {
		return nil, err
	}
	return messages, nil
}

func (r *cloudMessageRepository) ListAll(ctx context.Context, tenantID uint) ([]models.CloudMessage, error) {
	var messages []models.CloudMessage
	if err := r.db.WithContext(ctx).
		Where("tenant_id = ?", tenantID).
		Order("data_updated_at DESC").
		Find(&messages).Error; err != nil {
		return nil, err
	}
	return messages, nil
}

func (r *cloudMessageRepository) FindByMessageID(ctx context.Context, tenantID uint, messageID string) (*models.CloudMessage, error) {
	var message models.CloudMessage
	if err := r.db.WithContext(ctx).
		Where("tenant_id = ? AND message_id = ?", tenantID, messageID).
		First(&message).Error; err != nil {
		return nil, err
	}
	return &message, nil
}

func (r *cloudMessageRepository) Create(ctx context.Context, message *models.CloudMessage) error {
	return r.db.WithContext(ctx).Create(message).Error
}

func (r *cloudMessageRepository) Update(ctx context.Context, message *models.CloudMessage) error {
	return r.db.WithContext(ctx).Save(message).Error
}

// User-based methods implementation

func (r *cloudMessageRepository) ListSinceByUserID(ctx context.Context, userID uint, since time.Time) ([]models.CloudMessage, error) {
	query := r.db.WithContext(ctx).
		Where("user_id = ? AND data_updated_at > ?", userID, since).
		Order("data_updated_at ASC")

	var messages []models.CloudMessage
	if err := query.Find(&messages).Error; err != nil {
		return nil, err
	}
	return messages, nil
}

func (r *cloudMessageRepository) ListAllByUserID(ctx context.Context, userID uint) ([]models.CloudMessage, error) {
	var messages []models.CloudMessage
	if err := r.db.WithContext(ctx).
		Where("user_id = ?", userID).
		Order("data_updated_at DESC").
		Find(&messages).Error; err != nil {
		return nil, err
	}
	return messages, nil
}

func (r *cloudMessageRepository) FindByUserIDAndMessageID(ctx context.Context, userID uint, messageID string) (*models.CloudMessage, error) {
	var message models.CloudMessage
	if err := r.db.WithContext(ctx).
		Where("user_id = ? AND message_id = ?", userID, messageID).
		First(&message).Error; err != nil {
		return nil, err
	}
	return &message, nil
}
