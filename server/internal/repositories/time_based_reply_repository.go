package repositories

import (
	"github.com/wa-plus/wa-plus-extension/server/internal/models"

	"gorm.io/gorm"
)

type TimeBasedReplyRepository struct {
	db *gorm.DB
}

func NewTimeBasedReplyRepository(db *gorm.DB) *TimeBasedReplyRepository {
	return &TimeBasedReplyRepository{db: db}
}

func (r *TimeBasedReplyRepository) FindAll(userID uint) ([]models.CloudTimeBasedReply, error) {
	var replies []models.CloudTimeBasedReply
	err := r.db.Where("user_id = ?", userID).Find(&replies).Error
	return replies, err
}

func (r *TimeBasedReplyRepository) FindByID(userId, id uint) (*models.CloudTimeBasedReply, error) {
	var reply models.CloudTimeBasedReply
	err := r.db.Where("user_id = ? AND id = ?", userId, id).First(&reply).Error
	if err != nil {
		return nil, err
	}
	return &reply, nil
}

func (r *TimeBasedReplyRepository) Create(reply *models.CloudTimeBasedReply) error {
	return r.db.Create(reply).Error
}

func (r *TimeBasedReplyRepository) Update(reply *models.CloudTimeBasedReply) error {
	return r.db.Save(reply).Error
}

func (r *TimeBasedReplyRepository) Delete(userID, id uint) error {
	return r.db.Where("user_id = ? AND id = ?", userID, id).Delete(&models.CloudTimeBasedReply{}).Error
}

func (r *TimeBasedReplyRepository) FindActive(userID uint) ([]models.CloudTimeBasedReply, error) {
	var replies []models.CloudTimeBasedReply
	err := r.db.Where("user_id = ? AND enabled = ?", userID, true).Find(&replies).Error
	return replies, err
}

func (r *TimeBasedReplyRepository) BulkUpsert(replies []models.CloudTimeBasedReply) error {
	for _, reply := range replies {
		var existing models.CloudTimeBasedReply
		err := r.db.Where("user_id = ? AND id = ?", reply.UserID, reply.ID).First(&existing).Error

		if err == gorm.ErrRecordNotFound {
			// Create new record
			if err := r.db.Create(&reply).Error; err != nil {
				return err
			}
		} else if err != nil {
			return err
		} else {
			// Update existing record if client is newer
			if reply.UpdatedAt.After(existing.UpdatedAt) {
				if err := r.db.Save(&reply).Error; err != nil {
					return err
				}
			}
		}
	}
	return nil
}
