package repositories

import (
	"context"

	"gorm.io/gorm"

	"github.com/wa-plus/wa-plus-extension/server/internal/models"
)

type WhatsAppRoleRepository interface {
	FindByID(ctx context.Context, tenantID, roleID uint) (*models.WhatsAppRole, error)
	FindAll(ctx context.Context, tenantID uint) ([]models.WhatsAppRole, error)
	FindByName(ctx context.Context, tenantID uint, name string) (*models.WhatsAppRole, error)
	FindDefault(ctx context.Context, tenantID uint) (*models.WhatsAppRole, error)
	Create(ctx context.Context, role *models.WhatsAppRole) error
	Update(ctx context.Context, role *models.WhatsAppRole) error
	Delete(ctx context.Context, tenantID, roleID uint) error

	// Permission methods
	GetRolePermission(ctx context.Context, roleID uint) (*models.WhatsAppRolePermission, error)
	UpsertRolePermission(ctx context.Context, perm *models.WhatsAppRolePermission) error

	// Action methods
	GetRoleActions(ctx context.Context, roleID uint) ([]models.WhatsAppRoleAction, error)
	UpsertRoleActions(ctx context.Context, roleID uint, actionIDs []uint, checked []int) error
	DeleteRoleActions(ctx context.Context, roleID uint) error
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
	return r.db.WithContext(ctx).Where("id = ? AND tenant_id = ?", roleID, tenantID).Delete(&models.WhatsAppRole{}).Error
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

func (r *whatsAppRoleRepository) DeleteRoleActions(ctx context.Context, roleID uint) error {
	return r.db.WithContext(ctx).Where("role_id = ?", roleID).Delete(&models.WhatsAppRoleAction{}).Error
}