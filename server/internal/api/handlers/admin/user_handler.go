package admin

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"reflect"
	"strconv"
	"strings"
	"time"
	"unicode"

	"github.com/gin-gonic/gin"
	"golang.org/x/crypto/bcrypt"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
	gormlogger "gorm.io/gorm/logger"

	"github.com/wa-plus/wa-plus-extension/server/internal/api/response"
	"github.com/wa-plus/wa-plus-extension/server/internal/i18n"
	"github.com/wa-plus/wa-plus-extension/server/internal/middleware"
	"github.com/wa-plus/wa-plus-extension/server/internal/models"
	"github.com/wa-plus/wa-plus-extension/server/internal/repositories"
	"github.com/wa-plus/wa-plus-extension/server/internal/services"
	"github.com/wa-plus/wa-plus-extension/server/internal/websocket"
)

// UserResponse represents the user data structure expected by the admin portal
type UserResponse struct {
	ID                           uint       `json:"id"`
	TenantID                     uint       `json:"tenantId"`
	ExternalID                   string     `json:"externalId"`
	Email                        string     `json:"email"`
	DisplayName                  string     `json:"displayName"`
	Phone                        string     `json:"phone"`
	Role                         string     `json:"role"`
	WhatsAppRoleID               *uint      `json:"whatsappRoleId"`
	Status                       string     `json:"status"`
	Locale                       string     `json:"locale"`
	Permissions                  string     `json:"permissions"`
	LastLoginAt                  *time.Time `json:"lastLoginAt"`
	ProfileImage                 string     `json:"profileImage"`
	WhatsAppExtensionOnline      bool       `json:"whatsappExtensionOnline"`
	WhatsAppExtensionConnections int        `json:"whatsappExtensionConnections"`
	CreatedAt                    time.Time  `json:"createdAt"`
	UpdatedAt                    time.Time  `json:"updatedAt"`
}

type AdminUsersHandler struct {
	db             *gorm.DB
	translator     *i18n.Manager
	wsHandler      *websocket.Handler
	authorizeWrite func(*gorm.DB, repositories.AdminWriteCredential) error
	seatPolicy     func(context.Context, uint) services.SeatPolicy
	invitations    SeatInvitations
}

func NewAdminUsersHandler(db *gorm.DB, translator *i18n.Manager, wsHandlers ...*websocket.Handler) *AdminUsersHandler {
	var wsHandler *websocket.Handler
	if len(wsHandlers) > 0 {
		wsHandler = wsHandlers[0]
	}
	return &AdminUsersHandler{
		db:             db,
		translator:     translator,
		wsHandler:      wsHandler,
		authorizeWrite: repositories.LockAdminWriteActor,
		seatPolicy:     func(context.Context, uint) services.SeatPolicy { return services.SeatPolicy{} },
	}
}

// SetSeatInvitations connects the service that sends invitations.
func (h *AdminUsersHandler) SetSeatInvitations(invitations SeatInvitations) {
	h.invitations = invitations
}

// SetSeatPolicy applies the seat limit that binding a WhatsApp account uses.
func (h *AdminUsersHandler) SetSeatPolicy(policy func(context.Context, uint) services.SeatPolicy) {
	h.seatPolicy = policy
}

// optionalRoleID tells a missing role (no change, or the default for a new user) from null or 0
// (no role).
type optionalRoleID struct {
	Set   bool
	Value *uint
}

func (o *optionalRoleID) UnmarshalJSON(raw []byte) error {
	o.Set, o.Value = true, nil
	if err := json.Unmarshal(raw, &o.Value); err != nil {
		return err
	}
	if o.Value != nil && *o.Value == 0 {
		o.Value = nil
	}
	return nil
}

type CreateUserRequest struct {
	TenantID    uint   `json:"tenantId" binding:"required"`
	ExternalID  string `json:"externalId" binding:"required"`
	Email       string `json:"email" binding:"required,email"`
	Password    string `json:"password" binding:"required,min=6"`
	DisplayName string `json:"displayName"`
	Phone       string `json:"phone"`
	Role        string `json:"role"`
	// The default role of the workspace when it is missing.
	WhatsAppRoleID optionalRoleID `json:"whatsappRoleId"`
	Status         string         `json:"status" binding:"omitempty,oneof=active inactive pending"`
	Locale         string         `json:"locale"`
	Permissions    string         `json:"permissions"`
	ProfileImage   string         `json:"profileImage"`
}

