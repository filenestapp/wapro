package repositories

import (
	"context"
	"time"

	"gorm.io/gorm"

	"github.com/wa-plus/wa-plus-extension/server/internal/models"
)

type CloudTimeBasedReplyRepository interface {
	ListSince(ctx context.Context, tenantID uint, since time.Time) ([]models.CloudTimeBasedReply, error)
	FindByReplyID(ctx context.Context, tenantID uint, replyID string) (*models.CloudTimeBasedReply, error)
	Create(ctx context.Context, reply *models.CloudTimeBasedReply) error
	Update(ctx context.Context, reply *models.CloudTimeBasedReply) error

	// User-based methods (no tenant dependency)
	ListSinceByUserID(ctx context.Context, userID uint, since time.Time) ([]models.CloudTimeBasedReply, error)
	FindByUserIDAndReplyID(ctx context.Context, userID uint, replyID string) (*models.CloudTimeBasedReply, error)

	// Admin methods
	ListWithPagination(ctx context.Context, page, limit int, search, tenantID, enabled, userID string) ([]models.CloudTimeBasedReply, int64, error)
	FindByID(ctx context.Context, id uint) (*models.CloudTimeBasedReply, error)
	Delete(ctx context.Context, id uint) error
}

type cloudTimeBasedReplyRepository struct {
	db *gorm.DB
}

func NewCloudTimeBasedReplyRepository(db *gorm.DB) CloudTimeBasedReplyRepository {
	return &cloudTimeBasedReplyRepository{db: db}
}

func (r *cloudTimeBasedReplyRepository) ListSince(ctx context.Context, tenantID uint, since time.Time) ([]models.CloudTimeBasedReply, error) {
	query := r.db.WithContext(ctx).
		Where("tenant_id = ? AND data_updated_at > ?", tenantID, since).
		Order("data_updated_at ASC")

	var replies []models.CloudTimeBasedReply
	if err := query.Find(&replies).Error; err != nil {
		return nil, err
	}
	return replies, nil
}

func (r *cloudTimeBasedReplyRepository) FindByReplyID(ctx context.Context, tenantID uint, replyID string) (*models.CloudTimeBasedReply, error) {
	var reply models.CloudTimeBasedReply
	if err := r.db.WithContext(ctx).
		Where("tenant_id = ? AND reply_id = ?", tenantID, replyID).
		First(&reply).Error; err != nil {
		return nil, err
	}
	return &reply, nil
}

func (r *cloudTimeBasedReplyRepository) Create(ctx context.Context, reply *models.CloudTimeBasedReply) error {
	return r.db.WithContext(ctx).Create(reply).Error
}

func (r *cloudTimeBasedReplyRepository) Update(ctx context.Context, reply *models.CloudTimeBasedReply) error {
	return r.db.WithContext(ctx).Save(reply).Error
}

// User-based methods implementation

func (r *cloudTimeBasedReplyRepository) ListSinceByUserID(ctx context.Context, userID uint, since time.Time) ([]models.CloudTimeBasedReply, error) {
	query := r.db.WithContext(ctx).
		Where("user_id = ? AND data_updated_at > ?", userID, since).
		Order("data_updated_at ASC")

	var replies []models.CloudTimeBasedReply
	if err := query.Find(&replies).Error; err != nil {
		return nil, err
	}
	return replies, nil
}

func (r *cloudTimeBasedReplyRepository) FindByUserIDAndReplyID(ctx context.Context, userID uint, replyID string) (*models.CloudTimeBasedReply, error) {
	var reply models.CloudTimeBasedReply
	if err := r.db.WithContext(ctx).
		Where("user_id = ? AND reply_id = ?", userID, replyID).
		First(&reply).Error; err != nil {
		return nil, err
	}
	return &reply, nil
}

// Admin methods implementation

func (r *cloudTimeBasedReplyRepository) ListWithPagination(ctx context.Context, page, limit int, search, tenantID, enabled, userID string) ([]models.CloudTimeBasedReply, int64, error) {
	var replies []models.CloudTimeBasedReply
	var total int64

	offset := (page - 1) * limit

	query := r.db.WithContext(ctx).Model(&models.CloudTimeBasedReply{}).
		Joins("LEFT JOIN tenants ON cloud_time_based_replies.tenant_id = tenants.id").
		Joins("LEFT JOIN users ON cloud_time_based_replies.user_id = users.id")

	if search != "" {
		query = query.Where("cloud_time_based_replies.name ILIKE ? OR cloud_time_based_replies.message ILIKE ?",
			"%"+search+"%", "%"+search+"%")
	}

	if tenantID != "" {
		query = query.Where("cloud_time_based_replies.tenant_id = ?", tenantID)
	}

	if enabled != "" {
		query = query.Where("cloud_time_based_replies.enabled = ?", enabled == "true")
	}

	if userID != "" {
		query = query.Where("cloud_time_based_replies.user_id = ?", userID)
	}

	if err := query.Count(&total).Error; err != nil {
		return nil, 0, err
	}

	if err := query.Offset(offset).Limit(limit).Order("cloud_time_based_replies.created_at DESC").Find(&replies).Error; err != nil {
		return nil, 0, err
	}

	return replies, total, nil
}

func (r *cloudTimeBasedReplyRepository) FindByID(ctx context.Context, id uint) (*models.CloudTimeBasedReply, error) {
	var reply models.CloudTimeBasedReply
	if err := r.db.WithContext(ctx).
		Model(&models.CloudTimeBasedReply{}).
		Joins("LEFT JOIN tenants ON cloud_time_based_replies.tenant_id = tenants.id").
		Joins("LEFT JOIN users ON cloud_time_based_replies.user_id = users.id").
		Where("cloud_time_based_replies.id = ?", id).
		First(&reply).Error; err != nil {
		return nil, err
	}
	return &reply, nil
}

func (r *cloudTimeBasedReplyRepository) Delete(ctx context.Context, id uint) error {
	return r.db.WithContext(ctx).Delete(&models.CloudTimeBasedReply{}, id).Error
}
