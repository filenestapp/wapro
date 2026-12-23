package repositories

import (
	"context"
	"time"

	"gorm.io/gorm"

	"github.com/wa-plus/wa-plus-extension/server/internal/models"
)

type CloudTodoRepository interface {
	ListSince(ctx context.Context, tenantID uint, since time.Time) ([]models.CloudTodo, error)
	ListAll(ctx context.Context, tenantID uint) ([]models.CloudTodo, error)
	FindByTodoID(ctx context.Context, tenantID uint, todoID string) (*models.CloudTodo, error)
	Create(ctx context.Context, todo *models.CloudTodo) error
	Update(ctx context.Context, todo *models.CloudTodo) error

	// User-based methods (optimized for userID queries)
	ListByUserID(ctx context.Context, userID uint) ([]models.CloudTodo, error)
	ListByUserIDAndSince(ctx context.Context, userID uint, since time.Time) ([]models.CloudTodo, error)
	FindByUserIDAndTodoID(ctx context.Context, userID uint, todoID string) (*models.CloudTodo, error)
}

type cloudTodoRepository struct {
	db *gorm.DB
}

func NewCloudTodoRepository(db *gorm.DB) CloudTodoRepository {
	return &cloudTodoRepository{db: db}
}

func (r *cloudTodoRepository) ListSince(ctx context.Context, tenantID uint, since time.Time) ([]models.CloudTodo, error) {
	query := r.db.WithContext(ctx).
		Where("tenant_id = ? AND data_updated_at > ?", tenantID, since).
		Order("data_updated_at ASC")

	var todos []models.CloudTodo
	if err := query.Find(&todos).Error; err != nil {
		return nil, err
	}
	return todos, nil
}

func (r *cloudTodoRepository) ListAll(ctx context.Context, tenantID uint) ([]models.CloudTodo, error) {
	var todos []models.CloudTodo
	if err := r.db.WithContext(ctx).
		Where("tenant_id = ?", tenantID).
		Order("data_updated_at DESC").
		Find(&todos).Error; err != nil {
		return nil, err
	}
	return todos, nil
}

func (r *cloudTodoRepository) FindByTodoID(ctx context.Context, tenantID uint, todoID string) (*models.CloudTodo, error) {
	var todo models.CloudTodo
	if err := r.db.WithContext(ctx).
		Where("tenant_id = ? AND todo_id = ?", tenantID, todoID).
		First(&todo).Error; err != nil {
		return nil, err
	}
	return &todo, nil
}

func (r *cloudTodoRepository) Create(ctx context.Context, todo *models.CloudTodo) error {
	return r.db.WithContext(ctx).Create(todo).Error
}

func (r *cloudTodoRepository) Update(ctx context.Context, todo *models.CloudTodo) error {
	return r.db.WithContext(ctx).Save(todo).Error
}

// User-based methods implementation

func (r *cloudTodoRepository) ListByUserID(ctx context.Context, userID uint) ([]models.CloudTodo, error) {
	var todos []models.CloudTodo
	if err := r.db.WithContext(ctx).
		Where("user_id = ? AND is_deleted = ?", userID, false).
		Order("data_updated_at DESC").
		Find(&todos).Error; err != nil {
		return nil, err
	}
	return todos, nil
}

// ListByUserIDAndSince lists what was written since then, with deleted to-dos, so a device learns about a deletion.
// Without a time it lists all to-dos that are not deleted.
// It uses the time of the write here: data_updated_at is the time of the edit on a device, which can reach the cloud much later.
func (r *cloudTodoRepository) ListByUserIDAndSince(ctx context.Context, userID uint, since time.Time) ([]models.CloudTodo, error) {
	query := r.db.WithContext(ctx).Where("user_id = ?", userID)
	if since.IsZero() {
		query = query.Where("is_deleted = ?", false)
	} else {
		query = query.Where("updated_at >= ?", since)
	}
	var todos []models.CloudTodo
	if err := query.
		Order("data_updated_at DESC").
		Find(&todos).Error; err != nil {
		return nil, err
	}
	return todos, nil
}

// FindByUserIDAndTodoID also finds a deleted to-do.
func (r *cloudTodoRepository) FindByUserIDAndTodoID(ctx context.Context, userID uint, todoID string) (*models.CloudTodo, error) {
	var todo models.CloudTodo
	if err := r.db.WithContext(ctx).
		Where("user_id = ? AND todo_id = ?", userID, todoID).
		First(&todo).Error; err != nil {
		return nil, err
	}
	return &todo, nil
}
