package repositories

import (
	"context"
	"strings"
	"time"

	"github.com/wa-plus/wa-plus-extension/server/internal/models"
	"gorm.io/gorm"
)

type AdminCampaignRepository interface {
	ListCampaigns(ctx context.Context, page, pageSize int, search, tenantID, status, userID string) ([]models.CloudCampaign, int64, error)
	GetCampaign(ctx context.Context, id string) (*models.CloudCampaign, error)
	DeleteCampaign(ctx context.Context, id string, tenantID, userID uint) error
}

type adminCampaignRepository struct {
	db *gorm.DB
}

func NewAdminCampaignRepository(db *gorm.DB) AdminCampaignRepository {
	return &adminCampaignRepository{db: db}
}

func (r *adminCampaignRepository) ListCampaigns(ctx context.Context, page, pageSize int, search, tenantID, status, userID string) ([]models.CloudCampaign, int64, error) {
	var total int64

	offset := (page - 1) * pageSize

	query := r.applyListFilters(r.db.WithContext(ctx).Model(&models.CloudCampaign{}).Where("cloud_campaigns.is_deleted = ?", false), search, tenantID, status, userID)

	if err := query.Session(&gorm.Session{}).Count(&total).Error; err != nil {
		return nil, 0, err
	}

	var ids []uint
	if err := query.Session(&gorm.Session{}).
		Select("cloud_campaigns.id").
		Order("cloud_campaigns.created_at DESC, cloud_campaigns.id DESC").
		Offset(offset).
		Limit(pageSize).
		Pluck("cloud_campaigns.id", &ids).Error; err != nil {
		return nil, 0, err
	}

	if len(ids) == 0 {
		return []models.CloudCampaign{}, total, nil
	}

	var pageRows []models.CloudCampaign
	if err := query.Session(&gorm.Session{}).Where("cloud_campaigns.id IN ?", ids).
		Find(&pageRows).Error; err != nil {
		return nil, 0, err
	}

	campaigns := make([]models.CloudCampaign, 0, len(pageRows))
	byID := make(map[uint]models.CloudCampaign, len(pageRows))
	for _, campaign := range pageRows {
		byID[campaign.ID] = campaign
	}
	for _, id := range ids {
		if campaign, ok := byID[id]; ok {
			campaigns = append(campaigns, campaign)
		}
	}

	return campaigns, total, nil
}

func (r *adminCampaignRepository) GetCampaign(ctx context.Context, id string) (*models.CloudCampaign, error) {
	var campaign models.CloudCampaign
	if err := r.db.WithContext(ctx).Model(&models.CloudCampaign{}).Where("cloud_campaigns.id = ? AND cloud_campaigns.is_deleted = ?", id, false).First(&campaign).Error; err != nil {
		return nil, err
	}
	return &campaign, nil
}

func (r *adminCampaignRepository) DeleteCampaign(ctx context.Context, id string, tenantID, userID uint) error {
	return r.db.WithContext(ctx).Model(&models.CloudCampaign{}).
		Where("id = ? AND tenant_id = ? AND user_id = ? AND is_deleted = ?", id, tenantID, userID, false).
		Updates(map[string]any{
			"is_deleted":      true,
			"data_updated_at": time.Now().UTC().Truncate(time.Millisecond),
			"control_version": gorm.Expr("control_version + 1"),
			"version":         gorm.Expr("IF(assigned_device_id = '', version + 1, version)"),
		}).Error
}

func (r *adminCampaignRepository) applyListFilters(query *gorm.DB, search, tenantID, status, userID string) *gorm.DB {
	search = strings.TrimSpace(search)
	if search != "" {
		searchPattern := "%" + search + "%"
		query = query.Where(
			"cloud_campaigns.campaign_id LIKE ? OR cloud_campaigns.name LIKE ? OR cloud_campaigns.message_content LIKE ?",
			searchPattern,
			searchPattern,
			searchPattern,
		)
	}

	if tenantID != "" {
		query = query.Where("cloud_campaigns.tenant_id = ?", tenantID)
	}

	if status != "" {
		query = query.Where("cloud_campaigns.status = ?", status)
	}

	if userID != "" {
		query = query.Where("cloud_campaigns.user_id = ?", userID)
	}

	return query
}
