package services

import (
	"context"

	"github.com/wa-plus/wa-plus-extension/server/internal/models"
	"github.com/wa-plus/wa-plus-extension/server/internal/repositories"
)

type AdminMessageService interface {
	ListMessages(ctx context.Context, page, pageSize int, search, tenantID, userID string) ([]AdminMessageResponse, int64, error)
	GetMessage(ctx context.Context, id string) (*AdminMessageResponse, error)
	DeleteMessage(ctx context.Context, id string) error
}

type adminMessageService struct {
	repo repositories.AdminMessageRepository
}

func NewAdminMessageService(repo repositories.AdminMessageRepository) AdminMessageService {
	return &adminMessageService{repo: repo}
}

func (s *adminMessageService) ListMessages(ctx context.Context, page, pageSize int, search, tenantID, userID string) ([]AdminMessageResponse, int64, error) {
	messages, total, err := s.repo.ListMessages(ctx, page, pageSize, search, tenantID, userID)
	if err != nil {
		return nil, 0, err
	}

	var resp []AdminMessageResponse
	for _, msg := range messages {
		resp = append(resp, s.toResponse(&msg))
	}

	return resp, total, nil
}

func (s *adminMessageService) GetMessage(ctx context.Context, id string) (*AdminMessageResponse, error) {
	message, err := s.repo.GetMessage(ctx, id)
	if err != nil {
		return nil, err
	}
	resp := s.toResponse(message)
	return &resp, nil
}

func (s *adminMessageService) DeleteMessage(ctx context.Context, id string) error {
	return s.repo.DeleteMessage(ctx, id)
}

func (s *adminMessageService) toResponse(msg *models.CloudMessage) AdminMessageResponse {
	return AdminMessageResponse{
		ID:            msg.ID,
		TenantID:      msg.TenantID,
		UserID:        msg.UserID,
		MessageID:     msg.MessageID,
		Template:      msg.Template,
		Subject:       msg.Subject,
		Content:       msg.Content,
		IsActive:      msg.IsActive,
		Version:       msg.Version,
		DataUpdatedAt: msg.DataUpdatedAt.Format("2006-01-02 15:04:05"),
		Source:        msg.Source,
		IsDeleted:     msg.IsDeleted,
		CreatedAt:     msg.CreatedAt.Format("2006-01-02 15:04:05"),
		UpdatedAt:     msg.UpdatedAt.Format("2006-01-02 15:04:05"),
	}
}

type AdminMessageResponse struct {
	ID            uint   `json:"id"`
	TenantID      uint   `json:"tenantId"`
	UserID        uint   `json:"userId"`
	MessageID     string `json:"messageId"`
	Template      string `json:"template"`
	Subject       string `json:"subject"`
	Content       string `json:"content"`
	IsActive      bool   `json:"isActive"`
	Version       uint   `json:"version"`
	DataUpdatedAt string `json:"dataUpdatedAt"`
	Source        string `json:"source"`
	IsDeleted     bool   `json:"isDeleted"`
	CreatedAt     string `json:"createdAt"`
	UpdatedAt     string `json:"updatedAt"`
	TenantName    string `json:"tenantName"`
	UserEmail     string `json:"userEmail"`
}
