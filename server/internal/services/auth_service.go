package services

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"time"

	"github.com/golang-jwt/jwt/v5"
	"gorm.io/gorm"

	"github.com/wa-plus/wa-plus-extension/server/internal/models"
	"github.com/wa-plus/wa-plus-extension/server/internal/repositories"
)

var (
	ErrInvalidToken = errors.New("invalid token")
)

type IdentifyUserRequest struct {
	ExternalID   string `json:"externalId"`
	DisplayName  string `json:"displayName"`
	Phone        string `json:"phone"`
	Locale       string `json:"locale"`
	ProfileImage string `json:"profileImage"`
}

type IdentifyUserResult struct {
	User         *models.User   `json:"user"`
	Tenant       *models.Tenant `json:"tenant"`
	Token        string         `json:"token"`
	RefreshToken string         `json:"refreshToken,omitempty"`
	ExpiresAt    int64          `json:"expiresAt"` // Unix timestamp
}

type ExtensionPermissionSet struct {
	Pages      map[string]bool `json:"pages"`
	Operations map[string]bool `json:"operations"`
}

type AuthService struct {
	userRepo           repositories.UserRepository
	tenantRepo         repositories.TenantRepository
	roleRepo           repositories.WhatsAppRoleRepository
	jwtSecret          []byte
	accessTokenExpiry  time.Duration
	refreshTokenExpiry time.Duration
	refreshThreshold   time.Duration
}

func NewAuthService(userRepo repositories.UserRepository, tenantRepo repositories.TenantRepository, roleRepo repositories.WhatsAppRoleRepository, jwtSecret string, accessTokenExpiry, refreshTokenExpiry, refreshThreshold time.Duration) *AuthService {
	return &AuthService{
		userRepo:           userRepo,
		tenantRepo:         tenantRepo,
		roleRepo:           roleRepo,
		jwtSecret:          []byte(jwtSecret),
		accessTokenExpiry:  accessTokenExpiry,
		refreshTokenExpiry: refreshTokenExpiry,
		refreshThreshold:   refreshThreshold,
	}
}

type JWTClaims struct {
	UserID   uint `json:"user_id"`
	TenantID uint `json:"tenant_id"`
	jwt.RegisteredClaims
}

// FindOrCreateUser 查找或创建用户
func (s *AuthService) FindOrCreateUser(tenantID uint, externalID, phone, name, locale string) (*models.User, error) {
	ctx := context.Background()
	user, err := s.userRepo.FindByExternalID(ctx, externalID)
	if err != nil && !errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, err
	}

	if user != nil {
		// 更新用户信息
		user.Phone = phone
		user.DisplayName = name
		user.Locale = locale
		if err := s.userRepo.Update(ctx, user); err != nil {
			return nil, err
		}
		return user, nil
	}

	// 创建新用户
	defaultPermissions := map[string]bool{
		"contacts":  true,
		"messages":  true,
		"campaigns": true,
		"knowledge": true,
		"todos":     true,
		"settings":  true,
		"analytics": true,
		"users":     true,
		"workflows": true,
	}

	permissionsJSON, _ := json.Marshal(defaultPermissions)

	newUser := &models.User{
		TenantID:    tenantID,
		ExternalID:  externalID,
		Email:       "", // 可以后续添加
		Role:        "user",
		DisplayName: name,
		Phone:       phone,
		Locale:      locale,
		Status:      "active",
		Permissions: string(permissionsJSON),
	}

	if err := s.userRepo.Create(ctx, newUser); err != nil {
		return nil, err
	}

	return newUser, nil
}

// GenerateToken 生成JWT access token
func (s *AuthService) GenerateToken(userID, tenantID uint) (string, error) {
	return s.generateTokenWithExpiry(userID, tenantID, s.accessTokenExpiry)
}

// GenerateTokenWithExpiry 生成JWT token并返回过期时间
func (s *AuthService) GenerateTokenWithExpiry(userID, tenantID uint) (string, int64, error) {
	expirationTime := time.Now().Add(s.accessTokenExpiry)

	token, err := s.generateTokenWithExpiry(userID, tenantID, s.accessTokenExpiry)
	if err != nil {
		return "", 0, err
	}

	return token, expirationTime.Unix(), nil
}

// GenerateRefreshToken 生成JWT refresh token
func (s *AuthService) GenerateRefreshToken(userID, tenantID uint) (string, error) {
	return s.generateTokenWithExpiry(userID, tenantID, s.refreshTokenExpiry)
}

