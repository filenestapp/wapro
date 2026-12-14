package extension

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
)

// ProxyHandler handles HTTP proxy requests for external URLs
type ProxyHandler struct {
	// Add any dependencies here if needed
}

// NewProxyHandler creates a new proxy handler
func NewProxyHandler() *ProxyHandler {
	return &ProxyHandler{}
}

// ProxyRequestBody represents the request body for proxy requests
type ProxyRequestBody struct {
	URL         string                 `json:"url"`
	Method      string                 `json:"method"`
	Headers     map[string]string      `json:"headers"`
	Body        interface{}            `json:"body"`
	CredentialID string                `json:"credentialId,omitempty"`
	Token       string                 `json:"token,omitempty"`
}

// ProxyRequest proxies an HTTP request to an external URL
func (h *ProxyHandler) ProxyRequest(c *gin.Context) {
	// Parse request body
	var reqBody ProxyRequestBody
	if err := c.ShouldBindJSON(&reqBody); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{
			"code":    http.StatusBadRequest,
			"message": fmt.Sprintf("Invalid request body: %v", err),
		})
		return
	}

	if reqBody.URL == "" {
		c.JSON(http.StatusBadRequest, gin.H{
			"code":    http.StatusBadRequest,
			"message": "URL is required in request body",
		})
		return
	}

	// Set default method if not provided
	if reqBody.Method == "" {
		reqBody.Method = "POST"
	}

	// Prepare request body
	var requestBody io.Reader
	if reqBody.Body != nil && reqBody.Method != "GET" {
		// Convert body to JSON
		bodyBytes, err := json.Marshal(reqBody.Body)
		if err != nil {
			c.JSON(http.StatusInternalServerError, gin.H{
				"code":    http.StatusInternalServerError,
				"message": fmt.Sprintf("Failed to serialize request body: %v", err),
			})
			return
		}
		requestBody = bytes.NewReader(bodyBytes)
	}

	// Create proxy request
	req, err := http.NewRequestWithContext(c.Request.Context(), reqBody.Method, reqBody.URL, requestBody)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{
			"code":    http.StatusInternalServerError,
			"message": fmt.Sprintf("Failed to create request: %v", err),
		})
		return
	}

	// Set headers from request body
	if reqBody.Headers != nil {
		for key, value := range reqBody.Headers {
			req.Header.Set(key, value)
		}
	}

	// Set Content-Type for JSON body
	if reqBody.Body != nil && reqBody.Method != "GET" {
		if req.Header.Get("Content-Type") == "" {
			req.Header.Set("Content-Type", "application/json")
		}
	}

	// Set User-Agent to identify proxy requests
	req.Header.Set("User-Agent", "WA-Plus-Proxy/1.0")

	// Execute request with timeout
	client := &http.Client{
		Timeout: 60 * time.Second,
		// Allow redirects
		CheckRedirect: func(req *http.Request, via []*http.Request) error {
			return nil
		},
	}

	resp, err := client.Do(req)
	if err != nil {
		c.JSON(http.StatusBadGateway, gin.H{
			"code":    http.StatusBadGateway,
			"message": fmt.Sprintf("Failed to reach target server: %v", err),
		})
		return
	}
	defer resp.Body.Close()

	// Read response body
	responseBody, err := io.ReadAll(resp.Body)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{
			"code":    http.StatusInternalServerError,
			"message": fmt.Sprintf("Failed to read response: %v", err),
		})
		return
	}

	// Check content type and parse accordingly
	contentType := resp.Header.Get("Content-Type")
	var data interface{}

	if strings.Contains(contentType, "application/json") {
		// Parse JSON response
		if err := json.Unmarshal(responseBody, &data); err != nil {
			// If parsing fails, return as string
			data = string(responseBody)
		}
		// If data is null, set to empty object
		if data == nil {
			data = map[string]interface{}{}
		}
	} else {
		// Return as string for non-JSON responses
		data = string(responseBody)
	}

	// Return response in API format
	c.JSON(http.StatusOK, gin.H{
		"code":    0,
		"data":    data,
		"message": "Success",
	})
}
