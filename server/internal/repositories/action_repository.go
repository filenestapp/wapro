package repositories

import (
	"context"
	"errors"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"

	"github.com/wa-plus/wa-plus-extension/server/internal/models"
)

type ActionRepository interface {
	// CommonAction CRUD operations
	ListActions(ctx context.Context, page, pageSize int) ([]models.CommonAction, int64, error)
	FindActionByID(ctx context.Context, id uint) (*models.CommonAction, error)
	FindActionByActionID(ctx context.Context, actionID string) (*models.CommonAction, error)
	CreateAction(ctx context.Context, action *models.CommonAction) error
	UpdateAction(ctx context.Context, action *models.CommonAction) error
	DeleteAction(ctx context.Context, id uint) error

	SeedRolesForEmptyTenants(ctx context.Context, roles []models.WhatsAppRole, codes map[string][]string) error

	// WhatsAppRole CRUD operations
	ListRoles(ctx context.Context, page, pageSize int) ([]models.WhatsAppRole, int64, error)
	FindRoleByID(ctx context.Context, id uint) (*models.WhatsAppRole, error)
	FindRoleByName(ctx context.Context, name string) (*models.WhatsAppRole, error)
	CreateRole(ctx context.Context, role *models.WhatsAppRole) error
	UpdateRole(ctx context.Context, role *models.WhatsAppRole) error
	DeleteRole(ctx context.Context, id uint) error

	// UserWhatsAppRole operations
	GetUserRoles(ctx context.Context, userID uint) ([]models.WhatsAppRole, error)
	AssignRoleToUser(ctx context.Context, userID, roleID uint) error
	RemoveRoleFromUser(ctx context.Context, userID, roleID uint) error
	GetUsersInRole(ctx context.Context, roleID uint) ([]models.User, error)

	// WhatsAppRoleAction operations
	GetRoleActions(ctx context.Context, roleID uint) ([]models.CommonAction, error)
	GetRoleActionsWithChecked(ctx context.Context, roleID uint) ([]models.WhatsAppRoleAction, error)
	AssignActionToRole(ctx context.Context, roleID, actionID uint, checked int) error
	RemoveActionFromRole(ctx context.Context, roleID, actionID uint) error
	UpdateRoleActionChecked(ctx context.Context, roleID, actionID uint, checked int) error

	// User-based action retrieval
	GetUserActions(ctx context.Context, userID uint) ([]models.CommonAction, error)
	GetUserActionsWithChecked(ctx context.Context, userID uint) ([]models.WhatsAppRoleAction, error)
}

type actionRepository struct {
	db *gorm.DB
}

func NewActionRepository(db *gorm.DB) ActionRepository {
	return &actionRepository{db: db}
}

// CommonAction CRUD operations

func (r *actionRepository) ListActions(ctx context.Context, page, pageSize int) ([]models.CommonAction, int64, error) {
	var actions []models.CommonAction
	var total int64

	// Get total count
	if err := r.db.WithContext(ctx).Model(&models.CommonAction{}).Where("is_active = ?", true).Count(&total).Error; err != nil {
		return nil, 0, err
	}

	// Calculate offset
	offset := (page - 1) * pageSize

	// Get paginated results
	if err := r.db.WithContext(ctx).
		Where("is_active = ?", true).
		Order("priority ASC, created_at ASC").
		Offset(offset).
		Limit(pageSize).
		Find(&actions).Error; err != nil {
		return nil, 0, err
	}

	return actions, total, nil
}

func (r *actionRepository) FindActionByID(ctx context.Context, id uint) (*models.CommonAction, error) {
	var action models.CommonAction
	if err := r.db.WithContext(ctx).Where("id = ? AND is_active = ?", id, true).First(&action).Error; err != nil {
		return nil, err
	}
	return &action, nil
}

func (r *actionRepository) FindActionByActionID(ctx context.Context, actionID string) (*models.CommonAction, error) {
	var action models.CommonAction
	if err := r.db.WithContext(ctx).Where("action_id = ? AND is_active = ?", actionID, true).First(&action).Error; err != nil {
		return nil, err
	}
	return &action, nil
}

func (r *actionRepository) CreateAction(ctx context.Context, action *models.CommonAction) error {
	return r.db.WithContext(ctx).Create(action).Error
}

func (r *actionRepository) UpdateAction(ctx context.Context, action *models.CommonAction) error {
	return r.db.WithContext(ctx).Save(action).Error
}

func (r *actionRepository) DeleteAction(ctx context.Context, id uint) error {
	return r.db.WithContext(ctx).Model(&models.CommonAction{}).Where("id = ?", id).Update("is_active", false).Error
}

// WhatsAppRole CRUD operations