type UpdateUserRequest struct {
	TenantID       *uint          `json:"tenantId"`
	ExternalID     *string        `json:"externalId"`
	Email          *string        `json:"email" binding:"omitempty,email"`
	Password       *string        `json:"password" binding:"omitempty,min=6"`
	DisplayName    *string        `json:"displayName"`
	Phone          *string        `json:"phone"`
	Role           *string        `json:"role"`
	WhatsAppRoleID optionalRoleID `json:"whatsappRoleId"`
	Status         *string        `json:"status" binding:"omitempty,oneof=active inactive pending"`
	Locale         *string        `json:"locale"`
	Permissions    *string        `json:"permissions"`
	ProfileImage   *string        `json:"profileImage"`
}

// transformUserResponse converts User model to UserResponse
func (h *AdminUsersHandler) transformUserResponse(user *models.User) UserResponse {
	connectionCount := 0
	if h.wsHandler != nil {
		connectionCount = h.wsHandler.GetUserConnectionCount(strconv.FormatUint(uint64(user.ID), 10))
	}
	return UserResponse{
		ID:                           user.ID,
		TenantID:                     user.TenantID,
		ExternalID:                   user.ExternalID,
		Email:                        user.Email,
		DisplayName:                  user.DisplayName,
		Phone:                        user.Phone,
		Role:                         user.Role,
		WhatsAppRoleID:               user.WhatsAppRoleID,
		Status:                       user.Status,
		Locale:                       user.Locale,
		Permissions:                  user.Permissions,
		LastLoginAt:                  user.LastLoginAt,
		ProfileImage:                 user.ProfileImage,
		WhatsAppExtensionOnline:      connectionCount > 0,
		WhatsAppExtensionConnections: connectionCount,
		CreatedAt:                    user.CreatedAt,
		UpdatedAt:                    user.UpdatedAt,
	}
}

// List retrieves all users with pagination
func (h *AdminUsersHandler) List(c *gin.Context) {
	page, _ := strconv.Atoi(c.DefaultQuery("page", "1"))
	pageSize, _ := strconv.Atoi(c.DefaultQuery("pageSize", "20"))
	tenantID, ok := resolveScopedTenantID(c, c.Query("tenantId"))
	if !ok {
		return
	}
	phoneFilter := strings.TrimSpace(c.Query("phone"))

	if page < 1 {
		page = 1
	}
	if pageSize < 1 || pageSize > 100 {
		pageSize = 20
	}

	offset := (page - 1) * pageSize

	var users []models.User
	var total int64

	// Build query
	query := h.db.Model(&models.User{})
	if tenantID != nil {
		query = query.Where("tenant_id = ?", *tenantID)
	}
	query = applyUserPhoneFilter(query, phoneFilter)

	// Count total
	if err := query.Count(&total).Error; err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	// Get users with pagination
	query = h.db.Offset(offset).Limit(pageSize).Order("created_at DESC")
	if tenantID != nil {
		query = query.Where("tenant_id = ?", *tenantID)
	}
	query = applyUserPhoneFilter(query, phoneFilter)

	if err := query.Find(&users).Error; err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	var userResponses []UserResponse
	for _, user := range users {
		userResponses = append(userResponses, h.transformUserResponse(&user))
	}

	response.SuccessWithPagination(c, userResponses, page, pageSize, total)
}

func applyUserPhoneFilter(query *gorm.DB, phone string) *gorm.DB {
	terms := buildUserPhoneFilterTerms(phone)
	if len(terms) == 0 {
		return query
	}
	if len(terms) == 1 {
		return query.Where("(phone LIKE ? OR external_id LIKE ?)", terms[0], terms[0])
	}
	return query.Where(
		"(phone LIKE ? OR external_id LIKE ? OR phone LIKE ? OR external_id LIKE ?)",
		terms[0], terms[0], terms[1], terms[1],
	)
}

