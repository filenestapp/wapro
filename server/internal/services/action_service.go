package services

import (
	"context"
	"errors"

	"gorm.io/gorm"

	"github.com/wa-plus/wa-plus-extension/server/internal/models"
	"github.com/wa-plus/wa-plus-extension/server/internal/repositories"
)

var (
	ErrActionNotFound = errors.New("action not found")
	ErrRoleNotFound   = errors.New("role not found")
)

type ActionService interface {
	// CommonAction management
	ListActions(ctx context.Context, page, pageSize int) ([]models.CommonAction, int64, error)
	GetAction(ctx context.Context, id uint) (*models.CommonAction, error)
	GetActionByActionID(ctx context.Context, actionID string) (*models.CommonAction, error)
	CreateAction(ctx context.Context, action *models.CommonAction) error
	UpdateAction(ctx context.Context, action *models.CommonAction) error
	DeleteAction(ctx context.Context, id uint) error

	// WhatsAppRole management
	ListRoles(ctx context.Context, page, pageSize int) ([]models.WhatsAppRole, int64, error)
	GetRole(ctx context.Context, id uint) (*models.WhatsAppRole, error)
	GetRoleByName(ctx context.Context, name string) (*models.WhatsAppRole, error)
	CreateRole(ctx context.Context, role *models.WhatsAppRole) error
	UpdateRole(ctx context.Context, role *models.WhatsAppRole) error
	DeleteRole(ctx context.Context, id uint) error

	// User role assignment
	GetUserRoles(ctx context.Context, userID uint) ([]models.WhatsAppRole, error)
	AssignRoleToUser(ctx context.Context, userID, roleID uint) error
	RemoveRoleFromUser(ctx context.Context, userID, roleID uint) error
	GetUsersInRole(ctx context.Context, roleID uint) ([]models.User, error)

	// Role action assignment
	GetRoleActions(ctx context.Context, roleID uint) ([]models.CommonAction, error)
	GetRoleActionsWithChecked(ctx context.Context, roleID uint) ([]models.WhatsAppRoleAction, error)
	AssignActionToRole(ctx context.Context, roleID, actionID uint, checked int) error
	RemoveActionFromRole(ctx context.Context, roleID, actionID uint) error
	UpdateRoleActionChecked(ctx context.Context, roleID, actionID uint, checked int) error

	// User action retrieval (role-based)
	GetUserActions(ctx context.Context, userID uint) ([]models.CommonAction, error)
	GetUserActionsWithChecked(ctx context.Context, userID uint) ([]models.WhatsAppRoleAction, error)

	// Initialize default data
	SeedDefaultActions(ctx context.Context) error
	SeedDefaultRoles(ctx context.Context) error
}

type actionService struct {
	repo repositories.ActionRepository
}

func NewActionService(repo repositories.ActionRepository) ActionService {
	return &actionService{repo: repo}
}

// CommonAction management

func (s *actionService) ListActions(ctx context.Context, page, pageSize int) ([]models.CommonAction, int64, error) {
	return s.repo.ListActions(ctx, page, pageSize)
}

func (s *actionService) GetAction(ctx context.Context, id uint) (*models.CommonAction, error) {
	action, err := s.repo.FindActionByID(ctx, id)
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, ErrActionNotFound
		}
		return nil, err
	}
	return action, nil
}

func (s *actionService) GetActionByActionID(ctx context.Context, actionID string) (*models.CommonAction, error) {
	action, err := s.repo.FindActionByActionID(ctx, actionID)
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, ErrActionNotFound
		}
		return nil, err
	}
	return action, nil
}

func (s *actionService) CreateAction(ctx context.Context, action *models.CommonAction) error {
	return s.repo.CreateAction(ctx, action)
}

func (s *actionService) UpdateAction(ctx context.Context, action *models.CommonAction) error {
	return s.repo.UpdateAction(ctx, action)
}

