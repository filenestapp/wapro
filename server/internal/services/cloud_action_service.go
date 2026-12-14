package services

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"

	"gorm.io/gorm"

	"github.com/wa-plus/wa-plus-extension/server/internal/models"
	"github.com/wa-plus/wa-plus-extension/server/internal/repositories"
)

var (
	ErrCloudActionNotFound = errors.New("error.actions.notFound")
	ErrActionInvalidInput  = errors.New("error.actions.invalidInput")
	ErrActionMissingID     = errors.New("error.actions.missingId")
)

type CloudActionDTO struct {
	ID          string    `json:"id"`
	Name        string    `json:"name"`
	Action      string    `json:"action"`
	Checked     int       `json:"checked"`
	Icon        string    `json:"icon"`
	Label       string    `json:"label"`
	Description string    `json:"description"`
	IsDefault   bool      `json:"isDefault"`
	Priority    int       `json:"priority"`
	UpdatedAt   time.Time `json:"updatedAt"`
	Version     uint      `json:"version"`
	Source      string    `json:"source"`
	Deleted     bool      `json:"deleted"`
}

type CloudActionUpsert = CloudActionDTO

type CloudActionSyncResult struct {
	Synced    []CloudActionDTO `json:"synced"`
	Conflicts []CloudActionDTO `json:"conflicts"`
}

type CloudActionService interface {
	// Sync operations
	Pull(ctx context.Context, tenant *models.Tenant, since time.Time) ([]CloudActionDTO, error)
	Push(ctx context.Context, tenant *models.Tenant, user *models.User, inputs []CloudActionUpsert) (CloudActionSyncResult, error)

	// CRUD operations (tenant-based)
	ListActions(ctx context.Context, tenant *models.Tenant) ([]models.CloudAction, error)
	GetAction(ctx context.Context, tenant *models.Tenant, actionID string) (*models.CloudAction, error)
	CreateAction(ctx context.Context, tenant *models.Tenant, input CreateActionInput) (*models.CloudAction, error)
	UpdateAction(ctx context.Context, tenant *models.Tenant, actionID string, input UpdateActionInput) (*models.CloudAction, error)
	DeleteAction(ctx context.Context, tenant *models.Tenant, actionID string) error

	// User-based methods (optimized)
	ListActionsByUser(ctx context.Context, user *models.User) ([]models.CloudAction, error)
	GetActionByUser(ctx context.Context, user *models.User, actionID string) (*models.CloudAction, error)
	CreateActionByUser(ctx context.Context, user *models.User, input CreateActionInput) (*models.CloudAction, error)
	UpdateActionByUser(ctx context.Context, user *models.User, actionID string, input UpdateActionInput) (*models.CloudAction, error)
	DeleteActionByUser(ctx context.Context, user *models.User, actionID string) error

	// Sync operations (user-based)
	PullByUser(ctx context.Context, user *models.User, since time.Time) ([]CloudActionDTO, error)
	PushByUser(ctx context.Context, user *models.User, inputs []CloudActionUpsert) (CloudActionSyncResult, error)

	// Default actions management
	GetDefaultActions(ctx context.Context) ([]CloudActionDTO, error)
	SeedDefaultActions(ctx context.Context) error
}

type CreateActionInput struct {
	ActionID    string
	Name        string
	Action      string
	Checked     int
	Icon        string
	Label       string
	Description string
	Priority    int
}

type UpdateActionInput struct {
	Name        *string
	Action      *string
	Checked     *int
	Icon        *string
	Label       *string
	Description *string
	Priority    *int
	Version     *uint
}

type cloudActionService struct {
	actions repositories.CloudActionRepository
}

func NewCloudActionService(repo repositories.CloudActionRepository) CloudActionService {
	return &cloudActionService{actions: repo}
}

func (s *cloudActionService) Pull(ctx context.Context, tenant *models.Tenant, since time.Time) ([]CloudActionDTO, error) {
	records, err := s.actions.ListSince(ctx, tenant.ID, since)
	if err != nil {
		return nil, err
	}

	dtos := make([]CloudActionDTO, 0, len(records))
	for i := range records {
		dto := makeActionDTO(&records[i])
		dtos = append(dtos, dto)
	}
	return dtos, nil
}