// generateTokenWithExpiry 生成指定过期时间的JWT token
func (s *AuthService) generateTokenWithExpiry(userID, tenantID uint, expiry time.Duration) (string, error) {
	expirationTime := time.Now().Add(expiry)

	claims := &JWTClaims{
		UserID:   userID,
		TenantID: tenantID,
		RegisteredClaims: jwt.RegisteredClaims{
			ExpiresAt: jwt.NewNumericDate(expirationTime),
			IssuedAt:  jwt.NewNumericDate(time.Now()),
			NotBefore: jwt.NewNumericDate(time.Now()),
			Issuer:    "wa-plus-extension",
		},
	}

	token := jwt.NewWithClaims(jwt.SigningMethodHS256, claims)
	tokenString, err := token.SignedString(s.jwtSecret)
	if err != nil {
		return "", err
	}

	return tokenString, nil
}

// ShouldRefreshToken checks if token should be refreshed based on remaining time
func (s *AuthService) ShouldRefreshToken(claims *JWTClaims) bool {
	if claims.ExpiresAt == nil {
		return false
	}

	remainingTime := time.Until(claims.ExpiresAt.Time)
	return remainingTime < s.refreshThreshold
}

// RefreshToken generates a new token if the current one should be refreshed
func (s *AuthService) RefreshToken(tokenString string) (string, int64, bool, error) {
	claims, err := s.ValidateToken(tokenString)
	if err != nil {
		return "", 0, false, err
	}

	// Check if token should be refreshed
	if !s.ShouldRefreshToken(claims) {
		// Get original token expiry
		var expiresAt int64
		if claims.ExpiresAt != nil {
			expiresAt = claims.ExpiresAt.Unix()
		}
		return tokenString, expiresAt, false, nil // Return original token, no refresh needed
	}

	// Generate new token with expiry
	newToken, expiresAt, err := s.GenerateTokenWithExpiry(claims.UserID, claims.TenantID)
	if err != nil {
		return "", 0, false, err
	}

	return newToken, expiresAt, true, nil
}

// ValidateToken 验证JWT token
func (s *AuthService) ValidateToken(tokenString string) (*JWTClaims, error) {
	token, err := jwt.ParseWithClaims(tokenString, &JWTClaims{}, func(token *jwt.Token) (any, error) {
		// 确保token使用的是我们期望的签名方法
		if _, ok := token.Method.(*jwt.SigningMethodHMAC); !ok {
			return nil, errors.New("unexpected signing method")
		}
		return s.jwtSecret, nil
	})

	if err != nil {
		return nil, err
	}

	if claims, ok := token.Claims.(*JWTClaims); ok && token.Valid {
		return claims, nil
	}

	return nil, ErrInvalidToken
}

// AuthenticateToken 验证token并返回用户和租户信息
func (s *AuthService) AuthenticateToken(ctx context.Context, tokenString string) (*models.User, *models.Tenant, error) {
	claims, err := s.ValidateToken(tokenString)
	if err != nil {
		return nil, nil, ErrInvalidToken
	}

	user, err := s.userRepo.FindByID(ctx, claims.UserID)
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, nil, ErrInvalidToken
		}
		return nil, nil, err
	}

	// 如果 tenantID 为 0，直接返回 nil tenant，不进行租户查找
	if claims.TenantID == 0 {
		return user, nil, nil
	}

	if claims.TenantID != user.TenantID {
		return nil, nil, ErrInvalidToken
	}

	tenant, err := s.tenantRepo.FindByID(ctx, claims.TenantID)
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, nil, ErrInvalidToken
		}
		return nil, nil, err
	}

	return user, tenant, nil
}

// IdentifyUser 识别或创建用户
func (s *AuthService) IdentifyUser(ctx context.Context, req IdentifyUserRequest) (*IdentifyUserResult, error) {
	// 使用默认 tenantId = 0，不依赖租户创建和查找
	const defaultTenantID uint = 0

	// 查找或创建用户（使用默认 tenantId = 0）
	user, err := s.FindOrCreateUser(defaultTenantID, req.ExternalID, req.Phone, req.DisplayName, req.Locale)
	if err != nil {
		return nil, err
	}

	// 更新用户信息
	user.DisplayName = req.DisplayName
	user.Phone = req.Phone
	user.Locale = req.Locale
	user.ProfileImage = req.ProfileImage
	if err := s.UpdateUser(user); err != nil {
		return nil, err
	}

	// 生成 access token 和 refresh token
	token, expiresAt, err := s.GenerateTokenWithExpiry(user.ID, defaultTenantID)
	if err != nil {
		return nil, err
	}

	refreshToken, err := s.GenerateRefreshToken(user.ID, defaultTenantID)
	if err != nil {
		return nil, err
	}

	return &IdentifyUserResult{
		User:         user,
		Tenant:       nil, // 不返回租户信息
		Token:        token,
		RefreshToken: refreshToken,
		ExpiresAt:    expiresAt,
	}, nil
}

