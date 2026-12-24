package repositories

import (
	"context"

	"github.com/wa-plus/wa-plus-extension/server/internal/models"
	"gorm.io/gorm"
)

type AdminMessageRepository interface {
	ListMessages(ctx context.Context, page, pageSize int, search, tenantID, userID string) ([]models.CloudMessage, int64, error)
	GetMessage(ctx context.Context, id string) (*models.CloudMessage, error)
	DeleteMessage(ctx context.Context, id string) error
}

type adminMessageRepository struct {
	db *gorm.DB
}

func NewAdminMessageRepository(db *gorm.DB) AdminMessageRepository {
	return &adminMessageRepository{db: db}
}

func (r *adminMessageRepository) ListMessages(ctx context.Context, page, pageSize int, search, tenantID, userID string) ([]models.CloudMessage, int64, error) {
	var messages []models.CloudMessage
	var total int64

	offset := (page - 1) * pageSize

	query := r.db.WithContext(ctx).Model(&models.CloudMessage{}).Joins("LEFT JOIN tenants ON cloud_messages.tenant_id = tenants.id").Joins("LEFT JOIN users ON cloud_messages.user_id = users.id").
		Where("cloud_messages.is_deleted = ?", false)

	if search != "" {
		query = query.Where("cloud_messages.message_id LIKE ? OR cloud_messages.template LIKE ? OR cloud_messages.subject LIKE ?",
			"%"+search+"%", "%"+search+"%", "%"+search+"%")
	}

	if tenantID != "" {
		query = query.Where("cloud_messages.tenant_id = ?", tenantID)
	}

	if userID != "" {
		query = query.Where("cloud_messages.user_id = ?", userID)
	}

	if err := query.Count(&total).Error; err != nil {
		return nil, 0, err
	}

	if err := query.Offset(offset).Limit(pageSize).Order("cloud_messages.created_at DESC").Find(&messages).Error; err != nil {
		return nil, 0, err
	}

	return messages, total, nil
}

func (r *adminMessageRepository) GetMessage(ctx context.Context, id string) (*models.CloudMessage, error) {
	var message models.CloudMessage
	if err := r.db.WithContext(ctx).Model(&models.CloudMessage{}).Joins("LEFT JOIN tenants ON cloud_messages.tenant_id = tenants.id").Joins("LEFT JOIN users ON cloud_messages.user_id = users.id").Where("cloud_messages.id = ? AND cloud_messages.is_deleted = ?", id, false).First(&message).Error; err != nil {
		return nil, err
	}
	return &message, nil
}

func (r *adminMessageRepository) DeleteMessage(ctx context.Context, id string) error {
	return deleteSyncedRecord(r.db.WithContext(ctx).Model(&models.CloudMessage{}), id)
}
