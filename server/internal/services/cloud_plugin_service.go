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
	ActionID     string    `json:"actionId"`
	SyncActionID string    `json:"syncActionId"`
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
	// Rejected holds the IDs of the records that cannot be stored. The others are not affected.
	Rejected []string `json:"rejected"`
}

type CloudPluginService interface {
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
	ActionID     string
	SyncActionID string
	Scope        string
	Position     string
	Enabled      bool
}

type UpdatePluginInput struct {
	Name         *string
	Icon         *string
	ActionID     *string
	SyncActionID *string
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
		ActionID:     plugin.ActionID,
		SyncActionID: plugin.SyncActionID,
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

	plugin, err := s.plugins.FindByUserIDAndPluginID(ctx, user.ID, input.PluginID)
	exists := err == nil
	if errors.Is(err, gorm.ErrRecordNotFound) {
		plugin = &models.CloudPlugin{TenantID: user.TenantID, UserID: user.ID, PluginID: input.PluginID}
	} else if err != nil {
		return nil, err
	}

	// An existing row was deleted before, or this request is a repeated one. A second row with
	// the same ID could not be opened, changed or deleted.
	plugin.Name = input.Name
	plugin.Icon = input.Icon
	plugin.ActionID = input.ActionID
	plugin.SyncActionID = input.SyncActionID
	plugin.Scope = input.Scope
	plugin.Position = input.Position
	plugin.Enabled = input.Enabled
	plugin.Version++
	plugin.DataUpdatedAt = time.Now().UTC()
	plugin.Source = "extension"
	plugin.IsDeleted = false

	save := s.plugins.Create
	if exists {
		save = s.plugins.Update
	}
	if err := save(ctx, plugin); err != nil {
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
	if input.ActionID != nil {
		plugin.ActionID = *input.ActionID
	}
	if input.SyncActionID != nil {
		plugin.SyncActionID = *input.SyncActionID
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

// validPluginUpsert reports whether an uploaded plugin can be stored: it needs what POST /user/plugins
// needs, and each value fits its column.
func validPluginUpsert(in CloudPluginUpsert) bool {
	return strings.TrimSpace(in.ID) != "" && strings.TrimSpace(in.Name) != "" && in.ActionID != "" && storableTime(in.UpdatedAt) &&
		(in.Scope == "all" || in.Scope == "individual" || in.Scope == "group") &&
		(in.Position == "right-of-name" || in.Position == "below-name") &&
		fitsColumn(in.ID, 50) && fitsColumn(in.Name, 100) && fitsColumn(in.Icon, 200) &&
		fitsColumn(in.ActionID, 40) && fitsColumn(in.SyncActionID, 40)
}

func (s *cloudPluginService) PushByUser(ctx context.Context, user *models.User, inputs []CloudPluginUpsert) (CloudPluginSyncResult, error) {
	result := CloudPluginSyncResult{
		Synced:    make([]CloudPluginDTO, 0),
		Conflicts: make([]CloudPluginDTO, 0),
		Rejected:  make([]string, 0),
	}

	for _, input := range inputs {
		if !validPluginUpsert(input) {
			result.Rejected = append(result.Rejected, input.ID)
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
				ActionID:      input.ActionID,
				SyncActionID:  input.SyncActionID,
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
			existing.ActionID = input.ActionID
			existing.SyncActionID = input.SyncActionID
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