func (s *actionService) DeleteAction(ctx context.Context, id uint) error {
	return s.repo.DeleteAction(ctx, id)
}

// WhatsAppRole management

func (s *actionService) ListRoles(ctx context.Context, page, pageSize int) ([]models.WhatsAppRole, int64, error) {
	return s.repo.ListRoles(ctx, page, pageSize)
}

func (s *actionService) GetRole(ctx context.Context, id uint) (*models.WhatsAppRole, error) {
	role, err := s.repo.FindRoleByID(ctx, id)
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, ErrRoleNotFound
		}
		return nil, err
	}
	return role, nil
}

func (s *actionService) GetRoleByName(ctx context.Context, name string) (*models.WhatsAppRole, error) {
	role, err := s.repo.FindRoleByName(ctx, name)
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, ErrRoleNotFound
		}
		return nil, err
	}
	return role, nil
}

func (s *actionService) CreateRole(ctx context.Context, role *models.WhatsAppRole) error {
	return s.repo.CreateRole(ctx, role)
}

func (s *actionService) UpdateRole(ctx context.Context, role *models.WhatsAppRole) error {
	return s.repo.UpdateRole(ctx, role)
}

func (s *actionService) DeleteRole(ctx context.Context, id uint) error {
	return s.repo.DeleteRole(ctx, id)
}

// User role assignment

func (s *actionService) GetUserRoles(ctx context.Context, userID uint) ([]models.WhatsAppRole, error) {
	return s.repo.GetUserRoles(ctx, userID)
}

func (s *actionService) AssignRoleToUser(ctx context.Context, userID, roleID uint) error {
	return s.repo.AssignRoleToUser(ctx, userID, roleID)
}

func (s *actionService) RemoveRoleFromUser(ctx context.Context, userID, roleID uint) error {
	return s.repo.RemoveRoleFromUser(ctx, userID, roleID)
}

func (s *actionService) GetUsersInRole(ctx context.Context, roleID uint) ([]models.User, error) {
	return s.repo.GetUsersInRole(ctx, roleID)
}

// Role action assignment

func (s *actionService) GetRoleActions(ctx context.Context, roleID uint) ([]models.CommonAction, error) {
	return s.repo.GetRoleActions(ctx, roleID)
}

func (s *actionService) GetRoleActionsWithChecked(ctx context.Context, roleID uint) ([]models.WhatsAppRoleAction, error) {
	return s.repo.GetRoleActionsWithChecked(ctx, roleID)
}

func (s *actionService) AssignActionToRole(ctx context.Context, roleID, actionID uint, checked int) error {
	return s.repo.AssignActionToRole(ctx, roleID, actionID, checked)
}

func (s *actionService) RemoveActionFromRole(ctx context.Context, roleID, actionID uint) error {
	return s.repo.RemoveActionFromRole(ctx, roleID, actionID)
}

func (s *actionService) UpdateRoleActionChecked(ctx context.Context, roleID, actionID uint, checked int) error {
	return s.repo.UpdateRoleActionChecked(ctx, roleID, actionID, checked)
}

// User action retrieval (role-based)

func (s *actionService) GetUserActions(ctx context.Context, userID uint) ([]models.CommonAction, error) {
	return s.repo.GetUserActions(ctx, userID)
}

func (s *actionService) GetUserActionsWithChecked(ctx context.Context, userID uint) ([]models.WhatsAppRoleAction, error) {
	return s.repo.GetUserActionsWithChecked(ctx, userID)
}

// Initialize default data

