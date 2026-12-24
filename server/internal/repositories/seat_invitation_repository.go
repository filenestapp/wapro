package repositories

import (
	"context"
	"crypto/sha256"
	"errors"
	"fmt"
	"slices"
	"time"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"

	"github.com/wa-plus/wa-plus-extension/server/internal/models"
)

var (
	// ErrInvitationInvalid: the link was replaced, used or withdrawn, or it expired.
	ErrInvitationInvalid = errors.New("the invitation is no longer valid")
	// ErrInvitationExists: the address or the seat has an open invitation.
	ErrInvitationExists = errors.New("an open invitation exists")
	// ErrInvitationNotFound: there is no such invitation in the workspace.
	ErrInvitationNotFound = errors.New("invitation not found")
	// ErrSeatNotFound: there is no such seat in the workspace.
	ErrSeatNotFound = errors.New("seat not found")
	// ErrSeatOwner: the seat of the owner cannot be handed over.
	ErrSeatOwner = errors.New("the seat of the workspace owner cannot be handed over")
	// ErrSeatRoleNotFound: the role does not belong to the workspace.
	ErrSeatRoleNotFound = errors.New("The WhatsApp role does not belong to this workspace")
	// ErrHandoverOpen: somebody is invited to take over the seat.
	ErrHandoverOpen = errors.New("An open invitation hands this seat over. Withdraw it first")
)

// SeatLimit returns the seat limit for the verification state of the owner, and false when no
// limit applies.
type SeatLimit func(ownerVerified bool) (int, bool)

// SeatInvitationIssue sends an invitation: a new one, or the one with ID again.
type SeatInvitationIssue struct {
	ID       uint
	TenantID uint
	Email    string // normalized
	// RoleID is used when RoleSet, otherwise the role of the handed over seat or the default one.
	RoleID         *uint
	RoleSet        bool
	HandoverUserID *uint
	TokenDigest    string
	ValidFor       time.Duration
	Limit          SeatLimit
	Authorize      func(*gorm.DB) error
}

// SeatInvitationAccept is the account that the invited person sets up.
type SeatInvitationAccept struct {
	TokenDigest  string
	DisplayName  string
	PasswordHash string
	Locale       string
	// ExternalID is the placeholder of an account without a number.
	ExternalID string
	Limit      SeatLimit
}

// SeatInvitationRepository stores the invitations to the seats of a workspace.
type SeatInvitationRepository interface {
	ListSeatInvitations(ctx context.Context, tenantID uint) ([]models.SeatInvitation, error)
	FindSeatInvitation(ctx context.Context, tenantID, id uint) (*models.SeatInvitation, error)
	// FindOpenSeatInvitation returns ErrInvitationInvalid unless the link works.
	FindOpenSeatInvitation(ctx context.Context, tokenDigest string) (*models.SeatInvitation, error)
	// IssueSeatInvitation stores the invitation and charges the email. ErrCodeCooldown comes with
	// the time when the next one may be sent.
	IssueSeatInvitation(ctx context.Context, issue SeatInvitationIssue) (*models.SeatInvitation, time.Time, error)
	DeleteSeatInvitation(ctx context.Context, tenantID, id uint, authorize func(*gorm.DB) error) error
	// AcceptSeatInvitation creates the member, or gives the seat that is handed over to the person.
	AcceptSeatInvitation(ctx context.Context, accept SeatInvitationAccept) error
}

func (r *authIdentityRepository) ListSeatInvitations(ctx context.Context, tenantID uint) ([]models.SeatInvitation, error) {
	var rows []models.SeatInvitation
	err := r.db.WithContext(ctx).Where("tenant_id = ?", tenantID).Order("id").Find(&rows).Error
	return rows, err
}

func (r *authIdentityRepository) FindSeatInvitation(ctx context.Context, tenantID, id uint) (*models.SeatInvitation, error) {
	return takeInvitation(r.quiet(ctx), ErrInvitationNotFound, "id = ? AND tenant_id = ?", id, tenantID)
}

