package services

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"

	"gorm.io/gorm"

	"github.com/wa-plus/wa-plus-extension/server/internal/models"
	"github.com/wa-plus/wa-plus-extension/server/internal/repositories"
)

var (
	ErrInvalidCredentials = errors.New("invalid credentials")
	ErrUserNotFound       = errors.New("user not found")
	ErrUserExists         = errors.New("user already exists")
	ErrInvalidSession     = errors.New("invalid session")
	ErrInvalidAPIKey      = errors.New("invalid api key")
	ErrInsufficientPerms  = errors.New("insufficient permissions")
)

// AdminAuthService handles admin authentication and authorization
type AdminAuthService struct {
	userRepo    *repositories.AdminUserRepository
	roleRepo    *repositories.AdminRoleRepository
	sessionRepo *repositories.AdminSessionRepository
	apiKeyRepo  *repositories.AdminAPIKeyRepository
	tenantRepo  repositories.TenantRepository
}

func NewAdminAuthService(
	userRepo *repositories.AdminUserRepository,
	roleRepo *repositories.AdminRoleRepository,
	sessionRepo *repositories.AdminSessionRepository,
	tenantRepo repositories.TenantRepository,
	apiKeyRepo ...*repositories.AdminAPIKeyRepository,
) *AdminAuthService {
	var repo *repositories.AdminAPIKeyRepository
	if len(apiKeyRepo) > 0 {
		repo = apiKeyRepo[0]
	}
	return &AdminAuthService{
		userRepo:    userRepo,
		roleRepo:    roleRepo,
		sessionRepo: sessionRepo,
		apiKeyRepo:  repo,
		tenantRepo:  tenantRepo,
	}
}

// LoginRequest represents login credentials
type LoginRequest struct {
	Username   string `json:"username" binding:"required"`
	Password   string `json:"password" binding:"required"`
	TenantCode string `json:"tenantCode"`
}

// LoginResponse represents login result
type LoginResponse struct {
	Token       string        `json:"token"`
	User        AdminUserInfo `json:"user"`
	Permissions []string      `json:"permissions"`
	ExpiresAt   time.Time     `json:"expiresAt"`
}

// AdminUserInfo represents admin user information
type AdminUserInfo struct {
	ID           uint       `json:"id"`
	TenantID     *uint      `json:"tenantId,omitempty"`
	TenantCode   string     `json:"tenantCode,omitempty"`
	TenantName   string     `json:"tenantName,omitempty"`
	Username     string     `json:"username"`
	Email        string     `json:"email"`
	DisplayName  string     `json:"displayName"`
	Role         string     `json:"role"`
	IsSuperAdmin bool       `json:"isSuperAdmin"`
	IsActive     bool       `json:"isActive"`
	LastLoginAt  *time.Time `json:"lastLoginAt"`
	CreatedAt    time.Time  `json:"createdAt"`
}

// CreateUserRequest represents create user request
type CreateUserRequest struct {
	Username    string `json:"username" binding:"required"`
	Email       string `json:"email" binding:"required,email"`
	Password    string `json:"password" binding:"required,min=6"`
	DisplayName string `json:"displayName"`
	Role        string `json:"role"`
}

// UpdateUserRequest represents update user request
type UpdateUserRequest struct {
	Email       string `json:"email" binding:"email"`
	DisplayName string `json:"displayName"`
	Role        string `json:"role"`
	IsActive    *bool  `json:"isActive"`
}

// ChangePasswordRequest represents change password request
type ChangePasswordRequest struct {
	CurrentPassword string `json:"currentPassword" binding:"required"`
	NewPassword     string `json:"newPassword" binding:"required,min=6"`
}

type CreateAdminAPIKeyRequest struct {
	TenantID    *uint      `json:"tenantId"`
	Name        string     `json:"name" binding:"required"`
	Permissions []string   `json:"permissions" binding:"required"`
	ExpiresAt   *time.Time `json:"expiresAt"`
}

type UpdateAdminAPIKeyRequest struct {
	Name           *string    `json:"name"`
	Permissions    *[]string  `json:"permissions"`
	IsActive       *bool      `json:"isActive"`
	ExpiresAt      *time.Time `json:"expiresAt"`
	ClearExpiresAt bool       `json:"clearExpiresAt"`
}

