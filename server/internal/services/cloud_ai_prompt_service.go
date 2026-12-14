package services

import (
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/wa-plus/wa-plus-extension/server/internal/models"
	"github.com/wa-plus/wa-plus-extension/server/internal/repositories"
	"gorm.io/gorm"
)

// CloudAIPromptService interface defines operations for AI prompts
type CloudAIPromptService interface {
	// Sync operations
	Pull(ctx context.Context, tenant *models.Tenant, since time.Time) ([]CloudAIPromptDTO, error)
	Push(ctx context.Context, tenant *models.Tenant, user *models.User, inputs []CloudAIPromptUpsert) (CloudAIPromptSyncResult, error)

	// Tenant-based CRUD operations
	ListAIPrompts(ctx context.Context, tenant *models.Tenant, includeInactive bool) ([]AIPromptDTO, error)
	GetAIPrompt(ctx context.Context, tenant *models.Tenant, promptID string) (AIPromptDTO, error)
	UpsertAIPrompt(ctx context.Context, tenant *models.Tenant, user *models.User, input AIPromptInput) (AIPromptDTO, error)
	DeleteAIPrompt(ctx context.Context, tenant *models.Tenant, user *models.User, promptID string) error

	// User-based operations (optimized for user queries)
	ListAIPromptsByUser(ctx context.Context, user *models.User, includeInactive bool) ([]AIPromptDTO, error)
	ListAIPromptsByUserAndSince(ctx context.Context, user *models.User, since time.Time) ([]AIPromptDTO, error)
	GetAIPromptByUser(ctx context.Context, user *models.User, promptID string) (AIPromptDTO, error)
	UpsertAIPromptByUser(ctx context.Context, user *models.User, input AIPromptInput) (AIPromptDTO, error)
	DeleteAIPromptByUser(ctx context.Context, user *models.User, promptID string) error
}

// DTOs for sync operations
type CloudAIPromptDTO struct {
	ID          string `json:"id"`
	Name        string `json:"name"`
	Content     string `json:"content"`
	Type        string `json:"type"`
	Description string `json:"description"`
	IsBuiltIn   bool   `json:"isBuiltIn"`
	IsActive    bool   `json:"isActive"`
	UsageCount  int    `json:"usageCount"`
	UpdatedAt   string `json:"updatedAt"`
	Version     uint   `json:"version"`
	Deleted     bool   `json:"deleted"`
}

type CloudAIPromptUpsert struct {
	ID          string
	Name        string
	Content     string
	Type        string
	Description string
	IsBuiltIn   bool
	IsActive    bool
	UsageCount  int
	UpdatedAt   time.Time
	Version     uint
	Deleted     bool
}

type CloudAIPromptSyncResult struct {
	Accepted []string `json:"accepted"`
	Rejected []string `json:"rejected"`
}

// DTOs for CRUD operations
type AIPromptInput struct {
	ID          string
	Name        string
	Content     string
	Type        string
	Description string
	IsBuiltIn   bool
	IsActive    bool
	UsageCount  int
	Version     uint
	UpdatedAt   time.Time
}

type AIPromptDTO struct {
	ID          string    `json:"id"`
	Name        string    `json:"name"`
	Content     string    `json:"content"`
	Type        string    `json:"type"`
	Description string    `json:"description"`
	IsBuiltIn   bool      `json:"isBuiltIn"`
	IsActive    bool      `json:"isActive"`
	UsageCount  int       `json:"usageCount"`
	Version     uint      `json:"version"`
	CreatedAt   time.Time `json:"createdAt"`
	UpdatedAt   time.Time `json:"updatedAt"`
}

// Errors
var (
	ErrAIPromptInvalidInput = errors.New("invalid AI prompt input")
	ErrAIPromptNotFound     = errors.New("AI prompt not found")
)

// cloudAIPromptService implements CloudAIPromptService
type cloudAIPromptService struct {
	repo repositories.CloudAIPromptRepository
}

// NewCloudAIPromptService creates a new AI prompt service
func NewCloudAIPromptService(repo repositories.CloudAIPromptRepository) CloudAIPromptService {
	return &cloudAIPromptService{repo: repo}
}

// Helper functions for model conversion

// modelToDTO converts CloudAIPrompt model to AIPromptDTO
func modelToDTO(prompt *models.CloudAIPrompt) AIPromptDTO {
	return AIPromptDTO{
		ID:          prompt.ExternalID,
		Name:        prompt.Name,
		Content:     prompt.Content,
		Type:        prompt.Type,
		Description: prompt.Description,
		IsBuiltIn:   prompt.IsBuiltIn,
		IsActive:    prompt.IsActive,
		UsageCount:  prompt.UsageCount,
		Version:     prompt.Version,
		CreatedAt:   prompt.CreatedAt,
		UpdatedAt:   prompt.UpdatedAt,
	}
}

