package services

import (
	"context"
	"errors"
	"strings"
	"time"

	"gorm.io/gorm"

	"github.com/wa-plus/wa-plus-extension/server/internal/models"
	"github.com/wa-plus/wa-plus-extension/server/internal/repositories"
)

var (
	ErrCloudPluginNotFound = errors.New("error.plugins.notFound")
	ErrPluginInvalidInput  = errors.New("error.plugins.invalidInput")
	ErrPluginMissingID     = errors.New("error.plugins.missingId")
)

type CloudPluginDTO struct {
	ID           string    `json:"id"`
	Name         string    `json:"name"`
	Icon         string    `json:"icon"`
	WebhookUrl   string    `json:"webhookUrl"`
	CredentialID string    `json:"credentialId"`
	Scope        string    `json:"scope"`
	Position     string    `json:"position"`
	Enabled      bool      `json:"enabled"`
	UpdatedAt    time.Time `json:"updatedAt"`
	Version      uint      `json:"version"`
	Source       string    `json:"source"`
	Deleted      bool      `json:"deleted"`
}

type CloudPluginUpsert = CloudPluginDTO

type CloudPluginSyncResult struct {
	Synced    []CloudPluginDTO `json:"synced"`
	Conflicts []CloudPluginDTO `json:"conflicts"`
}

type CloudPluginService interface {
	// Sync operations
	Pull(ctx context.Context, tenant *models.Tenant, since time.Time) ([]CloudPluginDTO, error)
	Push(ctx context.Context, tenant *models.Tenant, user *models.User, inputs []CloudPluginUpsert) (CloudPluginSyncResult, error)

	// CRUD operations (tenant-based)
	ListPlugins(ctx context.Context, tenant *models.Tenant) ([]models.CloudPlugin, error)
	GetPlugin(ctx context.Context, tenant *models.Tenant, pluginID string) (*models.CloudPlugin, error)
	CreatePlugin(ctx context.Context, tenant *models.Tenant, input CreatePluginInput) (*models.CloudPlugin, error)
	UpdatePlugin(ctx context.Context, tenant *models.Tenant, pluginID string, input UpdatePluginInput) (*models.CloudPlugin, error)
	DeletePlugin(ctx context.Context, tenant *models.Tenant, pluginID string) error

	// User-based methods (optimized)
	ListPluginsByUser(ctx context.Context, user *models.User) ([]models.CloudPlugin, error)
	GetPluginByUser(ctx context.Context, user *models.User, pluginID string) (*models.CloudPlugin, error)
	CreatePluginByUser(ctx context.Context, user *models.User, input CreatePluginInput) (*models.CloudPlugin, error)
	UpdatePluginByUser(ctx context.Context, user *models.User, pluginID string, input UpdatePluginInput) (*models.CloudPlugin, error)
	DeletePluginByUser(ctx context.Context, user *models.User, pluginID string) error

	// Sync operations (user-based)
	PullByUser(ctx context.Context, user *models.User, since time.Time) ([]CloudPluginDTO, error)
	PushByUser(ctx context.Context, user *models.User, inputs []CloudPluginUpsert) (CloudPluginSyncResult, error)
}

type CreatePluginInput struct {
	PluginID     string
	Name         string
	Icon         string
	WebhookUrl   string
	CredentialID string
	Scope        string
	Position     string
	Enabled      bool
}

type UpdatePluginInput struct {
	Name         *string
	Icon         *string
	WebhookUrl   *string
	CredentialID *string
	Scope        *string
	Position     *string
	Enabled      *bool
	Version      *uint
}

type cloudPluginService struct {
	plugins repositories.CloudPluginRepository
}

func NewCloudPluginService(repo repositories.CloudPluginRepository) CloudPluginService {
	return &cloudPluginService{plugins: repo}
}

func makePluginDTO(plugin *models.CloudPlugin) CloudPluginDTO {
	return CloudPluginDTO{
		ID:           plugin.PluginID,
		Name:         plugin.Name,
		Icon:         plugin.Icon,
		WebhookUrl:   plugin.WebhookUrl,
		CredentialID: plugin.CredentialID,
		Scope:        plugin.Scope,
		Position:     plugin.Position,
		Enabled:      plugin.Enabled,
		UpdatedAt:    plugin.DataUpdatedAt,
		Version:      plugin.Version,
		Source:       plugin.Source,
		Deleted:      plugin.IsDeleted,
	}
}