type AdminAPIKeyInfo struct {
	ID            uint       `json:"id"`
	TenantID      *uint      `json:"tenantId,omitempty"`
	TenantCode    string     `json:"tenantCode,omitempty"`
	TenantName    string     `json:"tenantName,omitempty"`
	AdminUserID   uint       `json:"adminUserId"`
	AdminUsername string     `json:"adminUsername,omitempty"`
	Name          string     `json:"name"`
	KeyPrefix     string     `json:"keyPrefix"`
	Permissions   []string   `json:"permissions"`
	IsActive      bool       `json:"isActive"`
	LastUsedAt    *time.Time `json:"lastUsedAt"`
	ExpiresAt     *time.Time `json:"expiresAt"`
	CreatedAt     time.Time  `json:"createdAt"`
	UpdatedAt     time.Time  `json:"updatedAt"`
}

type CreateAdminAPIKeyResponse struct {
	APIKey AdminAPIKeyInfo `json:"apiKey"`
	Key    string          `json:"key"`
}

// Login authenticates admin user and creates session
func (s *AdminAuthService) Login(ctx context.Context, req LoginRequest, ipAddress, userAgent string) (*LoginResponse, error) {
	// Find user by username or email
	var user *models.AdminUser
	var err error
	var loginTenant *models.Tenant

	tenantCode := strings.TrimSpace(req.TenantCode)
	if tenantCode != "" {
		loginTenant, err = s.resolveActiveTenantByCode(ctx, tenantCode)
		if err != nil {
			return nil, ErrInvalidCredentials
		}
	}

	user, err = s.userRepo.FindByUsername(ctx, req.Username)
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			user, err = s.userRepo.FindByEmail(ctx, req.Username)
			if err != nil {
				return nil, ErrInvalidCredentials
			}
		} else {
			return nil, err
		}
	}

	// Check if user is active
	if !user.IsActive {
		return nil, ErrInvalidCredentials
	}

	if s.isSuperAdmin(user) {
		user.TenantID = nil
	} else {
		if user.TenantID == nil {
			return nil, ErrInvalidCredentials
		}
		if loginTenant != nil && *user.TenantID != loginTenant.ID {
			return nil, ErrInvalidCredentials
		}
	}

	// Verify password
	if !user.CheckPassword(req.Password) {
		return nil, ErrInvalidCredentials
	}

	// Generate session token
	token, err := s.generateSessionToken()
	if err != nil {
		return nil, err
	}

	// Create session
	expiresAt := time.Now().Add(24 * time.Hour) // 24 hours
	session := &models.AdminSession{
		AdminUserID: user.ID,
		Token:       token,
		ExpiresAt:   expiresAt,
		IPAddress:   ipAddress,
		UserAgent:   userAgent,
		IsActive:    true,
	}

	if err := s.sessionRepo.CreateForLogin(ctx, session, user); err != nil {
		if errors.Is(err, repositories.ErrLinkIdentityChanged) || errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, ErrInvalidCredentials
		}
		return nil, err
	}

	// Update last login
	if err := s.userRepo.UpdateLastLogin(ctx, user.ID); err != nil {
		// Log error but don't fail the login
	}

	// Get permissions
	permissions, err := s.GetPermissionsForUser(ctx, user)
	if err != nil {
		// Log error but don't fail the login
		permissions = []string{}
	}

	return &LoginResponse{
		Token:       token,
		User:        s.toUserInfo(user),
		Permissions: permissions,
		ExpiresAt:   expiresAt,
	}, nil
}

// Logout invalidates session
func (s *AdminAuthService) Logout(ctx context.Context, token string) error {
	return s.sessionRepo.DeleteByToken(ctx, token)
}

// ValidateSession validates session token and returns user
func (s *AdminAuthService) ValidateSession(ctx context.Context, token string) (*models.AdminUser, error) {
	session, err := s.sessionRepo.FindByToken(ctx, token)
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, ErrInvalidSession
		}
		return nil, err
	}

	if !session.IsActive || session.ExpiresAt.Before(time.Now()) {
		return nil, ErrInvalidSession
	}

	return &session.AdminUser, nil
}

func (s *AdminAuthService) ValidateAPIKey(ctx context.Context, rawKey string) (*models.AdminUser, *models.AdminAPIKey, error) {
	if s.apiKeyRepo == nil || strings.TrimSpace(rawKey) == "" {
		return nil, nil, ErrInvalidAPIKey
	}

	apiKey, err := s.apiKeyRepo.FindActiveByHash(ctx, hashAdminAPIKey(rawKey))
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, nil, ErrInvalidAPIKey
		}
		return nil, nil, err
	}

	if apiKey.ExpiresAt != nil && apiKey.ExpiresAt.Before(time.Now()) {
		return nil, nil, ErrInvalidAPIKey
	}
	if !apiKey.AdminUser.IsActive {
		return nil, nil, ErrInvalidAPIKey
	}

	if err := s.apiKeyRepo.UpdateLastUsed(ctx, apiKey.ID); err != nil {
		// Last-used bookkeeping must not break an otherwise valid request.
	}

	return &apiKey.AdminUser, apiKey, nil
}

