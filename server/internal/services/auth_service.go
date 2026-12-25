package services

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"github.com/golang-jwt/jwt/v5"
	"github.com/google/uuid"
	"golang.org/x/crypto/bcrypt"
	"gorm.io/gorm"

	"github.com/wa-plus/wa-plus-extension/server/internal/models"
	"github.com/wa-plus/wa-plus-extension/server/internal/repositories"
)

var (
	ErrInvalidToken   = errors.New("invalid token")
	ErrEmailExists    = errors.New("email already registered")
	ErrWeakPassword   = errors.New("password must be at least 8 characters")
	ErrTenantInactive = errors.New("workspace is inactive")
	// Refused requests to bind a WhatsApp number.
	ErrExternalIDRequired = errors.New("externalId is required")
	ErrExternalIDTooLong  = errors.New("externalId is too long")
	ErrWorkspaceRequired  = errors.New("please sign in to a workspace first")
)

// maxExternalIDLength is the size of users.external_id.
const maxExternalIDLength = 191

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
	RoleUnavailable bool            `json:"roleUnavailable,omitempty"`
	Pages           map[string]bool `json:"pages"`
	Operations      map[string]bool `json:"operations"`
}

type AuthService struct {
	userRepo             repositories.UserRepository
	tenantRepo           repositories.TenantRepository
	roleRepo             repositories.WhatsAppRoleRepository
	adminUserRepo        *repositories.AdminUserRepository
	adminSessionRepo     *repositories.AdminSessionRepository
	billingService       BillingService
	allowLegacyIdentify  bool
	identityRepo         repositories.AuthIdentityRepository
	emailCodes           *EmailCodeService
	requireEmailCode     bool
	requireVerifiedEmail bool // issue #64; see account_email.go
	googleVerifier       GoogleTokenVerifier
	googleExchanger      GoogleCodeExchanger
	jwtSecret            []byte
	accessTokenExpiry    time.Duration
	refreshTokenExpiry   time.Duration
	refreshThreshold     time.Duration
}

type SelfServeRegisterRequest struct {
	Email         string `json:"email" binding:"required,email"`
	Password      string `json:"password" binding:"required"`
	DisplayName   string `json:"displayName"`
	WorkspaceName string `json:"workspaceName"`
	Locale        string `json:"locale"`
	Code          string `json:"code"`
}

// UpdateProfileRequest leaves an omitted name unchanged.
type UpdateProfileRequest struct {
	DisplayName   *string `json:"displayName"`
	WorkspaceName *string `json:"workspaceName"`
}

type SelfServeLoginRequest struct {
	Email    string `json:"email" binding:"required,email"`
	Password string `json:"password" binding:"required"`
}

type BindWhatsAppRequest struct {
	ExternalID   string `json:"externalId" binding:"required"`
	DisplayName  string `json:"displayName"`
	Phone        string `json:"phone"`
	Locale       string `json:"locale"`
	ProfileImage string `json:"profileImage"`
	// ConfirmNewSeat says that the person agreed that a further number uses one more seat.
	ConfirmNewSeat bool `json:"confirmNewSeat"`
}

type SelfServeAuthResult struct {
	User         *models.User            `json:"user"`
	Tenant       *models.Tenant          `json:"tenant"`
	Token        string                  `json:"token"`
	RefreshToken string                  `json:"refreshToken,omitempty"`
	AdminToken   string                  `json:"adminToken,omitempty"`
	ExpiresAt    int64                   `json:"expiresAt"`
	Permissions  *ExtensionPermissionSet `json:"permissions,omitempty"`
	Subscription *SubscriptionSnapshot   `json:"subscription,omitempty"`
}

func (s *AuthService) SetAdminRepositories(adminUserRepo *repositories.AdminUserRepository, adminSessionRepo *repositories.AdminSessionRepository) {
	s.adminUserRepo = adminUserRepo
	s.adminSessionRepo = adminSessionRepo
}

func (s *AuthService) SetBillingService(billing BillingService) {
	s.billingService = billing
}

func (s *AuthService) SetAllowLegacyIdentify(allow bool) {
	s.allowLegacyIdentify = allow
}

func (s *AuthService) AllowLegacyIdentify() bool {
	return s.allowLegacyIdentify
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
	// CredentialVersion must equal the user's current CredentialVersion.
	CredentialVersion uint `json:"cv,omitempty"`
	jwt.RegisteredClaims
}

