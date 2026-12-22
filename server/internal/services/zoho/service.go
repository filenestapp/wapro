package zoho

import (
	"log"
	"os"

	"github.com/wa-plus/wa-plus-extension/server/internal/logger"
)

// Service represents Zoho CRM service with client
type Service struct {
	client *Client
}

// NewService creates a new Zoho service with configured client
func NewService() *Service {
	baseURL := os.Getenv("ZOHO_BASE_URL")
	if baseURL == "" {
		// Default to production URL
		baseURL = "https://www.zohoapis.com"
	}

	apiVersion := os.Getenv("ZOHO_API_VERSION")
	if apiVersion == "" {
		// Default to v8
		apiVersion = "v8"
	}

	authToken := os.Getenv("ZOHO_AUTH_TOKEN")

	config := &Config{
		BaseURL:    baseURL,
		APIVersion: apiVersion,
		AuthToken:  authToken,
	}

	client, err := NewClient(config)
	if err != nil {
		log.Printf("[Zoho] Failed to initialize Zoho client: %s", logger.SafeErrorText(err))
		// Return service with nil client, handlers should check for this
		return &Service{client: nil}
	}

	return &Service{
		client: client,
	}
}

// GetClient returns the Zoho client
// Returns nil if client initialization failed
func (s *Service) GetClient() *Client {
	return s.client
}

// IsReady returns true if the Zoho client is properly initialized
func (s *Service) IsReady() bool {
	return s.client != nil
}