func (s *AdminAuthService) ListAPIKeys(ctx context.Context, currentUser *models.AdminUser, page, pageSize int) ([]AdminAPIKeyInfo, int64, error) {
	if s.apiKeyRepo == nil {
		return []AdminAPIKeyInfo{}, 0, nil
	}
	offset := (page - 1) * pageSize
	apiKeys, total, err := s.apiKeyRepo.ListByScope(ctx, offset, pageSize, currentUser.TenantID, s.isSuperAdmin(currentUser))
	if err != nil {
		return nil, 0, err
	}
	items := make([]AdminAPIKeyInfo, 0, len(apiKeys))
	for i := range apiKeys {
		items = append(items, s.toAPIKeyInfo(&apiKeys[i]))
	}
	return items, total, nil
}

func (s *AdminAuthService) GetAPIKey(ctx context.Context, currentUser *models.AdminUser, id uint) (*AdminAPIKeyInfo, error) {
	if s.apiKeyRepo == nil {
		return nil, ErrInvalidAPIKey
	}
	apiKey, err := s.apiKeyRepo.FindByIDInScope(ctx, id, currentUser.TenantID, s.isSuperAdmin(currentUser))
	if err != nil {
		return nil, err
	}
	info := s.toAPIKeyInfo(apiKey)
	return &info, nil
}

// AuthorizeAdminWrite checks the route grant again under the credential transaction.
func AuthorizeAdminWrite(ctx context.Context, user *models.AdminUser, key *models.AdminAPIKey, permission string) func(*gorm.DB) error {
	return func(tx *gorm.DB) error {
		service := AdminAuthService{roleRepo: repositories.NewLockedAdminRoleRepository(tx)}
		if key != nil {
			allowed, err := service.CheckAPIKeyPermission(key, permission)
			if err != nil {
				return err
			}
			if !allowed {
				return ErrInsufficientPerms
			}
			return nil
		}
		permissions, err := service.GetPermissionsForUser(ctx, user)
		if err != nil {
			return err
		}
		for _, granted := range permissions {
			if adminPermissionMatches(granted, permission) {
				return nil
			}
		}
		return ErrInsufficientPerms
	}
}

func authorizeAPIKeyGrant(ctx context.Context, actor repositories.AdminWriteCredential, operation string, permissions []string) func(*gorm.DB) error {
	checkRoute := AuthorizeAdminWrite(ctx, actor.User, actor.APIKey, operation)
	return func(tx *gorm.DB) error {
		if err := checkRoute(tx); err != nil {
			return err
		}
		if len(permissions) == 0 {
			return nil
		}
		service := AdminAuthService{roleRepo: repositories.NewLockedAdminRoleRepository(tx)}
		if err := service.ensureCanGrantPermissions(ctx, actor.User, permissions); err != nil {
			return err
		}
		return service.ensureAPIKeyCanGrantPermissions(actor.APIKey, permissions)
	}
}

func (s *AdminAuthService) CreateAPIKey(ctx context.Context, actor repositories.AdminWriteCredential, req CreateAdminAPIKeyRequest) (*CreateAdminAPIKeyResponse, error) {
	if s.apiKeyRepo == nil {
		return nil, ErrInvalidAPIKey
	}
	currentUser := actor.User
	permissions := normalizePermissions(req.Permissions)
	if len(permissions) == 0 {
		return nil, ErrInsufficientPerms
	}

	tenantID := req.TenantID
	if !s.isSuperAdmin(currentUser) {
		if currentUser.TenantID == nil {
			return nil, ErrInsufficientPerms
		}
		tenantID = currentUser.TenantID
	}
	rawKey, err := generateAdminAPIKey()
	if err != nil {
		return nil, err
	}
	permissionsJSON, err := json.Marshal(permissions)
	if err != nil {
		return nil, err
	}

	apiKey := &models.AdminAPIKey{
		TenantID: tenantID, AdminUserID: currentUser.ID, Name: strings.TrimSpace(req.Name),
		KeyHash: hashAdminAPIKey(rawKey), KeyPrefix: keyPrefix(rawKey),
		Permissions: string(permissionsJSON), IsActive: true, ExpiresAt: req.ExpiresAt, CreatedBy: &currentUser.ID,
	}
	actor.Authorize = authorizeAPIKeyGrant(ctx, actor, "api_keys:create", permissions)
	err = s.apiKeyRepo.WithAdminCredentialWrite(ctx, actor, tenantID, nil, func(tx *gorm.DB, _ *models.AdminAPIKey) error {
		apiKey.ID = 0
		return tx.Create(apiKey).Error
	})
	if err != nil {
		return nil, err
	}

	created, err := s.apiKeyRepo.FindByIDInScope(ctx, apiKey.ID, currentUser.TenantID, s.isSuperAdmin(currentUser))
	if err != nil {
		return nil, err
	}
	return &CreateAdminAPIKeyResponse{APIKey: s.toAPIKeyInfo(created), Key: rawKey}, nil
}

