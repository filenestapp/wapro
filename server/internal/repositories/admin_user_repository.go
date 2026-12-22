package repositories

import (
	"context"
	"errors"
	"reflect"
	"strings"
	"time"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"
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

// FindForLogin finds the active admin who signs in with this name: a username first, then an
// email address. The database can treat names with different accents as equal, so only the
// same name counts, ignoring case.
func (r *AdminUserRepository) FindForLogin(ctx context.Context, name string) (*models.AdminUser, error) {
	trimmed := strings.TrimSpace(name)
	if trimmed == "" {
		return nil, gorm.ErrRecordNotFound
	}
	for _, login := range []struct {
		column string
		value  func(*models.AdminUser) string
	}{
		{"username", func(admin *models.AdminUser) string { return admin.Username }},
		{"email", func(admin *models.AdminUser) string { return admin.Email }},
	} {
		var admins []*models.AdminUser
		if err := r.db.WithContext(ctx).Preload("Tenant").Where(login.column+" IN ? AND is_active = ?", []string{name, trimmed}, true).
			Order("id").Find(&admins).Error; err != nil {
			return nil, err
		}
		for _, admin := range admins {
			if sameEmail(login.value(admin), name) {
				return admin, nil
			}
		}
	}
	return nil, gorm.ErrRecordNotFound
}

var ErrProtectedAdminIdentity = errors.New("linked administrator identity is protected")

// ApplyAdminEdit prevents a concurrent profile save from restoring an old
// mailbox or password after ownership changes. A nil replacement is deletion.
func (r *AdminUserRepository) ApplyAdminEdit(ctx context.Context, before models.AdminUser, next *models.AdminUser, actors ...AdminWriteCredential) error {
	before.Tenant = nil
	db := r.db.WithContext(ctx).Session(&gorm.Session{Logger: gormlogger.Discard})
	return retryOnDeadlock(func() error {
		return db.Transaction(func(tx *gorm.DB) error {
			lock := clause.Locking{Strength: "UPDATE"}
			if err := lockAdminMailboxes(tx, &before, next); err != nil {
				return err
			}
			identityChange := next == nil || !sameAdminCredential(next, &before)
			var tenantIDs []uint
			for _, admin := range []*models.AdminUser{&before, next} {
				if admin != nil && admin.TenantID != nil && *admin.TenantID != 0 {
					tenantIDs = append(tenantIDs, *admin.TenantID)
				}
			}
			if identityChange && len(tenantIDs) != 0 {
				var users []uint
				if err := tx.Model(&models.User{}).Clauses(lock).Where("tenant_id IN ?", tenantIDs).
					Order("id").Pluck("id", &users).Error; err != nil {
					return err
				}
				var tenants []models.Tenant
				if err := tx.Clauses(lock).Select("id", "admin_user_id").Where("id IN ?", tenantIDs).
					Order("id").Find(&tenants).Error; err != nil {
					return err
				}
				for _, tenant := range tenants {
					if tenant.AdminUserID != nil && *tenant.AdminUserID == before.ID {
						return errors.Join(ErrProtectedAdminIdentity, ErrLinkIdentityChanged)
					}
					owner, err := findAccountOwner(tx, tenant.ID)
					if err != nil {
						return err
					}
					if owner != nil && (adminMatchesOwner(&before, owner, tenant.ID) || adminMatchesOwner(next, owner, tenant.ID)) {
						return errors.Join(ErrProtectedAdminIdentity, ErrLinkIdentityChanged)
					}
				}
			}

			ids := []uint{before.ID}
			for _, actor := range actors {
				ids = append(ids, actor.originalAdmin().ID)
			}
			admins, err := lockAdminUsers(tx, ids)
			if err != nil {
				return err
			}
			current := admins[before.ID]
			if current == nil || !sameAdminCredential(current, &before) || current.DisplayName != before.DisplayName {
				return ErrLinkIdentityChanged
			}
			for _, actor := range actors {
				if err := actor.validateProof(tx, admins); err != nil {
					return err
				}
			}
			if identityChange {
				if err := revokeAdminCredentials(tx, []uint{before.ID}); err != nil {
					return err
				}
			}
			if next == nil {
				return tx.Delete(current).Error
			}
			return tx.Model(current).Select("username", "email", "password_hash", "display_name", "tenant_id", "role", "is_active", "is_super_admin", "updated_by").Updates(next).Error
		})
	})
}

func adminMatchesOwner(admin *models.AdminUser, owner *models.User, tenantID uint) bool {
	return admin != nil && admin.TenantID != nil && *admin.TenantID == tenantID &&
		(sameEmail(admin.Email, owner.Email) || sameEmail(admin.Username, owner.Email))
}

// A self-service password change must still match the checked password.
func (r *AdminUserRepository) ReplacePassword(ctx context.Context, id uint, expected, replacement string) error {
	res := r.db.WithContext(ctx).Session(&gorm.Session{Logger: gormlogger.Discard}).Model(&models.AdminUser{}).
		Where("id = ? AND is_active = ? AND BINARY password_hash = BINARY ?", id, true, expected).Update("password_hash", replacement)
	if res.Error != nil {
		return res.Error
	}
	if res.RowsAffected != 1 {
		return ErrLinkIdentityChanged
	}
	return nil
}

// Delete soft deletes an admin user
func (r *AdminUserRepository) Delete(ctx context.Context, id uint) error {
	current, err := r.FindByID(ctx, id)
	if err != nil {
		return err
	}
	inactive := *current
	inactive.IsActive = false
	return r.ApplyAdminEdit(ctx, *current, &inactive)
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
	db        *gorm.DB
	lockReads bool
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

// NewLockedAdminRoleRepository uses current role grants in a credential transaction.
func NewLockedAdminRoleRepository(tx *gorm.DB) *AdminRoleRepository {
	return &AdminRoleRepository{db: tx, lockReads: true}
}

// FindByNameInScope finds a role by name within tenant scope, falling back to global roles.
func (r *AdminRoleRepository) FindByNameInScope(ctx context.Context, name string, tenantID *uint) (*models.AdminRole, error) {
	db := r.db.WithContext(ctx)
	if r.lockReads {
		db = db.Clauses(clause.Locking{Strength: "UPDATE"})
	}
	if tenantID != nil {
		var scopedRole models.AdminRole
		err := db.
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
	err := db.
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

// CreateForLogin serializes session issuance against mailbox transfer and
// credential revocation. Never persist a session for a pre-transfer password.
func (r *AdminSessionRepository) CreateForLogin(ctx context.Context, session *models.AdminSession, checked *models.AdminUser) error {
	return r.db.WithContext(ctx).Session(&gorm.Session{Logger: gormlogger.Discard}).Transaction(func(tx *gorm.DB) error {
		var current models.AdminUser
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).Where("id = ?", session.AdminUserID).Take(&current).Error; err != nil {
			return err
		}
		if current.ID != checked.ID || !current.IsActive || current.PasswordHash != checked.PasswordHash ||
			current.Email != checked.Email || current.Username != checked.Username || current.Role != checked.Role ||
			current.IsSuperAdmin != checked.IsSuperAdmin || (!(current.IsSuperAdmin || current.Role == "super_admin") && !reflect.DeepEqual(current.TenantID, checked.TenantID)) {
			return ErrLinkIdentityChanged
		}
		return tx.Create(session).Error
	})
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
