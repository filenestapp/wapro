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

var ErrRolePermissionsUnavailable = errors.New("role permissions unavailable")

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
		return nil, ErrRolePermissionsUnavailable
	}
	decoded := decodeRolePermissionSet(perm)
	if decoded.RoleUnavailable {
		return nil, ErrRolePermissionsUnavailable
	}

	dto := &RolePermissionDTO{
		SmartReply:       perm.SmartReply,
		Translate:        perm.Translate,
		Screenshot:       perm.Screenshot,
		QuickReply:       perm.QuickReply,
		MessageFunctions: perm.MessageFunctions,
	}

	dto.Pages = decoded.Pages
	dto.Operations = decoded.Operations

	return dto, nil
}

func (s *whatsAppRoleService) UpdateRolePermissions(ctx context.Context, tenantID, roleID uint, permissions *RolePermissionDTO) error {
	// Verify role belongs to tenant
	_, err := s.roleRepo.FindByID(ctx, tenantID, roleID)
	if err != nil {
		return err
	}

	perm, err := s.roleRepo.GetRolePermission(ctx, roleID)
	if errors.Is(err, gorm.ErrRecordNotFound) {
		perm = &models.WhatsAppRolePermission{RoleID: roleID}
	} else if err != nil || decodeRolePermissionSet(perm).RoleUnavailable {
		// Never overwrite an unreadable row with the editor's defaults.
		return ErrRolePermissionsUnavailable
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
		"dashboard":          true,
		"contacts":           true,
		"bulk-message":       true,
		"message-templates":  true,
		"media-library":      true,
		"call-logs":          true,
		"stats-history":      true,
		"message-stats":      true,
		"knowledge-base":     true,
		"todolist":           true,
		"workflow":           true,
		"message-forwarding": true,
		"ai-analysis":        true,
		"credentials":        true,
		"plugins":            true,
		"settings":           true,
		"destiny":            true,
	}
}

func defaultExtensionOperations() map[string]bool {
	return map[string]bool{
		"contacts:sync":             true,
		"contacts:create":           true,
		"contacts:update":           true,
		"contacts:delete":           true,
		"bulk-message:send":         true,
		"bulk-message:create":       true,
		"message-templates:create":  true,
		"message-templates:update":  true,
		"message-templates:delete":  true,
		"media-library:upload":      true,
		"media-library:delete":      true,
		"call-logs:delete":          true,
		"analytics:export":          true,
		"knowledge-base:create":     true,
		"knowledge-base:update":     true,
		"knowledge-base:delete":     true,
		"todolist:create":           true,
		"todolist:update":           true,
		"todolist:delete":           true,
		"workflow:create":           true,
		"workflow:update":           true,
		"workflow:delete":           true,
		"message-forwarding:update": true,
		"ai-analysis:run":           true,
		"settings:update":           true,
		"credentials:update":        true,
		"plugins:create":            true,
		"plugins:update":            true,
		"plugins:delete":            true,
		"smartReply":                true,
		"translate":                 true,
		"screenshot":                true,
		"quickReply":                true,
		"contactSettings":           true,
		"email":                     true,
		"messageFunctions":          true,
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

// Role catalog keys that a stored role grants only by an explicit true. Auto-forward was added to
// the role catalog after roles had been saved without it (#131); those roles must not gain it
// silently, so a missing key denies it instead of falling back to the catalog default.
var (
	optInRolePageKeys      = map[string]bool{"message-forwarding": true}
	optInRoleOperationKeys = map[string]bool{"message-forwarding:update": true}
)

// decodeRolePermissionSet turns a stored role permission row into a map with every role catalog
// key. Explicit stored keys (including keys outside the catalog) are kept as stored. A missing
// catalog key is denied when it is an opt-in key and otherwise keeps its legacy default (allowed,
// or the legacy columns for operations when no operations JSON was stored).
func decodeRolePermissionSet(perm *models.WhatsAppRolePermission) *ExtensionPermissionSet {
	if perm == nil {
		return unavailableRolePermissions()
	}
	pages, pagesOK := decodeRolePermissionMap(perm.PagesJSON)
	operations, operationsOK := decodeRolePermissionMap(perm.OperationsJSON)
	if !pagesOK || !operationsOK {
		return unavailableRolePermissions()
	}
	if pages == nil {
		pages = map[string]bool{}
	}
	fillRoleCatalogKeys(pages, defaultExtensionPages(), optInRolePageKeys)

	if operations == nil {
		operations = map[string]bool{}
		for k, v := range legacyOperationsFromRolePermission(perm) {
			if !optInRoleOperationKeys[k] {
				operations[k] = v
			}
		}
	}
	fillRoleCatalogKeys(operations, defaultExtensionOperations(), optInRoleOperationKeys)

	return &ExtensionPermissionSet{Pages: pages, Operations: operations}
}

func unavailableRolePermissions() *ExtensionPermissionSet {
	pages, operations := defaultExtensionPages(), defaultExtensionOperations()
	for key := range pages {
		pages[key] = false
	}
	for key := range operations {
		operations[key] = false
	}
	return &ExtensionPermissionSet{RoleUnavailable: true, Pages: pages, Operations: operations}
}

func decodeRolePermissionMap(raw string) (map[string]bool, bool) {
	if raw == "" {
		return nil, true // Legacy row without a JSON column value.
	}
	// Unmarshalling null into a bool would silently accept a corrupted grant.
	var values map[string]*bool
	if err := json.Unmarshal([]byte(raw), &values); err != nil || values == nil {
		return nil, false
	}
	out := make(map[string]bool, len(values))
	for key, value := range values {
		if value == nil {
			return nil, false
		}
		out[key] = *value
	}
	return out, true
}

func fillRoleCatalogKeys(stored, catalog, optIn map[string]bool) {
	for k, def := range catalog {
		if _, ok := stored[k]; ok {
			continue
		}
		stored[k] = def && !optIn[k]
	}
}