func (s *AdminAuthService) UpdateAPIKey(ctx context.Context, actor repositories.AdminWriteCredential, id uint, req UpdateAdminAPIKeyRequest) (*AdminAPIKeyInfo, error) {
	if s.apiKeyRepo == nil {
		return nil, ErrInvalidAPIKey
	}
	user := actor.User
	before, err := s.apiKeyRepo.FindByIDInScope(ctx, id, user.TenantID, s.isSuperAdmin(user))
	if err != nil {
		return nil, err
	}

	var permissions []string
	var encoded []byte
	if req.Permissions != nil {
		permissions = normalizePermissions(*req.Permissions)
		if len(permissions) == 0 {
			return nil, ErrInsufficientPerms
		}
		encoded, err = json.Marshal(permissions)
		if err != nil {
			return nil, err
		}
	}

	actor.Authorize = authorizeAPIKeyGrant(ctx, actor, "api_keys:update", permissions)
	err = s.apiKeyRepo.WithAdminCredentialWrite(ctx, actor, nil, before, func(tx *gorm.DB, key *models.AdminAPIKey) error {
		if req.Name != nil {
			key.Name = strings.TrimSpace(*req.Name)
		}
		if req.Permissions == nil {
			if err := s.ensureAPIKeyCanManageAPIKey(actor.APIKey, key); err != nil {
				return err
			}
		} else {
			key.Permissions = string(encoded)
		}
		if req.IsActive != nil {
			key.IsActive = *req.IsActive
		}
		applyAPIKeyExpirationUpdate(key, req)
		key.UpdatedBy = &user.ID
		return tx.Model(key).Select("name", "permissions", "is_active", "expires_at", "updated_by", "updated_at").Updates(key).Error
	})
	if err != nil {
		return nil, err
	}
	updated, err := s.apiKeyRepo.FindByIDInScope(ctx, id, user.TenantID, s.isSuperAdmin(user))
	if err != nil {
		return nil, err
	}
	info := s.toAPIKeyInfo(updated)
	return &info, nil
}

func (s *AdminAuthService) DeleteAPIKey(ctx context.Context, actor repositories.AdminWriteCredential, id uint) error {
	if s.apiKeyRepo == nil {
		return ErrInvalidAPIKey
	}
	user := actor.User
	before, err := s.apiKeyRepo.FindByIDInScope(ctx, id, user.TenantID, s.isSuperAdmin(user))
	if err != nil {
		return err
	}
	actor.Authorize = AuthorizeAdminWrite(ctx, user, actor.APIKey, "api_keys:delete")
	return s.apiKeyRepo.WithAdminCredentialWrite(ctx, actor, nil, before, func(tx *gorm.DB, key *models.AdminAPIKey) error {
		return tx.Model(key).Updates(map[string]any{"is_active": false, "updated_by": user.ID}).Error
	})
}

func applyAPIKeyExpirationUpdate(apiKey *models.AdminAPIKey, req UpdateAdminAPIKeyRequest) {
	if req.ClearExpiresAt {
		apiKey.ExpiresAt = nil
		return
	}
	if req.ExpiresAt != nil {
		apiKey.ExpiresAt = req.ExpiresAt
	}
}

// CreateUser creates a new admin user
func (s *AdminAuthService) CreateUser(ctx context.Context, req CreateUserRequest, createdBy uint) (*AdminUserInfo, error) {
	// Check if username exists
	if _, err := s.userRepo.FindByUsername(ctx, req.Username); err == nil {
		return nil, ErrUserExists
	}

	// Check if email exists
	if _, err := s.userRepo.FindByEmail(ctx, req.Email); err == nil {
		return nil, ErrUserExists
	}

	// Create user
	user := &models.AdminUser{
		Username:    req.Username,
		Email:       req.Email,
		DisplayName: req.DisplayName,
		Role:        req.Role,
		IsActive:    true,
		CreatedBy:   &createdBy,
	}

	if err := user.SetPassword(req.Password); err != nil {
		return nil, err
	}

	if err := s.userRepo.Create(ctx, user); err != nil {
		return nil, err
	}

	return s.toUserInfoPtr(user), nil
}