func (r *authIdentityRepository) FindOpenSeatInvitation(ctx context.Context, tokenDigest string) (*models.SeatInvitation, error) {
	return takeInvitation(r.quiet(ctx), ErrInvitationInvalid, "token_digest = ? AND expires_at > ?", tokenDigest, time.Now().UTC())
}

func takeInvitation(db *gorm.DB, missing error, where string, args ...any) (*models.SeatInvitation, error) {
	var row models.SeatInvitation
	err := db.Where(where, args...).Take(&row).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, missing
	}
	if err != nil {
		return nil, err
	}
	return &row, nil
}

// invitationMailKey and invitationTenantKey are delivery budgets of their own, so that invitations
// never use up the codes of an address.
func invitationMailKey(email string) string {
	return fmt.Sprintf("%x", sha256.Sum256([]byte("invitation\x00"+normalizedMailbox(email))))
}

func invitationTenantKey(tenantID uint) string {
	return fmt.Sprintf("%x", sha256.Sum256(fmt.Appendf(nil, "invitations\x00%d", tenantID)))
}

var (
	invitationMailRules   = []deliveryRule{{1, time.Minute}}
	invitationTenantRules = []deliveryRule{{100, 24 * time.Hour}}
)

// lockSeatInvite locks, in the order of every identity change, the users of the workspace and of
// the address, the workspace, and the admins of the address. It returns the users of the workspace
// and a session for current reads: a snapshot of this transaction can be older than the locks.
func lockSeatInvite(tx *gorm.DB, tenantID uint, email string) ([]models.User, *gorm.DB, error) {
	scopes, err := mailboxUserScopes(tx, email, []uint{tenantID})
	if err != nil {
		return nil, nil, err
	}
	users, err := lockMailboxRows[models.User](tx, scopes...)
	if err != nil {
		return nil, nil, err
	}
	current := tx.Clauses(clause.Locking{Strength: "UPDATE"}).Session(&gorm.Session{})
	var tenant models.Tenant
	err = current.Select("id").Where("id = ? AND is_active = ?", tenantID, true).Take(&tenant).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, nil, ErrSeatTenantInactive
	}
	if err != nil {
		return nil, nil, err
	}
	taken, err := mailboxMatchingIDs[models.User](current, scopes[0])
	if err != nil {
		return nil, nil, err
	}
	admins, err := lockMailboxRows[models.AdminUser](tx, mailboxAdminScopes(email, 0)...)
	if err != nil {
		return nil, nil, err
	}
	if len(taken)+len(admins) != 0 {
		return nil, nil, ErrEmailInUse
	}
	return users, current, nil
}

func (r *authIdentityRepository) IssueSeatInvitation(ctx context.Context, issue SeatInvitationIssue) (*models.SeatInvitation, time.Time, error) {
	var stored models.SeatInvitation
	var retry time.Time
	mailKey, tenantKey := invitationMailKey(issue.Email), invitationTenantKey(issue.TenantID)
	err := r.mailboxTransaction(ctx, []string{mailboxLockKey(issue.Email), mailKey, tenantKey}, func(tx *gorm.DB) error {
		stored, retry = models.SeatInvitation{}, time.Time{}
		users, current, err := lockSeatInvite(tx, issue.TenantID, issue.Email)
		if err != nil {
			return err
		}
		if err := issue.Authorize(tx); err != nil {
			return err
		}
		now := time.Now().UTC().Truncate(time.Millisecond)

		if issue.ID != 0 {
			row, err := takeInvitation(current, ErrInvitationNotFound, "id = ? AND tenant_id = ? AND email = ?", issue.ID, issue.TenantID, issue.Email)
			if err != nil {
				return err
			}
			stored = *row
			if row.HandoverUserID != nil && handoverSeat(users, issue.TenantID, *row.HandoverUserID) == nil {
				return ErrInvitationNotFound
			}
		} else {
			if err := newInvitation(tx, current, users, issue, now, &stored); err != nil {
				return err
			}
		}
		if !stored.ExpiresAt.After(now) {
			// An open invitation has its place already.
			if err := CheckSeatAvailable(current, issue.TenantID, issue.Limit); err != nil {
				return err
			}
		}
		if retry, err = chargeDelivery(tx, mailKey, now, invitationMailRules); err != nil {
			return err
		}
		if retry, err = chargeDelivery(tx, tenantKey, now, invitationTenantRules); err != nil {
			return err
		}
		stored.TokenDigest, stored.SentAt, stored.ExpiresAt = issue.TokenDigest, now, now.Add(issue.ValidFor)
		return tx.Save(&stored).Error
	})
	if err != nil {
		return nil, retry, err
	}
	return &stored, time.Time{}, nil
}

