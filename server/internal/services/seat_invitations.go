package services

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"fmt"
	"log"
	"regexp"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/google/uuid"
	"golang.org/x/crypto/bcrypt"
	"gorm.io/gorm"

	"github.com/wa-plus/wa-plus-extension/server/internal/models"
	"github.com/wa-plus/wa-plus-extension/server/internal/repositories"
)

const (
	seatInvitationTTL = 7 * 24 * time.Hour
	invitationLane    = "seat_invitation"
)

// ErrConsentRequired: the person has not confirmed that administrators can see the synced chats.
var ErrConsentRequired = errors.New("consent is required")

// SeatInvite is an invitation by an administrator of the workspace.
type SeatInvite struct {
	TenantID uint
	Email    string
	RoleID   *uint
	RoleSet  bool
	// SeatID is the seat that is handed over, if any.
	SeatID    *uint
	Locale    string
	Authorize func(*gorm.DB) error
}

// SeatInvitationInfo is what the holder of a link sees.
type SeatInvitationInfo struct {
	WorkspaceName string    `json:"workspaceName"`
	Email         string    `json:"email"`
	Handover      bool      `json:"handover"`
	ExpiresAt     time.Time `json:"expiresAt"`
}

// AcceptSeatInvitationRequest sets up the account of the invited person.
type AcceptSeatInvitationRequest struct {
	Token       string `json:"token" binding:"required"`
	DisplayName string `json:"displayName"`
	Password    string `json:"password" binding:"required"`
	Locale      string `json:"locale"`
	// Consent: administrators of the workspace can see the synced chats.
	Consent bool `json:"consent"`
}

// SeatInvitations lists the invitations of a workspace, also the expired ones.
func (s *AuthService) SeatInvitations(ctx context.Context, tenantID uint) ([]models.SeatInvitation, error) {
	if s.identityRepo == nil {
		return nil, nil
	}
	return s.identityRepo.ListSeatInvitations(ctx, tenantID)
}

// InviteToSeat stores an invitation and sends the link.
func (s *AuthService) InviteToSeat(ctx context.Context, invite SeatInvite) (*models.SeatInvitation, error) {
	email, err := normalizeAttachEmail(invite.Email)
	if err != nil {
		return nil, err
	}
	return s.sendSeatInvitation(ctx, repositories.SeatInvitationIssue{
		TenantID: invite.TenantID, Email: email, RoleID: invite.RoleID, RoleSet: invite.RoleSet,
		HandoverUserID: invite.SeatID, Authorize: invite.Authorize,
	}, invite.Locale)
}

// ResendSeatInvitation sends a new link. The earlier one stops working.
func (s *AuthService) ResendSeatInvitation(ctx context.Context, tenantID, id uint, locale string, authorize func(*gorm.DB) error) (*models.SeatInvitation, error) {
	if s.identityRepo == nil {
		return nil, ErrEmailCodeUnavailable
	}
	invitation, err := s.identityRepo.FindSeatInvitation(ctx, tenantID, id)
	if err != nil {
		return nil, err
	}
	return s.sendSeatInvitation(ctx, repositories.SeatInvitationIssue{
		ID: id, TenantID: tenantID, Email: invitation.Email, Authorize: authorize,
	}, locale)
}

// WithdrawSeatInvitation deletes an invitation. A seat that it hands over stays inactive.
func (s *AuthService) WithdrawSeatInvitation(ctx context.Context, tenantID, id uint, authorize func(*gorm.DB) error) error {
	if s.identityRepo == nil {
		return repositories.ErrInvitationNotFound
	}
	return s.identityRepo.DeleteSeatInvitation(ctx, tenantID, id, authorize)
}

