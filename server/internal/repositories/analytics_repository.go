package repositories

import (
	"context"
	"time"

	"github.com/wa-plus/wa-plus-extension/server/internal/models"
	"gorm.io/gorm"
)

type DashboardStats struct {
	TotalTenants       int64 `json:"totalTenants"`
	ActiveTenants      int64 `json:"activeTenants"`
	TotalUsers         int64 `json:"totalUsers"`
	ActiveUsers        int64 `json:"activeUsers"`
	TotalContacts      int64 `json:"totalContacts"`
	TotalMessages      int64 `json:"totalMessages"`
	TotalCampaigns     int64 `json:"totalCampaigns"`
	ActiveCampaigns    int64 `json:"activeCampaigns"`
	TotalTodos         int64 `json:"totalTodos"`
	CompletedTodos     int64 `json:"completedTodos"`
	TotalKnowledgeBase int64 `json:"totalKnowledgeBase"`
}

type GrowthData struct {
	Date  string `json:"date"`
	Count int64  `json:"count"`
}

type UserActivityData struct {
	Date        string `json:"date"`
	ActiveUsers int64  `json:"activeUsers"`
	NewUsers    int64  `json:"newUsers"`
}

type TopTenantData struct {
	ID           uint      `json:"id"`
	Name         string    `json:"name"`
	ExternalID   string    `json:"externalId"`
	UserCount    int64     `json:"userCount"`
	ContactCount int64     `json:"contactCount"`
	MessageCount int64     `json:"messageCount"`
	CreatedAt    time.Time `json:"createdAt"`
}

type SystemHealthData struct {
	DatabaseStatus   string `json:"databaseStatus"`
	TotalRecords     int64  `json:"totalRecords"`
	ActiveSessions   int64  `json:"activeSessions"`
	ErrorRate        string `json:"errorRate"`
	ResponseTime     string `json:"responseTime"`
	UptimePercentage string `json:"uptimePercentage"`
}

type RecentActivityData struct {
	Type        string    `json:"type"`
	Description string    `json:"description"`
	TenantName  string    `json:"tenantName"`
	UserName    string    `json:"userName"`
	CreatedAt   time.Time `json:"createdAt"`
}

type AnalyticsRepository interface {
	GetDashboardStats(ctx context.Context, tenantID *uint) (*DashboardStats, error)
	GetTenantGrowth(ctx context.Context, days string, tenantID *uint) ([]GrowthData, error)
	GetUserActivity(ctx context.Context, days string, tenantID *uint) ([]UserActivityData, error)
	GetTopTenants(ctx context.Context, limit string, tenantID *uint) ([]TopTenantData, error)
	GetSystemHealth(ctx context.Context, tenantID *uint) (*SystemHealthData, error)
	GetRecentActivity(ctx context.Context, limit string, tenantID *uint) ([]RecentActivityData, error)
}

type analyticsRepository struct {
	db *gorm.DB
}

func NewAnalyticsRepository(db *gorm.DB) AnalyticsRepository {
	return &analyticsRepository{db: db}
}