// GetUser gets user by ID
func (s *AdminAuthService) GetUser(ctx context.Context, id uint) (*AdminUserInfo, error) {
	user, err := s.userRepo.FindByID(ctx, id)
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, ErrUserNotFound
		}
		return nil, err
	}

	return s.toUserInfoPtr(user), nil
}

// UpdateUser updates user information
func (s *AdminAuthService) UpdateUser(ctx context.Context, id uint, req UpdateUserRequest, updatedBy uint) (*AdminUserInfo, error) {
	user, err := s.userRepo.FindByID(ctx, id)
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, ErrUserNotFound
		}
		return nil, err
	}

	original := *user
	// Update fields
	if req.Email != "" {
		user.Email = req.Email
	}
	if req.DisplayName != "" {
		user.DisplayName = req.DisplayName
	}
	if req.Role != "" {
		user.Role = req.Role
	}
	if req.IsActive != nil {
		user.IsActive = *req.IsActive
	}
	user.UpdatedBy = &updatedBy

	if err := s.userRepo.ApplyAdminEdit(ctx, original, user); err != nil {
		return nil, err
	}

	return s.toUserInfoPtr(user), nil
}

// ChangePassword verifies and replaces the password of the authenticated administrator.
func (s *AdminAuthService) ChangePassword(ctx context.Context, actor repositories.AdminWriteCredential, req ChangePasswordRequest) error {
	if actor.APIKey != nil || actor.SessionToken == "" {
		return ErrInvalidSession
	}
	user := *actor.User
	if !user.CheckPassword(req.CurrentPassword) {
		return ErrInvalidCredentials
	}
	if err := user.SetPassword(req.NewPassword); err != nil {
		return err
	}
	return s.userRepo.ReplaceAuthenticatedPassword(ctx, actor, user.PasswordHash)
}

// ListUsers lists all users with pagination
func (s *AdminAuthService) ListUsers(ctx context.Context, page, pageSize int) ([]AdminUserInfo, int64, error) {
	offset := (page - 1) * pageSize
	users, total, err := s.userRepo.List(ctx, offset, pageSize)
	if err != nil {
		return nil, 0, err
	}

	userInfos := make([]AdminUserInfo, len(users))
	for i, user := range users {
		userInfos[i] = s.toUserInfo(&user)
	}

	return userInfos, total, nil
}

// DeleteUser soft deletes a user
func (s *AdminAuthService) DeleteUser(ctx context.Context, id uint) error {
	return s.userRepo.Delete(ctx, id)
}

// GetPermissionsForUser gets permissions for a concrete admin user within tenant scope.
func (s *AdminAuthService) GetPermissionsForUser(ctx context.Context, user *models.AdminUser) ([]string, error) {
	if user == nil {
		return []string{}, nil
	}
	if s.isSuperAdmin(user) {
		return []string{"*"}, nil
	}

	role, err := s.roleRepo.FindByNameInScope(ctx, user.Role, user.TenantID)
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return s.getDefaultPermissions(user.Role), nil
		}
		return nil, err
	}

	permissions, err := parseAdminRolePermissions(role.Permissions)
	if err != nil {
		return s.getDefaultPermissions(user.Role), nil
	}
	if len(permissions) == 0 {
		return s.getDefaultPermissions(user.Role), nil
	}

	return permissions, nil
}

// GetUserPermissions gets permissions for a global role name.
func (s *AdminAuthService) GetUserPermissions(ctx context.Context, roleName string) ([]string, error) {
	role, err := s.roleRepo.FindByNameInScope(ctx, roleName, nil)
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return s.getDefaultPermissions(roleName), nil
		}
		return nil, err
	}

	permissions, err := parseAdminRolePermissions(role.Permissions)
	if err != nil || len(permissions) == 0 {
		return s.getDefaultPermissions(roleName), nil
	}

	return permissions, nil
}

// CheckPermission checks if user has specific permission
func (s *AdminAuthService) CheckPermission(ctx context.Context, userID uint, permission string) (bool, error) {
	user, err := s.userRepo.FindByID(ctx, userID)
	if err != nil {
		return false, err
	}

	if s.isSuperAdmin(user) {
		return true, nil
	}

	permissions, err := s.GetPermissionsForUser(ctx, user)
	if err != nil {
		return false, err
	}

	for _, p := range permissions {
		if adminPermissionMatches(p, permission) {
			return true, nil
		}
	}

	return false, nil
}

