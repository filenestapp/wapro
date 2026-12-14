package repositories

import (
	"context"
	"time"

	"gorm.io/gorm"

	"github.com/wa-plus/wa-plus-extension/server/internal/models"
)

type FileUploadRepository interface {
	Create(ctx context.Context, file *models.FileUpload) error
	FindByChecksum(ctx context.Context, userID uint, checksum string) (*models.FileUpload, error)
	FindByFileKey(ctx context.Context, userID uint, fileKey string) (*models.FileUpload, error)
	UpdateUploadCount(ctx context.Context, userID uint, fileKey string, lastUploadAt time.Time) error
	ListByUser(ctx context.Context, userID uint, limit, offset int) ([]models.FileUpload, int64, error)
	Delete(ctx context.Context, userID uint, fileKey string) error
}

type fileUploadRepository struct {
	db *gorm.DB
}

func NewFileUploadRepository(db *gorm.DB) FileUploadRepository {
	return &fileUploadRepository{db: db}
}

func (r *fileUploadRepository) Create(ctx context.Context, file *models.FileUpload) error {
	return r.db.WithContext(ctx).Create(file).Error
}

func (r *fileUploadRepository) FindByChecksum(ctx context.Context, userID uint, checksum string) (*models.FileUpload, error) {
	var file models.FileUpload
	err := r.db.WithContext(ctx).
		Where("checksum = ?", checksum).
		First(&file).Error
	if err != nil {
		return nil, err
	}
	return &file, nil
}

func (r *fileUploadRepository) FindByFileKey(ctx context.Context, userID uint, fileKey string) (*models.FileUpload, error) {
	var file models.FileUpload
	err := r.db.WithContext(ctx).
		Where("user_id = ? AND file_key = ?", userID, fileKey).
		First(&file).Error
	if err != nil {
		return nil, err
	}
	return &file, nil
}

func (r *fileUploadRepository) UpdateUploadCount(ctx context.Context, userID uint, fileKey string, lastUploadAt time.Time) error {
	return r.db.WithContext(ctx).Model(&models.FileUpload{}).
		Where("user_id = ? AND file_key = ?", userID, fileKey).
		Updates(map[string]interface{}{
			"upload_count":   gorm.Expr("upload_count + ?", 1),
			"last_upload_at": lastUploadAt,
		}).Error
}

func (r *fileUploadRepository) ListByUser(ctx context.Context, userID uint, limit, offset int) ([]models.FileUpload, int64, error) {
	var files []models.FileUpload
	query := r.db.WithContext(ctx).Model(&models.FileUpload{}).
		Where("user_id = ?", userID)

	var total int64
	if err := query.Count(&total).Error; err != nil {
		return nil, 0, err
	}

	err := query.Order("last_upload_at DESC").Limit(limit).Offset(offset).Find(&files).Error
	return files, total, err
}

func (r *fileUploadRepository) Delete(ctx context.Context, userID uint, fileKey string) error {
	return r.db.WithContext(ctx).
		Where("user_id = ? AND file_key = ?", userID, fileKey).
		Delete(&models.FileUpload{}).Error
}