func (s *AuthService) sendSeatInvitation(ctx context.Context, issue repositories.SeatInvitationIssue, locale string) (*models.SeatInvitation, error) {
	if s.identityRepo == nil || s.emailCodes == nil {
		return nil, ErrEmailCodeUnavailable
	}
	if s.billingService != nil {
		snapshot, err := s.billingService.GetSubscriptionSnapshot(ctx, issue.TenantID)
		if err != nil {
			return nil, err
		}
		if snapshot.EffectivePlanCode != PlanCodeBusiness {
			return nil, ErrUpgradeRequired
		}
	}
	tenant, err := s.tenantRepo.FindByID(ctx, issue.TenantID)
	if err != nil {
		return nil, err
	}
	issue.ValidFor = seatInvitationTTL
	policy, err := s.readSeatPolicy(ctx, issue.TenantID)
	if err != nil {
		return nil, err
	}
	issue.Limit = policy.Limit
	var stored *models.SeatInvitation
	err = s.emailCodes.sendInvitation(ctx, func(ctx context.Context, digest string) (time.Time, error) {
		issue.TokenDigest = digest
		var retry time.Time
		var err error
		stored, retry, err = s.identityRepo.IssueSeatInvitation(ctx, issue)
		return retry, err
	}, func(link string) MailMessage {
		return buildInvitationEmail(issue.Email, tenant.Name, link, locale, stored.HandoverUserID != nil)
	})
	return stored, err
}

// sendInvitation takes a place for the message, stores the digest of a new token, and sends the link.
func (s *EmailCodeService) sendInvitation(ctx context.Context, store func(context.Context, string) (time.Time, error), message func(link string) MailMessage) error {
	if s.recoveryOrigin == "" {
		return ErrEmailCodeUnavailable
	}
	lane := s.lanes[invitationLane]
	if !s.admit(lane) {
		log.Printf("seat invitation refused: delivery is busy or stopping")
		return ErrEmailCodeUnavailable
	}
	release := func() {
		<-lane
		s.messages.Done()
	}
	secret := make([]byte, 32)
	if _, err := rand.Read(secret); err != nil {
		release()
		return err
	}
	token := hex.EncodeToString(secret)
	ctx, cancel := context.WithTimeout(ctx, emailStoreTimeout)
	defer cancel()
	if retryAt, err := store(ctx, recoveryDigest(token)); err != nil {
		release()
		if errors.Is(err, repositories.ErrCodeCooldown) {
			return &ResendCooldownError{RetryAfter: max(retryAt.Sub(s.now()), time.Second)}
		}
		return err
	}
	msg := message(s.recoveryOrigin + "/accept-invitation#token=" + token)
	s.dispatch(func() {
		defer release()
		sendCtx, cancel := context.WithTimeout(context.Background(), emailSendTimeout)
		defer cancel()
		if err := s.mailer.Send(sendCtx, msg); err != nil {
			log.Printf("seat invitation delivery failed")
		}
	})
	return nil
}

// webAddress finds what a mail program can turn into a link.
var webAddress = regexp.MustCompile(`(?i)://|www\.|[\p{L}\p{M}\p{N}][.。．｡][\p{L}\p{M}]{2}`)

// invitationWorkspaceName is the workspace name for an email, which a customer chose: one line of
// visible characters, not long enough for another message, or empty when it contains a web address
// or no letter or digit.
func invitationWorkspaceName(name string) string {
	name = strings.Join(strings.Fields(strings.Map(func(r rune) rune {
		switch {
		case unicode.IsSpace(r) || unicode.IsControl(r):
			return ' '
		case unicode.In(r, unicode.Cf, unicode.Other_Default_Ignorable_Code_Point, unicode.Variation_Selector):
			return -1
		}
		return r
	}, name)), " ")
	if webAddress.MatchString(name) || !strings.ContainsFunc(name, func(r rune) bool { return unicode.IsLetter(r) || unicode.IsNumber(r) }) {
		return ""
	}
	if runes := []rune(name); len(runes) > 80 {
		return string(runes[:80]) + "…"
	}
	return name
}

