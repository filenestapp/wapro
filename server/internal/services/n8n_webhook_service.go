package services

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"time"
)

// N8nWebhookConfig holds configuration for n8n webhook
type N8nWebhookConfig struct {
	WebhookURL string
	Username   string
	Password   string
	Timeout    time.Duration
}

// N8nWebhookService handles n8n webhook calls
type N8nWebhookService interface {
	Call(ctx context.Context, payload interface{}) (map[string]interface{}, error)
	CallWithTimeout(ctx context.Context, payload interface{}, timeout time.Duration) (map[string]interface{}, error)
	UpdateConfig(config N8nWebhookConfig)
}

type n8nWebhookService struct {
	config     N8nWebhookConfig
	httpClient *http.Client
}

// NewN8nWebhookService creates a new n8n webhook service
func NewN8nWebhookService(webhookURL, username, password string, timeout time.Duration) N8nWebhookService {
	if timeout == 0 {
		timeout = 30 * time.Second // Default 30 seconds
	}

	return &n8nWebhookService{
		config: N8nWebhookConfig{
			WebhookURL: webhookURL,
			Username:   username,
			Password:   password,
			Timeout:    timeout,
		},
		httpClient: &http.Client{
			Timeout: timeout,
		},
	}
}

// Call sends a payload to n8n webhook with configured timeout
func (s *n8nWebhookService) Call(ctx context.Context, payload interface{}) (map[string]interface{}, error) {
	return s.CallWithTimeout(ctx, payload, s.config.Timeout)
}

// CallWithTimeout sends a payload to n8n webhook with custom timeout
func (s *n8nWebhookService) CallWithTimeout(ctx context.Context, payload interface{}, timeout time.Duration) (map[string]interface{}, error) {
	if s.config.WebhookURL == "" {
		return nil, fmt.Errorf("n8n webhook URL is not configured")
	}

	// Marshal payload to JSON
	jsonData, err := json.Marshal(payload)
	if err != nil {
		return nil, fmt.Errorf("failed to marshal payload: %w", err)
	}

	// Create HTTP request
	req, err := http.NewRequestWithContext(ctx, "POST", s.config.WebhookURL, bytes.NewBuffer(jsonData))
	if err != nil {
		return nil, fmt.Errorf("failed to create request: %w", err)
	}

	// Set headers
	req.Header.Set("Content-Type", "application/json")

	// Add Basic Auth if credentials are provided
	if s.config.Username != "" || s.config.Password != "" {
		auth := s.config.Username + ":" + s.config.Password
		encodedAuth := base64.StdEncoding.EncodeToString([]byte(auth))
		req.Header.Set("Authorization", "Basic "+encodedAuth)
	}

	// Create a client with custom timeout if specified
	client := s.httpClient
	if timeout != s.config.Timeout {
		client = &http.Client{
			Timeout: timeout,
		}
	}

	// Send request
	resp, err := client.Do(req)
	if err != nil {
		return nil, fmt.Errorf("failed to send request: %w", err)
	}
	defer resp.Body.Close()

	// Read response body
	body, err := io.ReadAll(resp.Body)
	if err != nil {
		return nil, fmt.Errorf("failed to read response: %w", err)
	}

	// Check status code
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return nil, fmt.Errorf("n8n webhook returned status %d: %s", resp.StatusCode, string(body))
	}

	// Parse response
	var result map[string]interface{}
	if len(body) > 0 {
		if err := json.Unmarshal(body, &result); err != nil {
			// If response is not JSON, wrap it as a string
			result = map[string]interface{}{
				"response": string(body),
			}
		}
	}

	return result, nil
}

// UpdateConfig updates the service configuration
func (s *n8nWebhookService) UpdateConfig(config N8nWebhookConfig) {
	s.config = config

	// Update HTTP client timeout if changed
	if config.Timeout > 0 {
		s.httpClient.Timeout = config.Timeout
	}
}
