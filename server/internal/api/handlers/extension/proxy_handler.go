package extension

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/gin-gonic/gin"

	"github.com/wa-plus/wa-plus-extension/server/internal/middleware"
)

const (
	maxProxyResponseBytes = 5 * 1024 * 1024 // 5 MiB
	maxProxyRedirects     = 3

	// proxyRequestTimeout stays below the panel's own 5 minute wait, so the panel always gets an answer.
	proxyRequestTimeout = 4*time.Minute + 30*time.Second
)

// ProxyHandler handles HTTP proxy requests for external URLs
type ProxyHandler struct {
	httpClient *http.Client
}

// NewProxyHandler creates a new proxy handler
func NewProxyHandler() *ProxyHandler {
	return &ProxyHandler{
		httpClient: newSafeProxyHTTPClient(),
	}
}

// ProxyRequestBody represents the request body for proxy requests
type ProxyRequestBody struct {
	URL          string            `json:"url"`
	Method       string            `json:"method"`
	Headers      map[string]string `json:"headers"`
	Body         interface{}       `json:"body"`
	CredentialID string            `json:"credentialId,omitempty"`
	Token        string            `json:"token,omitempty"`
}

func newSafeProxyHTTPClient() *http.Client {
	dialer := &net.Dialer{
		Timeout:   10 * time.Second,
		KeepAlive: 30 * time.Second,
	}

	transport := &http.Transport{
		Proxy: nil, // Never follow ambient proxy settings for user-supplied URLs
		DialContext: func(ctx context.Context, network, addr string) (net.Conn, error) {
			host, port, err := net.SplitHostPort(addr)
			if err != nil {
				return nil, err
			}
			ips, err := net.DefaultResolver.LookupIPAddr(ctx, host)
			if err != nil || len(ips) == 0 {
				return nil, fmt.Errorf("failed to resolve host: %w", err)
			}
			for _, ip := range ips {
				if isBlockedProxyIP(ip.IP) {
					return nil, fmt.Errorf("blocked destination IP: %s", ip.IP.String())
				}
			}
			// Dial the verified public IP directly to prevent DNS rebinding
			return dialer.DialContext(ctx, network, net.JoinHostPort(ips[0].IP.String(), port))
		},
		TLSHandshakeTimeout: 10 * time.Second,
	}

	return &http.Client{
		Timeout:   proxyRequestTimeout,
		Transport: transport,
		CheckRedirect: func(req *http.Request, via []*http.Request) error {
			if len(via) >= maxProxyRedirects {
				return errors.New("too many redirects")
			}
			return validateProxyURL(req.URL.String())
		},
	}
}

func isAllowedProxyMethod(method string) bool {
	switch strings.ToUpper(strings.TrimSpace(method)) {
	case http.MethodGet, http.MethodPost, http.MethodPut, http.MethodPatch, http.MethodDelete, http.MethodHead:
		return true
	default:
		return false
	}
}

// withoutURL keeps the cause of a url.Error and leaves out the address.
func withoutURL(err error) error {
	var urlErr *url.Error
	if errors.As(err, &urlErr) {
		return urlErr.Err
	}
	return err
}

// validateProxyURL validates scheme and rejects obvious internal/non-public targets before dialing.
func validateProxyURL(rawURL string) error {
	parsed, err := url.Parse(strings.TrimSpace(rawURL))
	if err != nil {
		return errors.New("invalid URL")
	}
	scheme := strings.ToLower(parsed.Scheme)
	if scheme != "http" && scheme != "https" {
		return fmt.Errorf("unsupported URL scheme: %s", parsed.Scheme)
	}
	host := strings.TrimSpace(parsed.Hostname())
	if host == "" {
		return errors.New("URL host is required")
	}
	lowerHost := strings.ToLower(host)
	if lowerHost == "localhost" || strings.HasSuffix(lowerHost, ".localhost") || strings.HasSuffix(lowerHost, ".local") || strings.HasSuffix(lowerHost, ".internal") {
		return fmt.Errorf("blocked host: %s", host)
	}
	if ip := net.ParseIP(host); ip != nil && isBlockedProxyIP(ip) {
		return fmt.Errorf("blocked IP address: %s", host)
	}
	return nil
}

