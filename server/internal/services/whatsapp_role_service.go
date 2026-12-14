package services

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"

	"gorm.io/gorm"

	"github.com/wa-plus/wa-plus-extension/server/internal/models"
	"github.com/wa-plus/wa-plus-extension/server/internal/repositories"
)

type WhatsAppRoleDTO struct {
	ID          uint   `json:"id"`
	TenantID    uint   `json:"tenantId"`
	Name        string `json:"name"`
	Description string `json:"description"`
	IsActive    bool   `json:"isActive"`
	IsDefault   bool   `json:"isDefault"`
}

type RolePermissionDTO struct {
	SmartReply       bool            `json:"smartReply"`
	Translate        bool            `json:"translate"`
	Screenshot       bool            `json:"screenshot"`
	QuickReply       bool            `json:"quickReply"`
	MessageFunctions bool            `json:"messageFunctions"`
	Pages            map[string]bool `json:"pages"`
	Operations       map[string]bool `json:"operations"`
}

type RoleActionDTO struct {
	ActionID    uint   `json:"actionId"`
	ActionCode  string `json:"actionCode"`
	Name        string `json:"name"`
	Icon        string `json:"icon"`
	Label       string `json:"label"`
	Description string `json:"description"`
	Checked     int    `json:"checked"`
}

type WhatsAppRoleService interface {
	GetAllRoles(ctx context.Context, tenantID uint) ([]WhatsAppRoleDTO, error)
	GetRole(ctx context.Context, tenantID, roleID uint) (*WhatsAppRoleDTO, error)
	CreateRole(ctx context.Context, tenantID uint, name, description string, isDefault bool) (*WhatsAppRoleDTO, error)
	UpdateRole(ctx context.Context, tenantID, roleID uint, name, description *string, isActive, isDefault *bool) (*WhatsAppRoleDTO, error)
	DeleteRole(ctx context.Context, tenantID, roleID uint) error

	GetRolePermissions(ctx context.Context, tenantID, roleID uint) (*RolePermissionDTO, error)
	UpdateRolePermissions(ctx context.Context, tenantID, roleID uint, permissions *RolePermissionDTO) error

	GetRoleActions(ctx context.Context, tenantID, roleID uint) ([]RoleActionDTO, error)
	UpdateRoleActions(ctx context.Context, tenantID, roleID uint, actionIDs []uint, checked []int) error

	GetDefaultRole(ctx context.Context, tenantID uint) (*WhatsAppRoleDTO, error)
}

type whatsAppRoleService struct {
	roleRepo repositories.WhatsAppRoleRepository
}

func NewWhatsAppRoleService(roleRepo repositories.WhatsAppRoleRepository) WhatsAppRoleService {
	return &whatsAppRoleService{roleRepo: roleRepo}
}

func (s *whatsAppRoleService) GetAllRoles(ctx context.Context, tenantID uint) ([]WhatsAppRoleDTO, error) {
	roles, err := s.roleRepo.FindAll(ctx, tenantID)
	if err != nil {
		return nil, err
	}

	dtos := make([]WhatsAppRoleDTO, len(roles))
	for i, role := range roles {
		dtos[i] = toWhatsAppRoleDTO(&role)
	}

	return dtos, nil
}

func (s *whatsAppRoleService) GetRole(ctx context.Context, tenantID, roleID uint) (*WhatsAppRoleDTO, error) {
	role, err := s.roleRepo.FindByID(ctx, tenantID, roleID)
	if err != nil {
		return nil, err
	}

	dto := toWhatsAppRoleDTO(role)
	return &dto, nil
}

func (s *whatsAppRoleService) CreateRole(ctx context.Context, tenantID uint, name, description string, isDefault bool) (*WhatsAppRoleDTO, error) {
	// Check if role with same name already exists
	existing, err := s.roleRepo.FindByName(ctx, tenantID, name)
	if err != nil && !errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, err
	}
	if existing != nil && existing.ID > 0 {
		return nil, fmt.Errorf("role with name '%s' already exists", name)
	}

	// If this is set as default, unset other defaults
	if isDefault {
		// This should be handled in a transaction, but for simplicity we'll do it here
		defaultRole, err := s.roleRepo.FindDefault(ctx, tenantID)
		if err == nil && defaultRole != nil {
			defaultRole.IsDefault = false
			s.roleRepo.Update(ctx, defaultRole)
		}
	}

	role := &models.WhatsAppRole{
		TenantID:    tenantID,
		Name:        name,
		Description: description,
		IsActive:    true,
		IsDefault:   isDefault,
	}

	if err := s.roleRepo.Create(ctx, role); err != nil {
		return nil, err
	}

	// Create default permissions for the role
	defaultPerms := &models.WhatsAppRolePermission{
		RoleID:           role.ID,
		SmartReply:       true,
		Translate:        true,
		Screenshot:       true,
		QuickReply:       true,
		MessageFunctions: true,
	}
	pagesJSON, _ := json.Marshal(defaultExtensionPages())
	defaultPerms.PagesJSON = string(pagesJSON)
	operationsJSON, _ := json.Marshal(defaultExtensionOperations())
	defaultPerms.OperationsJSON = string(operationsJSON)

	s.roleRepo.UpsertRolePermission(ctx, defaultPerms)

	dto := toWhatsAppRoleDTO(role)
	return &dto, nil
}