func buildInvitationEmail(email, workspace, link, locale string, handover bool) MailMessage {
	workspace = invitationWorkspaceName(workspace)
	days := int(seatInvitationTTL / (24 * time.Hour))
	if strings.HasPrefix(strings.ToLower(locale), "zh") {
		intro := "有人邀请你加入 WAPro 的一个工作区。"
		if workspace != "" {
			intro = "“" + workspace + "”邀请你加入它在 WAPro 的工作区。"
		}
		extra := ""
		if handover {
			extra = "你将接手一个已有的 WhatsApp 号码和它的数据。\n\n"
		}
		return MailMessage{To: email, Subject: "邀请你加入 WAPro 工作区", Text: fmt.Sprintf(
			"%s\n\n%s打开以下链接，设置名字和密码：\n%s\n\n链接 %d 天内有效。工作区的管理员可以看到你同步的聊天。如果你不认识对方，请忽略这封邮件。\n\nWAPro", intro, extra, link, days)}
	}
	intro := "You are invited to a WAPro workspace."
	if workspace != "" {
		intro = "\"" + workspace + "\" invites you to its WAPro workspace."
	}
	extra := ""
	if handover {
		extra = "You take over an existing WhatsApp number and its data.\n\n"
	}
	return MailMessage{To: email, Subject: "You are invited to a WAPro workspace", Text: fmt.Sprintf(
		"%s\n\n%sOpen this link to set your name and password:\n%s\n\nThe link works for %d days. Administrators of the workspace can see the chats you sync. If you do not know the sender, you can ignore this email.\n\nWAPro", intro, extra, link, days)}
}

// InspectSeatInvitation shows the holder of a link what it is for.
func (s *AuthService) InspectSeatInvitation(ctx context.Context, token string) (*SeatInvitationInfo, error) {
	if s.identityRepo == nil {
		return nil, repositories.ErrInvitationInvalid
	}
	invitation, err := s.identityRepo.FindOpenSeatInvitation(ctx, recoveryDigest(token))
	if err != nil {
		return nil, err
	}
	tenant, err := s.tenantRepo.FindByID(ctx, invitation.TenantID)
	if errors.Is(err, gorm.ErrRecordNotFound) || (err == nil && !tenant.IsActive) {
		return nil, repositories.ErrInvitationInvalid
	}
	if err != nil {
		return nil, err
	}
	return &SeatInvitationInfo{WorkspaceName: tenant.Name, Email: invitation.Email, Handover: invitation.HandoverUserID != nil, ExpiresAt: invitation.ExpiresAt}, nil
}

// AcceptSeatInvitation creates the account of the member. The person then signs in to the
// extension or the desktop app, which takes the WhatsApp number.
func (s *AuthService) AcceptSeatInvitation(ctx context.Context, req AcceptSeatInvitationRequest) (*SeatInvitationInfo, error) {
	name := strings.TrimSpace(req.DisplayName)
	if utf8.RuneCountInString(name) > maxNameLength {
		return nil, ErrNameTooLong
	}
	if err := validateNewPassword(req.Password); err != nil {
		return nil, err
	}
	// Before the (expensive) password hash.
	info, err := s.InspectSeatInvitation(ctx, req.Token)
	if err != nil {
		return nil, err
	}
	if !req.Consent {
		return nil, ErrConsentRequired
	}
	if name == "" {
		name, _, _ = strings.Cut(info.Email, "@")
	}
	locale := strings.TrimSpace(req.Locale)
	if locale == "" {
		locale = "en"
	}
	digest := recoveryDigest(req.Token)
	invitation, err := s.identityRepo.FindOpenSeatInvitation(ctx, digest)
	if err != nil {
		return nil, err
	}
	policy, err := s.readSeatPolicy(ctx, invitation.TenantID)
	if err != nil {
		return nil, err
	}
	hash, err := bcrypt.GenerateFromPassword([]byte(req.Password), bcrypt.DefaultCost)
	if err != nil {
		return nil, err
	}
	return info, s.identityRepo.AcceptSeatInvitation(ctx, repositories.SeatInvitationAccept{
		TokenDigest: digest, DisplayName: name, PasswordHash: string(hash), Locale: locale,
		ExternalID: "acct:" + uuid.NewString(), Limit: policy.Limit,
	})
}
