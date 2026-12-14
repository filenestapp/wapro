package repositories

import (
	"context"
	"time"

	"gorm.io/gorm"

	"github.com/wa-plus/wa-plus-extension/server/internal/models"
)

type CloudKnowledgeRepository interface {
	ListSince(ctx context.Context, tenantID uint, since time.Time) ([]models.CloudKnowledgeEntry, error)
	FindByEntryID(ctx context.Context, tenantID uint, entryID string) (*models.CloudKnowledgeEntry, error)
	Create(ctx context.Context, entry *models.CloudKnowledgeEntry) error
	Update(ctx context.Context, entry *models.CloudKnowledgeEntry) error

	// User-based methods (no tenant dependency)
	ListSinceByUserID(ctx context.Context, userID uint, since time.Time) ([]models.CloudKnowledgeEntry, error)
	FindByUserIDAndEntryID(ctx context.Context, userID uint, entryID string) (*models.CloudKnowledgeEntry, error)
}

type cloudKnowledgeRepository struct {
	db *gorm.DB
}

func NewCloudKnowledgeRepository(db *gorm.DB) CloudKnowledgeRepository {
	return &cloudKnowledgeRepository{db: db}
}

func (r *cloudKnowledgeRepository) ListSince(ctx context.Context, tenantID uint, since time.Time) ([]models.CloudKnowledgeEntry, error) {
	query := r.db.WithContext(ctx).
		Where("tenant_id = ? AND data_updated_at > ?", tenantID, since).
		Order("data_updated_at ASC")

	var entries []models.CloudKnowledgeEntry
	if err := query.Find(&entries).Error; err != nil {
		return nil, err
	}
	return entries, nil
}

func (r *cloudKnowledgeRepository) FindByEntryID(ctx context.Context, tenantID uint, entryID string) (*models.CloudKnowledgeEntry, error) {
	var entry models.CloudKnowledgeEntry
	if err := r.db.WithContext(ctx).
		Where("tenant_id = ? AND entry_id = ?", tenantID, entryID).
		First(&entry).Error; err != nil {
		return nil, err
	}
	return &entry, nil
}

func (r *cloudKnowledgeRepository) Create(ctx context.Context, entry *models.CloudKnowledgeEntry) error {
	return r.db.WithContext(ctx).Create(entry).Error
}

func (r *cloudKnowledgeRepository) Update(ctx context.Context, entry *models.CloudKnowledgeEntry) error {
	return r.db.WithContext(ctx).Save(entry).Error
}

// User-based methods implementation

func (r *cloudKnowledgeRepository) ListSinceByUserID(ctx context.Context, userID uint, since time.Time) ([]models.CloudKnowledgeEntry, error) {
	query := r.db.WithContext(ctx).
		Where("user_id = ? AND data_updated_at > ?", userID, since).
		Order("data_updated_at ASC")

	var entries []models.CloudKnowledgeEntry
	if err := query.Find(&entries).Error; err != nil {
		return nil, err
	}
	return entries, nil
}

func (r *cloudKnowledgeRepository) FindByUserIDAndEntryID(ctx context.Context, userID uint, entryID string) (*models.CloudKnowledgeEntry, error) {
	var entry models.CloudKnowledgeEntry
	if err := r.db.WithContext(ctx).
		Where("user_id = ? AND entry_id = ?", userID, entryID).
		First(&entry).Error; err != nil {
		return nil, err
	}
	return &entry, nil
}
