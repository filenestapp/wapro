package repositories

import (
	"context"
	"errors"
	"time"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"

	"github.com/wa-plus/wa-plus-extension/server/internal/models"
)

type CloudCampaignRepository interface {
	// FindByExternalID also finds a deleted record of the user.
	FindByExternalID(ctx context.Context, tenantID, userID uint, externalID string) (*models.CloudCampaign, error)
	Create(ctx context.Context, campaign *models.CloudCampaign) error
	// Update is for older clients. It changes nothing in a deleted record or in one that has a device, and answers
	// gorm.ErrRecordNotFound for them.
	Update(ctx context.Context, campaign *models.CloudCampaign) error
	Upsert(ctx context.Context, campaign *models.CloudCampaign) (*models.CloudCampaign, error)

	// Campaigns of a workspace seat
	FindByUserID(ctx context.Context, tenantID, userID uint) ([]*models.CloudCampaign, error)
	// ListByNumber leaves out the results of the recipients.
	ListByNumber(ctx context.Context, tenantID, userID uint, number, status string) ([]*models.CloudCampaign, error)
	FindByUserIDAndExternalID(ctx context.Context, tenantID, userID uint, externalID string) (*models.CloudCampaign, error)
	// Change locks the record of the user, also a deleted one, and stores what `change` did to it if that returns true.
	Change(ctx context.Context, tenantID, userID uint, externalID string, change func(*models.CloudCampaign) bool) (*models.CloudCampaign, error)
	ListSinceByUserID(ctx context.Context, tenantID, userID uint, since time.Time) ([]models.CloudCampaign, error)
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

	// The campaign can be deleted, or get a device, between reading and writing it.
	live := r.db.WithContext(ctx).Model(&models.CloudCampaign{}).
		Where("tenant_id = ? AND user_id = ? AND id = ? AND is_deleted = ? AND assigned_device_id = ?", campaign.TenantID, campaign.UserID, campaign.ID, false, "").Session(&gorm.Session{})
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
		// And only its device changes a campaign that has one, by the routes for that.
		if existing.IsDeleted || existing.AssignedDeviceID != "" || (existing.WhatsAppNumber != "" && existing.WhatsAppNumber != campaign.WhatsAppNumber) {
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

func (r *cloudCampaignRepository) FindByUserID(ctx context.Context, tenantID, userID uint) ([]*models.CloudCampaign, error) {
	var campaigns []*models.CloudCampaign
	query := r.db.WithContext(ctx).
		Where("tenant_id = ? AND user_id = ? AND is_deleted = ?", tenantID, userID, false).
		Order("data_updated_at DESC")

	if err := query.Find(&campaigns).Error; err != nil {
		return nil, err
	}
	return campaigns, nil
}

func (r *cloudCampaignRepository) ListByNumber(ctx context.Context, tenantID, userID uint, number, status string) ([]*models.CloudCampaign, error) {
	query := r.db.WithContext(ctx).Omit("contact_results").
		Where("tenant_id = ? AND user_id = ? AND is_deleted = ?", tenantID, userID, false).
		Where("whatsapp_number = ?", number)
	if status != "" {
		query = query.Where("status = ?", status)
	}
	var campaigns []*models.CloudCampaign
	if err := query.Order("created_at DESC, id DESC").Find(&campaigns).Error; err != nil {
		return nil, err
	}
	return campaigns, nil
}

// Device operations track control and progress separately from the legacy sync version.
var controlColumns = []string{
	"updated_at", "data_updated_at", "status", "scheduled_at", "completed_at", "failed_at", "paused_at", "resumed_at",
	"failure_reason", "contact_results", "success_count", "failed_count", "is_deleted", "whatsapp_number",
	"assigned_device_id", "assigned_device_label", "active_run_token", "cancel_requested_at", "force_cancelled",
	"control_version", "progress_version",
}

func (r *cloudCampaignRepository) Change(ctx context.Context, tenantID, userID uint, externalID string, change func(*models.CloudCampaign) bool) (*models.CloudCampaign, error) {
	var campaign models.CloudCampaign
	err := r.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).
			Where("tenant_id = ? AND user_id = ? AND campaign_id = ?", tenantID, userID, externalID).Take(&campaign).Error; err != nil {
			return err
		}
		if !change(&campaign) {
			return nil
		}
		campaign.DataUpdatedAt = time.Now().UTC()
		return tx.Model(&campaign).Where("tenant_id = ? AND user_id = ?", tenantID, userID).Select(controlColumns).Updates(&campaign).Error
	})
	if err != nil {
		return nil, err
	}
	return &campaign, nil
}

func (r *cloudCampaignRepository) FindByUserIDAndExternalID(ctx context.Context, tenantID, userID uint, externalID string) (*models.CloudCampaign, error) {
	var campaign models.CloudCampaign
	if err := r.db.WithContext(ctx).
		Where("tenant_id = ? AND user_id = ? AND campaign_id = ? AND is_deleted = ?", tenantID, userID, externalID, false).
		First(&campaign).Error; err != nil {
		return nil, err
	}
	return &campaign, nil
}

func (r *cloudCampaignRepository) ListSinceByUserID(ctx context.Context, tenantID, userID uint, since time.Time) ([]models.CloudCampaign, error) {
	query := r.db.WithContext(ctx).
		Where("tenant_id = ? AND user_id = ? AND data_updated_at > ?", tenantID, userID, since).
		Order("data_updated_at ASC")

	var campaigns []models.CloudCampaign
	if err := query.Find(&campaigns).Error; err != nil {
		return nil, err
	}
	return campaigns, nil
}