// Sync operations implementation

func (s *cloudPluginService) Pull(ctx context.Context, tenant *models.Tenant, since time.Time) ([]CloudPluginDTO, error) {
	records, err := s.plugins.ListSince(ctx, tenant.ID, since)
	if err != nil {
		return nil, err
	}

	dtos := make([]CloudPluginDTO, 0, len(records))
	for i := range records {
		dto := makePluginDTO(&records[i])
		dtos = append(dtos, dto)
	}
	return dtos, nil
}

func (s *cloudPluginService) Push(ctx context.Context, tenant *models.Tenant, user *models.User, inputs []CloudPluginUpsert) (CloudPluginSyncResult, error) {
	result := CloudPluginSyncResult{
		Synced:    make([]CloudPluginDTO, 0),
		Conflicts: make([]CloudPluginDTO, 0),
	}

	for _, input := range inputs {
		if strings.TrimSpace(input.ID) == "" {
			continue
		}

		existing, err := s.plugins.FindByPluginID(ctx, tenant.ID, input.ID)
		if err != nil && !errors.Is(err, gorm.ErrRecordNotFound) {
			return result, err
		}

		if existing == nil || errors.Is(err, gorm.ErrRecordNotFound) {
			// Create new plugin
			if input.Deleted {
				continue
			}

			plugin := &models.CloudPlugin{
				TenantID:      tenant.ID,
				UserID:        user.ID,
				PluginID:      input.ID,
				Name:          input.Name,
				Icon:          input.Icon,
				WebhookUrl:    input.WebhookUrl,
				CredentialID:  input.CredentialID,
				Scope:         input.Scope,
				Position:      input.Position,
				Enabled:       input.Enabled,
				Version:       input.Version,
				DataUpdatedAt: input.UpdatedAt,
				Source:        "client",
				IsDeleted:     input.Deleted,
			}

			if err := s.plugins.Create(ctx, plugin); err != nil {
				return result, err
			}

			result.Synced = append(result.Synced, makePluginDTO(plugin))
		} else {
			// Update existing plugin
			if input.UpdatedAt.Before(existing.DataUpdatedAt) || input.Version < existing.Version {
				// Conflict: client version is older
				result.Conflicts = append(result.Conflicts, makePluginDTO(existing))
				continue
			}

			existing.Name = input.Name
			existing.Icon = input.Icon
			existing.WebhookUrl = input.WebhookUrl
			existing.CredentialID = input.CredentialID
			existing.Scope = input.Scope
			existing.Position = input.Position
			existing.Enabled = input.Enabled
			existing.Version = input.Version
			existing.DataUpdatedAt = input.UpdatedAt
			existing.Source = "client"
			existing.IsDeleted = input.Deleted

			if err := s.plugins.Update(ctx, existing); err != nil {
				return result, err
			}

			result.Synced = append(result.Synced, makePluginDTO(existing))
		}
	}

	return result, nil
}

// Tenant-based CRUD operations

func (s *cloudPluginService) ListPlugins(ctx context.Context, tenant *models.Tenant) ([]models.CloudPlugin, error) {
	return s.plugins.ListSince(ctx, tenant.ID, time.Time{})
}

func (s *cloudPluginService) GetPlugin(ctx context.Context, tenant *models.Tenant, pluginID string) (*models.CloudPlugin, error) {
	plugin, err := s.plugins.FindByPluginID(ctx, tenant.ID, pluginID)
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, ErrCloudPluginNotFound
		}
		return nil, err
	}
	return plugin, nil
}

