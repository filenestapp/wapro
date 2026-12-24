package repositories

import (
	"context"
	"errors"
	"time"

	"gorm.io/gorm"

	"github.com/wa-plus/wa-plus-extension/server/internal/models"
)

type CloudCampaignRepository interface {
	// FindByExternalID also finds a deleted record of the user.
	FindByExternalID(ctx context.Context, tenantID, userID uint, externalID string) (*models.CloudCampaign, error)
	Create(ctx context.Context, campaign *models.CloudCampaign) error
	// Update changes nothing in a deleted record, and answers gorm.ErrRecordNotFound for it.
	Update(ctx context.Context, campaign *models.CloudCampaign) error
	Upsert(ctx context.Context, campaign *models.CloudCampaign) (*models.CloudCampaign, error)
	ListSince(ctx context.Context, tenantID uint, since time.Time) ([]models.CloudCampaign, error)

	// User-based methods (no tenant dependency)
	FindByUserID(ctx context.Context, userID uint) ([]*models.CloudCampaign, error)
	FindByUserIDAndExternalID(ctx context.Context, userID uint, externalID string) (*models.CloudCampaign, error)
	ListSinceByUserID(ctx context.Context, userID uint, since time.Time) ([]models.CloudCampaign, error)
}

type cloudCampaignRepository struct {
	db *gorm.DB
}

func NewCloudCampaignRepository(db *gorm.DB) CloudCampaignRepository {
	return &cloudCampaignRepository{db: db}
}

func (r *cloudCampaignRepository) FindByExternalID(ctx context.Context, tenantID, userID uint, externalID string) (*models.CloudCampaign, error) {
	var campaign models.CloudCampaign
	if err := r.db.WithContext(ctx).
		Where("tenant_id = ? AND user_id = ? AND campaign_id = ?", tenantID, userID, externalID).
		First(&campaign).Error; err != nil {
		return nil, err
	}
	return &campaign, nil
}

func (r *cloudCampaignRepository) Create(ctx context.Context, campaign *models.CloudCampaign) error {
	return r.db.WithContext(ctx).Create(campaign).Error
}

func (r *cloudCampaignRepository) Update(ctx context.Context, campaign *models.CloudCampaign) error {
	// Use Select to only update specific fields, excluding created_at
	updates := map[string]interface{}{
		"updated_at":      time.Now().UTC(),
		"data_updated_at": campaign.DataUpdatedAt,
	}

	// Only update fields that are actually provided in the campaign object
	if campaign.Name != "" {
		updates["name"] = campaign.Name
	}
	if campaign.MessageID != nil {
		updates["message_id"] = campaign.MessageID
	}
	if campaign.ContactIDs != nil {
		updates["contact_ids"] = campaign.ContactIDs
	}
	if campaign.Status != "" {
		updates["status"] = campaign.Status
	}
	if campaign.ScheduledAt != nil {
		updates["scheduled_at"] = campaign.ScheduledAt
	}
	if campaign.CompletedAt != nil {
		updates["completed_at"] = campaign.CompletedAt
	}
	if campaign.FailedAt != nil {
		updates["failed_at"] = campaign.FailedAt
	}
	if campaign.PausedAt != nil {
		updates["paused_at"] = campaign.PausedAt
	}
	if campaign.ResumedAt != nil {
		updates["resumed_at"] = campaign.ResumedAt
	}
	if campaign.MessageContent != "" {
		updates["message_content"] = campaign.MessageContent
	}
	if campaign.MessageMedia != nil {
		updates["message_media"] = campaign.MessageMedia
	}
	if campaign.MessageDelay > 0 {
		updates["message_delay"] = campaign.MessageDelay
	}
	if campaign.ContactResults != nil {
		updates["contact_results"] = campaign.ContactResults
	}
	if campaign.FailureReason != "" {
		updates["failure_reason"] = campaign.FailureReason
	}
	// Always update these fields
	updates["success_count"] = campaign.SuccessCount
	updates["failed_count"] = campaign.FailedCount
	updates["version"] = campaign.Version
	updates["source"] = campaign.Source
	updates["is_deleted"] = campaign.IsDeleted

	// The campaign can be deleted between reading and writing it.
	live := r.db.WithContext(ctx).Model(&models.CloudCampaign{}).Where("id = ? AND is_deleted = ?", campaign.ID, false).Session(&gorm.Session{})
	result := live.Updates(updates)
	if result.Error != nil || result.RowsAffected > 0 {
		return result.Error
	}
	// MySQL also reports no rows when the values are the same as before.
	return live.Select("id").Take(&models.CloudCampaign{}).Error
}