// newInvitation fills in the row of a new invitation. An expired one for the same address or seat
// makes room for it. The seat that is handed over becomes inactive.
func newInvitation(tx, current *gorm.DB, users []models.User, issue SeatInvitationIssue, now time.Time, row *models.SeatInvitation) error {
	var earlier []models.SeatInvitation
	if err := current.Where("tenant_id = ? AND email = ?", issue.TenantID, issue.Email).Find(&earlier).Error; err != nil {
		return err
	}
	roleID, roleSet := issue.RoleID, issue.RoleSet
	var seat *models.User
	if issue.HandoverUserID != nil {
		i := slices.IndexFunc(users, func(u models.User) bool { return u.ID == *issue.HandoverUserID && u.TenantID == issue.TenantID })
		if i < 0 {
			return ErrSeatNotFound
		}
		seat = &users[i]
		if models.IsAccountOwner(seat) {
			return ErrSeatOwner
		}
		var handover []models.SeatInvitation
		if err := current.Where("handover_user_id = ?", seat.ID).Find(&handover).Error; err != nil {
			return err
		}
		earlier = append(earlier, handover...)
		if !roleSet {
			roleID, roleSet = seat.WhatsAppRoleID, true
		}
	}
	for _, old := range earlier {
		if old.ExpiresAt.After(now) {
			return ErrInvitationExists
		}
		if err := tx.Delete(&models.SeatInvitation{}, old.ID).Error; err != nil {
			return err
		}
	}
	roleID, err := seatRole(current, issue.TenantID, roleID, roleSet)
	if err != nil {
		return err
	}
	if seat != nil && seat.Status != "inactive" {
		if err := tx.Model(seat).UpdateColumns(map[string]any{
			"status": "inactive", "credential_version": gorm.Expr("credential_version + 1"), "updated_at": now,
		}).Error; err != nil {
			return err
		}
	}
	*row = models.SeatInvitation{TenantID: issue.TenantID, Email: issue.Email, WhatsAppRoleID: roleID, HandoverUserID: issue.HandoverUserID}
	return nil
}

// seatRole returns the given role if it belongs to the workspace, or the default one.
func seatRole(db *gorm.DB, tenantID uint, roleID *uint, set bool) (*uint, error) {
	if !set {
		return DefaultWhatsAppRoleID(db, tenantID)
	}
	if roleID == nil {
		return nil, nil
	}
	var ids []uint
	if err := db.Model(&models.WhatsAppRole{}).Where("id = ? AND tenant_id = ?", *roleID, tenantID).Pluck("id", &ids).Error; err != nil {
		return nil, err
	}
	if len(ids) == 0 {
		return nil, ErrSeatRoleNotFound
	}
	return roleID, nil
}

// handoverSeat finds the seat that an invitation hands over, while it still can.
func handoverSeat(users []models.User, tenantID, id uint) *models.User {
	for i := range users {
		if users[i].ID == id && users[i].TenantID == tenantID && users[i].Status == "inactive" && !models.IsAccountOwner(&users[i]) {
			return &users[i]
		}
	}
	return nil
}

func (r *authIdentityRepository) DeleteSeatInvitation(ctx context.Context, tenantID, id uint, authorize func(*gorm.DB) error) error {
	return r.mailboxTransaction(ctx, nil, func(tx *gorm.DB) error {
		if err := authorize(tx); err != nil {
			return err
		}
		result := tx.Where("id = ? AND tenant_id = ?", id, tenantID).Delete(&models.SeatInvitation{})
		if result.Error == nil && result.RowsAffected == 0 {
			return ErrInvitationNotFound
		}
		return result.Error
	})
}