func (s *cloudPluginService) CreatePlugin(ctx context.Context, tenant *models.Tenant, input CreatePluginInput) (*models.CloudPlugin, error) {
	if strings.TrimSpace(input.Name) == "" || strings.TrimSpace(input.PluginID) == "" {
		return nil, ErrPluginInvalidInput
	}

	plugin := &models.CloudPlugin{
		TenantID:      tenant.ID,
		UserID:        0, // Will be set by handler if needed
		PluginID:      input.PluginID,
		Name:          input.Name,
		Icon:          input.Icon,
		WebhookUrl:    input.WebhookUrl,
		CredentialID:  input.CredentialID,
		Scope:         input.Scope,
		Position:      input.Position,
		Enabled:       input.Enabled,
		Version:       1,
		DataUpdatedAt: time.Now().UTC(),
		Source:        "admin",
		IsDeleted:     false,
	}

	if err := s.plugins.Create(ctx, plugin); err != nil {
		return nil, err
	}

	return plugin, nil
}

func (s *cloudPluginService) UpdatePlugin(ctx context.Context, tenant *models.Tenant, pluginID string, input UpdatePluginInput) (*models.CloudPlugin, error) {
	plugin, err := s.GetPlugin(ctx, tenant, pluginID)
	if err != nil {
		return nil, err
	}

	if input.Name != nil {
		plugin.Name = *input.Name
	}
	if input.Icon != nil {
		plugin.Icon = *input.Icon
	}
	if input.WebhookUrl != nil {
		plugin.WebhookUrl = *input.WebhookUrl
	}
	if input.CredentialID != nil {
		plugin.CredentialID = *input.CredentialID
	}
	if input.Scope != nil {
		plugin.Scope = *input.Scope
	}
	if input.Position != nil {
		plugin.Position = *input.Position
	}
	if input.Enabled != nil {
		plugin.Enabled = *input.Enabled
	}

	if input.Version != nil {
		plugin.Version = *input.Version
	} else {
		plugin.Version++
	}
	plugin.DataUpdatedAt = time.Now().UTC()

	if err := s.plugins.Update(ctx, plugin); err != nil {
		return nil, err
	}

	return plugin, nil
}

func (s *cloudPluginService) DeletePlugin(ctx context.Context, tenant *models.Tenant, pluginID string) error {
	return s.plugins.Delete(ctx, tenant.ID, pluginID)
}

// User-based operations

func (s *cloudPluginService) ListPluginsByUser(ctx context.Context, user *models.User) ([]models.CloudPlugin, error) {
	return s.plugins.ListByUserID(ctx, user.ID)
}

func (s *cloudPluginService) GetPluginByUser(ctx context.Context, user *models.User, pluginID string) (*models.CloudPlugin, error) {
	plugin, err := s.plugins.FindByUserIDAndPluginID(ctx, user.ID, pluginID)
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, ErrCloudPluginNotFound
		}
		return nil, err
	}
	return plugin, nil
}

func (s *cloudPluginService) CreatePluginByUser(ctx context.Context, user *models.User, input CreatePluginInput) (*models.CloudPlugin, error) {
	if strings.TrimSpace(input.Name) == "" || strings.TrimSpace(input.PluginID) == "" {
		return nil, ErrPluginInvalidInput
	}

	plugin := &models.CloudPlugin{
		TenantID:      user.TenantID,
		UserID:        user.ID,
		PluginID:      input.PluginID,
		Name:          input.Name,
		Icon:          input.Icon,
		WebhookUrl:    input.WebhookUrl,
		CredentialID:  input.CredentialID,
		Scope:         input.Scope,
		Position:      input.Position,
		Enabled:       input.Enabled,
		Version:       1,
		DataUpdatedAt: time.Now().UTC(),
		Source:        "extension",
		IsDeleted:     false,
	}

	if err := s.plugins.Create(ctx, plugin); err != nil {
		return nil, err
	}

	return plugin, nil
}