// PermissionsForUser 获取用户权限
func (s *AuthService) PermissionsForUser(ctx context.Context, userID uint) (*ExtensionPermissionSet, error) {
	user, err := s.userRepo.FindByID(ctx, userID)
	if err != nil {
		return nil, err
	}

	// 如果用户有 WhatsAppRoleID，从角色获取权限
	if user.WhatsAppRoleID != nil && *user.WhatsAppRoleID > 0 {
		rolePermission, err := s.roleRepo.GetRolePermission(ctx, *user.WhatsAppRoleID)
		if err == nil && rolePermission != nil {
			// 构建权限 map
			permissionSet := &ExtensionPermissionSet{
				Pages:      defaultExtensionPages(),
				Operations: legacyOperationsFromRolePermission(rolePermission),
			}

			// 解析 pages JSON
			if rolePermission.PagesJSON != "" {
				var pages map[string]bool
				if err := json.Unmarshal([]byte(rolePermission.PagesJSON), &pages); err == nil {
					permissionSet.Pages = pages
				}
			}
			if rolePermission.OperationsJSON != "" {
				var operations map[string]bool
				if err := json.Unmarshal([]byte(rolePermission.OperationsJSON), &operations); err == nil {
					permissionSet.Operations = operations
				}
			}

			return permissionSet, nil
		}
	}

	// WhatsApp extension RBAC is role-based. If no WhatsApp role is assigned,
	// legacy users.permissions must not restrict extension pages or operations.
	return &ExtensionPermissionSet{
		Pages:      defaultExtensionPages(),
		Operations: defaultExtensionOperations(),
	}, nil
}

// GetUserByID 根据ID获取用户
func (s *AuthService) GetUserByID(userID uint) (*models.User, error) {
	return s.userRepo.FindByID(context.Background(), userID)
}

// UpdateUser 更新用户信息
func (s *AuthService) UpdateUser(user *models.User) error {
	return s.userRepo.Update(context.Background(), user)
}

// GenerateRandomToken 生成随机token
func (s *AuthService) GenerateRandomToken() (string, error) {
	bytes := make([]byte, 32)
	if _, err := rand.Read(bytes); err != nil {
		return "", err
	}
	return hex.EncodeToString(bytes), nil
}

// RefreshUserPermissions 刷新用户权限（每分钟调用）
func (s *AuthService) RefreshUserPermissions(userID uint) (map[string]bool, error) {
	user, err := s.GetUserByID(userID)
	if err != nil {
		return nil, err
	}

	permissions := make(map[string]bool)
	if user.Permissions != "" {
		if err := json.Unmarshal([]byte(user.Permissions), &permissions); err != nil {
			// 返回默认权限
			return s.getDefaultPermissions(user.Role), nil
		}
	} else {
		return s.getDefaultPermissions(user.Role), nil
	}

	return permissions, nil
}

// BindToTenant 将用户绑定到租户
func (s *AuthService) BindToTenant(ctx context.Context, userID uint, tenantCode string) (*IdentifyUserResult, error) {
	// 查找租户
	tenant, err := s.tenantRepo.FindByCode(ctx, tenantCode)
	if err != nil {
		return nil, errors.New("tenant not found")
	}

	// 查找用户
	user, err := s.userRepo.FindByID(ctx, userID)
	if err != nil {
		return nil, errors.New("user not found")
	}

	// 更新用户的租户ID
	user.TenantID = tenant.ID
	if err := s.userRepo.Update(ctx, user); err != nil {
		return nil, err
	}

	// 生成新的 access token 和 refresh token
	token, expiresAt, err := s.GenerateTokenWithExpiry(user.ID, tenant.ID)
	if err != nil {
		return nil, err
	}

	refreshToken, err := s.GenerateRefreshToken(user.ID, tenant.ID)
	if err != nil {
		return nil, err
	}

	return &IdentifyUserResult{
		User:         user,
		Tenant:       tenant,
		Token:        token,
		RefreshToken: refreshToken,
		ExpiresAt:    expiresAt,
	}, nil
}

// GetTenantByCode 根据code获取租户信息
func (s *AuthService) GetTenantByCode(ctx context.Context, code string) (*models.Tenant, error) {
	return s.tenantRepo.FindByCode(ctx, code)
}

func (s *AuthService) getDefaultPermissions(role string) map[string]bool {
	switch role {
	case "admin":
		return map[string]bool{
			"contacts":  true,
			"messages":  true,
			"campaigns": true,
			"knowledge": true,
			"todos":     true,
			"settings":  true,
			"analytics": true,
			"users":     true,
		}
	case "user":
		return map[string]bool{
			"contacts":  true,
			"messages":  true,
			"campaigns": true,
			"knowledge": true,
			"todos":     true,
			"settings":  false,
			"analytics": false,
			"users":     false,
		}
	default:
		return map[string]bool{
			"contacts":  true,
			"messages":  false,
			"campaigns": false,
			"knowledge": false,
			"todos":     true,
			"settings":  false,
			"analytics": false,
			"users":     false,
		}
	}
}