func (r *authIdentityRepository) AcceptSeatInvitation(ctx context.Context, accept SeatInvitationAccept) error {
	found, err := r.FindOpenSeatInvitation(ctx, accept.TokenDigest)
	if err != nil {
		return err
	}
	keys := []string{mailboxLockKey(found.Email)}
	var formerEmail string
	if found.HandoverUserID != nil {
		var former []string
		if err := r.quiet(ctx).Model(&models.User{}).Where("id = ?", *found.HandoverUserID).Pluck("email", &former).Error; err != nil {
			return err
		}
		if len(former) == 0 {
			return ErrInvitationInvalid
		}
		if formerEmail = former[0]; formerEmail != "" {
			keys = append(keys, mailboxLockKey(formerEmail))
		}
	}
	err = r.mailboxTransaction(ctx, keys, func(tx *gorm.DB) error {
		users, current, err := lockSeatInvite(tx, found.TenantID, found.Email)
		if errors.Is(err, ErrSeatTenantInactive) {
			return ErrInvitationInvalid
		}
		if err != nil {
			return err
		}
		invitation, err := takeInvitation(current, ErrInvitationInvalid, "id = ? AND token_digest = ?", found.ID, accept.TokenDigest)
		if err != nil {
			return err
		}
		if !invitation.ExpiresAt.After(time.Now()) {
			return ErrInvitationInvalid
		}
		// The place of the invitation becomes the place of the member.
		if err := tx.Delete(invitation).Error; err != nil {
			return err
		}
		if err := CheckSeatAvailable(current, invitation.TenantID, accept.Limit); err != nil {
			return err
		}
		roleID, err := seatRole(current, invitation.TenantID, invitation.WhatsAppRoleID, true)
		if errors.Is(err, ErrSeatRoleNotFound) {
			// The role was deleted meanwhile.
			roleID, err = DefaultWhatsAppRoleID(current, invitation.TenantID)
		}
		if err != nil {
			return err
		}
		if invitation.HandoverUserID == nil {
			return tx.Create(&models.User{
				TenantID: invitation.TenantID, ExternalID: accept.ExternalID, Email: invitation.Email, EmailVerified: true,
				Password: accept.PasswordHash, Role: "user", WhatsAppRoleID: roleID,
				DisplayName: accept.DisplayName, Locale: accept.Locale, Status: "active",
			}).Error
		}
		seat := handoverSeat(users, invitation.TenantID, *invitation.HandoverUserID)
		if seat == nil {
			return ErrInvitationInvalid
		}
		if seat.Email != formerEmail {
			return ErrLinkIdentityChanged
		}
		// The number and the data stay. Every way to sign in as the former member ends.
		return tx.Model(seat).Updates(map[string]any{
			"email": invitation.Email, "email_verified": true, "password": accept.PasswordHash, "google_sub": nil,
			"display_name": accept.DisplayName, "locale": accept.Locale, "whats_app_role_id": roleID,
			"status": "active", "last_login_at": nil, "credential_version": gorm.Expr("credential_version + 1"),
		}).Error
	})
	return err
}

// DeleteHandover removes the invitation to take over the seat of a user who leaves the workspace.
func DeleteHandover(tx *gorm.DB, userID uint) error {
	return tx.Where("handover_user_id = ?", userID).Delete(&models.SeatInvitation{}).Error
}

// ReleaseHandover lets a seat become active again. An expired invitation to take it over is
// removed, an open one keeps the seat inactive.
func ReleaseHandover(tx *gorm.DB, userID uint) error {
	var rows []models.SeatInvitation
	if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).Where("handover_user_id = ?", userID).Find(&rows).Error; err != nil {
		return err
	}
	for _, row := range rows {
		if row.ExpiresAt.After(time.Now()) {
			return ErrHandoverOpen
		}
		if err := tx.Delete(&row).Error; err != nil {
			return err
		}
	}
	return nil
}