// modelToCloudDTO converts CloudAIPrompt model to CloudAIPromptDTO
func modelToCloudDTO(prompt *models.CloudAIPrompt) CloudAIPromptDTO {
	return CloudAIPromptDTO{
		ID:          prompt.ExternalID,
		Name:        prompt.Name,
		Content:     prompt.Content,
		Type:        prompt.Type,
		Description: prompt.Description,
		IsBuiltIn:   prompt.IsBuiltIn,
		IsActive:    prompt.IsActive,
		UsageCount:  prompt.UsageCount,
		UpdatedAt:   prompt.UpdatedAt.Format(time.RFC3339Nano),
		Version:     prompt.Version,
		Deleted:     prompt.DeletedAt.Valid,
	}
}

// inputToModel converts AIPromptInput to CloudAIPrompt model
func inputToModel(input AIPromptInput, tenantID, userID uint) *models.CloudAIPrompt {
	dataUpdatedAt := input.UpdatedAt
	if dataUpdatedAt.IsZero() {
		dataUpdatedAt = time.Now().UTC()
	}
	return &models.CloudAIPrompt{
		TenantID:      tenantID,
		UserID:        userID,
		ExternalID:    input.ID,
		Name:          input.Name,
		Content:       input.Content,
		Type:          input.Type,
		Description:   input.Description,
		IsBuiltIn:     input.IsBuiltIn,
		IsActive:      input.IsActive,
		UsageCount:    input.UsageCount,
		Version:       input.Version,
		DataUpdatedAt: dataUpdatedAt,
	}
}

// upsertToModel converts CloudAIPromptUpsert to CloudAIPrompt model
func upsertToModel(input CloudAIPromptUpsert, tenantID, userID uint) *models.CloudAIPrompt {
	dataUpdatedAt := input.UpdatedAt
	if dataUpdatedAt.IsZero() {
		dataUpdatedAt = time.Now().UTC()
	}
	return &models.CloudAIPrompt{
		TenantID:      tenantID,
		UserID:        userID,
		ExternalID:    input.ID,
		Name:          input.Name,
		Content:       input.Content,
		Type:          input.Type,
		Description:   input.Description,
		IsBuiltIn:     input.IsBuiltIn,
		IsActive:      input.IsActive,
		UsageCount:    input.UsageCount,
		Version:       input.Version,
		DataUpdatedAt: dataUpdatedAt,
	}
}

// Pull retrieves AI prompts modified since a given time
func (s *cloudAIPromptService) Pull(ctx context.Context, tenant *models.Tenant, since time.Time) ([]CloudAIPromptDTO, error) {
	var prompts []models.CloudAIPrompt
	var err error

	if !since.IsZero() {
		prompts, err = s.repo.ListByTenantIDSince(ctx, tenant.ID, since)
	} else {
		prompts, err = s.repo.ListByTenantID(ctx, tenant.ID, 0) // 0 limit means no limit
	}

	if err != nil {
		return nil, fmt.Errorf("failed to pull AI prompts: %w", err)
	}

	result := make([]CloudAIPromptDTO, len(prompts))
	for i, prompt := range prompts {
		result[i] = modelToCloudDTO(&prompt)
	}

	return result, nil
}

// Push handles bulk upsert of AI prompts from client
func (s *cloudAIPromptService) Push(ctx context.Context, tenant *models.Tenant, user *models.User, inputs []CloudAIPromptUpsert) (CloudAIPromptSyncResult, error) {
	result := CloudAIPromptSyncResult{
		Accepted: make([]string, 0),
		Rejected: make([]string, 0),
	}

	for _, input := range inputs {
		prompt, err := s.repo.FindByExternalID(ctx, tenant.ID, input.ID)

		if err != nil && !errors.Is(err, gorm.ErrRecordNotFound) {
			result.Rejected = append(result.Rejected, input.ID)
			continue
		}

		isNew := errors.Is(err, gorm.ErrRecordNotFound)

		// Version-based conflict resolution
		if !isNew && prompt.Version > input.Version {
			result.Rejected = append(result.Rejected, input.ID)
			continue
		}

		newPrompt := upsertToModel(input, tenant.ID, user.ID)

		if isNew {
			newPrompt.CreatedAt = time.Now()
			if err := s.repo.Create(ctx, newPrompt); err != nil {
				result.Rejected = append(result.Rejected, input.ID)
				continue
			}
		} else {
			newPrompt.ID = prompt.ID
			newPrompt.CreatedAt = prompt.CreatedAt
			newPrompt.DeletedAt = prompt.DeletedAt
			// Always update DataUpdatedAt when modifying existing record
			newPrompt.DataUpdatedAt = time.Now().UTC()

			if input.Deleted {
				// Soft delete
				newPrompt.DeletedAt = gorm.DeletedAt{Time: time.Now(), Valid: true}
				if err := s.repo.Update(ctx, newPrompt); err != nil {
					result.Rejected = append(result.Rejected, input.ID)
					continue
				}
			} else {
				if err := s.repo.Update(ctx, newPrompt); err != nil {
					result.Rejected = append(result.Rejected, input.ID)
					continue
				}
			}
		}

		result.Accepted = append(result.Accepted, input.ID)
	}

	return result, nil
}