func (s *whatsAppRoleService) UpdateRole(ctx context.Context, tenantID, roleID uint, name, description *string, isActive, isDefault *bool) (*WhatsAppRoleDTO, error) {
	role, err := s.roleRepo.FindByID(ctx, tenantID, roleID)
	if err != nil {
		return nil, err
	}

	if name != nil {
		role.Name = *name
	}
	if description != nil {
		role.Description = *description
	}
	if isActive != nil {
		role.IsActive = *isActive
	}
	if isDefault != nil && *isDefault {
		// Unset other defaults
		defaultRole, err := s.roleRepo.FindDefault(ctx, tenantID)
		if err == nil && defaultRole != nil && defaultRole.ID != roleID {
			defaultRole.IsDefault = false
			s.roleRepo.Update(ctx, defaultRole)
		}
		role.IsDefault = true
	} else if isDefault != nil {
		role.IsDefault = false
	}

	if err := s.roleRepo.Update(ctx, role); err != nil {
		return nil, err
	}

	dto := toWhatsAppRoleDTO(role)
	return &dto, nil
}

func (s *whatsAppRoleService) DeleteRole(ctx context.Context, tenantID, roleID uint) error {
	// Check if role exists
	role, err := s.roleRepo.FindByID(ctx, tenantID, roleID)
	if err != nil {
		return err
	}

	// Don't allow deleting default role
	if role.IsDefault {
		return fmt.Errorf("cannot delete default role")
	}

	// Delete role permissions and actions
	s.roleRepo.DeleteRoleActions(ctx, roleID)

	return s.roleRepo.Delete(ctx, tenantID, roleID)
}

func (s *whatsAppRoleService) GetRolePermissions(ctx context.Context, tenantID, roleID uint) (*RolePermissionDTO, error) {
	// Verify role belongs to tenant
	_, err := s.roleRepo.FindByID(ctx, tenantID, roleID)
	if err != nil {
		return nil, err
	}

	perm, err := s.roleRepo.GetRolePermission(ctx, roleID)
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			// Return default permissions
			return &RolePermissionDTO{
				SmartReply:       true,
				Translate:        true,
				Screenshot:       true,
				QuickReply:       true,
				MessageFunctions: true,
				Pages:            defaultExtensionPages(),
				Operations:       defaultExtensionOperations(),
			}, nil
		}
		return nil, err
	}

	dto := &RolePermissionDTO{
		SmartReply:       perm.SmartReply,
		Translate:        perm.Translate,
		Screenshot:       perm.Screenshot,
		QuickReply:       perm.QuickReply,
		MessageFunctions: perm.MessageFunctions,
	}

	// Parse pages JSON
	if perm.PagesJSON != "" {
		json.Unmarshal([]byte(perm.PagesJSON), &dto.Pages)
	}
	if dto.Pages == nil {
		dto.Pages = defaultExtensionPages()
	}
	if perm.OperationsJSON != "" {
		json.Unmarshal([]byte(perm.OperationsJSON), &dto.Operations)
	}
	if dto.Operations == nil {
		dto.Operations = legacyOperationsFromRolePermission(perm)
	}

	return dto, nil
}

func (s *whatsAppRoleService) UpdateRolePermissions(ctx context.Context, tenantID, roleID uint, permissions *RolePermissionDTO) error {
	// Verify role belongs to tenant
	_, err := s.roleRepo.FindByID(ctx, tenantID, roleID)
	if err != nil {
		return err
	}

	perm, err := s.roleRepo.GetRolePermission(ctx, roleID)
	if err != nil && !errors.Is(err, gorm.ErrRecordNotFound) {
		return err
	}

	if perm == nil || perm.ID == 0 {
		perm = &models.WhatsAppRolePermission{RoleID: roleID}
	}

	perm.SmartReply = permissions.SmartReply
	perm.Translate = permissions.Translate
	perm.Screenshot = permissions.Screenshot
	perm.QuickReply = permissions.QuickReply
	perm.MessageFunctions = permissions.MessageFunctions

	if permissions.Pages != nil {
		pagesJSON, _ := json.Marshal(permissions.Pages)
		perm.PagesJSON = string(pagesJSON)
	}
	if permissions.Operations != nil {
		operationsJSON, _ := json.Marshal(permissions.Operations)
		perm.OperationsJSON = string(operationsJSON)
	}

	return s.roleRepo.UpsertRolePermission(ctx, perm)
}