func (s *AdminAuthService) CheckAPIKeyPermission(apiKey *models.AdminAPIKey, permission string) (bool, error) {
	if apiKey == nil || !apiKey.IsActive {
		return false, nil
	}
	if apiKey.ExpiresAt != nil && apiKey.ExpiresAt.Before(time.Now()) {
		return false, nil
	}

	permissions, err := parseAdminRolePermissions(apiKey.Permissions)
	if err != nil {
		return false, err
	}

	for _, granted := range permissions {
		if adminPermissionMatches(granted, permission) {
			return true, nil
		}
	}
	return false, nil
}

// Helper methods
func (s *AdminAuthService) generateSessionToken() (string, error) {
	bytes := make([]byte, 32)
	if _, err := rand.Read(bytes); err != nil {
		return "", err
	}
	return hex.EncodeToString(bytes), nil
}

func generateAdminAPIKey() (string, error) {
	bytes := make([]byte, 32)
	if _, err := rand.Read(bytes); err != nil {
		return "", err
	}
	return "wak_" + hex.EncodeToString(bytes), nil
}

func hashAdminAPIKey(rawKey string) string {
	sum := sha256.Sum256([]byte(strings.TrimSpace(rawKey)))
	return hex.EncodeToString(sum[:])
}

func keyPrefix(rawKey string) string {
	trimmed := strings.TrimSpace(rawKey)
	if len(trimmed) <= 16 {
		return trimmed
	}
	return trimmed[:16]
}

func (s *AdminAuthService) ensureCanGrantPermissions(ctx context.Context, currentUser *models.AdminUser, requested []string) error {
	if currentUser == nil {
		return ErrInsufficientPerms
	}
	if s.isSuperAdmin(currentUser) {
		return nil
	}

	granted, err := s.GetPermissionsForUser(ctx, currentUser)
	if err != nil {
		return err
	}

	for _, requestedPermission := range requested {
		if requestedPermission == "*" {
			return ErrInsufficientPerms
		}
		allowed := false
		for _, grantedPermission := range granted {
			if adminPermissionMatches(grantedPermission, requestedPermission) {
				allowed = true
				break
			}
		}
		if !allowed {
			return fmt.Errorf("%w: %s", ErrInsufficientPerms, requestedPermission)
		}
	}

	return nil
}

func (s *AdminAuthService) ensureAPIKeyCanGrantPermissions(currentAPIKey *models.AdminAPIKey, requested []string) error {
	if currentAPIKey == nil {
		return nil
	}

	granted, err := parseAdminRolePermissions(currentAPIKey.Permissions)
	if err != nil {
		return err
	}

	for _, requestedPermission := range requested {
		if requestedPermission == "*" {
			return ErrInsufficientPerms
		}
		allowed := false
		for _, grantedPermission := range granted {
			if adminPermissionMatches(grantedPermission, requestedPermission) {
				allowed = true
				break
			}
		}
		if !allowed {
			return fmt.Errorf("%w: %s", ErrInsufficientPerms, requestedPermission)
		}
	}

	return nil
}

func (s *AdminAuthService) ensureAPIKeyCanManageAPIKey(currentAPIKey *models.AdminAPIKey, targetAPIKey *models.AdminAPIKey) error {
	if currentAPIKey == nil || targetAPIKey == nil {
		return nil
	}

	permissions, err := parseAdminRolePermissions(targetAPIKey.Permissions)
	if err != nil {
		return err
	}
	return s.ensureAPIKeyCanGrantPermissions(currentAPIKey, permissions)
}

func (s *AdminAuthService) toUserInfo(user *models.AdminUser) AdminUserInfo {
	var tenantID *uint
	var tenantCode string
	var tenantName string
	if user.TenantID != nil {
		tenantID = user.TenantID
	}
	if user.Tenant != nil {
		tenantCode = user.Tenant.Code
		tenantName = user.Tenant.Name
	}

	return AdminUserInfo{
		ID:           user.ID,
		TenantID:     tenantID,
		TenantCode:   tenantCode,
		TenantName:   tenantName,
		Username:     user.Username,
		Email:        user.Email,
		DisplayName:  user.DisplayName,
		Role:         user.Role,
		IsSuperAdmin: s.isSuperAdmin(user),
		IsActive:     user.IsActive,
		LastLoginAt:  user.LastLoginAt,
		CreatedAt:    user.CreatedAt,
	}
}