func (s *cloudPluginService) UpdatePluginByUser(ctx context.Context, user *models.User, pluginID string, input UpdatePluginInput) (*models.CloudPlugin, error) {
	plugin, err := s.GetPluginByUser(ctx, user, pluginID)
	if err != nil {
		return nil, err
	}

	if input.Name != nil {
		plugin.Name = *input.Name
	}
	if input.Icon != nil {
		plugin.Icon = *input.Icon
	}
	if input.WebhookUrl != nil {
		plugin.WebhookUrl = *input.WebhookUrl
	}
	if input.CredentialID != nil {
		plugin.CredentialID = *input.CredentialID
	}
	if input.Scope != nil {
		plugin.Scope = *input.Scope
	}
	if input.Position != nil {
		plugin.Position = *input.Position
	}
	if input.Enabled != nil {
		plugin.Enabled = *input.Enabled
	}

	if input.Version != nil {
		plugin.Version = *input.Version
	} else {
		plugin.Version++
	}
	plugin.DataUpdatedAt = time.Now().UTC()
	plugin.Source = "extension"

	if err := s.plugins.Update(ctx, plugin); err != nil {
		return nil, err
	}

	return plugin, nil
}

func (s *cloudPluginService) DeletePluginByUser(ctx context.Context, user *models.User, pluginID string) error {
	plugin, err := s.GetPluginByUser(ctx, user, pluginID)
	if err != nil {
		return err
	}

	plugin.IsDeleted = true
	plugin.Version++
	plugin.DataUpdatedAt = time.Now().UTC()

	return s.plugins.Update(ctx, plugin)
}

// Sync operations implementation (user-based)

func (s *cloudPluginService) PullByUser(ctx context.Context, user *models.User, since time.Time) ([]CloudPluginDTO, error) {
	records, err := s.plugins.ListSinceByUserID(ctx, user.ID, since)
	if err != nil {
		return nil, err
	}

	dtos := make([]CloudPluginDTO, 0, len(records))
	for i := range records {
		dto := makePluginDTO(&records[i])
		dtos = append(dtos, dto)
	}
	return dtos, nil
}

func (s *cloudPluginService) PushByUser(ctx context.Context, user *models.User, inputs []CloudPluginUpsert) (CloudPluginSyncResult, error) {
	result := CloudPluginSyncResult{
		Synced:    make([]CloudPluginDTO, 0),
		Conflicts: make([]CloudPluginDTO, 0),
	}

	for _, input := range inputs {
		if strings.TrimSpace(input.ID) == "" {
			continue
		}

		existing, err := s.plugins.FindByUserIDAndPluginID(ctx, user.ID, input.ID)
		if err != nil && !errors.Is(err, gorm.ErrRecordNotFound) {
			return result, err
		}

		if existing == nil || errors.Is(err, gorm.ErrRecordNotFound) {
			// Create new plugin
			if input.Deleted {
				continue
			}

			plugin := &models.CloudPlugin{
				TenantID:      user.TenantID,
				UserID:        user.ID,
				PluginID:      input.ID,
				Name:          input.Name,
				Icon:          input.Icon,
				WebhookUrl:    input.WebhookUrl,
				CredentialID:  input.CredentialID,
				Scope:         input.Scope,
				Position:      input.Position,
				Enabled:       input.Enabled,
				Version:       input.Version,
				DataUpdatedAt: input.UpdatedAt,
				Source:        "client",
				IsDeleted:     input.Deleted,
			}

			if err := s.plugins.Create(ctx, plugin); err != nil {
				return result, err
			}

			result.Synced = append(result.Synced, makePluginDTO(plugin))
		} else {
			// Check if versions match (no update needed)
			if input.Version == existing.Version {
				continue
			}

			// Update existing plugin
			if input.Version < existing.Version {
				// Conflict: client version is older
				result.Conflicts = append(result.Conflicts, makePluginDTO(existing))
				continue
			}

			existing.Name = input.Name
			existing.Icon = input.Icon
			existing.WebhookUrl = input.WebhookUrl
			existing.CredentialID = input.CredentialID
			existing.Scope = input.Scope
			existing.Position = input.Position
			existing.Enabled = input.Enabled
			existing.Version = input.Version
			existing.DataUpdatedAt = input.UpdatedAt
			existing.Source = "client"
			existing.IsDeleted = input.Deleted

			if err := s.plugins.Update(ctx, existing); err != nil {
				return result, err
			}

			result.Synced = append(result.Synced, makePluginDTO(existing))
		}
	}

	return result, nil
}
