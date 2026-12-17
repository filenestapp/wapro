package repositories

import (
	"context"
	"errors"
	"time"

	"gorm.io/gorm"
	gormlogger "gorm.io/gorm/logger"

	"github.com/wa-plus/wa-plus-extension/server/internal/models"
)

type AdminUserRepository struct {
	db *gorm.DB
}

func NewAdminUserRepository(db *gorm.DB) *AdminUserRepository {
	return &AdminUserRepository{db: db}
}

// Create creates a new admin user
// The insert carries the password hash, so its SQL is never logged.
func (r *AdminUserRepository) Create(ctx context.Context, user *models.AdminUser) error {
	return r.db.WithContext(ctx).Session(&gorm.Session{Logger: gormlogger.Discard}).Create(user).Error
}

// FindByID finds an admin user by ID
func (r *AdminUserRepository) FindByID(ctx context.Context, id uint) (*models.AdminUser, error) {
	var user models.AdminUser
	err := r.db.WithContext(ctx).
		Preload("Tenant").
		Where("id = ? AND is_active = ?", id, true).
		First(&user).Error
	return &user, err
}

// FindByUsername finds an admin user by username
func (r *AdminUserRepository) FindByUsername(ctx context.Context, username string) (*models.AdminUser, error) {
	var user models.AdminUser
	err := r.db.WithContext(ctx).
		Preload("Tenant").
		Where("username = ? AND is_active = ?", username, true).
		First(&user).Error
	return &user, err
}

// FindByEmail finds an admin user by email
func (r *AdminUserRepository) FindByEmail(ctx context.Context, email string) (*models.AdminUser, error) {
	var user models.AdminUser
	err := r.db.WithContext(ctx).
		Preload("Tenant").
		Where("email = ? AND is_active = ?", email, true).
		First(&user).Error
	return &user, err
}

// Update updates an admin user
func (r *AdminUserRepository) Update(ctx context.Context, user *models.AdminUser) error {
	return r.db.WithContext(ctx).Save(user).Error
}

// Delete soft deletes an admin user
func (r *AdminUserRepository) Delete(ctx context.Context, id uint) error {
	return r.db.WithContext(ctx).Model(&models.AdminUser{}).Where("id = ?", id).Update("is_active", false).Error
}

// List lists admin users with pagination
func (r *AdminUserRepository) List(ctx context.Context, offset, limit int) ([]models.AdminUser, int64, error) {
	var users []models.AdminUser
	var total int64

	// Count total
	if err := r.db.WithContext(ctx).Model(&models.AdminUser{}).Where("is_active = ?", true).Count(&total).Error; err != nil {
		return nil, 0, err
	}

	// Get users
	err := r.db.WithContext(ctx).Where("is_active = ?", true).
		Preload("Tenant").
		Offset(offset).Limit(limit).
		Order("created_at DESC").
		Find(&users).Error

	return users, total, err
}

// UpdateLastLogin updates the last login time
func (r *AdminUserRepository) UpdateLastLogin(ctx context.Context, id uint) error {
	now := time.Now()
	return r.db.WithContext(ctx).Model(&models.AdminUser{}).Where("id = ?", id).Update("last_login_at", &now).Error
}

// Admin Role Repository
type AdminRoleRepository struct {
	db *gorm.DB
}

func NewAdminRoleRepository(db *gorm.DB) *AdminRoleRepository {
	return &AdminRoleRepository{db: db}
}

// Create creates a new admin role
func (r *AdminRoleRepository) Create(ctx context.Context, role *models.AdminRole) error {
	return r.db.WithContext(ctx).Create(role).Error
}

// FindByID finds a role by ID
func (r *AdminRoleRepository) FindByID(ctx context.Context, id uint) (*models.AdminRole, error) {
	var role models.AdminRole
	err := r.db.WithContext(ctx).
		Preload("Tenant").
		Where("id = ? AND is_active = ?", id, true).
		First(&role).Error
	return &role, err
}

// FindByNameInScope finds a role by name within tenant scope, falling back to global roles.
func (r *AdminRoleRepository) FindByNameInScope(ctx context.Context, name string, tenantID *uint) (*models.AdminRole, error) {
	if tenantID != nil {
		var scopedRole models.AdminRole
		err := r.db.WithContext(ctx).
			Preload("Tenant").
			Where("name = ? AND tenant_id = ? AND is_active = ?", name, *tenantID, true).
			First(&scopedRole).Error
		if err == nil {
			return &scopedRole, nil
		}
		if !errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, err
		}
	}

	var globalRole models.AdminRole
	err := r.db.WithContext(ctx).
		Preload("Tenant").
		Where("name = ? AND tenant_id IS NULL AND is_active = ?", name, true).
		First(&globalRole).Error
	return &globalRole, err
}

// ListByScope lists all active roles visible to the provided scope.
func (r *AdminRoleRepository) ListByScope(ctx context.Context, tenantID *uint) ([]models.AdminRole, error) {
	var roles []models.AdminRole
	query := r.db.WithContext(ctx).Preload("Tenant").Where("is_active = ?", true)
	if tenantID != nil {
		query = query.Where("tenant_id = ? OR tenant_id IS NULL", *tenantID)
	}
	err := query.Order("tenant_id IS NULL DESC, name").Find(&roles).Error
	return roles, err
}