func (r *actionRepository) ListRoles(ctx context.Context, page, pageSize int) ([]models.WhatsAppRole, int64, error) {
	var roles []models.WhatsAppRole
	var total int64

	// Get total count
	if err := r.db.WithContext(ctx).Model(&models.WhatsAppRole{}).Where("is_active = ?", true).Count(&total).Error; err != nil {
		return nil, 0, err
	}

	// Calculate offset
	offset := (page - 1) * pageSize

	// Get paginated results
	if err := r.db.WithContext(ctx).
		Where("is_active = ?", true).
		Order("created_at ASC").
		Offset(offset).
		Limit(pageSize).
		Find(&roles).Error; err != nil {
		return nil, 0, err
	}

	return roles, total, nil
}

func (r *actionRepository) FindRoleByID(ctx context.Context, id uint) (*models.WhatsAppRole, error) {
	var role models.WhatsAppRole
	if err := r.db.WithContext(ctx).Where("id = ? AND is_active = ?", id, true).First(&role).Error; err != nil {
		return nil, err
	}
	return &role, nil
}

func (r *actionRepository) FindRoleByName(ctx context.Context, name string) (*models.WhatsAppRole, error) {
	var role models.WhatsAppRole
	if err := r.db.WithContext(ctx).Where("name = ? AND is_active = ?", name, true).First(&role).Error; err != nil {
		return nil, err
	}
	return &role, nil
}

func (r *actionRepository) CreateRole(ctx context.Context, role *models.WhatsAppRole) error {
	return r.db.WithContext(ctx).Create(role).Error
}

func (r *actionRepository) UpdateRole(ctx context.Context, role *models.WhatsAppRole) error {
	return r.db.WithContext(ctx).Save(role).Error
}

func (r *actionRepository) DeleteRole(ctx context.Context, id uint) error {
	return r.db.WithContext(ctx).Model(&models.WhatsAppRole{}).Where("id = ?", id).Update("is_active", false).Error
}

// UserWhatsAppRole operations

func (r *actionRepository) GetUserRoles(ctx context.Context, userID uint) ([]models.WhatsAppRole, error) {
	var roles []models.WhatsAppRole
	if err := r.db.WithContext(ctx).
		Table("whatsapp_roles").
		Select("whatsapp_roles.*").
		Joins("JOIN user_whatsapp_roles ON whatsapp_roles.id = user_whatsapp_roles.role_id").
		Where("user_whatsapp_roles.user_id = ? AND whatsapp_roles.is_active = ?", userID, true).
		Find(&roles).Error; err != nil {
		return nil, err
	}
	return roles, nil
}

func (r *actionRepository) AssignRoleToUser(ctx context.Context, userID, roleID uint) error {
	userRole := &models.UserWhatsAppRole{
		UserID: userID,
		RoleID: roleID,
	}
	return r.db.WithContext(ctx).FirstOrCreate(userRole, userRole).Error
}

func (r *actionRepository) RemoveRoleFromUser(ctx context.Context, userID, roleID uint) error {
	return r.db.WithContext(ctx).Where("user_id = ? AND role_id = ?", userID, roleID).Delete(&models.UserWhatsAppRole{}).Error
}

func (r *actionRepository) GetUsersInRole(ctx context.Context, roleID uint) ([]models.User, error) {
	var users []models.User
	if err := r.db.WithContext(ctx).
		Table("users").
		Select("users.*").
		Joins("JOIN user_whatsapp_roles ON users.id = user_whatsapp_roles.user_id").
		Where("user_whatsapp_roles.role_id = ?", roleID).
		Find(&users).Error; err != nil {
		return nil, err
	}
	return users, nil
}

// WhatsAppRoleAction operations

func (r *actionRepository) GetRoleActions(ctx context.Context, roleID uint) ([]models.CommonAction, error) {
	var actions []models.CommonAction
	if err := r.db.WithContext(ctx).
		Table("common_actions").
		Select("common_actions.*").
		Joins("JOIN whatsapp_role_actions ON common_actions.id = whatsapp_role_actions.action_id").
		Where("whatsapp_role_actions.role_id = ? AND common_actions.is_active = ?", roleID, true).
		Order("common_actions.priority ASC, common_actions.created_at ASC").
		Find(&actions).Error; err != nil {
		return nil, err
	}
	return actions, nil
}

func (r *actionRepository) GetRoleActionsWithChecked(ctx context.Context, roleID uint) ([]models.WhatsAppRoleAction, error) {
	var roleActions []models.WhatsAppRoleAction
	if err := r.db.WithContext(ctx).
		Preload("Action").
		Where("role_id = ?", roleID).
		Joins("JOIN common_actions ON common_actions.id = whatsapp_role_actions.action_id AND common_actions.is_active = ?", true).
		Order("common_actions.priority ASC, common_actions.created_at ASC").
		Find(&roleActions).Error; err != nil {
		return nil, err
	}
	return roleActions, nil
}