// FindOrCreateUser refreshes a legacy profile within its original workspace.
func (s *AuthService) FindOrCreateUser(tenantID uint, externalID, phone, name, locale string) (*models.User, error) {
	return s.findOrCreateUser(context.Background(), tenantID, externalID, phone, name, locale, nil)
}

func (s *AuthService) findOrCreateUser(ctx context.Context, tenantID uint, externalID, phone, name, locale string, image *string) (*models.User, error) {
	user, err := s.userRepo.FindByExternalIDAndTenant(ctx, externalID, tenantID)
	if err != nil && !errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, err
	}
	if user != nil {
		return s.userRepo.UpdateWhatsAppProfile(ctx, user, repositories.WhatsAppProfileUpdate{
			DisplayName: &name, Phone: &phone, Locale: &locale, ProfileImage: image,
		})
	}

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
		Email:       "", // Can be added later.
		Role:        "user",
		DisplayName: name,
		Phone:       phone,
		Locale:      locale,
		Status:      "active",
		Permissions: string(permissionsJSON),
	}

	if image != nil {
		newUser.ProfileImage = *image
	}
	if err := s.userRepo.Create(ctx, newUser); err != nil {
		return nil, err
	}

	return newUser, nil
}

// GenerateToken 生成JWT access token
func (s *AuthService) GenerateToken(userID, tenantID uint) (string, error) {
	cv, err := s.currentCredentialVersion(userID)
	if err != nil {
		return "", err
	}
	return s.signToken(userID, tenantID, cv, s.accessTokenExpiry)
}

// GenerateTokenWithExpiry 生成JWT token并返回过期时间
func (s *AuthService) GenerateTokenWithExpiry(userID, tenantID uint) (string, int64, error) {
	cv, err := s.currentCredentialVersion(userID)
	if err != nil {
		return "", 0, err
	}
	return s.signAccessToken(userID, tenantID, cv)
}

// GenerateRefreshToken 生成JWT refresh token
func (s *AuthService) GenerateRefreshToken(userID, tenantID uint) (string, error) {
	cv, err := s.currentCredentialVersion(userID)
	if err != nil {
		return "", err
	}
	return s.signToken(userID, tenantID, cv, s.refreshTokenExpiry)
}

// currentCredentialVersion reads the user's credential version for callers that did not
// authenticate a user snapshot themselves. A lookup failure is an error, never version 0.
func (s *AuthService) currentCredentialVersion(userID uint) (uint, error) {
	if s.userRepo == nil || userID == 0 {
		return 0, nil
	}
	user, err := s.userRepo.FindByID(context.Background(), userID)
	if err != nil {
		return 0, err
	}
	if user == nil {
		return 0, ErrInvalidToken
	}
	return user.CredentialVersion, nil
}

// signAccessToken signs an access token for the credential version the caller authenticated.
func (s *AuthService) signAccessToken(userID, tenantID, credentialVersion uint) (string, int64, error) {
	expirationTime := time.Now().Add(s.accessTokenExpiry)
	token, err := s.signToken(userID, tenantID, credentialVersion, s.accessTokenExpiry)
	if err != nil {
		return "", 0, err
	}
	return token, expirationTime.Unix(), nil
}