func buildUserPhoneFilterTerms(phone string) []string {
	raw := strings.TrimSpace(phone)
	if raw == "" {
		return nil
	}

	terms := []string{"%" + raw + "%"}
	var digits strings.Builder
	for _, r := range raw {
		if unicode.IsDigit(r) {
			digits.WriteRune(r)
		}
	}

	digitTerm := digits.String()
	if digitTerm != "" && digitTerm != raw {
		terms = append(terms, "%"+digitTerm+"%")
	}
	return terms
}

// Get retrieves a specific user
func (h *AdminUsersHandler) Get(c *gin.Context) {
	idStr := c.Param("id")
	id, err := strconv.ParseUint(idStr, 10, 32)
	if err != nil {
		response.BadRequestError(c, h.t(c, "error.invalid.id"))
		return
	}

	var user models.User
	if err := h.db.Where("id = ?", uint(id)).First(&user).Error; err != nil {
		if err == gorm.ErrRecordNotFound {
			response.NotFoundError(c, h.t(c, "error.user.notFound"))
		} else {
			response.InternalServerError(c, h.t(c, "error.internal"), err)
		}
		return
	}

	if !ensureTenantAccess(c, user.TenantID) {
		return
	}

	response.Success(c, h.transformUserResponse(&user))
}

// Create creates a new user
func (h *AdminUsersHandler) Create(c *gin.Context) {
	var req CreateUserRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequestError(c, err.Error())
		return
	}

	scopedTenantID, ok := requireScopedTenantID(c, fmt.Sprintf("%d", req.TenantID))
	if !ok {
		return
	}
	req.TenantID = scopedTenantID
	if req.Role == "owner" {
		response.Error(c, http.StatusConflict, http.StatusConflict, errUseAccountTransfer.Error())
		return
	}

	// Check if tenant exists
	var tenant models.Tenant
	if err := h.db.Where("id = ?", req.TenantID).First(&tenant).Error; err != nil {
		response.BadRequestError(c, h.t(c, "error.tenant.notFound"))
		return
	}

	externalID, err := services.NormalizeWhatsAppID(req.ExternalID)
	if err != nil {
		response.BadRequestError(c, err.Error())
		return
	}

	hash, err := bcrypt.GenerateFromPassword([]byte(req.Password), bcrypt.DefaultCost)
	if err != nil {
		response.BadRequestError(c, "Invalid password")
		return
	}
	user := &models.User{
		TenantID:     req.TenantID,
		ExternalID:   externalID,
		Email:        req.Email,
		Password:     string(hash),
		DisplayName:  req.DisplayName,
		Phone:        req.Phone,
		Role:         req.Role,
		Status:       req.Status,
		Locale:       req.Locale,
		Permissions:  req.Permissions,
		ProfileImage: req.ProfileImage,
	}

	if user.Role == "" {
		user.Role = "user"
	}
	if user.Status == "" {
		user.Status = "active"
	}
	if user.Locale == "" {
		user.Locale = "en"
	}

	takesSeat := repositories.TakesWhatsAppSeat(user)
	var policy services.SeatPolicy
	if takesSeat {
		policy = h.seatPolicy(c.Request.Context(), user.TenantID)
	}
	db := h.db.WithContext(c.Request.Context()).Session(&gorm.Session{Logger: gormlogger.Discard})
	err = repositories.RetryCredentialWrite(func() error {
		return db.Transaction(func(tx *gorm.DB) error {
			if err := repositories.LockCredentialMailboxes(tx, user.Email); err != nil {
				return err
			}
			if takesSeat {
				if err := repositories.LockSeatWorkspaces(tx, &models.User{}, user.TenantID); err != nil {
					return err
				}
			}
			// Check the address after acquiring the mailbox lock. The tenant-scoped
			// unique index also arbitrates concurrent external ID inserts.
			var matches int64
			if err := tx.Model(&models.User{}).Where("email = ? AND tenant_id = ?", user.Email, user.TenantID).Count(&matches).Error; err != nil {
				return err
			}
			if matches > 0 {
				return errEditEmailExists
			}
			if takesSeat {
				if err := repositories.CheckSeatAvailable(tx, user.TenantID, policy.Limit); err != nil {
					return err
				}
			}
			roleID, err := userRole(tx, user.TenantID, req.WhatsAppRoleID)
			if err != nil {
				return err
			}
			user.WhatsAppRoleID = roleID
			user.ID = 0
			if err := tx.Create(user).Error; err != nil {
				if repositories.IsDuplicateKey(err) {
					return errEditExternalIDExists
				}
				return err
			}
			return h.authorizeWrite(tx, adminWriteCredential(c, "users:create"))
		})
	})
	if !h.userWriteSucceeded(c, err) {
		return
	}

	response.Success(c, h.transformUserResponse(user))
}

