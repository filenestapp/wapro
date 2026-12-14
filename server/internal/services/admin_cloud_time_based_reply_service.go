package services

import (
	"context"
	"encoding/json"
	"strconv"

	"github.com/wa-plus/wa-plus-extension/server/internal/models"
	"github.com/wa-plus/wa-plus-extension/server/internal/repositories"
)

type AdminCloudTimeBasedReplyService interface {
	ListTimeBasedReplies(ctx context.Context, page, limit int, search, tenantID, enabled, userID string) ([]AdminCloudTimeBasedReplyResponse, int64, error)
	GetTimeBasedReply(ctx context.Context, id string) (*AdminCloudTimeBasedReplyResponse, error)
	DeleteTimeBasedReply(ctx context.Context, id string) error
}

type adminCloudTimeBasedReplyService struct {
	repo repositories.CloudTimeBasedReplyRepository
}

func NewAdminCloudTimeBasedReplyService(repo repositories.CloudTimeBasedReplyRepository) AdminCloudTimeBasedReplyService {
	return &adminCloudTimeBasedReplyService{repo: repo}
}

func (s *adminCloudTimeBasedReplyService) ListTimeBasedReplies(ctx context.Context, page, limit int, search, tenantID, enabled, userID string) ([]AdminCloudTimeBasedReplyResponse, int64, error) {
	replies, total, err := s.repo.ListWithPagination(ctx, page, limit, search, tenantID, enabled, userID)
	if err != nil {
		return nil, 0, err
	}

	var resp []AdminCloudTimeBasedReplyResponse
	for _, reply := range replies {
		resp = append(resp, s.toResponse(&reply))
	}

	return resp, total, nil
}

func (s *adminCloudTimeBasedReplyService) GetTimeBasedReply(ctx context.Context, id string) (*AdminCloudTimeBasedReplyResponse, error) {
	idUint, err := strconv.ParseUint(id, 10, 32)
	if err != nil {
		return nil, err
	}

	reply, err := s.repo.FindByID(ctx, uint(idUint))
	if err != nil {
		return nil, err
	}
	resp := s.toResponse(reply)
	return &resp, nil
}

func (s *adminCloudTimeBasedReplyService) DeleteTimeBasedReply(ctx context.Context, id string) error {
	idUint, err := strconv.ParseUint(id, 10, 32)
	if err != nil {
		return err
	}
	return s.repo.Delete(ctx, uint(idUint))
}

func (s *adminCloudTimeBasedReplyService) toResponse(reply *models.CloudTimeBasedReply) AdminCloudTimeBasedReplyResponse {
	var daysOfWeek []int
	if len(reply.DaysOfWeek) > 0 {
		_ = json.Unmarshal(reply.DaysOfWeek, &daysOfWeek)
	}

	return AdminCloudTimeBasedReplyResponse{
		ID:         reply.ID,
		ReplyID:    reply.ReplyID,
		Name:       reply.Name,
		StartTime:  reply.StartTime,
		EndTime:    reply.EndTime,
		Message:    reply.Message,
		DaysOfWeek: daysOfWeek,
		Enabled:    reply.Enabled,
		TenantID:   reply.TenantID,
		UserID:     reply.UserID,
		Version:    reply.Version,
		Source:     reply.Source,
		IsDeleted:  reply.IsDeleted,
		CreatedAt:  reply.CreatedAt.Format("2006-01-02 15:04:05"),
		UpdatedAt:  reply.UpdatedAt.Format("2006-01-02 15:04:05"),
	}
}

type AdminCloudTimeBasedReplyResponse struct {
	ID         uint   `json:"id"`
	ReplyID    string `json:"replyId"`
	Name       string `json:"name"`
	StartTime  string `json:"startTime"`
	EndTime    string `json:"endTime"`
	Message    string `json:"message"`
	DaysOfWeek []int  `json:"daysOfWeek"`
	Enabled    bool   `json:"enabled"`
	TenantID   uint   `json:"tenantId"`
	UserID     uint   `json:"userId"`
	Version    uint   `json:"version"`
	Source     string `json:"source"`
	IsDeleted  bool   `json:"isDeleted"`
	CreatedAt  string `json:"createdAt"`
	UpdatedAt  string `json:"updatedAt"`
	TenantName string `json:"tenantName"`
	UserEmail  string `json:"userEmail"`
}
