package repositories

import (
	"context"
	"errors"
	"strings"
	"time"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"
	gormlogger "gorm.io/gorm/logger"

	"github.com/wa-plus/wa-plus-extension/server/internal/models"
)

// ErrSeatTenantInactive means the workspace was disabled or removed while a bind waited.
var ErrSeatTenantInactive = errors.New("seat workspace is inactive")

type UserRepository interface {
	FindByExternalID(ctx context.Context, externalID string) (*models.User, error)
	FindByExternalIDAndTenant(ctx context.Context, externalID string, tenantID uint) (*models.User, error)
	FindByEmail(ctx context.Context, email string) (*models.User, error)
	FindForLogin(ctx context.Context, email string) (*models.User, error)
	FindByID(ctx context.Context, id uint) (*models.User, error)
	Create(ctx context.Context, user *models.User) error
	Update(ctx context.Context, user *models.User) error
	WithWhatsAppSeatLock(ctx context.Context, expected *models.User, allocate func(UserRepository, *models.User, bool) error) error
	UpdateWhatsAppProfile(ctx context.Context, expected *models.User, patch WhatsAppProfileUpdate) (*models.User, error)
	ListByTenant(ctx context.Context, tenantID uint) ([]*models.User, error)
	CountBoundWhatsAppSeatsByTenant(ctx context.Context, tenantID uint) (int64, error)
	SeatHolderByExternalID(ctx context.Context, externalID string, tenantID uint) (*models.User, error)
	CountSeatsBefore(ctx context.Context, user *models.User) (int64, error)
}

type userRepository struct {
	db *gorm.DB
}

func NewUserRepository(db *gorm.DB) UserRepository {
	return &userRepository{db: db}
}

func (r *userRepository) FindByExternalID(ctx context.Context, externalID string) (*models.User, error) {
	var user models.User
	result := r.db.WithContext(ctx).Where("external_id = ? AND status = ?", externalID, "active").First(&user)
	if result.Error != nil {
		return nil, result.Error
	}
	return &user, nil
}

func (r *userRepository) FindByExternalIDAndTenant(ctx context.Context, externalID string, tenantID uint) (*models.User, error) {
	var user models.User
	result := r.db.WithContext(ctx).Where("external_id = ? AND tenant_id = ? AND status = ?", externalID, tenantID, "active").First(&user)
	if result.Error != nil {
		return nil, result.Error
	}
	return &user, nil
}

func (r *userRepository) FindByEmail(ctx context.Context, email string) (*models.User, error) {
	normalized := strings.ToLower(strings.TrimSpace(email))
	if normalized == "" {
		return nil, gorm.ErrRecordNotFound
	}
	var user models.User
	result := r.db.WithContext(ctx).Where("LOWER(email) = ? AND status = ?", normalized, "active").First(&user)
	if result.Error != nil {
		return nil, result.Error
	}
	return &user, nil
}

// FindForLogin finds the active user who signs in with this address. The database can treat
// addresses with different accents as equal, so only the same address counts, ignoring case.
func (r *userRepository) FindForLogin(ctx context.Context, email string) (*models.User, error) {
	normalized := normalizedMailbox(email)
	if normalized == "" {
		return nil, gorm.ErrRecordNotFound
	}
	var users []*models.User
	if err := r.db.WithContext(ctx).Where("LOWER(email) = ? AND status = ?", normalized, "active").
		Order("id").Find(&users).Error; err != nil {
		return nil, err
	}
	for _, user := range users {
		if sameEmail(user.Email, email) {
			return user, nil
		}
	}
	return nil, gorm.ErrRecordNotFound
}

func (r *userRepository) FindByID(ctx context.Context, id uint) (*models.User, error) {
	var user models.User
	result := r.db.WithContext(ctx).Where("id = ? AND status = ?", id, "active").First(&user)
	if result.Error != nil {
		return nil, result.Error
	}
	return &user, nil
}

// The insert can carry a password hash and Google subject, so its SQL is never logged.
func (r *userRepository) Create(ctx context.Context, user *models.User) error {
	return r.db.WithContext(ctx).Session(&gorm.Session{Logger: gormlogger.Discard}).Create(user).Error
}

// credentialColumns are only written through AuthIdentityRepository's conditional updates, so a
// stale full-row save (e.g. a concurrent last-login update) cannot restore an old password or erase
// a Google link.
var credentialColumns = []string{"password", "google_sub", "email_verified", "credential_version"}

func (r *userRepository) Update(ctx context.Context, user *models.User) error {
	return r.db.WithContext(ctx).Omit(credentialColumns...).Save(user).Error
}

// WhatsAppProfileUpdate distinguishes omitted fields from explicit clears.
// Only the first bind of an account placeholder sets ClaimExternalID.
type WhatsAppProfileUpdate struct {
	DisplayName, Phone, Locale, ProfileImage *string
	ClaimExternalID                          string
}

// ApplyTo returns the exact column list for the update. Never copy identity
// fields from an earlier read into the current account.
func (p WhatsAppProfileUpdate) ApplyTo(u *models.User) []string {
	var columns []string
	if p.DisplayName != nil {
		u.DisplayName = *p.DisplayName
		columns = append(columns, "display_name")
	}
	if p.Phone != nil {
		u.Phone = *p.Phone
		columns = append(columns, "phone")
	}
	if p.Locale != nil {
		u.Locale = *p.Locale
		columns = append(columns, "locale")
	}
	if p.ProfileImage != nil {
		u.ProfileImage = *p.ProfileImage
		columns = append(columns, "profile_image")
	}
	if p.ClaimExternalID != "" {
		u.ExternalID = p.ClaimExternalID
		columns = append(columns, "external_id")
	}
	return columns
}