// Update updates an existing user
func (h *AdminUsersHandler) Update(c *gin.Context) {
	idStr := c.Param("id")
	id, err := strconv.ParseUint(idStr, 10, 32)
	if err != nil {
		response.BadRequestError(c, h.t(c, "error.invalid.id"))
		return
	}

	var req UpdateUserRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequestError(c, err.Error())
		return
	}
	if user, saved := h.update(c, uint(id), req, "users:update"); saved {
		response.Success(c, h.transformUserResponse(user))
	}
}

// update saves an edit and answers the request itself when that fails.
func (h *AdminUsersHandler) update(c *gin.Context, id uint, req UpdateUserRequest, permission string) (*models.User, bool) {
	original, ok := h.userForEdit(c, id)
	if !ok {
		return nil, false
	}
	user := original
	changed := map[string]interface{}{}
	emailAddressChanged := false

	if req.TenantID != nil && *req.TenantID != user.TenantID {
		joined := time.Now().Truncate(time.Millisecond)
		user.TenantID, user.JoinedAt = *req.TenantID, &joined
		changed["tenant_id"], changed["joined_at"] = user.TenantID, joined
	}

	if req.ExternalID != nil && *req.ExternalID != user.ExternalID {
		externalID, err := services.NormalizeWhatsAppID(*req.ExternalID)
		if err != nil {
			response.BadRequestError(c, err.Error())
			return nil, false
		}
		if externalID != user.ExternalID {
			user.ExternalID = externalID
			changed["external_id"] = user.ExternalID
		}
	}

	if req.Email != nil && *req.Email != user.Email {
		if services.NormalizeEmail(*req.Email) != services.NormalizeEmail(user.Email) {
			// A new address has not been proven (issue #64).
			user.EmailVerified = false
			changed["email_verified"] = false
			emailAddressChanged = true
		}
		user.Email = *req.Email
		changed["email"] = user.Email
	}

	if req.DisplayName != nil {
		user.DisplayName = *req.DisplayName
		changed["display_name"] = user.DisplayName
	}

	if req.Phone != nil {
		user.Phone = *req.Phone
		changed["phone"] = user.Phone
	}

	if req.Role != nil {
		user.Role = *req.Role
		changed["role"] = user.Role
	}

	if req.Status != nil {
		user.Status = *req.Status
		changed["status"] = user.Status
	}

	if req.Locale != nil {
		user.Locale = *req.Locale
		changed["locale"] = user.Locale
	}

	if req.Permissions != nil {
		user.Permissions = *req.Permissions
		changed["permissions"] = user.Permissions
	}

	if req.ProfileImage != nil {
		user.ProfileImage = *req.ProfileImage
		changed["profile_image"] = user.ProfileImage
	}

	if req.Password != nil {
		hash, err := bcrypt.GenerateFromPassword([]byte(*req.Password), bcrypt.DefaultCost)
		if err != nil {
			response.BadRequestError(c, "Invalid password")
			return nil, false
		}
		user.Password = string(hash)
		changed["password"] = user.Password
	}

	// Another workspace has its own roles, so a move needs one of them or its default.
	setRole := req.WhatsAppRoleID.Set || user.TenantID != original.TenantID
	if req.WhatsAppRoleID.Set {
		user.WhatsAppRoleID = req.WhatsAppRoleID.Value
	}

	var policy services.SeatPolicy
	seatWorkspaceInactive := false
	lockSeats := func(*gorm.DB) error { return nil }
	takesSeat := repositories.TakesWhatsAppSeat(&user) &&
		(!repositories.TakesWhatsAppSeat(&original) || user.TenantID != original.TenantID) &&
		user.TenantID != 0 && middleware.CanAdminAccessTenant(c, user.TenantID)
	if takesSeat {
		policy = h.seatPolicy(c.Request.Context(), user.TenantID)
		lockSeats = func(tx *gorm.DB) error {
			err := repositories.LockSeatWorkspaces(tx, &original, user.TenantID)
			// Report it after the checks of the user and the destination.
			seatWorkspaceInactive = errors.Is(err, repositories.ErrSeatTenantInactive)
			if seatWorkspaceInactive {
				return nil
			}
			return err
		}
	}

	saved := h.withLockedUser(c, &original, user.Email, lockSeats, func(tx *gorm.DB, current *models.User) error {
		if !setRole && reflect.DeepEqual(current, &user) {
			return nil
		}
		if err := validateUserUpdate(c, tx, current, &user); err != nil {
			return err
		}
		if setRole {
			roleID, err := userRole(tx, user.TenantID, req.WhatsAppRoleID)
			if err != nil {
				return err
			}
			user.WhatsAppRoleID = roleID
			if reflect.DeepEqual(current, &user) {
				return nil
			}
			changed["whats_app_role_id"] = roleID
		}
		if seatWorkspaceInactive {
			return repositories.ErrSeatTenantInactive
		}
		if user.TenantID != current.TenantID {
			// An invitation to take over the seat belongs to the workspace that it leaves.
			if err := repositories.DeleteHandover(tx, current.ID); err != nil {
				return err
			}
		} else if user.Status != current.Status {
			if err := repositories.ReleaseHandover(tx, current.ID); err != nil {
				return err
			}
		}
		if takesSeat {
			if err := repositories.CheckSeatAvailable(tx, user.TenantID, policy.Limit); err != nil {
				return err
			}
		}
		if err := h.authorizeWrite(tx, adminWriteCredential(c, permission)); err != nil {
			return err
		}
		// Phone and external ID bind WhatsApp proofs. Permission changes must
		// also retire older grants. Display-only edits preserve the session.
		if emailAddressChanged || current.TenantID != user.TenantID || current.ExternalID != user.ExternalID ||
			current.Phone != user.Phone || current.Password != user.Password || current.Role != user.Role ||
			current.Status != user.Status || current.Permissions != user.Permissions ||
			!reflect.DeepEqual(current.WhatsAppRoleID, user.WhatsAppRoleID) {
			changed["credential_version"] = gorm.Expr("credential_version + 1")
		}
		result := tx.Model(&models.User{}).Where("id = ? AND tenant_id = ?", current.ID, current.TenantID).Updates(changed)
		if result.Error != nil {
			return result.Error
		}
		if result.RowsAffected == 0 {
			return errUserChangedConcurrently
		}
		if emailAddressChanged {
			// Revoke codes in the original workspace, even when moving a non-owner.
			return tx.Where("purpose = ? AND email LIKE ?", models.EmailCodePurposeVerifyEmail,
				services.AccountCodeKeyPrefix(current.TenantID, current.ID)+"%").
				Delete(&models.EmailVerificationCode{}).Error
		}
		return nil
	})
	return &user, saved
}