// signToken signs a JWT with the given lifetime. credentialVersion must come from the same user
// snapshot whose credential was checked, so a concurrent reset or claim cannot be carried over.
func (s *AuthService) signToken(userID, tenantID, credentialVersion uint, expiry time.Duration) (string, error) {
	expirationTime := time.Now().Add(expiry)

	claims := &JWTClaims{
		UserID:            userID,
		TenantID:          tenantID,
		CredentialVersion: credentialVersion,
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

// activeTenant reads a workspace that can be used. A missing or inactive workspace answers
// ErrTenantInactive. A failed read says nothing about the workspace and returns its own error.
func (s *AuthService) activeTenant(ctx context.Context, id uint) (*models.Tenant, error) {
	tenant, err := s.tenantRepo.FindByID(ctx, id)
	if err != nil && !errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, err
	}
	if err != nil || tenant == nil || !tenant.IsActive {
		return nil, ErrTenantInactive
	}
	return tenant, nil
}

// RefreshToken generates a new token if the current one should be refreshed
func (s *AuthService) RefreshToken(tokenString string) (string, int64, bool, error) {
	claims, err := s.ValidateToken(tokenString)
	if err != nil {
		return "", 0, false, ErrInvalidToken
	}

	ctx := context.Background()
	user, err := s.userRepo.FindByID(ctx, claims.UserID)
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return "", 0, false, ErrInvalidToken
	}
	if err != nil {
		return "", 0, false, err
	}
	if user.Status != "" && !strings.EqualFold(user.Status, "active") {
		return "", 0, false, ErrInvalidToken
	}
	if claims.TenantID != user.TenantID {
		return "", 0, false, ErrInvalidToken
	}
	if tokenPredatesCredentialChange(claims, user) {
		return "", 0, false, ErrInvalidToken
	}
	if user.TenantID != 0 {
		_, err := s.activeTenant(ctx, user.TenantID)
		if errors.Is(err, ErrTenantInactive) {
			return "", 0, false, ErrInvalidToken
		}
		if err != nil {
			return "", 0, false, err
		}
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

	// Generate new token with expiry, keeping the credential version the old token proved.
	newToken, expiresAt, err := s.signAccessToken(claims.UserID, claims.TenantID, claims.CredentialVersion)
	if err != nil {
		return "", 0, false, err
	}

	return newToken, expiresAt, true, nil
}

// tokenPredatesCredentialChange reports whether a token was issued for an earlier credential
// version (before a password reset or account claim).
func tokenPredatesCredentialChange(claims *JWTClaims, user *models.User) bool {
	return claims.CredentialVersion != user.CredentialVersion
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

	if user.Status != "" && !strings.EqualFold(user.Status, "active") {
		return nil, nil, ErrInvalidToken
	}

	// Always enforce token/DB tenant consistency before allowing tenant_id == 0 unbound users
	if claims.TenantID != user.TenantID {
		return nil, nil, ErrInvalidToken
	}
	if tokenPredatesCredentialChange(claims, user) {
		return nil, nil, ErrInvalidToken
	}

	// 如果 tenantID 为 0，直接返回 nil tenant，不进行租户查找
	if claims.TenantID == 0 {
		return user, nil, nil
	}

	tenant, err := s.tenantRepo.FindByID(ctx, claims.TenantID)
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, nil, ErrInvalidToken
		}
		return nil, nil, err
	}
	if !tenant.IsActive {
		return nil, nil, ErrInvalidToken
	}

	return user, tenant, nil
}

// IdentifyUser creates or updates only the unbound legacy profile.
func (s *AuthService) IdentifyUser(ctx context.Context, req IdentifyUserRequest) (*IdentifyUserResult, error) {
	const defaultTenantID uint = 0
	user, err := s.findOrCreateUser(ctx, defaultTenantID, req.ExternalID, req.Phone, req.DisplayName, req.Locale, &req.ProfileImage)
	if err != nil {
		return nil, err
	}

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
		Tenant:       nil,
		Token:        token,
		RefreshToken: refreshToken,
		ExpiresAt:    expiresAt,
	}, nil
}

// PermissionsForUser returns role grants limited by the current workspace plan.
func (s *AuthService) PermissionsForUser(ctx context.Context, userID uint) (*ExtensionPermissionSet, error) {
	user, err := s.userRepo.FindByID(ctx, userID)
	if err != nil {
		return nil, err
	}
	permissions, _ := s.permissionsAndSubscription(ctx, user)
	return permissions, nil
}

func (s *AuthService) rolePermissions(ctx context.Context, user *models.User) *ExtensionPermissionSet {
	if user.WhatsAppRoleID != nil && *user.WhatsAppRoleID > 0 {
		if s.roleRepo == nil {
			return unavailableRolePermissions()
		}
		rolePermission, err := s.roleRepo.GetRolePermission(ctx, *user.WhatsAppRoleID)
		if err == nil {
			return decodeRolePermissionSet(rolePermission)
		}
		if !errors.Is(err, gorm.ErrRecordNotFound) {
			return unavailableRolePermissions()
		}
	}

	// Without a WhatsApp role, legacy users.permissions does not restrict extension pages.
	return &ExtensionPermissionSet{
		Pages:      defaultExtensionPages(),
		Operations: defaultExtensionOperations(),
	}
}

