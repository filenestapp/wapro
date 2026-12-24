package admin

import (
	"context"
	"errors"
	"net/http"
	"strconv"
	"time"

	"github.com/gin-gonic/gin"
	"gorm.io/gorm"

	"github.com/wa-plus/wa-plus-extension/server/internal/api/response"
	"github.com/wa-plus/wa-plus-extension/server/internal/models"
	"github.com/wa-plus/wa-plus-extension/server/internal/repositories"
	"github.com/wa-plus/wa-plus-extension/server/internal/services"
)

// SeatInvitations is the part of the auth service that invites members.
type SeatInvitations interface {
	SeatInvitations(ctx context.Context, tenantID uint) ([]models.SeatInvitation, error)
	InviteToSeat(ctx context.Context, invite services.SeatInvite) (*models.SeatInvitation, error)
	ResendSeatInvitation(ctx context.Context, tenantID, id uint, locale string, authorize func(*gorm.DB) error) (*models.SeatInvitation, error)
	WithdrawSeatInvitation(ctx context.Context, tenantID, id uint, authorize func(*gorm.DB) error) error
}

type seatInvitationResponse struct {
	ID             uint   `json:"id"`
	Email          string `json:"email"`
	WhatsAppRoleID *uint  `json:"whatsappRoleId"`
	// SeatID is the seat that the person takes over.
	SeatID    *uint     `json:"seatId"`
	SentAt    time.Time `json:"sentAt"`
	ExpiresAt time.Time `json:"expiresAt"`
	Expired   bool      `json:"expired"`
}

func newSeatInvitationResponse(row *models.SeatInvitation) seatInvitationResponse {
	return seatInvitationResponse{
		ID: row.ID, Email: row.Email, WhatsAppRoleID: row.WhatsAppRoleID, SeatID: row.HandoverUserID,
		SentAt: row.SentAt, ExpiresAt: row.ExpiresAt, Expired: !row.ExpiresAt.After(time.Now()),
	}
}

func newSeatInvitationResponses(rows []models.SeatInvitation) []seatInvitationResponse {
	list := make([]seatInvitationResponse, 0, len(rows))
	for i := range rows {
		list = append(list, newSeatInvitationResponse(&rows[i]))
	}
	return list
}

type seatInviteRequest struct {
	Email          string         `json:"email" binding:"required"`
	WhatsAppRoleID optionalRoleID `json:"whatsappRoleId"`
	Locale         string         `json:"locale"`
}

// ListSeatInvitations lists only the invitations, which every plan can view and withdraw.
func (h *AdminUsersHandler) ListSeatInvitations(c *gin.Context) {
	tenantID, ok := requireScopedTenantID(c, c.Query("tenantId"))
	if !ok {
		return
	}
	invitations, err := h.invitations.SeatInvitations(c.Request.Context(), tenantID)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}
	response.Success(c, newSeatInvitationResponses(invitations))
}

// InviteToSeat sends an invitation to a new seat.
func (h *AdminUsersHandler) InviteToSeat(c *gin.Context) {
	tenantID, ok := requireScopedTenantID(c, c.Query("tenantId"))
	if ok {
		h.invite(c, tenantID, nil)
	}
}

// HandOverSeat deactivates a seat and invites the person who takes over its number and data.
func (h *AdminUsersHandler) HandOverSeat(c *gin.Context) {
	id, ok := idParam(c, h.t(c, "error.invalid.id"))
	if !ok {
		return
	}
	seat, ok := h.userForEdit(c, id)
	if ok {
		h.invite(c, seat.TenantID, &seat.ID)
	}
}

func (h *AdminUsersHandler) invite(c *gin.Context, tenantID uint, seatID *uint) {
	var req seatInviteRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequestError(c, err.Error())
		return
	}
	invitation, err := h.invitations.InviteToSeat(c.Request.Context(), services.SeatInvite{
		TenantID: tenantID, Email: req.Email, RoleID: req.WhatsAppRoleID.Value, RoleSet: req.WhatsAppRoleID.Set,
		SeatID: seatID, Locale: req.Locale, Authorize: h.authorizeSeats(c),
	})
	h.writeInvitation(c, invitation, err)
}