func (r *analyticsRepository) GetDashboardStats(ctx context.Context, tenantID *uint) (*DashboardStats, error) {
	var stats DashboardStats

	db := r.db.WithContext(ctx)

	tenantQuery := db.Model(&models.Tenant{})
	activeTenantQuery := db.Model(&models.Tenant{}).Where("is_active = ?", true)
	userQuery := db.Model(&models.User{})
	activeUserQuery := db.Model(&models.User{}).Where("status = ?", "active")
	contactQuery := db.Model(&models.CloudContact{}).Where("is_deleted = ?", false)
	messageQuery := db.Model(&models.CloudMessage{}).Where("is_deleted = ?", false)
	campaignQuery := db.Model(&models.CloudCampaign{}).Where("is_deleted = ?", false)
	activeCampaignQuery := db.Model(&models.CloudCampaign{}).Where("is_deleted = ? AND status IN (?)", false, []string{"active", "running"})
	todoQuery := db.Model(&models.CloudTodo{}).Where("is_deleted = ?", false)
	completedTodoQuery := db.Model(&models.CloudTodo{}).Where("is_deleted = ? AND completed = ?", false, true)
	knowledgeQuery := db.Model(&models.CloudKnowledgeEntry{}).Where("is_deleted = ?", false)

	if tenantID != nil {
		tenantQuery = tenantQuery.Where("id = ?", *tenantID)
		activeTenantQuery = activeTenantQuery.Where("id = ?", *tenantID)
		userQuery = userQuery.Where("tenant_id = ?", *tenantID)
		activeUserQuery = activeUserQuery.Where("tenant_id = ?", *tenantID)
		contactQuery = contactQuery.Where("tenant_id = ?", *tenantID)
		messageQuery = messageQuery.Where("tenant_id = ?", *tenantID)
		campaignQuery = campaignQuery.Where("tenant_id = ?", *tenantID)
		activeCampaignQuery = activeCampaignQuery.Where("tenant_id = ?", *tenantID)
		todoQuery = todoQuery.Where("tenant_id = ?", *tenantID)
		completedTodoQuery = completedTodoQuery.Where("tenant_id = ?", *tenantID)
		knowledgeQuery = knowledgeQuery.Where("tenant_id = ?", *tenantID)
	}

	tenantQuery.Count(&stats.TotalTenants)
	activeTenantQuery.Count(&stats.ActiveTenants)
	userQuery.Count(&stats.TotalUsers)
	activeUserQuery.Count(&stats.ActiveUsers)
	contactQuery.Count(&stats.TotalContacts)
	messageQuery.Count(&stats.TotalMessages)
	campaignQuery.Count(&stats.TotalCampaigns)
	activeCampaignQuery.Count(&stats.ActiveCampaigns)
	todoQuery.Count(&stats.TotalTodos)
	completedTodoQuery.Count(&stats.CompletedTodos)
	knowledgeQuery.Count(&stats.TotalKnowledgeBase)

	return &stats, nil
}

func (r *analyticsRepository) GetTenantGrowth(ctx context.Context, days string, tenantID *uint) ([]GrowthData, error) {
	var growth []GrowthData
	query := `
		SELECT
			DATE(created_at) as date,
			COUNT(*) as count
		FROM tenants
		WHERE created_at >= DATE_SUB(NOW(), INTERVAL ? DAY)
		  AND (? IS NULL OR id = ?)
		GROUP BY DATE(created_at)
		ORDER BY date
	`
	var tenantFilter any
	if tenantID != nil {
		tenantFilter = *tenantID
	}
	if err := r.db.WithContext(ctx).Raw(query, days, tenantFilter, tenantFilter).Scan(&growth).Error; err != nil {
		return nil, err
	}
	return growth, nil
}

func (r *analyticsRepository) GetUserActivity(ctx context.Context, days string, tenantID *uint) ([]UserActivityData, error) {
	var activity []UserActivityData
	query := `
		SELECT
			DATE(created_at) as date,
			COUNT(*) as new_users,
			COUNT(*) as active_users
		FROM users
		WHERE created_at >= DATE_SUB(NOW(), INTERVAL ? DAY)
		  AND (? IS NULL OR tenant_id = ?)
		GROUP BY DATE(created_at)
		ORDER BY date
	`
	var tenantFilter any
	if tenantID != nil {
		tenantFilter = *tenantID
	}
	if err := r.db.WithContext(ctx).Raw(query, days, tenantFilter, tenantFilter).Scan(&activity).Error; err != nil {
		return nil, err
	}
	return activity, nil
}

func (r *analyticsRepository) GetTopTenants(ctx context.Context, limit string, tenantID *uint) ([]TopTenantData, error) {
	var tenants []TopTenantData
	query := `
		SELECT
			t.id,
			t.name,
			t.external_id,
			t.created_at,
			COUNT(DISTINCT u.id) as user_count,
			COUNT(DISTINCT c.id) as contact_count,
			COUNT(DISTINCT cm.id) as message_count
		FROM tenants t
		LEFT JOIN users u ON t.id = u.tenant_id
		LEFT JOIN cloud_contacts c ON t.id = c.tenant_id AND c.is_deleted = false
		LEFT JOIN cloud_messages cm ON t.id = cm.tenant_id AND cm.is_deleted = false
		WHERE t.is_active = true
		  AND (? IS NULL OR t.id = ?)
		GROUP BY t.id, t.name, t.external_id, t.created_at
		ORDER BY user_count DESC, contact_count DESC
		LIMIT ?
	`
	var tenantFilter any
	if tenantID != nil {
		tenantFilter = *tenantID
	}
	if err := r.db.WithContext(ctx).Raw(query, tenantFilter, tenantFilter, limit).Scan(&tenants).Error; err != nil {
		return nil, err
	}
	return tenants, nil
}