// ListAIPrompts retrieves all prompts for a tenant
func (s *cloudAIPromptService) ListAIPrompts(ctx context.Context, tenant *models.Tenant, includeInactive bool) ([]AIPromptDTO, error) {
	prompts, err := s.repo.ListByTenantID(ctx, tenant.ID, 0) // 0 limit means no limit
	if err != nil {
		return nil, fmt.Errorf("failed to list AI prompts: %w", err)
	}

	// Filter out inactive prompts if needed
	if !includeInactive {
		activePrompts := make([]models.CloudAIPrompt, 0)
		for _, prompt := range prompts {
			if prompt.IsActive {
				activePrompts = append(activePrompts, prompt)
			}
		}
		prompts = activePrompts
	}

	result := make([]AIPromptDTO, len(prompts))
	for i, prompt := range prompts {
		result[i] = modelToDTO(&prompt)
	}

	return result, nil
}

// GetAIPrompt retrieves a single prompt by ID
func (s *cloudAIPromptService) GetAIPrompt(ctx context.Context, tenant *models.Tenant, promptID string) (AIPromptDTO, error) {
	prompt, err := s.repo.FindByExternalID(ctx, tenant.ID, promptID)
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return AIPromptDTO{}, ErrAIPromptNotFound
		}
		return AIPromptDTO{}, fmt.Errorf("failed to get AI prompt: %w", err)
	}

	return modelToDTO(prompt), nil
}

// UpsertAIPrompt creates or updates a prompt
func (s *cloudAIPromptService) UpsertAIPrompt(ctx context.Context, tenant *models.Tenant, user *models.User, input AIPromptInput) (AIPromptDTO, error) {
	if input.ID == "" {
		return AIPromptDTO{}, ErrAIPromptInvalidInput
	}

	prompt, err := s.repo.FindByExternalID(ctx, tenant.ID, input.ID)

	isNew := errors.Is(err, gorm.ErrRecordNotFound)
	if err != nil && !isNew {
		return AIPromptDTO{}, fmt.Errorf("failed to check existing prompt: %w", err)
	}

	newPrompt := inputToModel(input, tenant.ID, user.ID)

	if isNew {
		newPrompt.CreatedAt = time.Now()
		newPrompt.Version = 1
		if err := s.repo.Create(ctx, newPrompt); err != nil {
			return AIPromptDTO{}, fmt.Errorf("failed to create AI prompt: %w", err)
		}
	} else {
		newPrompt.ID = prompt.ID
		newPrompt.CreatedAt = prompt.CreatedAt
		newPrompt.DeletedAt = prompt.DeletedAt
		// newPrompt.Version = prompt.Version + 1
		newPrompt.DataUpdatedAt = time.Now().UTC()
		if err := s.repo.Update(ctx, newPrompt); err != nil {
			return AIPromptDTO{}, fmt.Errorf("failed to update AI prompt: %w", err)
		}
	}

	return modelToDTO(newPrompt), nil
}

// DeleteAIPrompt soft deletes a prompt
func (s *cloudAIPromptService) DeleteAIPrompt(ctx context.Context, tenant *models.Tenant, user *models.User, promptID string) error {
	prompt, err := s.repo.FindByExternalID(ctx, tenant.ID, promptID)
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return ErrAIPromptNotFound
		}
		return fmt.Errorf("failed to find AI prompt: %w", err)
	}

	// Soft delete
	prompt.DeletedAt = gorm.DeletedAt{Time: time.Now(), Valid: true}
	prompt.Version++
	prompt.DataUpdatedAt = time.Now().UTC()

	return s.repo.Update(ctx, prompt)
}