// Use the same read for the permissions and subscription in an auth response.
// When billing is unavailable, Free is still an upper bound on the role.
func (s *AuthService) permissionsAndSubscription(ctx context.Context, user *models.User) (*ExtensionPermissionSet, *SubscriptionSnapshot) {
	if user.TenantID == 0 {
		guest := FreeGuestPermissionSet()
		return &guest, nil
	}
	var snapshot *SubscriptionSnapshot
	if s.billingService != nil {
		current, err := s.billingService.GetUserSubscriptionSnapshot(ctx, user)
		if err == nil && current != nil && current.TenantID == user.TenantID &&
			current.Pages != nil && current.Operations != nil {
			snapshot = current
		}
	}
	role := s.rolePermissions(ctx, user)
	var plan ExtensionPermissionSet
	if snapshot == nil {
		plan = FreeGuestPermissionSet()
	} else {
		plan = ExtensionPermissionSet{Pages: snapshot.Pages, Operations: snapshot.Operations}
	}
	if role.RoleUnavailable {
		// Include plan-only keys and the full role catalog for older clients.
		for key := range plan.Pages {
			role.Pages[key] = false
		}
		for key := range plan.Operations {
			role.Operations[key] = false
		}
		return role, snapshot
	}
	filter := func(allowed, grants map[string]bool) map[string]bool {
		result := make(map[string]bool, len(allowed))
		for key, enabled := range allowed {
			granted, present := grants[key]
			result[key] = enabled && (!present || granted)
		}
		return result
	}
	return &ExtensionPermissionSet{
		Pages:      filter(plan.Pages, role.Pages),
		Operations: filter(plan.Operations, role.Operations),
	}, snapshot
}

// RegisterSelfServe creates a new workspace tenant, owner admin account, user account, and trial subscription.
func (s *AuthService) RegisterSelfServe(ctx context.Context, req SelfServeRegisterRequest) (*SelfServeAuthResult, error) {
	email := strings.ToLower(strings.TrimSpace(req.Email))
	if email == "" {
		return nil, errors.New("email is required")
	}
	if err := validateNewPassword(req.Password); err != nil {
		return nil, err
	}
	if err := validateEmailLength(email); err != nil {
		return nil, err
	}

	if utf8.RuneCountInString(strings.TrimSpace(req.DisplayName)) > maxNameLength || utf8.RuneCountInString(strings.TrimSpace(req.WorkspaceName)) > maxNameLength {
		return nil, ErrNameTooLong
	}

	if s.identityRepo != nil {
		// Same collision rule as send-code uses to decide whether to mail a register code.
		blocked, err := s.registrationBlocked(ctx, email)
		if err != nil {
			return nil, err
		}
		if blocked {
			return nil, ErrEmailExists
		}
	} else {
		if existing, err := s.userRepo.FindByEmail(ctx, email); err == nil && existing != nil {
			return nil, ErrEmailExists
		}
		if s.adminUserRepo != nil {
			if existingAdmin, err := s.adminUserRepo.FindByEmail(ctx, email); err == nil && existingAdmin != nil {
				return nil, ErrEmailExists
			}
			if existingAdminByUsername, err := s.adminUserRepo.FindByUsername(ctx, email); err == nil && existingAdminByUsername != nil {
				return nil, ErrEmailExists
			}
		}
	}

	// Check the code before the (expensive) password hash, and consume it only after every
	// input check, so a rejected request neither costs bcrypt time nor burns the mailbox proof.
	var proof *repositories.CodeRef
	if s.requireEmailCode {
		// The identity repository uses up the code together with the creation.
		if s.emailCodes == nil || s.identityRepo == nil {
			return nil, ErrEmailCodeUnavailable
		}
		ref, err := s.emailCodes.Check(ctx, email, models.EmailCodePurposeRegister, req.Code)
		if err != nil {
			return nil, err
		}
		proof = &ref
	}
	passwordHashBytes, err := bcrypt.GenerateFromPassword([]byte(req.Password), bcrypt.DefaultCost)
	if err != nil {
		return nil, err
	}
	return s.createWorkspaceOwner(ctx, newOwnerParams{
		Email:         email,
		PasswordHash:  string(passwordHashBytes),
		DisplayName:   req.DisplayName,
		WorkspaceName: req.WorkspaceName,
		Locale:        req.Locale,
		EmailVerified: s.requireEmailCode,
		Proof:         proof,
	})
}

type newOwnerParams struct {
	Email         string
	PasswordHash  string
	DisplayName   string
	WorkspaceName string
	Locale        string
	EmailVerified bool
	Proof         *repositories.CodeRef // used up together with the creation
	GoogleSub     *string
	ProfileImage  string
}