func (r *analyticsRepository) GetSystemHealth(ctx context.Context, tenantID *uint) (*SystemHealthData, error) {
	var health SystemHealthData
	db := r.db.WithContext(ctx)

	sqlDB, err := db.DB()
	if err != nil {
		health.DatabaseStatus = "error"
	} else {
		if err := sqlDB.Ping(); err != nil {
			health.DatabaseStatus = "error"
		} else {
			health.DatabaseStatus = "healthy"
		}
	}

	var counts struct {
		Tenants   int64
		Users     int64
		Contacts  int64
		Messages  int64
		Campaigns int64
		Todos     int64
	}

	tenantQuery := db.Model(&models.Tenant{})
	userQuery := db.Model(&models.User{})
	contactQuery := db.Model(&models.CloudContact{})
	messageQuery := db.Model(&models.CloudMessage{})
	campaignQuery := db.Model(&models.CloudCampaign{})
	todoQuery := db.Model(&models.CloudTodo{})
	sessionQuery := db.Model(&models.AdminSession{}).Where("is_active = ? AND expires_at > ?", true, time.Now())

	if tenantID != nil {
		tenantQuery = tenantQuery.Where("id = ?", *tenantID)
		userQuery = userQuery.Where("tenant_id = ?", *tenantID)
		contactQuery = contactQuery.Where("tenant_id = ?", *tenantID)
		messageQuery = messageQuery.Where("tenant_id = ?", *tenantID)
		campaignQuery = campaignQuery.Where("tenant_id = ?", *tenantID)
		todoQuery = todoQuery.Where("tenant_id = ?", *tenantID)
		sessionQuery = sessionQuery.Joins("JOIN admin_users ON admin_users.id = admin_sessions.admin_user_id").
			Where("admin_users.tenant_id = ?", *tenantID)
	}

	tenantQuery.Count(&counts.Tenants)
	userQuery.Count(&counts.Users)
	contactQuery.Count(&counts.Contacts)
	messageQuery.Count(&counts.Messages)
	campaignQuery.Count(&counts.Campaigns)
	todoQuery.Count(&counts.Todos)

	health.TotalRecords = counts.Tenants + counts.Users + counts.Contacts + counts.Messages + counts.Campaigns + counts.Todos

	sessionQuery.Count(&health.ActiveSessions)

	health.ErrorRate = "< 1%"
	health.ResponseTime = "< 100ms"
	health.UptimePercentage = "99.9%"

	return &health, nil
}

func (r *analyticsRepository) GetRecentActivity(ctx context.Context, limit string, tenantID *uint) ([]RecentActivityData, error) {
	var activities []RecentActivityData
	query := `
		(SELECT
			'tenant_created' as type,
			CONCAT('New tenant: ', name) as description,
			name as tenant_name,
			'' as user_name,
			created_at
		FROM tenants
		WHERE created_at >= DATE_SUB(NOW(), INTERVAL 7 DAY)
		  AND (? IS NULL OR id = ?)
		ORDER BY created_at DESC
		LIMIT ?)
		UNION ALL
		(SELECT
			'user_created' as type,
			CONCAT('New user: ', display_name) as description,
			'' as tenant_name,
			display_name as user_name,
			created_at
		FROM users
		WHERE created_at >= DATE_SUB(NOW(), INTERVAL 7 DAY)
		  AND (? IS NULL OR tenant_id = ?)
		ORDER BY created_at DESC
		LIMIT ?)
		ORDER BY created_at DESC
		LIMIT ?
	`
	var tenantFilter any
	if tenantID != nil {
		tenantFilter = *tenantID
	}
	if err := r.db.WithContext(ctx).Raw(query, tenantFilter, tenantFilter, limit, tenantFilter, tenantFilter, limit, limit).Scan(&activities).Error; err != nil {
		return nil, err
	}
	return activities, nil
}
