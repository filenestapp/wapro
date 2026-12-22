package zoho

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"time"

	"github.com/wa-plus/wa-plus-extension/server/internal/logger"
)

// Config represents the Zoho CRM configuration
type Config struct {
	BaseURL    string
	APIVersion string
	AuthToken  string
	Timeout    time.Duration
}

// Client represents a Zoho CRM API client
type Client struct {
	config     *Config
	httpClient *http.Client
	logger     Logger
}

// Logger interface for logging
type Logger interface {
	Info(msg string, fields ...interface{})
	Error(msg string, fields ...interface{})
	Debug(msg string, fields ...interface{})
}

// loggableFields are the standard CRM fields. Custom fields may hold sign-in names or passwords, and
// messages from Zoho may repeat what they reject, so neither belongs here.
var loggableFields = map[string]bool{
	"data": false, "id": true, "name": true,
	"First_Name": true, "Last_Name": true, "Full_Name": true, "Email": true, "Phone": true, "Mobile": true,
	"Account_Name": true, "Contact_Name": true, "Deal_Name": true, "Amount": true, "Stage": true,
	"Pipeline": true, "Closing_Date": true, "Created_Time": true, "Modified_Time": true,
}

// DefaultLogger writes to the server logger, which keeps diagnostic fields and drops content.
// Customer records pass through this client. LOG_SENSITIVE_CONTENT prints loggableFields.
type DefaultLogger struct{}

func (l *DefaultLogger) Info(msg string, fields ...interface{}) {
	logger.Info("[Zoho] "+msg, logFields(fields))
}

func (l *DefaultLogger) Error(msg string, fields ...interface{}) {
	logger.Error("[Zoho] "+msg, logFields(fields))
}

func (l *DefaultLogger) Debug(msg string, fields ...interface{}) {
	logger.Debug("[Zoho] "+msg, logFields(fields))
}

func logFields(fields []interface{}) map[string]interface{} {
	merged := map[string]interface{}{}
	for _, field := range fields {
		if m, ok := field.(map[string]interface{}); ok {
			for name, value := range m {
				merged[name] = value
			}
		}
	}
	return merged
}

// NewClient creates a new Zoho CRM client
func NewClient(config *Config) (*Client, error) {
	if config == nil {
		return nil, fmt.Errorf("config cannot be nil")
	}

	if config.AuthToken == "" {
		return nil, fmt.Errorf("auth token is required")
	}

	// Set defaults
	if config.BaseURL == "" {
		config.BaseURL = "https://www.zohoapis.com"
	}

	if config.APIVersion == "" {
		config.APIVersion = "v8"
	}

	if config.Timeout == 0 {
		config.Timeout = 30 * time.Second
	}

	return &Client{
		config: config,
		httpClient: &http.Client{
			Timeout: config.Timeout,
		},
		logger: &DefaultLogger{},
	}, nil
}

// SetLogger sets a custom logger
func (c *Client) SetLogger(l Logger) {
	c.logger = l
}

// buildURL constructs the full API URL
func (c *Client) buildURL(path string) string {
	return fmt.Sprintf("%s/crm/%s%s", c.config.BaseURL, c.config.APIVersion, path)
}

// doRequest performs an HTTP request to Zoho API
func (c *Client) doRequest(ctx context.Context, method, url string, payload interface{}) (*http.Response, error) {
	var body io.Reader

	if payload != nil {
		jsonData, err := json.Marshal(payload)
		if err != nil {
			return nil, fmt.Errorf("failed to marshal payload: %w", err)
		}
		body = bytes.NewBuffer(jsonData)
		if logger.ContentLogging() {
			logger.PrintContent("[Zoho] Request %s: %s", method, logger.OnlyFields(jsonData, loggableFields))
		}
		c.logger.Debug("Request payload", map[string]interface{}{"body": string(jsonData)})
	}

	req, err := http.NewRequestWithContext(ctx, method, url, body)
	if err != nil {
		return nil, fmt.Errorf("failed to create request: %w", err)
	}

	// Set headers
	req.Header.Set("Authorization", fmt.Sprintf("Zoho-oauthtoken %s", c.config.AuthToken))
	req.Header.Set("Content-Type", "application/json")

	c.logger.Debug("Sending request", map[string]interface{}{
		"method": method,
		"url":    url,
	})

	resp, err := c.httpClient.Do(req)
	if err != nil {
		return nil, fmt.Errorf("failed to execute request: %w", err)
	}

	return resp, nil
}

// parseResponse parses the HTTP response
func (c *Client) parseResponse(resp *http.Response, result interface{}) error {
	defer resp.Body.Close()

	body, err := io.ReadAll(resp.Body)
	if err != nil {
		return fmt.Errorf("failed to read response body: %w", err)
	}

	if resp.StatusCode < 300 && logger.ContentLogging() { // an error reply may repeat the credentials it rejects
		logger.PrintContent("[Zoho] Response: %s", logger.OnlyFields(body, loggableFields))
	}
	c.logger.Debug("Response received", map[string]interface{}{
		"status": resp.StatusCode,
		"body":   string(body),
	})

	// Check for error status codes
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return fmt.Errorf("Zoho API returned error status %d: %s", resp.StatusCode, string(body))
	}

	if result != nil && len(body) > 0 {
		if err := json.Unmarshal(body, result); err != nil {
			return fmt.Errorf("failed to parse response: %w", err)
		}
	}

	return nil
}

// Response represents a standard Zoho API response
type Response struct {
	Data    []json.RawMessage `json:"data"`
	Info    *ResponseInfo     `json:"info,omitempty"`
	Status  string            `json:"status,omitempty"`
	Message string            `json:"message,omitempty"`
}

// ResponseInfo contains pagination and count information
type ResponseInfo struct {
	Count       int    `json:"count,omitempty"`
	PerPage     int    `json:"per_page,omitempty"`
	Page        int    `json:"page,omitempty"`
	MoreRecords bool   `json:"more_records,omitempty"`
	NextPageURL string `json:"next_page_url,omitempty"`
}

// UpsertResponse represents the response from upsert operation
type UpsertResponse struct {
	Action string `json:"action"`
	ID     string `json:"id"`
}