func (r *actionRepository) AssignActionToRole(ctx context.Context, roleID, actionID uint, checked int) error {
	roleAction := &models.WhatsAppRoleAction{
		RoleID:   roleID,
		ActionID: actionID,
		Checked:  checked,
	}
	return r.db.WithContext(ctx).Create(roleAction).Error
}

func (r *actionRepository) RemoveActionFromRole(ctx context.Context, roleID, actionID uint) error {
	return r.db.WithContext(ctx).Where("role_id = ? AND action_id = ?", roleID, actionID).Delete(&models.WhatsAppRoleAction{}).Error
}

func (r *actionRepository) UpdateRoleActionChecked(ctx context.Context, roleID, actionID uint, checked int) error {
	return r.db.WithContext(ctx).Model(&models.WhatsAppRoleAction{}).
		Where("role_id = ? AND action_id = ?", roleID, actionID).
		Update("checked", checked).Error
}

// User-based action retrieval

func (r *actionRepository) GetUserActions(ctx context.Context, userID uint) ([]models.CommonAction, error) {
	var actions []models.CommonAction
	if err := r.db.WithContext(ctx).
		Table("common_actions").
		Select("DISTINCT common_actions.*").
		Joins("JOIN whatsapp_role_actions ON common_actions.id = whatsapp_role_actions.action_id").
		Joins("JOIN user_whatsapp_roles ON whatsapp_role_actions.role_id = user_whatsapp_roles.role_id").
		Where("user_whatsapp_roles.user_id = ? AND common_actions.is_active = ?", userID, true).
		Order("common_actions.priority ASC, common_actions.created_at ASC").
		Find(&actions).Error; err != nil {
		return nil, err
	}
	return actions, nil
}

func (r *actionRepository) GetUserActionsWithChecked(ctx context.Context, userID uint) ([]models.WhatsAppRoleAction, error) {
	var roleActions []models.WhatsAppRoleAction
	if err := r.db.WithContext(ctx).
		Preload("Action").
		Preload("Role").
		Joins("JOIN user_whatsapp_roles ON whatsapp_role_actions.role_id = user_whatsapp_roles.role_id").
		Joins("JOIN common_actions ON common_actions.id = whatsapp_role_actions.action_id AND common_actions.is_active = ?", true).
		Where("user_whatsapp_roles.user_id = ?", userID).
		Order("common_actions.priority ASC, common_actions.created_at ASC").
		Find(&roleActions).Error; err != nil {
		return nil, err
	}
	return roleActions, nil
}

// SeedRolesForEmptyTenants initializes only active, unconfigured workspaces.
// A partial or customized role set is administrator-owned. Never repair it
// by assigning additional permissions or replacing its default.
func (r *actionRepository) SeedRolesForEmptyTenants(ctx context.Context, roles []models.WhatsAppRole, codes map[string][]string) error {
	db := r.db.WithContext(ctx)
	var tenants []uint
	if err := db.Model(&models.Tenant{}).
		Where("is_active = ? AND NOT EXISTS (SELECT 1 FROM whatsapp_roles WHERE tenant_id = tenants.id)", true).
		Order("id").Pluck("id", &tenants).Error; err != nil {
		return err
	}
	if len(tenants) == 0 {
		return nil
	}
	var actions []models.CommonAction
	if err := db.Select("id", "action_id").Where("is_active = ?", true).Find(&actions).Error; err != nil {
		return err
	}
	actionIDs := make(map[string]uint, len(actions))
	for _, action := range actions {
		actionIDs[action.ActionCode] = action.ID
	}

	for _, tenantID := range tenants {
		err := db.Transaction(func(tx *gorm.DB) error {
			// Serialize concurrent startup runs and recheck after acquiring the lock.
			var tenant models.Tenant
			err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).Select("id").
				Where("id = ? AND is_active = ?", tenantID, true).Take(&tenant).Error
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return nil
			}
			if err != nil {
				return err
			}
			var count int64
			if err := tx.Model(&models.WhatsAppRole{}).Where("tenant_id = ?", tenantID).Count(&count).Error; err != nil {
				return err
			}
			if count > 0 {
				return nil
			}
			var grants []models.WhatsAppRoleAction
			for _, role := range roles {
				role.TenantID = tenantID
				if err := tx.Create(&role).Error; err != nil {
					return err
				}
				for _, code := range codes[role.Name] {
					if id, ok := actionIDs[code]; ok {
						grants = append(grants, models.WhatsAppRoleAction{RoleID: role.ID, ActionID: id, Checked: 1})
					}
				}
			}
			if len(grants) == 0 {
				return nil
			}
			return tx.Create(&grants).Error
		})
		if err != nil {
			return err
		}
	}
	return nil
}