func (r *cloudCampaignRepository) Upsert(ctx context.Context, campaign *models.CloudCampaign) (*models.CloudCampaign, error) {
	if campaign.DataUpdatedAt.IsZero() {
		campaign.DataUpdatedAt = time.Now().UTC()
	}

	existing, err := r.FindByExternalID(ctx, campaign.TenantID, campaign.UserID, campaign.CampaignID)
	if err != nil && err != gorm.ErrRecordNotFound {
		return nil, err
	}

	if existing != nil {
		// A device that has not seen the deletion yet must not bring the campaign back: it would be sent.
		if existing.IsDeleted {
			return existing, nil
		}
		existing.Name = campaign.Name
		existing.MessageID = campaign.MessageID
		existing.ContactIDs = campaign.ContactIDs
		existing.Status = campaign.Status
		existing.ScheduledAt = campaign.ScheduledAt
		existing.CompletedAt = campaign.CompletedAt
		existing.SuccessCount = campaign.SuccessCount
		existing.FailedCount = campaign.FailedCount
		existing.MessageContent = campaign.MessageContent
		existing.MessageMedia = campaign.MessageMedia
		existing.MessageDelay = campaign.MessageDelay
		existing.FailureReason = campaign.FailureReason
		existing.FailedAt = campaign.FailedAt
		existing.PausedAt = campaign.PausedAt
		existing.ResumedAt = campaign.ResumedAt
		existing.ContactResults = campaign.ContactResults
		existing.Version = campaign.Version
		existing.DataUpdatedAt = campaign.DataUpdatedAt
		existing.Source = campaign.Source
		existing.IsDeleted = campaign.IsDeleted
		existing.LegacyPayload = campaign.LegacyPayload

		if err := r.Update(ctx, existing); err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return r.FindByExternalID(ctx, campaign.TenantID, campaign.UserID, campaign.CampaignID)
			}
			return nil, err
		}
		return existing, nil
	}

	if err := r.Create(ctx, campaign); err != nil {
		return nil, err
	}
	return campaign, nil
}

func (r *cloudCampaignRepository) ListSince(ctx context.Context, tenantID uint, since time.Time) ([]models.CloudCampaign, error) {
	query := r.db.WithContext(ctx).
		Where("tenant_id = ? AND data_updated_at > ?", tenantID, since).
		Order("data_updated_at ASC")

	var campaigns []models.CloudCampaign
	if err := query.Find(&campaigns).Error; err != nil {
		return nil, err
	}
	return campaigns, nil
}

// User-based methods implementation

func (r *cloudCampaignRepository) FindByUserID(ctx context.Context, userID uint) ([]*models.CloudCampaign, error) {
	var campaigns []*models.CloudCampaign
	query := r.db.WithContext(ctx).
		Where("user_id = ? AND is_deleted = ?", userID, false).
		Order("data_updated_at DESC")

	if err := query.Find(&campaigns).Error; err != nil {
		return nil, err
	}
	return campaigns, nil
}

func (r *cloudCampaignRepository) FindByUserIDAndExternalID(ctx context.Context, userID uint, externalID string) (*models.CloudCampaign, error) {
	var campaign models.CloudCampaign
	if err := r.db.WithContext(ctx).
		Where("user_id = ? AND campaign_id = ? AND is_deleted = ?", userID, externalID, false).
		First(&campaign).Error; err != nil {
		return nil, err
	}
	return &campaign, nil
}

func (r *cloudCampaignRepository) ListSinceByUserID(ctx context.Context, userID uint, since time.Time) ([]models.CloudCampaign, error) {
	query := r.db.WithContext(ctx).
		Where("user_id = ? AND data_updated_at > ?", userID, since).
		Order("data_updated_at ASC")

	var campaigns []models.CloudCampaign
	if err := query.Find(&campaigns).Error; err != nil {
		return nil, err
	}
	return campaigns, nil
}