func (s *actionService) SeedDefaultActions(ctx context.Context) error {
	defaultActions := []models.CommonAction{
		{
			ActionCode:  "copy",
			Name:        "Copy",
			Action:      "",
			Icon:        "Copy",
			Label:       "Copy Text",
			Description: "Enable copy functionality",
			Priority:    1,
			IsActive:    true,
		},
		{
			ActionCode:  "translate",
			Name:        "Translate",
			Action:      "",
			Icon:        "Languages",
			Label:       "Translate",
			Description: "Enable translation functionality",
			Priority:    2,
			IsActive:    true,
		},
		{
			ActionCode:  "summarize",
			Name:        "Summarize",
			Action:      "",
			Icon:        "FileText",
			Label:       "Summarize",
			Description: "Enable content summarization",
			Priority:    3,
			IsActive:    true,
		},
		{
			ActionCode:  "email",
			Name:        "Email",
			Action:      "",
			Icon:        "Mail",
			Label:       "Email",
			Description: "Enable email functionality",
			Priority:    4,
			IsActive:    true,
		},
		{
			ActionCode:  "todo",
			Name:        "Todo",
			Action:      "",
			Icon:        "ListTodo",
			Label:       "Todo",
			Description: "Add message to Todo list",
			Priority:    6,
			IsActive:    true,
		},
		{
			ActionCode:  "zoho",
			Name:        "Zoho",
			Action:      "",
			Icon:        "ContactIcon",
			Label:       "Zoho",
			Description: "Enable Zoho functionality",
			Priority:    7,
			IsActive:    true,
		},
	}

	for _, action := range defaultActions {
		// Check if action already exists
		existing, err := s.repo.FindActionByActionID(ctx, action.ActionCode)
		if err != nil && !errors.Is(err, gorm.ErrRecordNotFound) {
			return err
		}
		if existing != nil {
			continue // Skip if already exists
		}

		if err := s.repo.CreateAction(ctx, &action); err != nil {
			return err
		}
	}

	return nil
}

func (s *actionService) SeedDefaultRoles(ctx context.Context) error {
	defaultRoles := []models.WhatsAppRole{
		{
			Name:        "basic",
			Description: "Basic user with limited actions",
			IsActive:    true,
			IsDefault:   true,
		},
		{
			Name:        "standard",
			Description: "Standard user with most actions",
			IsActive:    true,
			IsDefault:   false,
		},
		{
			Name:        "premium",
			Description: "Premium user with all actions",
			IsActive:    true,
			IsDefault:   false,
		},
		{
			Name:        "admin",
			Description: "Administrator with all permissions",
			IsActive:    true,
			IsDefault:   false,
		},
	}

	for _, role := range defaultRoles {
		// Check if role already exists
		existing, err := s.repo.FindRoleByName(ctx, role.Name)
		if err != nil && !errors.Is(err, gorm.ErrRecordNotFound) {
			return err
		}
		if existing != nil {
			continue // Skip if already exists
		}

		if err := s.repo.CreateRole(ctx, &role); err != nil {
			return err
		}

		// Assign actions to roles
		if err := s.assignDefaultActionsToRole(ctx, role.Name); err != nil {
			return err
		}
	}

	return nil
}

func (s *actionService) assignDefaultActionsToRole(ctx context.Context, roleName string) error {
	// Get all actions (page 1, large page size to get all)
	actions, _, err := s.repo.ListActions(ctx, 1, 1000)
	if err != nil {
		return err
	}

	// Get the role
	role, err := s.repo.FindRoleByName(ctx, roleName)
	if err != nil {
		return err
	}

	// Define default action assignments for each role
	roleActionMap := map[string][]string{
		"basic": {"copy", "translate"},
		"standard": {"copy", "translate", "summarize", "todo"},
		"premium": {"copy", "translate", "summarize", "email", "todo", "zoho"},
		"admin": {"copy", "translate", "summarize", "email", "todo", "zoho"},
	}

	allowedActions, exists := roleActionMap[roleName]
	if !exists {
		return nil // No default actions for this role
	}

	for _, action := range actions {
		checked := 0
		for _, allowedAction := range allowedActions {
			if action.ActionCode == allowedAction {
				checked = 1
				break
			}
		}

		// Only assign if action is allowed for this role
		if checked == 1 {
			if err := s.repo.AssignActionToRole(ctx, role.ID, action.ID, checked); err != nil {
				return err
			}
		}
	}

	return nil
}