package services

import (
	"context"

	"github.com/wa-plus/wa-plus-extension/server/internal/repositories"
)

type AnalyticsService interface {
	GetDashboardStats(ctx context.Context, tenantID *uint) (*repositories.DashboardStats, error)
	GetTenantGrowth(ctx context.Context, days string, tenantID *uint) ([]repositories.GrowthData, error)
	GetUserActivity(ctx context.Context, days string, tenantID *uint) ([]repositories.UserActivityData, error)
	GetTopTenants(ctx context.Context, limit string, tenantID *uint) ([]repositories.TopTenantData, error)
	GetSystemHealth(ctx context.Context, tenantID *uint) (*repositories.SystemHealthData, error)
	GetRecentActivity(ctx context.Context, limit string, tenantID *uint) ([]repositories.RecentActivityData, error)
}

type analyticsService struct {
	repo repositories.AnalyticsRepository
}

func NewAnalyticsService(repo repositories.AnalyticsRepository) AnalyticsService {
	return &analyticsService{repo: repo}
}

func (s *analyticsService) GetDashboardStats(ctx context.Context, tenantID *uint) (*repositories.DashboardStats, error) {
	return s.repo.GetDashboardStats(ctx, tenantID)
}

func (s *analyticsService) GetTenantGrowth(ctx context.Context, days string, tenantID *uint) ([]repositories.GrowthData, error) {
	return s.repo.GetTenantGrowth(ctx, days, tenantID)
}

func (s *analyticsService) GetUserActivity(ctx context.Context, days string, tenantID *uint) ([]repositories.UserActivityData, error) {
	return s.repo.GetUserActivity(ctx, days, tenantID)
}

func (s *analyticsService) GetTopTenants(ctx context.Context, limit string, tenantID *uint) ([]repositories.TopTenantData, error) {
	return s.repo.GetTopTenants(ctx, limit, tenantID)
}

func (s *analyticsService) GetSystemHealth(ctx context.Context, tenantID *uint) (*repositories.SystemHealthData, error) {
	return s.repo.GetSystemHealth(ctx, tenantID)
}

func (s *analyticsService) GetRecentActivity(ctx context.Context, limit string, tenantID *uint) ([]repositories.RecentActivityData, error) {
	return s.repo.GetRecentActivity(ctx, limit, tenantID)
}