// workspaceNameFormats has the name of a new workspace in each language of the clients.
var workspaceNameFormats = map[string]string{
	"en": "%s's Workspace",
	"zh": "%s 的工作空间",
	"es": "Espacio de trabajo de %s",
	"pt": "Espaço de trabalho de %s",
}

// generatedWorkspaceName names a workspace after its owner in the language of the sign-up.
// Regional locales such as zh-CN use their language. Other languages use English.
func generatedWorkspaceName(owner, locale string) string {
	language, _, _ := strings.Cut(strings.ReplaceAll(strings.ToLower(locale), "_", "-"), "-")
	format, ok := workspaceNameFormats[language]
	if !ok {
		format = workspaceNameFormats["en"]
	}
	room := maxNameLength - utf8.RuneCountInString(fmt.Sprintf(format, ""))
	if name := []rune(owner); len(name) > room {
		owner = string(name[:room])
	}
	return fmt.Sprintf(format, owner)
}

// createWorkspaceOwner creates a tenant, its admin user (when admin repositories are wired),
// the owner user, and the trial subscription. With an identity repository they are stored together.
func (s *AuthService) createWorkspaceOwner(ctx context.Context, p newOwnerParams) (*SelfServeAuthResult, error) {
	email := p.Email
	passwordHash := p.PasswordHash
	locale := strings.TrimSpace(p.Locale)
	if locale == "" {
		locale = "en"
	}
	displayName := strings.TrimSpace(p.DisplayName)
	if displayName == "" {
		displayName = strings.Split(email, "@")[0]
	}
	workspaceName := strings.TrimSpace(p.WorkspaceName)
	if workspaceName == "" {
		workspaceName = generatedWorkspaceName(displayName, locale)
	}

	tenantCode, err := s.generateUniqueTenantCode(ctx)
	if err != nil {
		return nil, err
	}

	tenant := &models.Tenant{
		ExternalID:   "ws-" + tenantCode,
		Code:         tenantCode,
		Name:         workspaceName,
		Locale:       locale,
		IsActive:     true,
		BillingEmail: email,
	}

	var adminUser *models.AdminUser
	if s.adminUserRepo != nil {
		adminPasswordHash := passwordHash
		if adminPasswordHash == "" {
			// Google-only accounts get an unguessable admin password until they reset it.
			adminPasswordHash, err = randomPasswordHash()
			if err != nil {
				return nil, err
			}
		}
		adminUser = &models.AdminUser{
			Username:     email,
			Email:        email,
			PasswordHash: adminPasswordHash,
			DisplayName:  displayName,
			Role:         "admin",
			IsSuperAdmin: false,
			IsActive:     true,
		}
	}

	now := time.Now().UTC()
	user := &models.User{
		ExternalID:    "acct:" + uuid.NewString(),
		Email:         email,
		Password:      passwordHash,
		EmailVerified: p.EmailVerified,
		GoogleSub:     p.GoogleSub,
		Role:          "owner",
		DisplayName:   displayName,
		Locale:        locale,
		Status:        "active",
		LastLoginAt:   &now,
		ProfileImage:  p.ProfileImage,
	}
	if s.identityRepo != nil {
		// All rows appear together. A failure leaves nothing behind, and the code still works.
		workspace := repositories.NewWorkspace{Proof: p.Proof, Tenant: tenant, Owner: user, Admin: adminUser}
		if s.billingService != nil {
			workspace.Subscription = s.billingService.NewSubscription(ctx, true)
		}
		err := s.identityRepo.CreateWorkspace(ctx, workspace)
		switch {
		case errors.Is(err, repositories.ErrEmailInUse):
			return nil, ErrEmailExists
		case errors.Is(err, repositories.ErrCodeNotConsumable):
			return nil, ErrInvalidCode
		case err != nil:
			return nil, mailboxCodeError(err)
		}
	} else {
		if err := s.tenantRepo.Create(ctx, tenant); err != nil {
			return nil, err
		}
		user.TenantID = tenant.ID
		if adminUser != nil {
			adminUser.TenantID = &tenant.ID
			if err := s.adminUserRepo.Create(ctx, adminUser); err != nil {
				return nil, err
			}
		}
		if err := s.userRepo.Create(ctx, user); err != nil {
			return nil, err
		}
		if adminUser != nil {
			tenant.AdminUserID = &adminUser.ID
			_ = s.tenantRepo.Update(ctx, tenant)
		}
		if s.billingService != nil {
			if _, err := s.billingService.EnsureTenantSubscription(ctx, tenant.ID, true); err != nil {
				return nil, err
			}
		}
	}

	// The admin session is issued under the same locks a password reset takes, at the credential
	// version the owner was created with, so a reset that commits during signup prevents it.
	var adminToken string
	if adminUser != nil {
		if s.identityRepo != nil {
			grant := repositories.AdminSessionGrant{
				UserID:            user.ID,
				CredentialVersion: user.CredentialVersion,
				AdminUserID:       adminUser.ID,
				TenantID:          tenant.ID,
				Email:             email,
			}
			if user.GoogleSub != nil {
				grant.Subject = *user.GoogleSub
			}
			adminToken, err = s.guardedAdminSession(ctx, grant, AdminClient{})
		} else {
			adminToken, err = s.createAdminSession(ctx, adminUser.ID)
		}
		if err != nil {
			return nil, err
		}
	}

	res, err := s.buildSelfServeAuthResult(ctx, user, tenant)
	if err != nil {
		return nil, err
	}
	res.AdminToken = adminToken
	return res, nil
}