// User-based operations

// ListAIPromptsByUser retrieves all prompts for a user
func (s *cloudAIPromptService) ListAIPromptsByUser(ctx context.Context, user *models.User, includeInactive bool) ([]AIPromptDTO, error) {
	prompts, err := s.repo.ListByUserID(ctx, user.ID, 0) // 0 limit means no limit
	if err != nil {
		return nil, fmt.Errorf("failed to list AI prompts: %w", err)
	}

	// Filter out inactive prompts if needed
	if !includeInactive {
		activePrompts := make([]models.CloudAIPrompt, 0)
		for _, prompt := range prompts {
			if prompt.IsActive {
				activePrompts = append(activePrompts, prompt)
			}
		}
		prompts = activePrompts
	}

	result := make([]AIPromptDTO, len(prompts))
	for i, prompt := range prompts {
		result[i] = modelToDTO(&prompt)
	}

	return result, nil
}

// ListAIPromptsByUserAndSince retrieves prompts for a user modified since a given time
func (s *cloudAIPromptService) ListAIPromptsByUserAndSince(ctx context.Context, user *models.User, since time.Time) ([]AIPromptDTO, error) {
	var prompts []models.CloudAIPrompt
	var err error

	if !since.IsZero() {
		prompts, err = s.repo.ListByUserIDSince(ctx, user.ID, since)
	} else {
		prompts, err = s.repo.ListByUserID(ctx, user.ID, 0) // 0 limit means no limit
	}

	if err != nil {
		return nil, fmt.Errorf("failed to pull AI prompts: %w", err)
	}

	result := make([]AIPromptDTO, len(prompts))
	for i, prompt := range prompts {
		result[i] = modelToDTO(&prompt)
	}

	return result, nil
}

// GetAIPromptByUser retrieves a single prompt by ID for a user
func (s *cloudAIPromptService) GetAIPromptByUser(ctx context.Context, user *models.User, promptID string) (AIPromptDTO, error) {
	prompt, err := s.repo.FindByUserIDAndExternalID(ctx, user.ID, promptID)
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return AIPromptDTO{}, ErrAIPromptNotFound
		}
		return AIPromptDTO{}, fmt.Errorf("failed to get AI prompt: %w", err)
	}

	return modelToDTO(prompt), nil
}

// UpsertAIPromptByUser creates or updates a prompt for a user
func (s *cloudAIPromptService) UpsertAIPromptByUser(ctx context.Context, user *models.User, input AIPromptInput) (AIPromptDTO, error) {
	if input.ID == "" {
		return AIPromptDTO{}, ErrAIPromptInvalidInput
	}

	prompt, err := s.repo.FindByUserIDAndExternalID(ctx, user.ID, input.ID)

	isNew := errors.Is(err, gorm.ErrRecordNotFound)
	if err != nil && !isNew {
		return AIPromptDTO{}, fmt.Errorf("failed to check existing prompt: %w", err)
	}

	newPrompt := inputToModel(input, user.TenantID, user.ID)

	if isNew {
		newPrompt.CreatedAt = time.Now()
		newPrompt.Version = 1
		if err := s.repo.Create(ctx, newPrompt); err != nil {
			return AIPromptDTO{}, fmt.Errorf("failed to create AI prompt: %w", err)
		}
	} else {
		newPrompt.ID = prompt.ID
		newPrompt.CreatedAt = prompt.CreatedAt
		newPrompt.DeletedAt = prompt.DeletedAt
		// newPrompt.Version = prompt.Version + 1
		newPrompt.DataUpdatedAt = time.Now().UTC()
		if err := s.repo.Update(ctx, newPrompt); err != nil {
			return AIPromptDTO{}, fmt.Errorf("failed to update AI prompt: %w", err)
		}
	}

	return modelToDTO(newPrompt), nil
}

// DeleteAIPromptByUser soft deletes a prompt for a user
func (s *cloudAIPromptService) DeleteAIPromptByUser(ctx context.Context, user *models.User, promptID string) error {
	prompt, err := s.repo.FindByUserIDAndExternalID(ctx, user.ID, promptID)
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return ErrAIPromptNotFound
		}
		return fmt.Errorf("failed to find AI prompt: %w", err)
	}

	// Soft delete
	prompt.DeletedAt = gorm.DeletedAt{Time: time.Now(), Valid: true}
	prompt.Version++
	prompt.DataUpdatedAt = time.Now().UTC()

	return s.repo.Update(ctx, prompt)
}