// ResendSeatInvitation sends a new link for 7 more days.
func (h *AdminUsersHandler) ResendSeatInvitation(c *gin.Context) {
	id, tenantID, ok := h.invitationParams(c)
	if !ok {
		return
	}
	var req struct {
		Locale string `json:"locale"`
	}
	if c.Request.ContentLength != 0 {
		if err := c.ShouldBindJSON(&req); err != nil {
			response.BadRequestError(c, err.Error())
			return
		}
	}
	invitation, err := h.invitations.ResendSeatInvitation(c.Request.Context(), tenantID, id, req.Locale, h.authorizeSeats(c))
	h.writeInvitation(c, invitation, err)
}

// WithdrawSeatInvitation makes the link useless.
func (h *AdminUsersHandler) WithdrawSeatInvitation(c *gin.Context) {
	id, tenantID, ok := h.invitationParams(c)
	if !ok {
		return
	}
	if err := h.invitations.WithdrawSeatInvitation(c.Request.Context(), tenantID, id, h.authorizeSeats(c)); err != nil {
		h.writeInvitation(c, nil, err)
		return
	}
	response.Ok(c)
}

func (h *AdminUsersHandler) invitationParams(c *gin.Context) (id, tenantID uint, ok bool) {
	if id, ok = idParam(c, h.t(c, "error.invalid.id")); !ok {
		return 0, 0, false
	}
	tenantID, ok = requireScopedTenantID(c, c.Query("tenantId"))
	return id, tenantID, ok
}

func (h *AdminUsersHandler) authorizeSeats(c *gin.Context) func(*gorm.DB) error {
	return func(tx *gorm.DB) error { return h.authorizeWrite(tx, adminWriteCredential(c, "seats:manage")) }
}

func (h *AdminUsersHandler) writeInvitation(c *gin.Context, invitation *models.SeatInvitation, err error) {
	var cooldown *services.ResendCooldownError
	switch {
	case err == nil:
		response.Success(c, newSeatInvitationResponse(invitation))
	case errors.As(err, &cooldown):
		_, code, _, seconds, _ := services.AuthErrorPayload(err)
		c.Header("Retry-After", strconv.Itoa(seconds))
		c.JSON(http.StatusTooManyRequests, gin.H{"code": code, "message": "Too many invitations were sent. Please wait before sending another.", "retryAfterSeconds": seconds})
	case errors.Is(err, services.ErrUpgradeRequired):
		c.JSON(http.StatusPaymentRequired, gin.H{"code": "UPGRADE_REQUIRED", "feature": "team_portal", "message": "Inviting members requires the Business plan"})
	case errors.Is(err, repositories.ErrInvitationExists):
		c.JSON(http.StatusConflict, gin.H{"code": "INVITATION_EXISTS", "message": "An open invitation exists already. Send it again or withdraw it."})
	case errors.Is(err, repositories.ErrInvitationNotFound), errors.Is(err, repositories.ErrSeatNotFound):
		response.NotFoundError(c, err.Error())
	case errors.Is(err, repositories.ErrSeatOwner):
		response.Error(c, http.StatusConflict, http.StatusConflict, err.Error())
	case errors.Is(err, repositories.ErrSeatRoleNotFound):
		response.BadRequestError(c, err.Error())
	case errors.Is(err, repositories.ErrEmailInUse), errors.Is(err, services.ErrInvalidEmail), errors.Is(err, services.ErrEmailTooLong), errors.Is(err, services.ErrEmailCodeUnavailable):
		writeAccountEmailError(c, err)
	default:
		h.userWriteSucceeded(c, err)
	}
}