func (r *userRepository) UpdateWhatsAppProfile(ctx context.Context, expected *models.User, patch WhatsAppProfileUpdate) (*models.User, error) {
	var current models.User
	err := r.db.WithContext(ctx).Session(&gorm.Session{Logger: gormlogger.Discard}).Transaction(func(tx *gorm.DB) error {
		// Check the original identity under lock, including for a no-op rebind.
		// MySQL can report zero changed rows for a successful idempotent update.
		const scope = "id = ? AND tenant_id = ? AND status = ? AND external_id = ?"
		args := []any{expected.ID, expected.TenantID, "active", expected.ExternalID}
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).Where(scope, args...).Take(&current).Error; err != nil {
			return err
		}
		if current.ExternalID != expected.ExternalID || current.CredentialVersion != expected.CredentialVersion {
			return gorm.ErrRecordNotFound
		}
		if patch.ClaimExternalID != "" && current.ExternalID != "" && !strings.HasPrefix(current.ExternalID, "acct:") {
			return gorm.ErrRecordNotFound
		}
		columns := patch.ApplyTo(&current)
		if len(columns) == 0 {
			return nil
		}
		return tx.Model(&current).Where(scope, args...).Select(append(columns, "updated_at")).Updates(&current).Error
	})
	if err != nil {
		return nil, err
	}
	return &current, nil
}

func (r *userRepository) ListByTenant(ctx context.Context, tenantID uint) ([]*models.User, error) {
	var users []*models.User
	result := r.db.WithContext(ctx).Where("tenant_id = ? AND status = ?", tenantID, "active").Find(&users)
	if result.Error != nil {
		return nil, result.Error
	}
	return users, nil
}

// boundSeatCondition: an active user with a number, or a member who has not used WAPro with a
// number yet. The account of the owner takes a seat only with a number.
const boundSeatCondition = "status = 'active' AND external_id <> '' AND (external_id NOT LIKE 'acct:%' OR (COALESCE(email, '') <> '' AND NOT (" + AccountOwnerCondition + ")))"

// CountBoundWhatsAppSeatsByTenant counts the seats in use, open invitations included.
func (r *userRepository) CountBoundWhatsAppSeatsByTenant(ctx context.Context, tenantID uint) (int64, error) {
	var count int64
	err := r.db.WithContext(ctx).
		Model(&models.User{}).
		Where("tenant_id = ? AND "+boundSeatCondition, tenantID).
		Count(&count).Error
	if err != nil {
		return 0, err
	}
	var invited int64
	err = r.db.WithContext(ctx).Model(&models.SeatInvitation{}).
		Where("tenant_id = ? AND expires_at > ?", tenantID, time.Now().UTC()).Count(&invited).Error
	return count + invited, err
}

// SeatHolderByExternalID finds the user of a number in a workspace, also when the seat is inactive.
func (r *userRepository) SeatHolderByExternalID(ctx context.Context, externalID string, tenantID uint) (*models.User, error) {
	var user models.User
	if err := r.db.WithContext(ctx).Where("external_id = ? AND tenant_id = ?", externalID, tenantID).Take(&user).Error; err != nil {
		return nil, err
	}
	return &user, nil
}

// CountSeatsBefore counts the seats that keep the plan before this user when a workspace uses
// more seats than its plan includes: the owner first, then the seats in the order they joined.
// services.OrderSeats applies the same order to a list.
func (r *userRepository) CountSeatsBefore(ctx context.Context, user *models.User) (int64, error) {
	if models.IsAccountOwner(user) {
		return 0, nil
	}
	var count int64
	err := r.db.WithContext(ctx).Model(&models.User{}).
		Where("tenant_id = ? AND id <> ? AND "+boundSeatCondition, user.TenantID, user.ID).
		Where("(joined_at, id) < (SELECT me.joined_at, me.id FROM users me WHERE me.id = ?) OR ("+AccountOwnerCondition+")", user.ID).
		Count(&count).Error
	return count, err
}

// WithWhatsAppSeatLock serializes new allocations across processes. Lock users
// before the tenant, in the same order as account email attachment. Read the
// current owner and count seats only after acquiring the locks.
func (r *userRepository) WithWhatsAppSeatLock(ctx context.Context, expected *models.User, allocate func(UserRepository, *models.User, bool) error) error {
	db := r.db.WithContext(ctx).Session(&gorm.Session{Logger: gormlogger.Discard})
	return retryOnDeadlock(func() error {
		return db.Transaction(func(tx *gorm.DB) error {
			if err := lockCredentialWorkspace(tx, expected, expected.TenantID); err != nil {
				return err
			}
			locked := &userRepository{db: tx}
			current, err := lockedCredentialUser(tx, expected)
			if err != nil {
				return err
			}
			owner, err := findAccountOwner(tx, expected.TenantID)
			if err != nil {
				return err
			}
			return allocate(locked, current, owner != nil && owner.EmailVerified)
		}, (&authIdentityRepository{db: db}).gapLockTx())
	})
}

func lockSeatDestination(tx *gorm.DB, tenantID uint) error {
	lock := clause.Locking{Strength: "UPDATE"}
	var ids []uint
	if err := tx.Model(&models.User{}).Clauses(lock).Where("tenant_id = ?", tenantID).
		Order("id").Pluck("id", &ids).Error; err != nil {
		return err
	}
	var tenant models.Tenant
	if err := tx.Clauses(lock).Select("id").Where("id = ? AND is_active = ?", tenantID, true).
		Take(&tenant).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return ErrSeatTenantInactive
		}
		return err
	}
	return nil
}
