package zoho

import (
	"log"
	"os"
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
		// NewClient fails only on missing settings, and its message names them without their values.
		log.Printf("[Zoho] Client is disabled: check ZOHO_AUTH_TOKEN")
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