func (s *cloudActionService) Push(ctx context.Context, tenant *models.Tenant, user *models.User, inputs []CloudActionUpsert) (CloudActionSyncResult, error) {
	result := CloudActionSyncResult{
		Synced:    make([]CloudActionDTO, 0),
		Conflicts: make([]CloudActionDTO, 0),
	}

	for _, input := range inputs {
		if strings.TrimSpace(input.ID) == "" {
			continue
		}

		existing, err := s.actions.FindByActionID(ctx, tenant.ID, input.ID)
		if err != nil && !errors.Is(err, gorm.ErrRecordNotFound) {
			return result, err
		}

		if existing == nil || errors.Is(err, gorm.ErrRecordNotFound) {
			// Create new action
			if input.Deleted {
				continue
			}

			action := &models.CloudAction{
				TenantID:      tenant.ID,
				UserID:        user.ID,
				ActionID:      input.ID,
				Name:          input.Name,
				Action:        input.Action,
				Checked:       input.Checked,
				Icon:          input.Icon,
				Label:         input.Label,
				Description:   input.Description,
				IsDefault:     input.IsDefault,
				Priority:      input.Priority,
				Version:       input.Version,
				DataUpdatedAt: input.UpdatedAt,
				Source:        "client",
				IsDeleted:     input.Deleted,
			}

			if err := s.actions.Create(ctx, action); err != nil {
				return result, err
			}

			result.Synced = append(result.Synced, makeActionDTO(action))
		} else {
			// Update existing action
			if input.UpdatedAt.Before(existing.DataUpdatedAt) || input.Version < existing.Version {
				// Conflict: client version is older
				result.Conflicts = append(result.Conflicts, makeActionDTO(existing))
				continue
			}

			existing.Name = input.Name
			existing.Action = input.Action
			existing.Checked = input.Checked
			existing.Icon = input.Icon
			existing.Label = input.Label
			existing.Description = input.Description
			existing.IsDefault = input.IsDefault
			existing.Priority = input.Priority
			existing.Version = input.Version
			existing.DataUpdatedAt = input.UpdatedAt
			existing.Source = "client"
			existing.IsDeleted = input.Deleted

			if err := s.actions.Update(ctx, existing); err != nil {
				return result, err
			}

			result.Synced = append(result.Synced, makeActionDTO(existing))
		}
	}

	return result, nil
}

// Tenant-based CRUD operations

func (s *cloudActionService) ListActions(ctx context.Context, tenant *models.Tenant) ([]models.CloudAction, error) {
	// For now, return all user actions in tenant - could be optimized later
	return s.actions.ListSince(ctx, tenant.ID, time.Time{})
}

func (s *cloudActionService) GetAction(ctx context.Context, tenant *models.Tenant, actionID string) (*models.CloudAction, error) {
	action, err := s.actions.FindByActionID(ctx, tenant.ID, actionID)
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, ErrCloudActionNotFound
		}
		return nil, err
	}
	return action, nil
}

func (s *cloudActionService) CreateAction(ctx context.Context, tenant *models.Tenant, input CreateActionInput) (*models.CloudAction, error) {
	if strings.TrimSpace(input.Name) == "" || strings.TrimSpace(input.ActionID) == "" {
		return nil, ErrActionInvalidInput
	}

	action := &models.CloudAction{
		TenantID:      tenant.ID,
		UserID:        0, // Will be set by handler if needed
		ActionID:      input.ActionID,
		Name:          input.Name,
		Action:        input.Action,
		Checked:       input.Checked,
		Icon:          input.Icon,
		Label:         input.Label,
		Description:   input.Description,
		Priority:      input.Priority,
		Version:       1,
		DataUpdatedAt: time.Now().UTC(),
		Source:        "admin",
		IsDeleted:     false,
	}

	if err := s.actions.Create(ctx, action); err != nil {
		return nil, err
	}

	return action, nil
}

func (s *cloudActionService) UpdateAction(ctx context.Context, tenant *models.Tenant, actionID string, input UpdateActionInput) (*models.CloudAction, error) {
	action, err := s.GetAction(ctx, tenant, actionID)
	if err != nil {
		return nil, err
	}

	if input.Name != nil {
		action.Name = *input.Name
	}
	if input.Action != nil {
		action.Action = *input.Action
	}
	if input.Checked != nil {
		action.Checked = *input.Checked
	}
	if input.Icon != nil {
		action.Icon = *input.Icon
	}
	if input.Label != nil {
		action.Label = *input.Label
	}
	if input.Description != nil {
		action.Description = *input.Description
	}
	if input.Priority != nil {
		action.Priority = *input.Priority
	}

	action.Version++
	action.DataUpdatedAt = time.Now().UTC()
	action.Source = "admin"

	if err := s.actions.Update(ctx, action); err != nil {
		return nil, err
	}

	return action, nil
}