var (
	errUseAccountTransfer      = errors.New("Use the account email change or platform recovery flow")
	errEditRoleNotFound        = errors.New("The WhatsApp role does not belong to this workspace")
	errEditTenantNotFound      = errors.New("error.tenant.notFound")
	errEditExternalIDExists    = errors.New("error.user.externalIdExists")
	errEditEmailExists         = errors.New("error.user.emailExists")
	errUserChangedConcurrently = errors.New("The user changed while saving. Reload and try again")
	errAccountOwnerRole        = errors.New("The workspace owner cannot have a WhatsApp role")
	errAccountOwnerProtected   = errors.New("The workspace owner cannot be removed, disabled, moved or demoted here")
)

// validateUserUpdate runs after locking the source user. Check access before
// looking up a destination workspace or any of its users.
func validateUserUpdate(c *gin.Context, tx *gorm.DB, current, next *models.User) error {
	if next.TenantID != current.TenantID && next.TenantID == 0 {
		return middleware.ErrAdminTenantIDInvalid
	}
	// Proof of a different mailbox must go through the dedicated flow.
	// Also cover promotion and filling a legacy owner's blank address.
	if models.IsAccountOwner(next) && (!models.IsAccountOwner(current) ||
		services.NormalizeEmail(current.Email) != services.NormalizeEmail(next.Email)) {
		return errUseAccountTransfer
	}
	if models.IsAccountOwner(current) && current.Password != next.Password {
		return errUseAccountTransfer
	}
	if models.IsAccountOwner(current) && (!models.IsAccountOwner(next) || current.TenantID != next.TenantID || current.Status != next.Status) {
		return errAccountOwnerProtected
	}
	if models.IsAccountOwner(current) && next.WhatsAppRoleID != nil && !reflect.DeepEqual(current.WhatsAppRoleID, next.WhatsAppRoleID) {
		return errAccountOwnerRole
	}
	if next.TenantID != current.TenantID {
		if !middleware.CanAdminAccessTenant(c, next.TenantID) {
			return middleware.ErrAdminTenantForbidden
		}
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).Where("id = ?", next.TenantID).First(&models.Tenant{}).Error; err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return errEditTenantNotFound
			}
			return err
		}
	}
	if next.ExternalID != current.ExternalID {
		err := tx.Where("external_id = ? AND tenant_id = ? AND id != ?", next.ExternalID, next.TenantID, current.ID).First(&models.User{}).Error
		if err == nil {
			return errEditExternalIDExists
		}
		if !errors.Is(err, gorm.ErrRecordNotFound) {
			return err
		}
	}
	if next.Email != current.Email {
		err := tx.Where("email = ? AND tenant_id = ? AND id != ?", next.Email, next.TenantID, current.ID).First(&models.User{}).Error
		if err == nil {
			return errEditEmailExists
		}
		if !errors.Is(err, gorm.ErrRecordNotFound) {
			return err
		}
	}
	return nil
}

