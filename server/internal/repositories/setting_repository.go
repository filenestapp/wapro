package repositories

import (
	"time"

	"github.com/wa-plus/wa-plus-extension/server/internal/models"

	"gorm.io/gorm"
)

type SettingRepository struct {
	db *gorm.DB
}

func NewSettingRepository(db *gorm.DB) *SettingRepository {
	return &SettingRepository{db: db}
}

func (r *SettingRepository) FindAll(tenantID, userID uint) ([]models.Setting, error) {
	var settings []models.Setting
	err := r.db.Where("user_id = ?", userID).Find(&settings).Error
	return settings, err
}

func (r *SettingRepository) FindAllByUser(userID uint) ([]models.Setting, error) {
	var settings []models.Setting
	err := r.db.Where("user_id = ?", userID).Find(&settings).Error
	return settings, err
}

func (r *SettingRepository) FindByKey(tenantID, userID uint, key string) (*models.Setting, error) {
	var setting models.Setting
	err := r.db.Where("user_id = ? AND `key` = ?", userID, key).First(&setting).Error
	if err != nil {
		return nil, err
	}
	return &setting, nil
}

func (r *SettingRepository) Upsert(setting *models.Setting) error {
	if setting.UpdatedAt.IsZero() {
		setting.UpdatedAt = time.Now().UTC()
	}

	// 先尝试查找已存在的记录
	var existing models.Setting
	err := r.db.Where("user_id = ? AND `key` = ?", setting.UserID, setting.Key).First(&existing).Error

	if err == gorm.ErrRecordNotFound {
		// 不存在，创建新记录
		return r.db.Create(setting).Error
	} else if err != nil {
		// 其他错误
		return err
	}

	// 存在，更新记录
	setting.ID = existing.ID
	setting.CreatedAt = existing.CreatedAt
	return r.db.Save(setting).Error
}

func (r *SettingRepository) Delete(tenantID, userID uint, key string) error {
	var setting models.Setting
	if err := r.db.Where("user_id = ? AND `key` = ?", userID, key).First(&setting).Error; err != nil {
		return err
	}

	// Soft delete
	setting.DeletedAt = gorm.DeletedAt{Time: time.Now().UTC(), Valid: true}
	setting.UpdatedAt = time.Now().UTC()

	return r.db.Save(&setting).Error
}

func (r *SettingRepository) FindByTenantAndUser(userID uint) ([]models.Setting, error) {
	var settings []models.Setting
	err := r.db.Where("user_id = ?", userID).Find(&settings).Error
	return settings, err
}
