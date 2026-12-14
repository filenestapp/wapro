package services

import (
	"context"

	"github.com/wa-plus/wa-plus-extension/server/internal/models"
	"github.com/wa-plus/wa-plus-extension/server/internal/repositories"
	"gorm.io/datatypes"
)

type AdminTimeBasedReplyService interface {
	ListTimeBasedReplies(ctx context.Context, page, limit int, search, tenantID, enabled, userID string) ([]AdminTimeBasedReplyResponse, int64, error)
	GetTimeBasedReply(ctx context.Context, id string) (*AdminTimeBasedReplyResponse, error)
	DeleteTimeBasedReply(ctx context.Context, id string) error
}

type adminTimeBasedReplyService struct {
	repo repositories.AdminTimeBasedReplyRepository
}

func NewAdminTimeBasedReplyService(repo repositories.AdminTimeBasedReplyRepository) AdminTimeBasedReplyService {
	return &adminTimeBasedReplyService{repo: repo}
}

func (s *adminTimeBasedReplyService) ListTimeBasedReplies(ctx context.Context, page, limit int, search, tenantID, enabled, userID string) ([]AdminTimeBasedReplyResponse, int64, error) {
	replies, total, err := s.repo.ListTimeBasedReplies(ctx, page, limit, search, tenantID, enabled, userID)
	if err != nil {
		return nil, 0, err
	}

	var resp []AdminTimeBasedReplyResponse
	for _, reply := range replies {
		resp = append(resp, s.toResponse(&reply))
	}

	return resp, total, nil
}

func (s *adminTimeBasedReplyService) GetTimeBasedReply(ctx context.Context, id string) (*AdminTimeBasedReplyResponse, error) {
	reply, err := s.repo.GetTimeBasedReply(ctx, id)
	if err != nil {
		return nil, err
	}
	resp := s.toResponse(reply)
	return &resp, nil
}

func (s *adminTimeBasedReplyService) DeleteTimeBasedReply(ctx context.Context, id string) error {
	return s.repo.DeleteTimeBasedReply(ctx, id)
}

func (s *adminTimeBasedReplyService) toResponse(reply *models.CloudTimeBasedReply) AdminTimeBasedReplyResponse {
	return AdminTimeBasedReplyResponse{
		ID:         reply.ID,
		Name:       reply.Name,
		ReplyID:    reply.ReplyID,
		StartTime:  reply.StartTime,
		EndTime:    reply.EndTime,
		Message:    reply.Message,
		DaysOfWeek: reply.DaysOfWeek,
		Enabled:    reply.Enabled,
		TenantID:   reply.TenantID,
		UserID:     reply.UserID,
		CreatedAt:  reply.CreatedAt.Format("2006-01-02 15:04:05"),
		UpdatedAt:  reply.UpdatedAt.Format("2006-01-02 15:04:05"),
	}
}

type AdminTimeBasedReplyResponse struct {
	ID         uint           `json:"id"`
	Name       string         `json:"name"`
	ReplyID    string         `json:"replyId"`
	StartTime  string         `json:"startTime"`
	EndTime    string         `json:"endTime"`
	Message    string         `json:"message"`
	DaysOfWeek datatypes.JSON `json:"daysOfWeek"`
	Enabled    bool           `json:"enabled"`
	TenantID   uint           `json:"tenantId"`
	UserID     uint           `json:"userId"`
	CreatedAt  string         `json:"createdAt"`
	UpdatedAt  string         `json:"updatedAt"`
}