// userRole returns the requested role if it belongs to the workspace, or the default role.
func userRole(tx *gorm.DB, tenantID uint, requested optionalRoleID) (*uint, error) {
	if !requested.Set {
		return repositories.DefaultWhatsAppRoleID(tx, tenantID)
	}
	if requested.Value == nil {
		return nil, nil
	}
	var count int64
	if err := tx.Model(&models.WhatsAppRole{}).Where("id = ? AND tenant_id = ?", *requested.Value, tenantID).
		Count(&count).Error; err != nil {
		return nil, err
	}
	if count == 0 {
		return nil, errEditRoleNotFound
	}
	return requested.Value, nil
}

func (h *AdminUsersHandler) userForEdit(c *gin.Context, id uint) (models.User, bool) {
	var user models.User
	query := middleware.ApplyAdminTenantScope(c, h.db.Where("id = ?", id), "tenant_id")
	if err := query.First(&user).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			response.NotFoundError(c, h.t(c, "error.user.notFound"))
		} else {
			response.InternalServerError(c, h.t(c, "error.internal"), err)
		}
		return user, false
	}
	return user, ensureTenantAccess(c, user.TenantID)
}

// withLockedUser checks the snapshot used to prepare the edit before any write. A move
// out of scope and a deletion must be indistinguishable to the original workspace.
func (h *AdminUsersHandler) withLockedUser(c *gin.Context, original *models.User, nextEmail string, prepare func(*gorm.DB) error, edit func(*gorm.DB, *models.User) error) bool {
	err := repositories.RetryCredentialWrite(func() error {
		return h.db.WithContext(c.Request.Context()).Session(&gorm.Session{Logger: gormlogger.Discard}).Transaction(func(tx *gorm.DB) error {
			if original.Email != nextEmail {
				if err := repositories.LockCredentialMailboxes(tx, original.Email, nextEmail); err != nil {
					return err
				}
			}
			if err := prepare(tx); err != nil {
				return err
			}
			var current models.User
			err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).
				Where("id = ? AND tenant_id = ?", original.ID, original.TenantID).Take(&current).Error
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return errUserChangedConcurrently
			}
			if err != nil {
				return err
			}
			// Compare values (including nullable fields) exactly in Go. MySQL collation
			// can equate distinct addresses and timestamps can miss concurrent edits.
			if !middleware.CanAdminAccessTenant(c, current.TenantID) || !reflect.DeepEqual(original, &current) {
				return errUserChangedConcurrently
			}
			return edit(tx, &current)
		})
	})
	return h.userWriteSucceeded(c, err)
}

