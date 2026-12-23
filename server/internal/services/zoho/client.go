package zoho

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	neturl "net/url"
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

// DefaultLogger writes to the server logger, which keeps diagnostic fields and drops content.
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
		c.logger.Debug("Request payload", map[string]interface{}{"length": len(jsonData)})
	}

	req, err := http.NewRequestWithContext(ctx, method, url, body)
	if err != nil {
		return nil, errors.New("failed to create request")
	}

	// Set headers
	req.Header.Set("Authorization", fmt.Sprintf("Zoho-oauthtoken %s", c.config.AuthToken))
	req.Header.Set("Content-Type", "application/json")

	// Bodies and URLs hold customer records and search terms, so no logger receives them.
	c.logger.Debug("Sending request", map[string]interface{}{
		"method": method,
	})

	resp, err := c.httpClient.Do(req)
	if err != nil {
		// Only the cause: a url.Error repeats the whole URL.
		var urlErr *neturl.Error
		if errors.As(err, &urlErr) {
			err = urlErr.Err
		}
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

	c.logger.Debug("Response received", map[string]interface{}{
		"status": resp.StatusCode,
		"length": len(body),
	})

	// Check for error status codes
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		// The body can repeat customer data, so only the status and Zoho's own error code are kept.
		var failure struct {
			Code string `json:"code"`
		}
		_ = json.Unmarshal(body, &failure)
		return NewAPIError(resp.StatusCode, "request failed", failure.Code)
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