func isBlockedProxyIP(ip net.IP) bool {
	if ip == nil {
		return true
	}
	if ip.IsLoopback() || ip.IsPrivate() || ip.IsLinkLocalUnicast() || ip.IsLinkLocalMulticast() || ip.IsMulticast() || ip.IsUnspecified() {
		return true
	}
	// Explicitly block CGNAT (100.64.0.0/10) and IPv4-mapped checks
	if ip4 := ip.To4(); ip4 != nil {
		if ip4[0] == 100 && ip4[1] >= 64 && ip4[1] <= 127 {
			return true
		}
		if ip4[0] == 0 {
			return true
		}
	}
	return false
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

	if strings.TrimSpace(reqBody.URL) == "" {
		c.JSON(http.StatusBadRequest, gin.H{
			"code":    http.StatusBadRequest,
			"message": "URL is required in request body",
		})
		return
	}

	if err := validateProxyURL(reqBody.URL); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{
			"code":    http.StatusBadRequest,
			"message": err.Error(),
		})
		return
	}

	// Set default method if not provided
	if reqBody.Method == "" {
		reqBody.Method = http.MethodPost
	}
	reqBody.Method = strings.ToUpper(strings.TrimSpace(reqBody.Method))
	if !isAllowedProxyMethod(reqBody.Method) {
		c.JSON(http.StatusBadRequest, gin.H{
			"code":    http.StatusBadRequest,
			"message": fmt.Sprintf("Unsupported HTTP method: %s", reqBody.Method),
		})
		return
	}

	// Prepare request body
	var requestBody io.Reader
	if reqBody.Body != nil && reqBody.Method != http.MethodGet && reqBody.Method != http.MethodHead {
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
		c.JSON(http.StatusBadRequest, gin.H{
			"code":    http.StatusBadRequest,
			"message": "Failed to create request",
		})
		return
	}

	// Set headers from request body
	if reqBody.Headers != nil {
		for key, value := range reqBody.Headers {
			if strings.EqualFold(key, "Host") {
				continue
			}
			req.Header.Set(key, value)
		}
	}

	// Set Content-Type for JSON body
	if reqBody.Body != nil && reqBody.Method != http.MethodGet && reqBody.Method != http.MethodHead {
		if req.Header.Get("Content-Type") == "" {
			req.Header.Set("Content-Type", "application/json")
		}
	}

	// Set User-Agent to identify proxy requests
	req.Header.Set("User-Agent", "WA-Pro-Proxy/1.0")

	middleware.ExtendRequestDeadline(c, proxyRequestTimeout+30*time.Second)
	client := h.httpClient
	if client == nil {
		client = newSafeProxyHTTPClient()
	}

	resp, err := client.Do(req)
	if err != nil {
		err = withoutURL(err)
		c.JSON(http.StatusBadGateway, gin.H{
			"code":    http.StatusBadGateway,
			"message": fmt.Sprintf("Failed to reach target server: %v", err),
		})
		return
	}
	defer resp.Body.Close()

	// Anything but a 2xx is a failure. The target's own body stays out of the answer: callers use
	// response texts as messages to customers.
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		c.JSON(http.StatusBadGateway, gin.H{
			"code":    http.StatusBadGateway,
			"message": fmt.Sprintf("Target server returned status %d", resp.StatusCode),
			"data":    gin.H{"upstreamStatus": resp.StatusCode},
		})
		return
	}

	// Read bounded response body
	responseBody, err := io.ReadAll(io.LimitReader(resp.Body, maxProxyResponseBytes+1))
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{
			"code":    http.StatusInternalServerError,
			"message": fmt.Sprintf("Failed to read response: %v", err),
		})
		return
	}
	if len(responseBody) > maxProxyResponseBytes {
		c.JSON(http.StatusBadGateway, gin.H{
			"code":    http.StatusBadGateway,
			"message": "Target response exceeds maximum allowed size",
		})
		return
	}

	// Check content type and parse accordingly
	contentType := resp.Header.Get("Content-Type")
	var data interface{}

	if strings.Contains(contentType, "application/json") {
		if err := json.Unmarshal(responseBody, &data); err != nil {
			data = string(responseBody)
		}
		if data == nil {
			data = map[string]interface{}{}
		}
	} else {
		data = string(responseBody)
	}

	c.JSON(http.StatusOK, gin.H{
		"code":    0,
		"data":    data,
		"message": "Success",
	})
}