func (s *whatsAppRoleService) GetRoleActions(ctx context.Context, tenantID, roleID uint) ([]RoleActionDTO, error) {
	// Verify role belongs to tenant
	_, err := s.roleRepo.FindByID(ctx, tenantID, roleID)
	if err != nil {
		return nil, err
	}

	roleActions, err := s.roleRepo.GetRoleActions(ctx, roleID)
	if err != nil {
		return nil, err
	}

	dtos := make([]RoleActionDTO, len(roleActions))
	for i, ra := range roleActions {
		dtos[i] = RoleActionDTO{
			ActionID: ra.ActionID,
			Checked:  ra.Checked,
		}
		if ra.Action != nil {
			dtos[i].ActionCode = ra.Action.ActionCode
			dtos[i].Name = ra.Action.Name
			dtos[i].Icon = ra.Action.Icon
			dtos[i].Label = ra.Action.Label
			dtos[i].Description = ra.Action.Description
		}
	}

	return dtos, nil
}

func (s *whatsAppRoleService) UpdateRoleActions(ctx context.Context, tenantID, roleID uint, actionIDs []uint, checked []int) error {
	// Verify role belongs to tenant
	_, err := s.roleRepo.FindByID(ctx, tenantID, roleID)
	if err != nil {
		return err
	}

	return s.roleRepo.UpsertRoleActions(ctx, roleID, actionIDs, checked)
}

func (s *whatsAppRoleService) GetDefaultRole(ctx context.Context, tenantID uint) (*WhatsAppRoleDTO, error) {
	role, err := s.roleRepo.FindDefault(ctx, tenantID)
	if err != nil {
		return nil, err
	}

	dto := toWhatsAppRoleDTO(role)
	return &dto, nil
}

func toWhatsAppRoleDTO(role *models.WhatsAppRole) WhatsAppRoleDTO {
	return WhatsAppRoleDTO{
		ID:          role.ID,
		TenantID:    role.TenantID,
		Name:        role.Name,
		Description: role.Description,
		IsActive:    role.IsActive,
		IsDefault:   role.IsDefault,
	}
}

func defaultExtensionPages() map[string]bool {
	return map[string]bool{
		"dashboard":         true,
		"contacts":          true,
		"bulk-message":      true,
		"message-templates": true,
		"media-library":     true,
		"call-logs":         true,
		"stats-history":     true,
		"message-stats":     true,
		"knowledge-base":    true,
		"todolist":          true,
		"workflow":          true,
		"ai-analysis":       true,
		"credentials":       true,
		"plugins":           true,
		"settings":          true,
		"destiny":           true,
	}
}

func defaultExtensionOperations() map[string]bool {
	return map[string]bool{
		"contacts:sync":            true,
		"contacts:create":          true,
		"contacts:update":          true,
		"contacts:delete":          true,
		"bulk-message:send":        true,
		"bulk-message:create":      true,
		"message-templates:create": true,
		"message-templates:update": true,
		"message-templates:delete": true,
		"media-library:upload":     true,
		"media-library:delete":     true,
		"call-logs:delete":         true,
		"analytics:export":         true,
		"knowledge-base:create":    true,
		"knowledge-base:update":    true,
		"knowledge-base:delete":    true,
		"todolist:create":          true,
		"todolist:update":          true,
		"todolist:delete":          true,
		"workflow:create":          true,
		"workflow:update":          true,
		"workflow:delete":          true,
		"ai-analysis:run":          true,
		"settings:update":          true,
		"credentials:update":       true,
		"plugins:create":           true,
		"plugins:update":           true,
		"plugins:delete":           true,
		"smartReply":               true,
		"translate":                true,
		"screenshot":               true,
		"quickReply":               true,
		"contactSettings":          true,
		"email":                    true,
		"messageFunctions":         true,
	}
}

func legacyOperationsFromRolePermission(perm *models.WhatsAppRolePermission) map[string]bool {
	operations := defaultExtensionOperations()
	operations["smartReply"] = perm.SmartReply
	operations["translate"] = perm.Translate
	operations["screenshot"] = perm.Screenshot
	operations["quickReply"] = perm.QuickReply
	operations["messageFunctions"] = perm.MessageFunctions
	operations["contactSettings"] = perm.MessageFunctions
	operations["email"] = perm.MessageFunctions
	return operations
}
