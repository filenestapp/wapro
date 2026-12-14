package services

import (
	"context"
	"encoding/json"

	"github.com/wa-plus/wa-plus-extension/server/internal/models"
	"github.com/wa-plus/wa-plus-extension/server/internal/repositories"
)

type AdminTodoService interface {
	ListTodos(ctx context.Context, page, limit int, search, tenantID, userID string) ([]AdminTodoResponse, int64, error)
	GetTodo(ctx context.Context, id string) (*AdminTodoResponse, error)
	DeleteTodo(ctx context.Context, id string) error
}

type adminTodoService struct {
	repo repositories.AdminTodoRepository
}

func NewAdminTodoService(repo repositories.AdminTodoRepository) AdminTodoService {
	return &adminTodoService{repo: repo}
}

func (s *adminTodoService) ListTodos(ctx context.Context, page, limit int, search, tenantID, userID string) ([]AdminTodoResponse, int64, error) {
	todos, total, err := s.repo.ListTodos(ctx, page, limit, search, tenantID, userID)
	if err != nil {
		return nil, 0, err
	}

	var resp []AdminTodoResponse
	for _, todo := range todos {
		resp = append(resp, s.toResponse(&todo))
	}

	return resp, total, nil
}

func (s *adminTodoService) GetTodo(ctx context.Context, id string) (*AdminTodoResponse, error) {
	todo, err := s.repo.GetTodo(ctx, id)
	if err != nil {
		return nil, err
	}
	resp := s.toResponse(todo)
	return &resp, nil
}

func (s *adminTodoService) DeleteTodo(ctx context.Context, id string) error {
	return s.repo.DeleteTodo(ctx, id)
}

func (s *adminTodoService) toResponse(todo *models.CloudTodo) AdminTodoResponse {
	var contactIDs []string
	if len(todo.ContactIDs) > 0 {
		if err := json.Unmarshal(todo.ContactIDs, &contactIDs); err != nil {
			contactIDs = []string{}
		}
	}

	var dueDate *string
	if todo.DueDate != nil {
		dueDateStr := todo.DueDate.Format("2006-01-02 15:04:05")
		dueDate = &dueDateStr
	}

	return AdminTodoResponse{
		ID:            todo.ID,
		TenantID:      todo.TenantID,
		UserID:        todo.UserID,
		TodoID:        todo.TodoID,
		Title:         todo.Title,
		Completed:     todo.Completed,
		ContactIDs:    contactIDs,
		DueDate:       dueDate,
		Version:       todo.Version,
		DataUpdatedAt: todo.DataUpdatedAt.Format("2006-01-02 15:04:05"),
		Source:        todo.Source,
		IsDeleted:     todo.IsDeleted,
		CreatedAt:     todo.CreatedAt.Format("2006-01-02 15:04:05"),
		UpdatedAt:     todo.UpdatedAt.Format("2006-01-02 15:04:05"),
	}
}

type AdminTodoResponse struct {
	ID            uint       `json:"id"`
	TenantID      uint       `json:"tenantId"`
	UserID        uint       `json:"userId"`
	TodoID        string     `json:"todoId"`
	Title         string     `json:"title"`
	Completed     bool       `json:"completed"`
	ContactIDs    []string   `json:"contactIds"`
	DueDate       *string    `json:"dueDate"`
	Version       uint       `json:"version"`
	DataUpdatedAt string     `json:"dataUpdatedAt"`
	Source        string     `json:"source"`
	IsDeleted     bool       `json:"isDeleted"`
	CreatedAt     string     `json:"createdAt"`
	UpdatedAt     string     `json:"updatedAt"`
	TenantName    string     `json:"tenantName"`
	UserEmail     string     `json:"userEmail"`
}
