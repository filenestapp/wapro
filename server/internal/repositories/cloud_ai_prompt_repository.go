package repositories

import (
	"context"
	"time"

	"gorm.io/gorm"

	"github.com/wa-plus/wa-plus-extension/server/internal/models"
)

type CloudAIPromptRepository interface {
	Create(ctx context.Context, prompt *models.CloudAIPrompt) error
	Update(ctx context.Context, prompt *models.CloudAIPrompt) error
	FindByExternalID(ctx context.Context, tenantID uint, externalID string) (*models.CloudAIPrompt, error)
	FindByUserIDAndExternalID(ctx context.Context, userID uint, externalID string) (*models.CloudAIPrompt, error)
	ListByTenantID(ctx context.Context, tenantID uint, limit int) ([]models.CloudAIPrompt, error)
	ListByTenantIDSince(ctx context.Context, tenantID uint, since time.Time) ([]models.CloudAIPrompt, error)
	ListByUserID(ctx context.Context, userID uint, limit int) ([]models.CloudAIPrompt, error)
	ListByUserIDSince(ctx context.Context, userID uint, since time.Time) ([]models.CloudAIPrompt, error)
	Delete(ctx context.Context, id uint) error
}

type cloudAIPromptRepository struct {
	db *gorm.DB
}

func NewCloudAIPromptRepository(db *gorm.DB) CloudAIPromptRepository {
	return &cloudAIPromptRepository{db: db}
}

func (r *cloudAIPromptRepository) Create(ctx context.Context, prompt *models.CloudAIPrompt) error {
	return r.db.WithContext(ctx).Create(prompt).Error
}

func (r *cloudAIPromptRepository) Update(ctx context.Context, prompt *models.CloudAIPrompt) error {
	return r.db.WithContext(ctx).Save(prompt).Error
}

func (r *cloudAIPromptRepository) FindByExternalID(ctx context.Context, tenantID uint, externalID string) (*models.CloudAIPrompt, error) {
	var prompt models.CloudAIPrompt
	err := r.db.WithContext(ctx).
		Where("tenant_id = ? AND external_id = ? AND is_deleted = ?", tenantID, externalID, false).
		First(&prompt).Error
	if err != nil {
		return nil, err
	}
	return &prompt, nil
}

func (r *cloudAIPromptRepository) FindByUserIDAndExternalID(ctx context.Context, userID uint, externalID string) (*models.CloudAIPrompt, error) {
	var prompt models.CloudAIPrompt
	err := r.db.WithContext(ctx).
		Where("user_id = ? AND external_id = ? AND is_deleted = ?", userID, externalID, false).
		First(&prompt).Error
	if err != nil {
		return nil, err
	}
	return &prompt, nil
}

func (r *cloudAIPromptRepository) ListByTenantID(ctx context.Context, tenantID uint, limit int) ([]models.CloudAIPrompt, error) {
	var prompts []models.CloudAIPrompt
	query := r.db.WithContext(ctx).
		Where("tenant_id = ? AND is_deleted = ?", tenantID, false).
		Order("data_updated_at DESC")

	if limit > 0 {
		query = query.Limit(limit)
	}

	err := query.Find(&prompts).Error
	return prompts, err
}

func (r *cloudAIPromptRepository) ListByUserID(ctx context.Context, userID uint, limit int) ([]models.CloudAIPrompt, error) {
	var prompts []models.CloudAIPrompt
	query := r.db.WithContext(ctx).
		Where("user_id = ? AND is_deleted = ?", userID, false).
		Order("data_updated_at DESC")

	if limit > 0 {
		query = query.Limit(limit)
	}

	err := query.Find(&prompts).Error
	return prompts, err
}

func (r *cloudAIPromptRepository) ListByUserIDSince(ctx context.Context, userID uint, since time.Time) ([]models.CloudAIPrompt, error) {
	var prompts []models.CloudAIPrompt
	err := r.db.WithContext(ctx).
		Where("user_id = ? AND is_deleted = ? AND data_updated_at >= ?", userID, false, since).
		Order("data_updated_at DESC").
		Find(&prompts).Error
	return prompts, err
}

func (r *cloudAIPromptRepository) ListByTenantIDSince(ctx context.Context, tenantID uint, since time.Time) ([]models.CloudAIPrompt, error) {
	var prompts []models.CloudAIPrompt
	err := r.db.WithContext(ctx).
		Where("tenant_id = ? AND is_deleted = ? AND data_updated_at >= ?", tenantID, false, since).
		Order("data_updated_at ASC").
		Find(&prompts).Error
	return prompts, err
}

func (r *cloudAIPromptRepository) Delete(ctx context.Context, id uint) error {
	var prompt models.CloudAIPrompt
	if err := r.db.WithContext(ctx).First(&prompt, id).Error; err != nil {
		return err
	}

	// Soft delete
	prompt.IsDeleted = true
	prompt.DataUpdatedAt = time.Now().UTC()
	prompt.DeletedAt = gorm.DeletedAt{Time: time.Now().UTC(), Valid: true}

	return r.db.WithContext(ctx).Save(&prompt).Error
}
