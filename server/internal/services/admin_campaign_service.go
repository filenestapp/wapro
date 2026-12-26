package services

import (
	"context"
	"encoding/json"

	"github.com/wa-plus/wa-plus-extension/server/internal/models"
	"github.com/wa-plus/wa-plus-extension/server/internal/repositories"
)

type AdminCampaignService interface {
	ListCampaigns(ctx context.Context, page, pageSize int, search, tenantID, status, userID string) ([]AdminCampaignResponse, int64, error)
	GetCampaign(ctx context.Context, id string) (*AdminCampaignResponse, error)
	DeleteCampaign(ctx context.Context, id string, tenantID, userID uint) error
}

type adminCampaignService struct {
	repo repositories.AdminCampaignRepository
}

func NewAdminCampaignService(repo repositories.AdminCampaignRepository) AdminCampaignService {
	return &adminCampaignService{repo: repo}
}

func (s *adminCampaignService) ListCampaigns(ctx context.Context, page, pageSize int, search, tenantID, status, userID string) ([]AdminCampaignResponse, int64, error) {
	campaigns, total, err := s.repo.ListCampaigns(ctx, page, pageSize, search, tenantID, status, userID)
	if err != nil {
		return nil, 0, err
	}

	resp := make([]AdminCampaignResponse, 0, len(campaigns))
	for _, campaign := range campaigns {
		resp = append(resp, s.toResponse(&campaign))
	}

	return resp, total, nil
}

func (s *adminCampaignService) GetCampaign(ctx context.Context, id string) (*AdminCampaignResponse, error) {
	campaign, err := s.repo.GetCampaign(ctx, id)
	if err != nil {
		return nil, err
	}
	resp := s.toResponse(campaign)
	return &resp, nil
}

func (s *adminCampaignService) DeleteCampaign(ctx context.Context, id string, tenantID, userID uint) error {
	return s.repo.DeleteCampaign(ctx, id, tenantID, userID)
}

func (s *adminCampaignService) toResponse(campaign *models.CloudCampaign) AdminCampaignResponse {
	contactIDs := []string{}
	if len(campaign.ContactIDs) > 0 {
		if err := json.Unmarshal(campaign.ContactIDs, &contactIDs); err != nil {
			contactIDs = []string{}
		}
	}

	var scheduledAt, completedAt, failedAt, pausedAt, resumedAt, cancelRequestedAt *string
	if campaign.CancelRequestedAt != nil {
		cancelRequestedAtStr := campaign.CancelRequestedAt.Format("2006-01-02 15:04:05")
		cancelRequestedAt = &cancelRequestedAtStr
	}
	if campaign.ScheduledAt != nil {
		scheduledAtStr := campaign.ScheduledAt.Format("2006-01-02 15:04:05")
		scheduledAt = &scheduledAtStr
	}
	if campaign.CompletedAt != nil {
		completedAtStr := campaign.CompletedAt.Format("2006-01-02 15:04:05")
		completedAt = &completedAtStr
	}
	if campaign.FailedAt != nil {
		failedAtStr := campaign.FailedAt.Format("2006-01-02 15:04:05")
		failedAt = &failedAtStr
	}
	if campaign.PausedAt != nil {
		pausedAtStr := campaign.PausedAt.Format("2006-01-02 15:04:05")
		pausedAt = &pausedAtStr
	}
	if campaign.ResumedAt != nil {
		resumedAtStr := campaign.ResumedAt.Format("2006-01-02 15:04:05")
		resumedAt = &resumedAtStr
	}

	return AdminCampaignResponse{
		ID:             campaign.ID,
		TenantID:       campaign.TenantID,
		UserID:         campaign.UserID,
		CampaignID:     campaign.CampaignID,
		Name:           campaign.Name,
		MessageID:      campaign.MessageID,
		ContactIDs:     contactIDs,
		Status:         campaign.Status,
		ScheduledAt:    scheduledAt,
		CompletedAt:    completedAt,
		SuccessCount:   campaign.SuccessCount,
		FailedCount:    campaign.FailedCount,
		MessageContent: campaign.MessageContent,
		MessageDelay:   campaign.MessageDelay,
		FailureReason:  campaign.FailureReason,
		FailedAt:       failedAt,
		PausedAt:       pausedAt,
		ResumedAt:      resumedAt,
		Version:        campaign.Version,
		DataUpdatedAt:  campaign.DataUpdatedAt.Format("2006-01-02 15:04:05"),
		Source:         campaign.Source,
		IsDeleted:      campaign.IsDeleted,
		CreatedAt:      campaign.CreatedAt.Format("2006-01-02 15:04:05"),
		UpdatedAt:      campaign.UpdatedAt.Format("2006-01-02 15:04:05"),

		AssignedDeviceLabel: campaign.AssignedDeviceLabel,
		CancelRequestedAt:   cancelRequestedAt,
		ForceCancelled:      campaign.ForceCancelled,
	}
}

type AdminCampaignResponse struct {
	ID             uint     `json:"id"`
	TenantID       uint     `json:"tenantId"`
	UserID         uint     `json:"userId"`
	CampaignID     string   `json:"campaignId"`
	Name           string   `json:"name"`
	MessageID      *string  `json:"messageId"`
	ContactIDs     []string `json:"contactIds"`
	Status         string   `json:"status"`
	ScheduledAt    *string  `json:"scheduledAt"`
	CompletedAt    *string  `json:"completedAt"`
	SuccessCount   int      `json:"successCount"`
	FailedCount    int      `json:"failedCount"`
	MessageContent string   `json:"messageContent"`
	MessageDelay   int      `json:"messageDelay"`
	FailureReason  string   `json:"failureReason"`
	FailedAt       *string  `json:"failedAt"`
	PausedAt       *string  `json:"pausedAt"`
	ResumedAt      *string  `json:"resumedAt"`
	Version        uint     `json:"version"`
	DataUpdatedAt  string   `json:"dataUpdatedAt"`
	Source         string   `json:"source"`
	IsDeleted      bool     `json:"isDeleted"`
	CreatedAt      string   `json:"createdAt"`
	UpdatedAt      string   `json:"updatedAt"`
	TenantName     string   `json:"tenantName"`
	UserEmail      string   `json:"userEmail"`

	// The device that sends the campaign. Empty for a campaign of an older client.
	AssignedDeviceLabel string  `json:"assignedDeviceLabel"`
	CancelRequestedAt   *string `json:"cancelRequestedAt"`
	// Ended without an answer of the device, which may still be sending
	ForceCancelled bool `json:"forceCancelled"`
}
