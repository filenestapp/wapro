package services

import (
	"context"
	"time"

	"github.com/wa-plus/wa-plus-extension/server/internal/models"
	"github.com/wa-plus/wa-plus-extension/server/internal/repositories"
)

type SettingService struct {
	settingRepo *repositories.SettingRepository
}

type SettingDTO struct {
	Key       string      `json:"key"`
	Value     interface{} `json:"value"`
	UpdatedAt time.Time   `json:"updatedAt"`
}

func NewSettingService(settingRepo *repositories.SettingRepository) *SettingService {
	return &SettingService{
		settingRepo: settingRepo,
	}
}

func (s *SettingService) ListByUser(userID uint) ([]SettingDTO, error) {
	settings, err := s.settingRepo.FindAllByUser(userID)
	if err != nil {
		return nil, err
	}
	return toSettingDTOs(settings), nil
}

func (s *SettingService) GetAllSettings(tenantID, userID uint) ([]SettingDTO, error) {
	settings, err := s.settingRepo.FindAll(tenantID, userID)
	if err != nil {
		return nil, err
	}
	return toSettingDTOs(settings), nil
}

func (s *SettingService) GetSetting(tenantID, userID uint, key string) (*SettingDTO, error) {
	setting, err := s.settingRepo.FindByKey(tenantID, userID, key)
	if err != nil {
		return nil, err
	}
	dto := toSettingDTO(setting)
	return &dto, nil
}

func (s *SettingService) SetSetting(tenantID uint, userID uint, key string, value interface{}) (*SettingDTO, error) {

	setting := &models.Setting{
		Key:       key,
		Value:     value,
		TenantID:  tenantID,
		UserID:    userID,
		UpdatedAt: time.Now().UTC(),
	}

	// fmt.Printf("Setting: %+v\n", setting)

	if err := s.settingRepo.Upsert(setting); err != nil {
		return nil, err
	}

	dto := toSettingDTO(setting)
	return &dto, nil
}

func (s *SettingService) DeleteSetting(tenantID, userID uint, key string) error {
	return s.settingRepo.Delete(tenantID, userID, key)
}

func (s *SettingService) SyncSettings(tenantID, userID uint, clientSettings []SettingDTO) ([]SettingDTO, error) {

	// Get current server settings
	serverSettings, err := s.settingRepo.FindByTenantAndUser(userID)
	if err != nil {
		return nil, err
	}

	// Create a map for faster lookups
	serverMap := make(map[string]*models.Setting)
	for i := range serverSettings {
		serverMap[serverSettings[i].Key] = &serverSettings[i]
	}

	// Process client settings
	for _, clientSetting := range clientSettings {
		modelSetting := &models.Setting{
			Key:       clientSetting.Key,
			Value:     clientSetting.Value,
			TenantID:  tenantID,
			UserID:    userID,
			UpdatedAt: normalizeSettingTime(clientSetting.UpdatedAt),
		}

		serverSetting, exists := serverMap[clientSetting.Key]
		if !exists {
			// New setting from client
			if err := s.settingRepo.Upsert(modelSetting); err != nil {
				return nil, err
			}
		} else {
			// Compare timestamps and keep the latest
			if modelSetting.UpdatedAt.After(serverSetting.UpdatedAt) {
				if err := s.settingRepo.Upsert(modelSetting); err != nil {
					return nil, err
				}
			}
		}
	}

	// Return all settings after sync
	updatedSettings, err := s.settingRepo.FindByTenantAndUser(userID)
	if err != nil {
		return nil, err
	}
	return toSettingDTOs(updatedSettings), nil
}

func toSettingDTO(setting *models.Setting) SettingDTO {
	return SettingDTO{
		Key:       setting.Key,
		Value:     setting.Value,
		UpdatedAt: setting.UpdatedAt,
	}
}

func toSettingDTOs(settings []models.Setting) []SettingDTO {
	dtos := make([]SettingDTO, 0, len(settings))
	for i := range settings {
		dto := toSettingDTO(&settings[i])
		dtos = append(dtos, dto)
	}
	return dtos
}

func normalizeSettingTime(value time.Time) time.Time {
	if value.IsZero() {
		return time.Now().UTC()
	}
	return value.UTC()
}

// User-based methods (simplified for extension use)

func (s *SettingService) GetByUser(ctx context.Context, user *models.User, key string) (*SettingDTO, error) {
	tenantID := user.TenantID
	userID := user.ID
	return s.GetSetting(tenantID, userID, key)
}

func (s *SettingService) SetByUser(ctx context.Context, user *models.User, key string, value interface{}) (*SettingDTO, error) {
	tenantID := user.TenantID
	userID := user.ID
	return s.SetSetting(tenantID, userID, key, value)
}

func (s *SettingService) DeleteByUser(ctx context.Context, user *models.User, key string) error {
	tenantID := user.TenantID
	userID := user.ID
	return s.DeleteSetting(tenantID, userID, key)
}

func (s *SettingService) SyncByUser(ctx context.Context, user *models.User, clientSettings map[string]any) error {
	tenantID := user.TenantID
	userID := user.ID

	// Convert map to SettingDTO slice
	settingDTOs := make([]SettingDTO, 0, len(clientSettings))
	for key, value := range clientSettings {
		settingDTOs = append(settingDTOs, SettingDTO{
			Key:       key,
			Value:     value,
			UpdatedAt: time.Now().UTC(),
		})
	}

	_, err := s.SyncSettings(tenantID, userID, settingDTOs)
	return err
}
