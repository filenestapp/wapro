package repositories

import (
	"context"
	"errors"
	"slices"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"

	"github.com/wa-plus/wa-plus-extension/server/internal/models"
)

var (
	// ErrDefaultRoleKept refuses to delete the default role: new seats would get no role, which
	// means no restrictions.
	ErrDefaultRoleKept = errors.New("The default WhatsApp role cannot be deleted. Make another role the default first")
	// ErrDefaultRoleNeeded refuses to switch the default role off, for the same reason.
	ErrDefaultRoleNeeded = errors.New("The workspace needs a default WhatsApp role. Make another role the default instead")
	// ErrRoleInUse refuses to delete a role whose users have no default role to fall back to.
	ErrRoleInUse = errors.New("WhatsApp users still have this role and the workspace has no default role. Give them another role first")
)

type WhatsAppRoleChanges struct {
	Name, Description   *string
	IsActive, IsDefault *bool
}

type WhatsAppRoleRepository interface {
	FindByID(ctx context.Context, tenantID, roleID uint) (*models.WhatsAppRole, error)
	FindAll(ctx context.Context, tenantID uint) ([]models.WhatsAppRole, error)
	FindByName(ctx context.Context, tenantID uint, name string) (*models.WhatsAppRole, error)
	FindDefault(ctx context.Context, tenantID uint) (*models.WhatsAppRole, error)
	// Create stores a role. A new default role takes the place of the old one.
	Create(ctx context.Context, role *models.WhatsAppRole) error
	// Update changes the fields that are not nil. A new default role takes the place of the old one.
	Update(ctx context.Context, tenantID, roleID uint, changes WhatsAppRoleChanges) (*models.WhatsAppRole, error)
	// Delete removes the role and gives its users the default role of the workspace.
	Delete(ctx context.Context, tenantID, roleID uint) error

	// Permission methods
	GetRolePermission(ctx context.Context, roleID uint) (*models.WhatsAppRolePermission, error)
	UpsertRolePermission(ctx context.Context, perm *models.WhatsAppRolePermission) error

	// Action methods
	GetRoleActions(ctx context.Context, roleID uint) ([]models.WhatsAppRoleAction, error)
	UpsertRoleActions(ctx context.Context, roleID uint, actionIDs []uint, checked []int) error
}

type whatsAppRoleRepository struct {
	db *gorm.DB
}

func NewWhatsAppRoleRepository(db *gorm.DB) WhatsAppRoleRepository {
	return &whatsAppRoleRepository{db: db}
}

func (r *whatsAppRoleRepository) FindByID(ctx context.Context, tenantID, roleID uint) (*models.WhatsAppRole, error) {
	var role models.WhatsAppRole
	err := r.db.WithContext(ctx).Where("id = ? AND tenant_id = ?", roleID, tenantID).First(&role).Error
	return &role, err
}

func (r *whatsAppRoleRepository) FindAll(ctx context.Context, tenantID uint) ([]models.WhatsAppRole, error) {
	var roles []models.WhatsAppRole
	err := r.db.WithContext(ctx).Where("tenant_id = ?", tenantID).Order("is_default DESC, name ASC").Find(&roles).Error
	return roles, err
}

func (r *whatsAppRoleRepository) FindByName(ctx context.Context, tenantID uint, name string) (*models.WhatsAppRole, error) {
	var role models.WhatsAppRole
	err := r.db.WithContext(ctx).Where("tenant_id = ? AND name = ?", tenantID, name).First(&role).Error
	return &role, err
}

func (r *whatsAppRoleRepository) FindDefault(ctx context.Context, tenantID uint) (*models.WhatsAppRole, error) {
	var role models.WhatsAppRole
	err := r.db.WithContext(ctx).Where("tenant_id = ? AND is_default = ?", tenantID, true).First(&role).Error
	return &role, err
}

func (r *whatsAppRoleRepository) Create(ctx context.Context, role *models.WhatsAppRole) error {
	return r.withLockedRoles(ctx, role.TenantID, func(tx *gorm.DB, _ []models.WhatsAppRole) error {
		role.ID = 0
		if err := tx.Create(role).Error; err != nil {
			return err
		}
		if !role.IsDefault {
			return nil
		}
		return keepOneDefaultRole(tx, role)
	})
}