func (s *AdminAuthService) toAPIKeyInfo(apiKey *models.AdminAPIKey) AdminAPIKeyInfo {
	var tenantID *uint
	var tenantCode string
	var tenantName string
	if apiKey.TenantID != nil {
		tenantID = apiKey.TenantID
	}
	if apiKey.Tenant != nil {
		tenantCode = apiKey.Tenant.Code
		tenantName = apiKey.Tenant.Name
	}

	permissions, err := parseAdminRolePermissions(apiKey.Permissions)
	if err != nil {
		permissions = []string{}
	}

	return AdminAPIKeyInfo{
		ID:            apiKey.ID,
		TenantID:      tenantID,
		TenantCode:    tenantCode,
		TenantName:    tenantName,
		AdminUserID:   apiKey.AdminUserID,
		AdminUsername: apiKey.AdminUser.Username,
		Name:          apiKey.Name,
		KeyPrefix:     apiKey.KeyPrefix,
		Permissions:   permissions,
		IsActive:      apiKey.IsActive,
		LastUsedAt:    apiKey.LastUsedAt,
		ExpiresAt:     apiKey.ExpiresAt,
		CreatedAt:     apiKey.CreatedAt,
		UpdatedAt:     apiKey.UpdatedAt,
	}
}

func (s *AdminAuthService) toUserInfoPtr(user *models.AdminUser) *AdminUserInfo {
	info := s.toUserInfo(user)
	return &info
}

func (s *AdminAuthService) getDefaultPermissions(role string) []string {
	switch role {
	case "super_admin":
		return []string{"*"} // All permissions
	case "admin":
		return []string{
			"admin_users:list", "admin_users:get", "admin_users:create", "admin_users:update",
			"analytics:dashboard", "analytics:top_tenants", "analytics:system_health",
			"users:list", "users:get", "users:create", "users:update", "users:delete",
			"tenants:list", "tenants:get", "tenants:update",
			"tenant_public_configs:get", "tenant_public_configs:update",
			"contacts:list", "contacts:get", "contacts:list_by_whatsapp_user_phone", "contacts:get_by_chat_user", "contacts:get_by_chat_id", "contacts:create", "contacts:update", "contacts:delete",
			"knowledge:list", "knowledge:get", "knowledge:create", "knowledge:update", "knowledge:delete",
			"messages:list", "messages:get", "messages:delete",
			"call_logs:list", "call_logs:get", "call_logs:list_by_participants", "call_logs:delete",
			"todos:list", "todos:get", "todos:delete",
			"campaigns:list", "campaigns:get", "campaigns:delete",
			"time_based_replies:list", "time_based_replies:get", "time_based_replies:delete",
			"custom_tags:list", "custom_tags:get", "custom_tags:delete",
			"chat_messages:list", "chat_messages:list_chats", "chat_messages:get_chat", "chat_messages:get_group_chat", "chat_messages:search_group_messages", "chat_messages:get_contact_messages", "chat_messages:get_by_phone", "chat_messages:get_by_contact_phone", "chat_messages:update",
			"permissions:list", "permissions:get",
			"roles:list", "roles:get", "roles:create", "roles:update", "roles:delete",
			"sessions:list", "sessions:get", "sessions:deactivate", "sessions:delete", "sessions:cleanup", "sessions:deactivate_user",
			"api_keys:list", "api_keys:get", "api_keys:create", "api_keys:update", "api_keys:delete",
			"swagger:get",
			"actions:list", "actions:get", "actions:create", "actions:update", "actions:delete",
			"settings:list", "settings:get",
			"whatsapp_roles:list", "whatsapp_roles:get", "whatsapp_roles:create", "whatsapp_roles:update", "whatsapp_roles:delete", "whatsapp_roles:get_permissions", "whatsapp_roles:update_permissions", "whatsapp_roles:get_actions", "whatsapp_roles:update_actions",
		}
	case "viewer":
		return []string{
			"admin_users:list", "admin_users:get",
			"analytics:dashboard", "analytics:top_tenants", "analytics:system_health",
			"users:list", "users:get",
			"tenants:list", "tenants:get",
			"tenant_public_configs:get",
			"contacts:list", "contacts:get", "contacts:list_by_whatsapp_user_phone", "contacts:get_by_chat_user", "contacts:get_by_chat_id",
			"knowledge:list", "knowledge:get",
			"messages:list", "messages:get",
			"call_logs:list", "call_logs:get", "call_logs:list_by_participants",
			"todos:list", "todos:get",
			"campaigns:list", "campaigns:get",
			"time_based_replies:list", "time_based_replies:get",
			"custom_tags:list", "custom_tags:get",
			"chat_messages:list", "chat_messages:list_chats", "chat_messages:get_chat", "chat_messages:get_group_chat", "chat_messages:search_group_messages", "chat_messages:get_contact_messages", "chat_messages:get_by_phone", "chat_messages:get_by_contact_phone",
			"permissions:list", "permissions:get",
			"roles:list", "roles:get",
			"sessions:list", "sessions:get",
			"api_keys:list", "api_keys:get",
			"swagger:get",
			"actions:list", "actions:get",
			"settings:list", "settings:get",
			"whatsapp_roles:list", "whatsapp_roles:get", "whatsapp_roles:get_permissions", "whatsapp_roles:get_actions",
		}
	default:
		return []string{}
	}
}