// Update updates a role
func (r *AdminRoleRepository) Update(ctx context.Context, role *models.AdminRole) error {
	return r.db.WithContext(ctx).Save(role).Error
}

// Delete soft deletes a role
func (r *AdminRoleRepository) Delete(ctx context.Context, id uint) error {
	return r.db.WithContext(ctx).Model(&models.AdminRole{}).Where("id = ?", id).Update("is_active", false).Error
}

// Admin Session Repository
type AdminSessionRepository struct {
	db *gorm.DB
}

func NewAdminSessionRepository(db *gorm.DB) *AdminSessionRepository {
	return &AdminSessionRepository{db: db}
}

// Create creates a new session
// The insert carries the bearer token, so its SQL is never logged.
func (r *AdminSessionRepository) Create(ctx context.Context, session *models.AdminSession) error {
	return r.db.WithContext(ctx).Session(&gorm.Session{Logger: gormlogger.Discard}).Create(session).Error
}

// FindByToken finds a session by token
func (r *AdminSessionRepository) FindByToken(ctx context.Context, token string) (*models.AdminSession, error) {
	var session models.AdminSession
	err := r.db.WithContext(ctx).Preload("AdminUser").
		Preload("AdminUser.Tenant").
		Where("token = ? AND is_active = ? AND expires_at > ?", token, true, time.Now()).
		First(&session).Error
	return &session, err
}

// DeleteByToken deletes a session by token (logout)
func (r *AdminSessionRepository) DeleteByToken(ctx context.Context, token string) error {
	return r.db.WithContext(ctx).Model(&models.AdminSession{}).
		Where("token = ?", token).Update("is_active", false).Error
}

// DeleteExpiredSessions deletes expired sessions
func (r *AdminSessionRepository) DeleteExpiredSessions(ctx context.Context) error {
	return r.db.WithContext(ctx).Model(&models.AdminSession{}).
		Where("expires_at < ?", time.Now()).Update("is_active", false).Error
}

// Admin API Key Repository
type AdminAPIKeyRepository struct {
	db *gorm.DB
}

func NewAdminAPIKeyRepository(db *gorm.DB) *AdminAPIKeyRepository {
	return &AdminAPIKeyRepository{db: db}
}

func (r *AdminAPIKeyRepository) Create(ctx context.Context, apiKey *models.AdminAPIKey) error {
	return r.db.WithContext(ctx).Create(apiKey).Error
}

func (r *AdminAPIKeyRepository) FindByIDInScope(ctx context.Context, id uint, tenantID *uint, isSuperAdmin bool) (*models.AdminAPIKey, error) {
	var apiKey models.AdminAPIKey
	query := r.db.WithContext(ctx).Preload("Tenant").Preload("AdminUser").Where("id = ?", id)
	if !isSuperAdmin {
		if tenantID == nil {
			return nil, gorm.ErrRecordNotFound
		}
		query = query.Where("tenant_id = ?", *tenantID)
	}
	err := query.First(&apiKey).Error
	return &apiKey, err
}

func (r *AdminAPIKeyRepository) FindActiveByHash(ctx context.Context, keyHash string) (*models.AdminAPIKey, error) {
	var apiKey models.AdminAPIKey
	err := r.db.WithContext(ctx).
		Preload("Tenant").
		Preload("AdminUser").
		Preload("AdminUser.Tenant").
		Where("key_hash = ? AND is_active = ?", keyHash, true).
		First(&apiKey).Error
	return &apiKey, err
}

func (r *AdminAPIKeyRepository) ListByScope(ctx context.Context, offset, limit int, tenantID *uint, isSuperAdmin bool) ([]models.AdminAPIKey, int64, error) {
	var apiKeys []models.AdminAPIKey
	var total int64

	query := r.db.WithContext(ctx).Model(&models.AdminAPIKey{}).Preload("Tenant").Preload("AdminUser")
	if !isSuperAdmin {
		if tenantID == nil {
			return []models.AdminAPIKey{}, 0, nil
		}
		query = query.Where("tenant_id = ?", *tenantID)
	}

	if err := query.Count(&total).Error; err != nil {
		return nil, 0, err
	}

	err := query.Offset(offset).Limit(limit).Order("created_at DESC").Find(&apiKeys).Error
	return apiKeys, total, err
}

func (r *AdminAPIKeyRepository) Update(ctx context.Context, apiKey *models.AdminAPIKey) error {
	return r.db.WithContext(ctx).Save(apiKey).Error
}

func (r *AdminAPIKeyRepository) UpdateLastUsed(ctx context.Context, id uint) error {
	now := time.Now()
	return r.db.WithContext(ctx).Model(&models.AdminAPIKey{}).Where("id = ?", id).Update("last_used_at", &now).Error
}

func (r *AdminAPIKeyRepository) Deactivate(ctx context.Context, id uint, updatedBy uint) error {
	return r.db.WithContext(ctx).Model(&models.AdminAPIKey{}).
		Where("id = ?", id).
		Updates(map[string]interface{}{
			"is_active":  false,
			"updated_by": updatedBy,
		}).Error
}
