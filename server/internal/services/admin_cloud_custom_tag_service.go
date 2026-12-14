package services

import (
	"context"
	"strconv"

	"github.com/wa-plus/wa-plus-extension/server/internal/models"
	"github.com/wa-plus/wa-plus-extension/server/internal/repositories"
)

type AdminCloudCustomTagService interface {
	ListCustomTags(ctx context.Context, page, limit int, search, tenantID, userID string) ([]AdminCloudCustomTagResponse, int64, error)
	GetCustomTag(ctx context.Context, id string) (*AdminCloudCustomTagResponse, error)
	DeleteCustomTag(ctx context.Context, id string) error
}

type adminCloudCustomTagService struct {
	repo repositories.CloudCustomTagRepository
}

func NewAdminCloudCustomTagService(repo repositories.CloudCustomTagRepository) AdminCloudCustomTagService {
	return &adminCloudCustomTagService{repo: repo}
}

func (s *adminCloudCustomTagService) ListCustomTags(ctx context.Context, page, limit int, search, tenantID, userID string) ([]AdminCloudCustomTagResponse, int64, error) {
	tags, total, err := s.repo.ListWithPagination(ctx, page, limit, search, tenantID, userID)
	if err != nil {
		return nil, 0, err
	}

	var resp []AdminCloudCustomTagResponse
	for _, tag := range tags {
		resp = append(resp, s.toResponse(&tag))
	}

	return resp, total, nil
}

func (s *adminCloudCustomTagService) GetCustomTag(ctx context.Context, id string) (*AdminCloudCustomTagResponse, error) {
	idUint, err := strconv.ParseUint(id, 10, 32)
	if err != nil {
		return nil, err
	}

	tag, err := s.repo.FindByID(ctx, uint(idUint))
	if err != nil {
		return nil, err
	}
	resp := s.toResponse(tag)
	return &resp, nil
}

func (s *adminCloudCustomTagService) DeleteCustomTag(ctx context.Context, id string) error {
	idUint, err := strconv.ParseUint(id, 10, 32)
	if err != nil {
		return err
	}
	return s.repo.Delete(ctx, uint(idUint))
}

func (s *adminCloudCustomTagService) toResponse(tag *models.CloudCustomTag) AdminCloudCustomTagResponse {
	return AdminCloudCustomTagResponse{
		ID:        tag.ID,
		TagID:     tag.TagID,
		Name:      tag.Name,
		Color:     tag.Color,
		TenantID:  tag.TenantID,
		UserID:    tag.UserID,
		Version:   tag.Version,
		Source:    tag.Source,
		IsDeleted: tag.IsDeleted,
		CreatedAt: tag.CreatedAt.Format("2006-01-02 15:04:05"),
		UpdatedAt: tag.UpdatedAt.Format("2006-01-02 15:04:05"),
	}
}

type AdminCloudCustomTagResponse struct {
	ID        uint   `json:"id"`
	TagID     string `json:"tagId"`
	Name      string `json:"name"`
	Color     string `json:"color"`
	TenantID  uint   `json:"tenantId"`
	UserID    uint   `json:"userId"`
	Version   uint   `json:"version"`
	Source    string `json:"source"`
	IsDeleted bool   `json:"isDeleted"`
	CreatedAt string `json:"createdAt"`
	UpdatedAt string `json:"updatedAt"`
}