func (s *cloudActionService) DeleteAction(ctx context.Context, tenant *models.Tenant, actionID string) error {
	action, err := s.GetAction(ctx, tenant, actionID)
	if err != nil {
		return err
	}

	action.IsDeleted = true
	action.Version++
	action.DataUpdatedAt = time.Now().UTC()

	return s.actions.Update(ctx, action)
}

// User-based methods implementation

func (s *cloudActionService) ListActionsByUser(ctx context.Context, user *models.User) ([]models.CloudAction, error) {
	return s.actions.ListByUserID(ctx, user.ID)
}

func (s *cloudActionService) GetActionByUser(ctx context.Context, user *models.User, actionID string) (*models.CloudAction, error) {
	action, err := s.actions.FindByUserIDAndActionID(ctx, user.ID, actionID)
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, ErrCloudActionNotFound
		}
		return nil, err
	}
	return action, nil
}

func (s *cloudActionService) CreateActionByUser(ctx context.Context, user *models.User, input CreateActionInput) (*models.CloudAction, error) {
	if strings.TrimSpace(input.Name) == "" || strings.TrimSpace(input.ActionID) == "" {
		return nil, ErrActionInvalidInput
	}

	action := &models.CloudAction{
		TenantID:      user.TenantID,
		UserID:        user.ID,
		ActionID:      input.ActionID,
		Name:          input.Name,
		Action:        input.Action,
		Checked:       input.Checked,
		Icon:          input.Icon,
		Label:         input.Label,
		Description:   input.Description,
		Priority:      input.Priority,
		Version:       1,
		DataUpdatedAt: time.Now().UTC(),
		Source:        "extension",
		IsDeleted:     false,
	}

	if err := s.actions.Create(ctx, action); err != nil {
		return nil, err
	}

	return action, nil
}

func (s *cloudActionService) UpdateActionByUser(ctx context.Context, user *models.User, actionID string, input UpdateActionInput) (*models.CloudAction, error) {
	action, err := s.GetActionByUser(ctx, user, actionID)
	if err != nil {
		return nil, err
	}

	if input.Name != nil {
		action.Name = *input.Name
	}
	if input.Action != nil {
		action.Action = *input.Action
	}
	if input.Checked != nil {
		action.Checked = *input.Checked
	}
	if input.Icon != nil {
		action.Icon = *input.Icon
	}
	if input.Label != nil {
		action.Label = *input.Label
	}
	if input.Description != nil {
		action.Description = *input.Description
	}
	if input.Priority != nil {
		action.Priority = *input.Priority
	}

	if input.Version != nil {
		action.Version = *input.Version
	} else {
		action.Version++
	}
	action.DataUpdatedAt = time.Now().UTC()
	action.Source = "extension"

	if err := s.actions.Update(ctx, action); err != nil {
		return nil, err
	}

	return action, nil
}

func (s *cloudActionService) DeleteActionByUser(ctx context.Context, user *models.User, actionID string) error {
	action, err := s.GetActionByUser(ctx, user, actionID)
	if err != nil {
		return err
	}

	action.IsDeleted = true
	action.Version++
	action.DataUpdatedAt = time.Now().UTC()

	return s.actions.Update(ctx, action)
}

// Sync operations implementation (user-based)

func (s *cloudActionService) PullByUser(ctx context.Context, user *models.User, since time.Time) ([]CloudActionDTO, error) {
	records, err := s.actions.ListSinceByUserID(ctx, user.ID, since)
	if err != nil {
		return nil, err
	}

	dtos := make([]CloudActionDTO, 0, len(records))
	for i := range records {
		dto := makeActionDTO(&records[i])
		dtos = append(dtos, dto)
	}
	return dtos, nil
}

