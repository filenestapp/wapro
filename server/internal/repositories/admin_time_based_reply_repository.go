package repositories

import (
	"context"

	"github.com/wa-plus/wa-plus-extension/server/internal/models"
	"gorm.io/gorm"
)

type AdminTimeBasedReplyRepository interface {
	ListTimeBasedReplies(ctx context.Context, page, limit int, search, tenantID, enabled, userID string) ([]models.CloudTimeBasedReply, int64, error)
	GetTimeBasedReply(ctx context.Context, id string) (*models.CloudTimeBasedReply, error)
	DeleteTimeBasedReply(ctx context.Context, id string) error
}

type adminTimeBasedReplyRepository struct {
	db *gorm.DB
}

func NewAdminTimeBasedReplyRepository(db *gorm.DB) AdminTimeBasedReplyRepository {
	return &adminTimeBasedReplyRepository{db: db}
}

func (r *adminTimeBasedReplyRepository) ListTimeBasedReplies(ctx context.Context, page, limit int, search, tenantID, enabled, userID string) ([]models.CloudTimeBasedReply, int64, error) {
	var replies []models.CloudTimeBasedReply
	var total int64

	offset := (page - 1) * limit

	query := r.db.WithContext(ctx).Model(&models.CloudTimeBasedReply{}).Joins("LEFT JOIN tenants ON time_based_replies.tenant_id = tenants.id").Joins("LEFT JOIN users ON time_based_replies.user_id = users.id")

	if search != "" {
		query = query.Where("time_based_replies.name ILIKE ? OR time_based_replies.message ILIKE ?",
			"%"+search+"%", "%"+search+"%")
	}

	if tenantID != "" {
		query = query.Where("time_based_replies.tenant_id = ?", tenantID)
	}

	if enabled != "" {
		query = query.Where("time_based_replies.enabled = ?", enabled == "true")
	}

	if userID != "" {
		query = query.Where("time_based_replies.user_id = ?", userID)
	}

	if err := query.Count(&total).Error; err != nil {
		return nil, 0, err
	}

	if err := query.Offset(offset).Limit(limit).Order("time_based_replies.created_at DESC").Find(&replies).Error; err != nil {
		return nil, 0, err
	}

	return replies, total, nil
}

func (r *adminTimeBasedReplyRepository) GetTimeBasedReply(ctx context.Context, id string) (*models.CloudTimeBasedReply, error) {
	var reply models.CloudTimeBasedReply
	if err := r.db.WithContext(ctx).Model(&models.CloudTimeBasedReply{}).Joins("LEFT JOIN tenants ON time_based_replies.tenant_id = tenants.id").Joins("LEFT JOIN users ON time_based_replies.user_id = users.id").Where("time_based_replies.id = ?", id).First(&reply).Error; err != nil {
		return nil, err
	}
	return &reply, nil
}

func (r *adminTimeBasedReplyRepository) DeleteTimeBasedReply(ctx context.Context, id string) error {
	return r.db.WithContext(ctx).Model(&models.CloudTimeBasedReply{}).Where("id = ?", id).Update("is_deleted", true).Error
}
