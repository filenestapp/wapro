package repositories

import (
	"errors"
	"strings"

	"github.com/wa-plus/wa-plus-extension/server/internal/models"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

var (
	ErrStaleUserCredential = errors.New("authenticated user credentials changed")
	ErrDestinationFull     = errors.New("destination has no available WhatsApp seat")
)

func lockCredentialWorkspace(tx *gorm.DB, expected *models.User, destination uint) error {
	lock := clause.Locking{Strength: "UPDATE"}
	tenantIDs := []uint{destination}
	if expected.TenantID != 0 && expected.TenantID != destination {
		tenantIDs = append(tenantIDs, expected.TenantID)
	}
	var users []uint
	if err := tx.Model(&models.User{}).Clauses(lock).
		Where("id = ? OR tenant_id IN ?", expected.ID, tenantIDs).
		Order("id").Pluck("id", &users).Error; err != nil {
		return err
	}
	var tenants []models.Tenant
	if err := tx.Clauses(lock).Select("id", "is_active").Where("id IN ?", tenantIDs).
		Order("id").Find(&tenants).Error; err != nil {
		return err
	}
	for _, tenant := range tenants {
		if tenant.ID == destination && tenant.IsActive {
			return nil
		}
	}
	return ErrSeatTenantInactive
}

func lockedCredentialUser(tx *gorm.DB, expected *models.User) (*models.User, error) {
	var current models.User
	err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).Where("id = ? AND status = ?", expected.ID, "active").Take(&current).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, ErrStaleUserCredential
	}
	if err != nil {
		return nil, err
	}
	if current.TenantID != expected.TenantID || current.CredentialVersion != expected.CredentialVersion {
		return nil, ErrStaleUserCredential
	}
	return &current, nil
}

// LockSeatWorkspaces locks the users and then the workspaces of a seat change, in the order that
// binding uses. Call it before any other read of the transaction. user has no ID for a new seat.
func LockSeatWorkspaces(tx *gorm.DB, user *models.User, destination uint) error {
	return lockCredentialWorkspace(tx, user, destination)
}

// CheckSeatAvailable counts the seats under LockSeatWorkspaces and before the new seat is
// written. limit gets the verification state of the workspace owner.
func CheckSeatAvailable(tx *gorm.DB, tenantID uint, limit SeatLimit) error {
	owner, err := findAccountOwner(tx, tenantID)
	if err != nil {
		return err
	}
	allowed, limited := limit(owner != nil && owner.EmailVerified)
	if !limited {
		return nil
	}
	used, err := (&userRepository{db: tx}).CountBoundWhatsAppSeatsByTenant(tx.Statement.Context, tenantID)
	if err != nil {
		return err
	}
	if used >= int64(allowed) {
		return ErrDestinationFull
	}
	return nil
}

// TakesWhatsAppSeat is boundSeatCondition for a user in memory.
func TakesWhatsAppSeat(u *models.User) bool {
	return strings.EqualFold(u.Status, "active") && u.ExternalID != "" &&
		(HasWhatsAppNumber(u) || (u.Email != "" && !models.IsAccountOwner(u)))
}

// HasWhatsAppNumber reports whether u has a number and not the placeholder of a new account.
func HasWhatsAppNumber(u *models.User) bool {
	return u.ExternalID != "" && !strings.HasPrefix(strings.ToLower(u.ExternalID), "acct:")
}

// DefaultWhatsAppRoleID returns the default WhatsApp role of a workspace, or nil without one.
func DefaultWhatsAppRoleID(tx *gorm.DB, tenantID uint) (*uint, error) {
	var ids []uint
	if err := tx.Model(&models.WhatsAppRole{}).Where("tenant_id = ? AND is_default = ?", tenantID, true).
		Order("id").Limit(1).Pluck("id", &ids).Error; err != nil || len(ids) == 0 {
		return nil, err
	}
	return &ids[0], nil
}

// RetryCredentialWrite retries a deadlock victim once with a fresh transaction.
func RetryCredentialWrite(attempt func() error) error {
	return retryOnDeadlock(attempt)
}
