package repositories

import (
	"context"

	"github.com/wa-plus/wa-plus-extension/server/internal/models"
	"gorm.io/gorm"
)

type AdminTodoRepository interface {
	ListTodos(ctx context.Context, page, limit int, search, tenantID, userID string) ([]models.CloudTodo, int64, error)
	GetTodo(ctx context.Context, id string) (*models.CloudTodo, error)
	DeleteTodo(ctx context.Context, id string) error
}

type adminTodoRepository struct {
	db *gorm.DB
}

func NewAdminTodoRepository(db *gorm.DB) AdminTodoRepository {
	return &adminTodoRepository{db: db}
}

func (r *adminTodoRepository) ListTodos(ctx context.Context, page, limit int, search, tenantID, userID string) ([]models.CloudTodo, int64, error) {
	var todos []models.CloudTodo
	var total int64

	offset := (page - 1) * limit

	query := r.db.WithContext(ctx).Model(&models.CloudTodo{}).Joins("LEFT JOIN tenants ON cloud_todos.tenant_id = tenants.id").Joins("LEFT JOIN users ON cloud_todos.user_id = users.id").
		Where("cloud_todos.is_deleted = ?", false)

	if search != "" {
		query = query.Where("cloud_todos.todo_id LIKE ? OR cloud_todos.title LIKE ?",
			"%"+search+"%", "%"+search+"%")
	}

	if tenantID != "" {
		query = query.Where("cloud_todos.tenant_id = ?", tenantID)
	}

	if userID != "" {
		query = query.Where("cloud_todos.user_id = ?", userID)
	}

	if err := query.Count(&total).Error; err != nil {
		return nil, 0, err
	}

	if err := query.Offset(offset).Limit(limit).Order("cloud_todos.created_at DESC").Find(&todos).Error; err != nil {
		return nil, 0, err
	}

	return todos, total, nil
}

func (r *adminTodoRepository) GetTodo(ctx context.Context, id string) (*models.CloudTodo, error) {
	var todo models.CloudTodo
	if err := r.db.WithContext(ctx).Model(&models.CloudTodo{}).Joins("LEFT JOIN tenants ON cloud_todos.tenant_id = tenants.id").Joins("LEFT JOIN users ON cloud_todos.user_id = users.id").Where("cloud_todos.id = ? AND cloud_todos.is_deleted = ?", id, false).First(&todo).Error; err != nil {
		return nil, err
	}
	return &todo, nil
}

func (r *adminTodoRepository) DeleteTodo(ctx context.Context, id string) error {
	return deleteSyncedRecord(r.db.WithContext(ctx).Model(&models.CloudTodo{}), id)
}