func (s *cloudActionService) PushByUser(ctx context.Context, user *models.User, inputs []CloudActionUpsert) (CloudActionSyncResult, error) {
	result := CloudActionSyncResult{
		Synced:    make([]CloudActionDTO, 0),
		Conflicts: make([]CloudActionDTO, 0),
	}

	for _, input := range inputs {
		if strings.TrimSpace(input.ID) == "" {
			continue
		}

		existing, err := s.actions.FindByUserIDAndActionID(ctx, user.ID, input.ID)
		if err != nil && !errors.Is(err, gorm.ErrRecordNotFound) {
			return result, err
		}

		if existing == nil || errors.Is(err, gorm.ErrRecordNotFound) {
			// Create new action
			if input.Deleted {
				continue
			}

			action := &models.CloudAction{
				TenantID:      user.TenantID,
				UserID:        user.ID,
				ActionID:      input.ID,
				Name:          input.Name,
				Action:        input.Action,
				Checked:       input.Checked,
				Icon:          input.Icon,
				Label:         input.Label,
				Description:   input.Description,
				IsDefault:     input.IsDefault,
				Priority:      input.Priority,
				Version:       input.Version,
				DataUpdatedAt: input.UpdatedAt,
				Source:        "client",
				IsDeleted:     input.Deleted,
			}

			if err := s.actions.Create(ctx, action); err != nil {
				return result, err
			}

			result.Synced = append(result.Synced, makeActionDTO(action))
		} else {

			if input.Version == existing.Version {
				continue
			}

			// Update existing action
			if input.Version < existing.Version {
				// Conflict: client version is older
				result.Conflicts = append(result.Conflicts, makeActionDTO(existing))
				continue
			}

			existing.Name = input.Name
			existing.Action = input.Action
			existing.Checked = input.Checked
			existing.Icon = input.Icon
			existing.Label = input.Label
			existing.Description = input.Description
			existing.IsDefault = input.IsDefault
			existing.Priority = input.Priority
			existing.Version = input.Version
			existing.DataUpdatedAt = input.UpdatedAt
			existing.Source = "client"
			existing.IsDeleted = input.Deleted

			if err := s.actions.Update(ctx, existing); err != nil {
				return result, err
			}

			result.Synced = append(result.Synced, makeActionDTO(existing))
		}
	}

	return result, nil
}

// Default actions management

func (s *cloudActionService) GetDefaultActions(ctx context.Context) ([]CloudActionDTO, error) {
	records, err := s.actions.ListDefaultActions(ctx)
	if err != nil {
		return nil, err
	}

	dtos := make([]CloudActionDTO, 0, len(records))
	for i := range records {
		dto := makeActionDTO(&records[i])
		dtos = append(dtos, dto)
	}
	return dtos, nil
}

func (s *cloudActionService) SeedDefaultActions(ctx context.Context) error {
	defaultActions := []CreateActionInput{
		{
			ActionID:    "copy",
			Name:        "copy",
			Action:      "",
			Checked:     1,
			Icon:        "Copy",
			Label:       "Copy Text",
			Description: "Enable copy functionality",
			Priority:    1,
		},
		{
			ActionID:    "translate",
			Name:        "translate",
			Action:      "",
			Checked:     1,
			Icon:        "Languages",
			Label:       "Translate",
			Description: "Enable translation functionality",
			Priority:    2,
		},
		{
			ActionID:    "summarize",
			Name:        "summarize",
			Action:      "",
			Checked:     0,
			Icon:        "FileText",
			Label:       "Summarize",
			Description: "Enable content summarization",
			Priority:    3,
		},
		{
			ActionID:    "email",
			Name:        "email",
			Action:      "",
			Checked:     0,
			Icon:        "Mail",
			Label:       "Email",
			Description: "Enable email functionality",
			Priority:    4,
		},
		{
			ActionID:    "todo",
			Name:        "todo",
			Action:      "",
			Checked:     1,
			Icon:        "ListTodo",
			Label:       "Todo",
			Description: "Add message to Todo list",
			Priority:    6,
		},
		{
			ActionID:    "zoho",
			Name:        "zoho",
			Action:      "",
			Checked:     0,
			Icon:        "ContactIcon",
			Label:       "Zoho",
			Description: "Enable Zoho functionality",
			Priority:    7,
		},
	}

	for _, actionInput := range defaultActions {
		action := &models.CloudAction{
			TenantID:      0, // Global default
			UserID:        0, // Global default
			ActionID:      actionInput.ActionID,
			Name:          actionInput.Name,
			Action:        actionInput.Action,
			Checked:       actionInput.Checked,
			Icon:          actionInput.Icon,
			Label:         actionInput.Label,
			Description:   actionInput.Description,
			IsDefault:     true,
			Priority:      actionInput.Priority,
			Version:       1,
			DataUpdatedAt: time.Now().UTC(),
			Source:        "system",
			IsDeleted:     false,
		}

		if err := s.actions.UpsertDefaultAction(ctx, action); err != nil {
			return fmt.Errorf("failed to seed default action %s: %w", actionInput.ActionID, err)
		}
	}

	return nil
}

// Helper functions

func makeActionDTO(action *models.CloudAction) CloudActionDTO {
	return CloudActionDTO{
		ID:          action.ActionID,
		Name:        action.Name,
		Action:      action.Action,
		Checked:     action.Checked,
		Icon:        action.Icon,
		Label:       action.Label,
		Description: action.Description,
		IsDefault:   action.IsDefault,
		Priority:    action.Priority,
		UpdatedAt:   action.DataUpdatedAt,
		Version:     action.Version,
		Source:      action.Source,
		Deleted:     action.IsDeleted,
	}
}
