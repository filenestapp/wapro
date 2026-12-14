package services

import (
	"context"

	"github.com/wa-plus/wa-plus-extension/server/internal/models"
	"github.com/wa-plus/wa-plus-extension/server/internal/repositories"
)

type AdminSettingService interface {
	ListSettings(ctx context.Context, page, pageSize int, search, tenantID string) ([]AdminSettingResponse, int64, error)
	GetSetting(ctx context.Context, key string) (*AdminSettingResponse, error)
	DeleteSetting(ctx context.Context, key string) error
}

type adminSettingService struct {
	repo repositories.AdminSettingRepository
}

func NewAdminSettingService(repo repositories.AdminSettingRepository) AdminSettingService {
	return &adminSettingService{repo: repo}
}

func (s *adminSettingService) ListSettings(ctx context.Context, page, pageSize int, search, tenantID string) ([]AdminSettingResponse, int64, error) {
	settings, total, err := s.repo.ListSettings(ctx, page, pageSize, search, tenantID)
	if err != nil {
		return nil, 0, err
	}

	var resp []AdminSettingResponse
	for _, setting := range settings {
		resp = append(resp, s.toResponse(&setting))
	}

	return resp, total, nil
}

func (s *adminSettingService) GetSetting(ctx context.Context, key string) (*AdminSettingResponse, error) {
	setting, err := s.repo.GetSetting(ctx, key)
	if err != nil {
		return nil, err
	}
	resp := s.toResponse(setting)
	return &resp, nil
}

func (s *adminSettingService) DeleteSetting(ctx context.Context, key string) error {
	return s.repo.DeleteSetting(ctx, key)
}

func (s *adminSettingService) toResponse(setting *models.Setting) AdminSettingResponse {
	return AdminSettingResponse{
		Key:        setting.Key,
		Value:      setting.Value,
		TenantID:   setting.TenantID,
		UserID:     setting.UserID,
		CreatedAt:  setting.CreatedAt.Format("2006-01-02 15:04:05"),
		UpdatedAt:  setting.UpdatedAt.Format("2006-01-02 15:04:05"),
	}
}

type AdminSettingResponse struct {
	Key        string      `json:"key"`
	Value      interface{} `json:"value"`
	TenantID   uint        `json:"tenantId"`
	UserID     uint        `json:"userId"`
	CreatedAt  string      `json:"createdAt"`
	UpdatedAt  string      `json:"updatedAt"`
	TenantName string      `json:"tenantName"`
	UserEmail  string      `json:"userEmail"`
}