// createAdminSession issues an Admin Portal session; an empty token with a nil error means no
// session repository is wired.
func (s *AuthService) createAdminSession(ctx context.Context, adminUserID uint) (string, error) {
	if s.adminSessionRepo == nil {
		return "", nil
	}
	tok, err := s.GenerateRandomToken()
	if err != nil {
		return "", err
	}
	session := &models.AdminSession{
		AdminUserID: adminUserID,
		Token:       tok,
		ExpiresAt:   time.Now().Add(24 * time.Hour),
		IsActive:    true,
	}
	if err := s.adminSessionRepo.Create(ctx, session); err != nil {
		return "", err
	}
	return tok, nil
}

func randomPasswordHash() (string, error) {
	buf := make([]byte, 32)
	if _, err := rand.Read(buf); err != nil {
		return "", err
	}
	hash, err := bcrypt.GenerateFromPassword([]byte(hex.EncodeToString(buf)[:64]), bcrypt.DefaultCost)
	if err != nil {
		return "", err
	}
	return string(hash), nil
}

// noPasswordHash is a hash that belongs to no account.
var noPasswordHash = sync.OnceValue(func() []byte {
	hash, err := bcrypt.GenerateFromPassword([]byte("no password"), bcrypt.DefaultCost)
	if err != nil {
		panic(err)
	}
	return hash
})

// compareNoPassword checks a password that no account has.
func compareNoPassword(password string) {
	_ = bcrypt.CompareHashAndPassword(noPasswordHash(), []byte(password))
}

// LoginWithEmail authenticates a workspace user via email & password.
func (s *AuthService) LoginWithEmail(ctx context.Context, email, password string) (*SelfServeAuthResult, error) {
	normalized := strings.ToLower(strings.TrimSpace(email))
	if normalized == "" || password == "" {
		return nil, ErrInvalidCredentials
	}
	user, err := s.userRepo.FindForLogin(ctx, normalized)
	if err != nil && !errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, err
	}
	if err != nil || user == nil || user.Password == "" {
		compareNoPassword(password)
		return nil, ErrInvalidCredentials
	}
	if bcrypt.CompareHashAndPassword([]byte(user.Password), []byte(password)) != nil {
		return nil, ErrInvalidCredentials
	}
	// An inactive seat has its own answer (contract §4.1 item 3).
	if strings.EqualFold(user.Status, "inactive") {
		return nil, ErrSeatDisabled
	}
	if user.Status != "" && !strings.EqualFold(user.Status, "active") {
		return nil, ErrInvalidCredentials
	}
	if user.TenantID == 0 {
		return nil, ErrInvalidCredentials
	}
	tenant, err := s.activeTenant(ctx, user.TenantID)
	if err != nil {
		return nil, err
	}

	now := time.Now().UTC()
	user.LastLoginAt = &now
	if s.identityRepo != nil {
		_ = s.identityRepo.TouchLastLogin(ctx, user.ID, now)
	} else {
		_ = s.userRepo.Update(ctx, user)
	}

	return s.buildSelfServeAuthResult(ctx, user, tenant)
}

// BindWhatsAppAccount resolves a user by ID for internal callers.
func (s *AuthService) BindWhatsAppAccount(ctx context.Context, userID uint, req BindWhatsAppRequest) (*SelfServeAuthResult, error) {
	user, err := s.userRepo.FindByID(ctx, userID)
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, ErrUserNotFound
	}
	if err != nil {
		return nil, err
	}
	return s.BindAuthenticatedWhatsAppAccount(ctx, user, req)
}