func (r *whatsAppRoleRepository) Update(ctx context.Context, tenantID, roleID uint, changes WhatsAppRoleChanges) (*models.WhatsAppRole, error) {
	var role models.WhatsAppRole
	err := r.withLockedRoles(ctx, tenantID, func(tx *gorm.DB, roles []models.WhatsAppRole) error {
		i := slices.IndexFunc(roles, func(role models.WhatsAppRole) bool { return role.ID == roleID })
		if i < 0 {
			return gorm.ErrRecordNotFound
		}
		role = roles[i]
		if changes.Name != nil {
			role.Name = *changes.Name
		}
		if changes.Description != nil {
			role.Description = *changes.Description
		}
		if changes.IsActive != nil {
			role.IsActive = *changes.IsActive
		}
		if changes.IsDefault != nil {
			if role.IsDefault && !*changes.IsDefault {
				return ErrDefaultRoleNeeded
			}
			role.IsDefault = *changes.IsDefault
		}
		if err := tx.Save(&role).Error; err != nil {
			return err
		}
		if !role.IsDefault {
			return nil
		}
		return keepOneDefaultRole(tx, &role)
	})
	if err != nil {
		return nil, err
	}
	return &role, nil
}

// withLockedRoles runs a change of the roles of a workspace alone.
func (r *whatsAppRoleRepository) withLockedRoles(ctx context.Context, tenantID uint, change func(tx *gorm.DB, roles []models.WhatsAppRole) error) error {
	return retryOnDeadlock(func() error {
		return r.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
			var roles []models.WhatsAppRole
			if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).Where("tenant_id = ?", tenantID).Order("id").Find(&roles).Error; err != nil {
				return err
			}
			return change(tx, roles)
		})
	})
}

func keepOneDefaultRole(tx *gorm.DB, role *models.WhatsAppRole) error {
	return tx.Model(&models.WhatsAppRole{}).Where("tenant_id = ? AND id <> ? AND is_default = ?", role.TenantID, role.ID, true).
		Update("is_default", false).Error
}

func (r *whatsAppRoleRepository) Delete(ctx context.Context, tenantID, roleID uint) error {
	return r.withLockedRoles(ctx, tenantID, func(tx *gorm.DB, roles []models.WhatsAppRole) error {
		var role, fallback *models.WhatsAppRole
		for i := range roles {
			if roles[i].ID == roleID {
				role = &roles[i]
			} else if roles[i].IsDefault && fallback == nil {
				fallback = &roles[i]
			}
		}
		if role == nil {
			return gorm.ErrRecordNotFound
		}
		if role.IsDefault {
			return ErrDefaultRoleKept
		}
		var users []models.User
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).Where("whats_app_role_id = ?", roleID).Order("id").Find(&users).Error; err != nil {
			return err
		}
		for i := range users {
			// The owner has no role. Nobody else may lose the restrictions of a role unnoticed.
			var next *uint
			if !models.IsAccountOwner(&users[i]) {
				if fallback == nil {
					return ErrRoleInUse
				}
				next = &fallback.ID
			}
			if err := tx.Model(&models.User{}).Where("id = ?", users[i].ID).Updates(map[string]any{
				"whats_app_role_id": next, "credential_version": gorm.Expr("credential_version + 1"),
			}).Error; err != nil {
				return err
			}
		}
		for _, detail := range []any{&models.WhatsAppRoleAction{}, &models.WhatsAppRolePermission{}} {
			if err := tx.Where("role_id = ?", roleID).Delete(detail).Error; err != nil {
				return err
			}
		}
		return tx.Delete(role).Error
	})
}

func (r *whatsAppRoleRepository) GetRolePermission(ctx context.Context, roleID uint) (*models.WhatsAppRolePermission, error) {
	var perm models.WhatsAppRolePermission
	err := r.db.WithContext(ctx).Where("role_id = ?", roleID).First(&perm).Error
	return &perm, err
}

func (r *whatsAppRoleRepository) UpsertRolePermission(ctx context.Context, perm *models.WhatsAppRolePermission) error {
	return r.db.WithContext(ctx).Save(perm).Error
}

func (r *whatsAppRoleRepository) GetRoleActions(ctx context.Context, roleID uint) ([]models.WhatsAppRoleAction, error) {
	var actions []models.WhatsAppRoleAction
	err := r.db.WithContext(ctx).Preload("Action").Where("role_id = ?", roleID).Find(&actions).Error
	return actions, err
}

func (r *whatsAppRoleRepository) UpsertRoleActions(ctx context.Context, roleID uint, actionIDs []uint, checked []int) error {
	return r.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		// Delete existing role actions
		if err := tx.Where("role_id = ?", roleID).Delete(&models.WhatsAppRoleAction{}).Error; err != nil {
			return err
		}

		// Insert new role actions
		for i, actionID := range actionIDs {
			checkedValue := 0
			if i < len(checked) {
				checkedValue = checked[i]
			}
			roleAction := &models.WhatsAppRoleAction{
				RoleID:   roleID,
				ActionID: actionID,
				Checked:  checkedValue,
			}
			if err := tx.Create(roleAction).Error; err != nil {
				return err
			}
		}

		return nil
	})
}
