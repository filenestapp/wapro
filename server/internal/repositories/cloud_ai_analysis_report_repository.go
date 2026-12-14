package repositories

import (
	"context"
	"time"

	"gorm.io/gorm"

	"github.com/wa-plus/wa-plus-extension/server/internal/models"
)

type CloudAIAnalysisReportRepository interface {
	Create(ctx context.Context, report *models.CloudAIAnalysisReport) error
	Update(ctx context.Context, report *models.CloudAIAnalysisReport) error
	FindByExternalID(ctx context.Context, tenantID uint, externalID string) (*models.CloudAIAnalysisReport, error)
	FindByUserIDAndExternalID(ctx context.Context, userID uint, externalID string) (*models.CloudAIAnalysisReport, error)
	ListByTenantID(ctx context.Context, tenantID uint, limit int) ([]models.CloudAIAnalysisReport, error)
	ListByTenantIDSince(ctx context.Context, tenantID uint, since time.Time) ([]models.CloudAIAnalysisReport, error)
	ListByUserID(ctx context.Context, userID uint, limit int) ([]models.CloudAIAnalysisReport, error)
	ListByUserIDSince(ctx context.Context, userID uint, since time.Time) ([]models.CloudAIAnalysisReport, error)
	Delete(ctx context.Context, id uint) error
}

type cloudAIAnalysisReportRepository struct {
	db *gorm.DB
}

func NewCloudAIAnalysisReportRepository(db *gorm.DB) CloudAIAnalysisReportRepository {
	return &cloudAIAnalysisReportRepository{db: db}
}

func (r *cloudAIAnalysisReportRepository) Create(ctx context.Context, report *models.CloudAIAnalysisReport) error {
	return r.db.WithContext(ctx).Create(report).Error
}

func (r *cloudAIAnalysisReportRepository) Update(ctx context.Context, report *models.CloudAIAnalysisReport) error {
	return r.db.WithContext(ctx).Save(report).Error
}

func (r *cloudAIAnalysisReportRepository) FindByExternalID(ctx context.Context, tenantID uint, externalID string) (*models.CloudAIAnalysisReport, error) {
	var report models.CloudAIAnalysisReport
	err := r.db.WithContext(ctx).
		Where("tenant_id = ? AND external_id = ? AND is_deleted = ?", tenantID, externalID, false).
		First(&report).Error
	if err != nil {
		return nil, err
	}
	return &report, nil
}

func (r *cloudAIAnalysisReportRepository) FindByUserIDAndExternalID(ctx context.Context, userID uint, externalID string) (*models.CloudAIAnalysisReport, error) {
	var report models.CloudAIAnalysisReport
	err := r.db.WithContext(ctx).
		Where("user_id = ? AND external_id = ? AND is_deleted = ?", userID, externalID, false).
		First(&report).Error
	if err != nil {
		return nil, err
	}
	return &report, nil
}

func (r *cloudAIAnalysisReportRepository) ListByTenantID(ctx context.Context, tenantID uint, limit int) ([]models.CloudAIAnalysisReport, error) {
	var reports []models.CloudAIAnalysisReport
	query := r.db.WithContext(ctx).
		Where("tenant_id = ? AND is_deleted = ?", tenantID, false).
		Order("data_updated_at DESC")

	if limit > 0 {
		query = query.Limit(limit)
	}

	err := query.Find(&reports).Error
	return reports, err
}

func (r *cloudAIAnalysisReportRepository) ListByUserID(ctx context.Context, userID uint, limit int) ([]models.CloudAIAnalysisReport, error) {
	var reports []models.CloudAIAnalysisReport
	query := r.db.WithContext(ctx).
		Where("user_id = ? AND is_deleted = ?", userID, false).
		Order("data_updated_at DESC")

	if limit > 0 {
		query = query.Limit(limit)
	}

	err := query.Find(&reports).Error
	return reports, err
}

func (r *cloudAIAnalysisReportRepository) ListByUserIDSince(ctx context.Context, userID uint, since time.Time) ([]models.CloudAIAnalysisReport, error) {
	var reports []models.CloudAIAnalysisReport
	err := r.db.WithContext(ctx).
		Where("user_id = ? AND is_deleted = ? AND data_updated_at >= ?", userID, false, since).
		Order("data_updated_at DESC").
		Find(&reports).Error
	return reports, err
}

func (r *cloudAIAnalysisReportRepository) ListByTenantIDSince(ctx context.Context, tenantID uint, since time.Time) ([]models.CloudAIAnalysisReport, error) {
	var reports []models.CloudAIAnalysisReport
	err := r.db.WithContext(ctx).
		Where("tenant_id = ? AND is_deleted = ? AND data_updated_at >= ?", tenantID, false, since).
		Order("data_updated_at ASC").
		Find(&reports).Error
	return reports, err
}

func (r *cloudAIAnalysisReportRepository) Delete(ctx context.Context, id uint) error {
	var report models.CloudAIAnalysisReport
	if err := r.db.WithContext(ctx).First(&report, id).Error; err != nil {
		return err
	}

	// Soft delete
	report.IsDeleted = true
	report.DataUpdatedAt = time.Now().UTC()
	report.DeletedAt = gorm.DeletedAt{Time: time.Now().UTC(), Valid: true}

	return r.db.WithContext(ctx).Save(&report).Error
}