func (s *AdminAuthService) isSuperAdmin(user *models.AdminUser) bool {
	return user != nil && (user.IsSuperAdmin || user.Role == "super_admin")
}

func (s *AdminAuthService) resolveActiveTenantByCode(ctx context.Context, code string) (*models.Tenant, error) {
	tenant, err := s.tenantRepo.FindByCode(ctx, code)
	if err != nil {
		return nil, err
	}
	if !tenant.IsActive {
		return nil, ErrInvalidCredentials
	}
	return tenant, nil
}

func parseAdminRolePermissions(raw string) ([]string, error) {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return []string{}, nil
	}

	var permissions []string
	if strings.HasPrefix(trimmed, "[") {
		if err := json.Unmarshal([]byte(trimmed), &permissions); err != nil {
			return nil, err
		}
		return normalizePermissions(permissions), nil
	}

	return normalizePermissions(strings.Split(trimmed, ",")), nil
}

func normalizePermissions(values []string) []string {
	normalized := make([]string, 0, len(values))
	seen := make(map[string]struct{}, len(values))
	for _, value := range values {
		permission := strings.TrimSpace(value)
		if permission == "" {
			continue
		}
		if _, exists := seen[permission]; exists {
			continue
		}
		seen[permission] = struct{}{}
		normalized = append(normalized, permission)
	}
	return normalized
}

func adminPermissionMatches(granted, requested string) bool {
	if granted == "*" || granted == requested {
		return true
	}

	grantedResource, grantedAction, ok := splitAdminPermission(granted)
	if !ok {
		return false
	}
	requestedResource, requestedAction, ok := splitAdminPermission(requested)
	if !ok {
		return false
	}

	if grantedResource == "tenants" && requestedResource == "tenant_public_configs" {
		return (grantedAction == "read" && requestedAction == "get") ||
			(grantedAction == "update" && requestedAction == "update")
	}

	if grantedResource == "messages" && requestedResource == "call_logs" {
		return (grantedAction == "read" && isReadLikeAdminAction(requestedAction)) ||
			(grantedAction == "delete" && requestedAction == "delete")
	}

	if grantedResource != requestedResource {
		return false
	}

	switch grantedAction {
	case "read":
		return isReadLikeAdminAction(requestedAction)
	case "update":
		return isUpdateLikeAdminAction(requestedAction)
	case "delete":
		return isDeleteLikeAdminAction(requestedAction)
	default:
		return false
	}
}

func splitAdminPermission(permission string) (string, string, bool) {
	parts := strings.Split(permission, ":")
	if len(parts) != 2 || parts[0] == "" || parts[1] == "" {
		return "", "", false
	}
	return parts[0], parts[1], true
}

func isReadLikeAdminAction(action string) bool {
	switch action {
	case "list", "get", "read", "dashboard", "tenant_growth", "user_activity", "top_tenants", "system_health", "recent_activity", "list_by_participants", "list_by_direction", "list_chats", "get_chat", "get_group_chat", "get_contact_messages", "get_by_phone", "list_by_whatsapp_user_phone", "get_by_chat_user", "get_by_chat_id", "test_contact_messages", "popular", "stats", "get_permissions", "get_actions", "error_statistics":
		return true
	default:
		return false
	}
}

func isUpdateLikeAdminAction(action string) bool {
	switch action {
	case "update", "deactivate", "deactivate_user", "update_permissions", "update_actions":
		return true
	default:
		return false
	}
}

func isDeleteLikeAdminAction(action string) bool {
	switch action {
	case "delete", "cleanup":
		return true
	default:
		return false
	}
}
