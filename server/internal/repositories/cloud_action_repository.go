package repositories

import (
	"context"
	"time"

	"gorm.io/gorm"

	"github.com/wa-plus/wa-plus-extension/server/internal/models"
)

type CloudActionRepository interface {
	// Tenant-based methods
	ListSince(ctx context.Context, tenantID uint, since time.Time) ([]models.CloudAction, error)
	FindByActionID(ctx context.Context, tenantID uint, actionID string) (*models.CloudAction, error)
	Create(ctx context.Context, action *models.CloudAction) error
	Update(ctx context.Context, action *models.CloudAction) error

	// User-based methods (no tenant dependency)
	ListByUserID(ctx context.Context, userID uint) ([]models.CloudAction, error)
	ListSinceByUserID(ctx context.Context, userID uint, since time.Time) ([]models.CloudAction, error)
	FindByUserIDAndActionID(ctx context.Context, userID uint, actionID string) (*models.CloudAction, error)

	// Default actions management
	ListDefaultActions(ctx context.Context) ([]models.CloudAction, error)
	UpsertDefaultAction(ctx context.Context, action *models.CloudAction) error
}

type cloudActionRepository struct {
	db *gorm.DB
}

func NewCloudActionRepository(db *gorm.DB) CloudActionRepository {
	return &cloudActionRepository{db: db}
}

func (r *cloudActionRepository) ListSince(ctx context.Context, tenantID uint, since time.Time) ([]models.CloudAction, error) {
	query := r.db.WithContext(ctx).
		Where("tenant_id = ? AND data_updated_at > ?", tenantID, since).
		Order("data_updated_at ASC")

	var actions []models.CloudAction
	if err := query.Find(&actions).Error; err != nil {
		return nil, err
	}
	return actions, nil
}

func (r *cloudActionRepository) FindByActionID(ctx context.Context, tenantID uint, actionID string) (*models.CloudAction, error) {
	var action models.CloudAction
	if err := r.db.WithContext(ctx).
		Where("tenant_id = ? AND action_id = ?", tenantID, actionID).
		First(&action).Error; err != nil {
		return nil, err
	}
	return &action, nil
}

func (r *cloudActionRepository) Create(ctx context.Context, action *models.CloudAction) error {
	return r.db.WithContext(ctx).Create(action).Error
}

func (r *cloudActionRepository) Update(ctx context.Context, action *models.CloudAction) error {
	return r.db.WithContext(ctx).Save(action).Error
}

// User-based methods implementation

func (r *cloudActionRepository) ListByUserID(ctx context.Context, userID uint) ([]models.CloudAction, error) {
	query := r.db.WithContext(ctx).
		Where("user_id = ? AND is_deleted = ?", userID, false).
		Order("priority ASC, created_at ASC")

	var actions []models.CloudAction
	if err := query.Find(&actions).Error; err != nil {
		return nil, err
	}
	return actions, nil
}

func (r *cloudActionRepository) ListSinceByUserID(ctx context.Context, userID uint, since time.Time) ([]models.CloudAction, error) {
	query := r.db.WithContext(ctx).
		Where("user_id = ? AND data_updated_at > ?", userID, since).
		Order("data_updated_at ASC")

	var actions []models.CloudAction
	if err := query.Find(&actions).Error; err != nil {
		return nil, err
	}
	return actions, nil
}

func (r *cloudActionRepository) FindByUserIDAndActionID(ctx context.Context, userID uint, actionID string) (*models.CloudAction, error) {
	var action models.CloudAction
	if err := r.db.WithContext(ctx).
		Where("user_id = ? AND action_id = ?", userID, actionID).
		First(&action).Error; err != nil {
		return nil, err
	}
	return &action, nil
}

// Default actions management

func (r *cloudActionRepository) ListDefaultActions(ctx context.Context) ([]models.CloudAction, error) {
	query := r.db.WithContext(ctx).
		Where("is_default = ? AND is_deleted = ?", true, false).
		Order("priority ASC, created_at ASC")

	var actions []models.CloudAction
	if err := query.Find(&actions).Error; err != nil {
		return nil, err
	}
	return actions, nil
}

func (r *cloudActionRepository) UpsertDefaultAction(ctx context.Context, action *models.CloudAction) error {
	var existing models.CloudAction
	err := r.db.WithContext(ctx).
		Where("action_id = ? AND is_default = ?", action.ActionID, true).
		First(&existing).Error

	if err != nil && err == gorm.ErrRecordNotFound {
		// Create new default action
		action.IsDefault = true
		return r.Create(ctx, action)
	} else if err != nil {
		return err
	}

	// Update existing default action
	existing.Name = action.Name
	existing.Action = action.Action
	existing.Checked = action.Checked
	existing.Icon = action.Icon
	existing.Label = action.Label
	existing.Description = action.Description
	existing.Priority = action.Priority
	existing.Version = action.Version
	existing.DataUpdatedAt = action.DataUpdatedAt
	existing.Source = action.Source
	existing.IsDeleted = action.IsDeleted

	return r.Update(ctx, &existing)
}