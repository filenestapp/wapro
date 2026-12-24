package repositories

import (
	"context"
	"errors"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"

	"github.com/wa-plus/wa-plus-extension/server/internal/models"
)

var (
	// ErrDefaultRoleKept refuses to delete the default role: new seats would get no role, which
	// means no restrictions.
	ErrDefaultRoleKept = errors.New("The default WhatsApp role cannot be deleted. Make another role the default first")
	// ErrRoleInUse refuses to delete a role whose users have no default role to fall back to.
	ErrRoleInUse = errors.New("WhatsApp users still have this role and the workspace has no default role. Give them another role first")
)

type WhatsAppRoleRepository interface {
	FindByID(ctx context.Context, tenantID, roleID uint) (*models.WhatsAppRole, error)
	FindAll(ctx context.Context, tenantID uint) ([]models.WhatsAppRole, error)
	FindByName(ctx context.Context, tenantID uint, name string) (*models.WhatsAppRole, error)
	FindDefault(ctx context.Context, tenantID uint) (*models.WhatsAppRole, error)
	Create(ctx context.Context, role *models.WhatsAppRole) error
	Update(ctx context.Context, role *models.WhatsAppRole) error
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
	return r.db.WithContext(ctx).Create(role).Error
}

func (r *whatsAppRoleRepository) Update(ctx context.Context, role *models.WhatsAppRole) error {
	return r.db.WithContext(ctx).Save(role).Error
}

func (r *whatsAppRoleRepository) Delete(ctx context.Context, tenantID, roleID uint) error {
	return retryOnDeadlock(func() error {
		return r.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
			lock := clause.Locking{Strength: "UPDATE"}
			var roles []models.WhatsAppRole
			if err := tx.Clauses(lock).Where("tenant_id = ?", tenantID).Order("id").Find(&roles).Error; err != nil {
				return err
			}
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
			if err := tx.Clauses(lock).Where("whats_app_role_id = ?", roleID).Order("id").Find(&users).Error; err != nil {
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
