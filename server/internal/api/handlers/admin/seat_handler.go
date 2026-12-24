package admin

import (
	"net/http"
	"strings"
	"time"

	"github.com/gin-gonic/gin"

	"github.com/wa-plus/wa-plus-extension/server/internal/api/response"
	"github.com/wa-plus/wa-plus-extension/server/internal/models"
	"github.com/wa-plus/wa-plus-extension/server/internal/repositories"
	"github.com/wa-plus/wa-plus-extension/server/internal/services"
)

type seatResponse struct {
	ID          uint   `json:"id"`
	DisplayName string `json:"displayName"`
	Email       string `json:"email"`
	// ExternalID is empty until the account has a WhatsApp number.
	ExternalID     string `json:"externalId"`
	Phone          string `json:"phone"`
	WhatsAppRoleID *uint  `json:"whatsappRoleId"`
	Status         string `json:"status"`
	IsOwner        bool   `json:"isOwner"`
	UsesSeat       bool   `json:"usesSeat"`
	// OverLimit: the seat has only the Free functions, because too many seats are in use.
	// Only a list has it.
	OverLimit   *bool      `json:"overLimit,omitempty"`
	CreatedAt   time.Time  `json:"createdAt"`
	LastLoginAt *time.Time `json:"lastLoginAt"`
}

type seatListResponse struct {
	SeatLimit   int                      `json:"seatLimit"`
	SeatsUsed   int                      `json:"seatsUsed"`
	Seats       []seatResponse           `json:"seats"`
	Invitations []seatInvitationResponse `json:"invitations"`
}

func newSeatResponse(user *models.User) seatResponse {
	externalID := ""
	if repositories.HasWhatsAppNumber(user) {
		externalID = user.ExternalID
	}
	status := "inactive"
	if strings.EqualFold(user.Status, "active") {
		status = "active"
	}
	return seatResponse{
		ID: user.ID, DisplayName: user.DisplayName, Email: user.Email, ExternalID: externalID, Phone: user.Phone,
		WhatsAppRoleID: user.WhatsAppRoleID, Status: status, IsOwner: models.IsAccountOwner(user),
		UsesSeat: repositories.TakesWhatsAppSeat(user), CreatedAt: user.CreatedAt, LastLoginAt: user.LastLoginAt,
	}
}

// ListSeats lists the owner and the members of a workspace in the order that keeps the plan.
func (h *AdminUsersHandler) ListSeats(c *gin.Context) {
	tenantID, ok := requireScopedTenantID(c, c.Query("tenantId"))
	if !ok {
		return
	}
	var users []models.User
	if err := h.db.WithContext(c.Request.Context()).Where("tenant_id = ?", tenantID).Find(&users).Error; err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}
	services.OrderSeats(users)
	invitations, err := h.invitations.SeatInvitations(c.Request.Context(), tenantID)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	verified := len(users) > 0 && models.IsAccountOwner(&users[0]) && users[0].EmailVerified
	limit, limited := h.seatPolicy(c.Request.Context(), tenantID).Limit(verified)
	if !limited {
		response.Error(c, http.StatusServiceUnavailable, http.StatusServiceUnavailable, "Billing service unavailable")
		return
	}
	list := seatListResponse{SeatLimit: limit, Seats: make([]seatResponse, 0, len(users))}
	for i := range users {
		seat := newSeatResponse(&users[i])
		overLimit := seat.UsesSeat && !seat.IsOwner && list.SeatsUsed >= limit
		seat.OverLimit = &overLimit
		if seat.UsesSeat {
			list.SeatsUsed++
		}
		list.Seats = append(list.Seats, seat)
	}
	list.Invitations = make([]seatInvitationResponse, 0, len(invitations))
	for i := range invitations {
		invitation := newSeatInvitationResponse(&invitations[i])
		if !invitation.Expired {
			list.SeatsUsed++
		}
		list.Invitations = append(list.Invitations, invitation)
	}
	response.Success(c, list)
}

// UpdateSeat changes the name, the role and the state of a seat.
func (h *AdminUsersHandler) UpdateSeat(c *gin.Context) {
	id, ok := idParam(c, h.t(c, "error.invalid.id"))
	if !ok {
		return
	}
	var req struct {
		DisplayName    *string        `json:"displayName" binding:"omitempty,max=255"`
		WhatsAppRoleID optionalRoleID `json:"whatsappRoleId"`
		Status         *string        `json:"status" binding:"omitempty,oneof=active inactive"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequestError(c, err.Error())
		return
	}
	user, saved := h.update(c, id, UpdateUserRequest{
		DisplayName: req.DisplayName, WhatsAppRoleID: req.WhatsAppRoleID, Status: req.Status,
	}, "seats:manage")
	if saved {
		response.Success(c, newSeatResponse(user))
	}
}