// BindAuthenticatedWhatsAppAccount uses the original principal throughout the write.
func (s *AuthService) BindAuthenticatedWhatsAppAccount(ctx context.Context, user *models.User, req BindWhatsAppRequest) (*SelfServeAuthResult, error) {
	extID := strings.TrimSpace(req.ExternalID)
	if extID == "" {
		return nil, ErrExternalIDRequired
	}
	if utf8.RuneCountInString(extID) > maxExternalIDLength {
		return nil, ErrExternalIDTooLong
	}
	if user == nil || user.ID == 0 || user.TenantID == 0 {
		return nil, ErrWorkspaceRequired
	}
	tenant, err := s.activeTenant(ctx, user.TenantID)
	if err != nil {
		return nil, err
	}
	patch := repositories.WhatsAppProfileUpdate{
		DisplayName: profileValue(req.DisplayName), Phone: profileValue(req.Phone),
		Locale: profileValue(req.Locale), ProfileImage: profileValue(req.ProfileImage),
	}
	// Billing and roles use a separate connection.
	policy := s.SeatPolicy(ctx, user.TenantID)
	roleID, err := s.defaultSeatRoleID(ctx, user.TenantID)
	if err != nil {
		return nil, err
	}
	var seat *models.User
	err = s.userRepo.WithWhatsAppSeatLock(ctx, user, func(repo repositories.UserRepository, current *models.User, verified bool) error {
		seat = nil
		existing, err := repo.FindByExternalIDAndTenant(ctx, extID, current.TenantID)
		if err != nil && !errors.Is(err, gorm.ErrRecordNotFound) {
			return err
		}
		member := isMember(current)
		if existing != nil {
			if existing.ID != current.ID && (member || existing.Email != "") {
				return ErrWhatsAppMismatch
			}
			seat, err = repo.UpdateWhatsAppProfile(ctx, existing, patch)
			return err
		}
		bound := repositories.HasWhatsAppNumber(current)
		if member && bound {
			return ErrWhatsAppMismatch
		}
		if _, err := repo.SeatHolderByExternalID(ctx, extID, current.TenantID); err == nil {
			return ErrSeatDisabled
		} else if !errors.Is(err, gorm.ErrRecordNotFound) {
			return err
		}

		// The first number of a member uses the seat that the member has already.
		limit, limited := policy.Limit(verified)
		ask := bound && !req.ConfirmNewSeat
		if ask || (limited && (bound || !repositories.TakesWhatsAppSeat(current))) {
			used, err := repo.CountBoundWhatsAppSeatsByTenant(ctx, current.TenantID)
			if err != nil {
				return err
			}
			if limited && used >= int64(limit) {
				return ErrSeatLimitReached
			}
			if ask {
				question := &SeatConfirmationError{SeatsUsed: used}
				if limited {
					question.SeatLimit = &limit
				}
				return question
			}
		}

		if !bound {
			first := patch
			first.ClaimExternalID = extID
			seat, err = repo.UpdateWhatsAppProfile(ctx, current, first)
			return err
		}
		seat = &models.User{TenantID: current.TenantID, ExternalID: extID, Role: "user", WhatsAppRoleID: roleID, Status: "active"}
		patch.ApplyTo(seat)
		return repo.Create(ctx, seat)
	})
	switch {
	case errors.Is(err, repositories.ErrSeatTenantInactive):
		return nil, ErrTenantInactive
	case errors.Is(err, repositories.ErrStaleUserCredential):
		return nil, ErrInvalidToken
	case err != nil:
		return nil, err
	}
	return s.buildSelfServeAuthResult(ctx, seat, tenant)
}

// isMember reports whether u is the account of a member of the workspace. Such an account has one
// number. A seat without an email belongs to the owner, who can add more numbers.
func isMember(u *models.User) bool {
	return u.Email != "" && !models.IsAccountOwner(u)
}

