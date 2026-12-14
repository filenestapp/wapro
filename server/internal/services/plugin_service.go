package services

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"time"

	"github.com/google/uuid"
	"gorm.io/gorm"
)

type PluginService struct {
	db *gorm.DB
}

func NewPluginService(db *gorm.DB) *PluginService {
	return &PluginService{db: db}
}

type Plugin struct {
	ID           string     `json:"id" gorm:"primaryKey"`
	Name         string     `json:"name" binding:"required"`
	Icon         string     `json:"icon"`
	WebhookURL   string     `json:"webhookUrl" binding:"required"`
	CredentialID *string    `json:"credentialId,omitempty"`
	Scope        string     `json:"scope" binding:"required,oneof=all individual group"`
	Position     string     `json:"position" binding:"required,oneof=right-of-name below-name"`
	Enabled      bool       `json:"enabled"`
	CreatedAt    time.Time  `json:"createdAt"`
	UpdatedAt    time.Time  `json:"updatedAt"`
	UserID       uint       `json:"-" gorm:"column:user_id"`
	TenantID     uint       `json:"-" gorm:"column:tenant_id"`
}

func (Plugin) TableName() string {
	return "plugins"
}

func (s *PluginService) GetPluginsByUser(userID, tenantID uint) ([]Plugin, error) {
	var plugins []Plugin
	err := s.db.Where("user_id = ? AND tenant_id = ?", userID, tenantID).Find(&plugins).Error
	return plugins, err
}

func (s *PluginService) GetPluginByID(id string, userID, tenantID uint) (Plugin, error) {
	var plugin Plugin
	err := s.db.Where("id = ? AND user_id = ? AND tenant_id = ?", id, userID, tenantID).First(&plugin).Error
	return plugin, err
}

func (s *PluginService) CreatePlugin(plugin *Plugin) error {
	plugin.ID = fmt.Sprintf("plugin_%s", uuid.New().String()[:8])
	plugin.CreatedAt = time.Now()
	plugin.UpdatedAt = time.Now()
	return s.db.Create(plugin).Error
}

func (s *PluginService) UpdatePlugin(plugin *Plugin) error {
	plugin.UpdatedAt = time.Now()
	return s.db.Save(plugin).Error
}

func (s *PluginService) DeletePlugin(id string, userID, tenantID uint) error {
	return s.db.Where("id = ? AND user_id = ? AND tenant_id = ?", id, userID, tenantID).Delete(&Plugin{}).Error
}

type WebhookRequest struct {
	WebhookURL   string                 `json:"webhookUrl" binding:"required"`
	CredentialID *string                `json:"credentialId"`
	ContactID    string                 `json:"contactId"`
	UserID       uint                   `json:"userId"`
	TenantID     uint                   `json:"tenantId"`
	Credential   map[string]interface{} `json:"credential,omitempty"`
}

func (s *PluginService) CallWebhook(req WebhookRequest) (map[string]interface{}, error) {
	payload := map[string]interface{}{
		"contactId": req.ContactID,
		"userId":    req.UserID,
		"tenantId":  req.TenantID,
	}

	if req.Credential != nil {
		payload["credential"] = req.Credential
	}

	jsonPayload, err := json.Marshal(payload)
	if err != nil {
		return nil, fmt.Errorf("failed to marshal webhook payload: %w", err)
	}

	resp, err := http.Post(req.WebhookURL, "application/json", bytes.NewReader(jsonPayload))
	if err != nil {
		return nil, fmt.Errorf("failed to call webhook: %w", err)
	}
	defer resp.Body.Close()

	body, err := io.ReadAll(resp.Body)
	if err != nil {
		return nil, fmt.Errorf("failed to read webhook response: %w", err)
	}

	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("webhook returned status %d: %s", resp.StatusCode, string(body))
	}

	var result map[string]interface{}
	if err := json.Unmarshal(body, &result); err != nil {
		return nil, fmt.Errorf("failed to parse webhook response: %w", err)
	}

	return result, nil
}