func (h *AdminUsersHandler) userWriteSucceeded(c *gin.Context, err error) bool {
	switch {
	case err == nil:
		return true
	case errors.Is(err, middleware.ErrAdminTenantForbidden), errors.Is(err, middleware.ErrAdminTenantIDInvalid):
		handleScopeError(c, err)
	case errors.Is(err, repositories.ErrDestinationFull):
		c.JSON(http.StatusPaymentRequired, gin.H{
			"code":    "SEAT_LIMIT_REACHED",
			"message": "All WhatsApp seats of this workspace are in use. Deactivate a WhatsApp user or add seats in Billing.",
		})
	case errors.Is(err, repositories.ErrSeatTenantInactive):
		response.Error(c, http.StatusConflict, http.StatusConflict, "The workspace is disabled")
	case errors.Is(err, errEditRoleNotFound), repositories.IsMissingReference(err, "whats_app_role_id"):
		// The key refuses a role that was deleted after the check.
		response.BadRequestError(c, errEditRoleNotFound.Error())
	case errors.Is(err, errEditTenantNotFound):
		response.BadRequestError(c, h.t(c, err.Error()))
	case errors.Is(err, errEditExternalIDExists), errors.Is(err, errEditEmailExists):
		response.Error(c, http.StatusConflict, http.StatusConflict, h.t(c, err.Error()))
	case errors.Is(err, repositories.ErrLinkIdentityChanged), errors.Is(err, services.ErrInsufficientPerms):
		writeAdminEditConflict(c, err)
	case errors.Is(err, errUserChangedConcurrently), errors.Is(err, errAccountOwnerProtected), errors.Is(err, repositories.ErrHandoverOpen),
		errors.Is(err, errAccountOwnerRole), errors.Is(err, errUseAccountTransfer):
		response.Error(c, http.StatusConflict, http.StatusConflict, err.Error())
	default:
		response.InternalServerError(c, h.t(c, "error.internal"), err)
	}
	return false
}

// Delete removes a user.
func (h *AdminUsersHandler) Delete(c *gin.Context) {
	idStr := c.Param("id")
	id, err := strconv.ParseUint(idStr, 10, 32)
	if err != nil {
		response.BadRequestError(c, h.t(c, "error.invalid.id"))
		return
	}

	original, ok := h.userForEdit(c, uint(id))
	if !ok {
		return
	}
	deleted := h.withLockedUser(c, &original, "", func(*gorm.DB) error { return nil }, func(tx *gorm.DB, current *models.User) error {
		if models.IsAccountOwner(current) {
			return errAccountOwnerProtected
		}
		if err := h.authorizeWrite(tx, adminWriteCredential(c, "users:delete")); err != nil {
			return err
		}
		// Nobody can take over a deleted seat.
		if err := repositories.DeleteHandover(tx, current.ID); err != nil {
			return err
		}
		result := tx.Where("id = ? AND tenant_id = ?", current.ID, current.TenantID).Delete(&models.User{})
		if result.Error != nil {
			return result.Error
		}
		if result.RowsAffected == 0 {
			return errUserChangedConcurrently
		}
		return nil
	})
	if deleted {
		response.Ok(c)
	}
}

// t translates a key using the locale from the context.
func (h *AdminUsersHandler) t(c *gin.Context, key string) string {
	locale := c.GetString(string(middleware.LocaleContextKey))
	return h.translator.T(locale, key, nil)
}