// UpdateOwnerProfile changes the names of the signed-in owner and of the workspace.
func (s *AuthService) UpdateOwnerProfile(ctx context.Context, user *models.User, req UpdateProfileRequest) (*models.User, *models.Tenant, error) {
	if !models.IsAccountOwner(user) {
		return nil, nil, ErrOwnerRequired
	}
	if s.identityRepo == nil {
		return nil, nil, errors.New("identity repository is not configured")
	}
	if req.DisplayName == nil && req.WorkspaceName == nil {
		return nil, nil, ErrNameRequired
	}
	for _, name := range []*string{req.DisplayName, req.WorkspaceName} {
		if name == nil {
			continue
		}
		*name = strings.TrimSpace(*name)
		if *name == "" {
			return nil, nil, ErrNameRequired
		}
		if utf8.RuneCountInString(*name) > maxNameLength {
			return nil, nil, ErrNameTooLong
		}
	}
	owner, tenant, err := s.identityRepo.UpdateOwnerNames(ctx, user, req.DisplayName, req.WorkspaceName)
	if errors.Is(err, repositories.ErrLinkIdentityChanged) {
		return nil, nil, ErrOwnerRequired
	}
	return owner, tenant, err
}

// Binding leaves unspecified or blank profile values intact.
func profileValue(value string) *string {
	value = strings.TrimSpace(value)
	if value == "" {
		return nil
	}
	return &value
}

// buildSelfServeAuthResult signs tokens for the credential version of the user snapshot the caller
// authenticated (password checked, Google subject matched, or account just created).
func (s *AuthService) buildSelfServeAuthResult(ctx context.Context, user *models.User, tenant *models.Tenant) (*SelfServeAuthResult, error) {
	token, expiresAt, err := s.signAccessToken(user.ID, tenant.ID, user.CredentialVersion)
	if err != nil {
		return nil, err
	}
	refreshToken, err := s.signToken(user.ID, tenant.ID, user.CredentialVersion, s.refreshTokenExpiry)
	if err != nil {
		return nil, err
	}
	// Recheck membership before applying the workspace's grants.
	current, err := s.userRepo.FindByID(ctx, user.ID)
	if err != nil && !errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, err
	}
	if err != nil || current == nil || current.TenantID != tenant.ID {
		return nil, ErrUserNotFound
	}
	perms, snapshot := s.permissionsAndSubscription(ctx, current)
	return &SelfServeAuthResult{
		User:         user,
		Tenant:       tenant,
		Token:        token,
		RefreshToken: refreshToken,
		ExpiresAt:    expiresAt,
		Permissions:  perms,
		Subscription: snapshot,
	}, nil
}

func (s *AuthService) generateUniqueTenantCode(ctx context.Context) (string, error) {
	const maxAttempts = 5
	for i := 0; i < maxAttempts; i++ {
		buf := make([]byte, 4)
		if _, err := rand.Read(buf); err != nil {
			return "", err
		}
		code := hex.EncodeToString(buf)
		_, err := s.tenantRepo.FindByCode(ctx, code)
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return code, nil
		}
		if err != nil {
			return "", err
		}
	}
	return "", fmt.Errorf("failed to generate unique tenant code after %d attempts", maxAttempts)
}

// GetUserByID 根据ID获取用户
func (s *AuthService) GetUserByID(userID uint) (*models.User, error) {
	return s.userRepo.FindByID(context.Background(), userID)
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

// verifiedSeatLimit returns the usable plan allowance for a verified
// workspace. Missing billing data retains only the Free first seat.
func verifiedSeatLimit(snapshot *SubscriptionSnapshot) int {
	if snapshot != nil && !snapshot.EmailVerificationRequired && snapshot.SeatLimit > 0 {
		return snapshot.SeatLimit
	}
	return 1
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

// IssueWhatsAppLoginToken signs the version that the WhatsApp proof verified.
// A credential change between this check and signing also invalidates the token.
func (s *AuthService) IssueWhatsAppLoginToken(ctx context.Context, proved *models.User) (string, int64, error) {
	current, err := s.userRepo.FindByID(ctx, proved.ID)
	if err != nil && !errors.Is(err, gorm.ErrRecordNotFound) {
		return "", 0, err
	}
	if err != nil || current == nil || current.TenantID != proved.TenantID ||
		current.CredentialVersion != proved.CredentialVersion || current.ExternalID != proved.ExternalID ||
		current.Phone != proved.Phone {
		return "", 0, ErrInvalidToken
	}
	if proved.TenantID != 0 {
		_, err := s.activeTenant(ctx, proved.TenantID)
		if errors.Is(err, ErrTenantInactive) {
			return "", 0, ErrInvalidToken
		}
		if err != nil {
			return "", 0, err
		}
	}
	return s.signAccessToken(proved.ID, proved.TenantID, proved.CredentialVersion)
}
