package api

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"
	"github.com/wa-plus/wa-plus-extension/server/internal/api/response"
)

func TestAdminMCPToolsListFromOpenAPIExcludesLoginAndMCP(t *testing.T) {
	spec := BuildAdminOpenAPISpec(gin.RoutesInfo{
		{Method: http.MethodPost, Path: "/admin/login"},
		{Method: http.MethodPost, Path: "/admin/auth/google"},
		{Method: http.MethodPost, Path: "/admin/mcp"},
		{Method: http.MethodGet, Path: "/admin/contacts"},
		{Method: http.MethodPost, Path: "/admin/auth/email/verification/send-code"},
	})

	tools := BuildAdminMCPTools(spec)
	names := map[string]bool{}
	for _, tool := range tools {
		names[tool.Name] = true
	}

	if !names["get_admin_contacts"] {
		t.Fatalf("expected get_admin_contacts MCP tool, got %#v", names)
	}
	if names["post_admin_login"] {
		t.Fatalf("did not expect login to be exposed as an MCP tool")
	}
	for name := range names {
		if strings.Contains(name, "verification") {
			t.Fatalf("did not expect account email verification to be exposed as an MCP tool: %s", name)
		}
	}
	if names["post_admin_mcp"] {
		t.Fatalf("did not expect MCP endpoint to expose itself as an MCP tool")
	}
}

func TestAdminMCPToolsCallForwardsToAdminRoute(t *testing.T) {
	gin.SetMode(gin.TestMode)
	router := gin.New()
	router.GET("/admin/echo/:id", func(c *gin.Context) {
		response.Success(c, gin.H{
			"id":            c.Param("id"),
			"q":             c.Query("q"),
			"authorization": c.GetHeader("Authorization"),
		})
	})
	router.POST("/admin/mcp", NewAdminMCPServer(router).Handle)

	body := mcpTestJSON(t, gin.H{
		"jsonrpc": "2.0",
		"id":      1,
		"method":  "tools/call",
		"params": gin.H{
			"name": "get_admin_echo_id",
			"arguments": gin.H{
				"id": "abc",
				"q":  "needle",
			},
		},
	})
	req := httptest.NewRequest(http.MethodPost, "/admin/mcp", bytes.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Authorization", "Bearer test-token")
	rec := httptest.NewRecorder()

	router.ServeHTTP(rec, req)

	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d, body = %s", rec.Code, rec.Body.String())
	}

	var payload map[string]any
	if err := json.Unmarshal(rec.Body.Bytes(), &payload); err != nil {
		t.Fatalf("invalid JSON-RPC response: %v", err)
	}
	result := payload["result"].(map[string]any)
	content := result["content"].([]any)
	text := content[0].(map[string]any)["text"].(string)
	if !strings.Contains(text, `"id":"abc"`) {
		t.Fatalf("expected forwarded path parameter in MCP tool result, got %s", text)
	}
	if !strings.Contains(text, `"q":"needle"`) {
		t.Fatalf("expected forwarded query parameter in MCP tool result, got %s", text)
	}
	if !strings.Contains(text, `"authorization":"Bearer test-token"`) {
		t.Fatalf("expected auth header to be forwarded in MCP tool result, got %s", text)
	}
}

func TestAdminMCPToolsCallUsesBodyArgumentForWriteRoute(t *testing.T) {
	gin.SetMode(gin.TestMode)
	router := gin.New()
	router.POST("/admin/widgets", func(c *gin.Context) {
		var payload map[string]any
		if err := c.ShouldBindJSON(&payload); err != nil {
			c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
			return
		}
		response.Success(c, payload)
	})
	router.POST("/admin/mcp", NewAdminMCPServer(router).Handle)

	body := mcpTestJSON(t, gin.H{
		"jsonrpc": "2.0",
		"id":      2,
		"method":  "tools/call",
		"params": gin.H{
			"name": "post_admin_widgets",
			"arguments": gin.H{
				"body": gin.H{
					"name": "demo-widget",
				},
			},
		},
	})
	req := httptest.NewRequest(http.MethodPost, "/admin/mcp", bytes.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	rec := httptest.NewRecorder()

	router.ServeHTTP(rec, req)

	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d, body = %s", rec.Code, rec.Body.String())
	}
	text := mcpResultText(t, rec.Body.Bytes())
	if !strings.Contains(text, `"name":"demo-widget"`) {
		t.Fatalf("expected body argument to be forwarded as JSON body, got %s", text)
	}
	if strings.Contains(text, `"body":`) {
		t.Fatalf("did not expect body argument to be nested, got %s", text)
	}
}

func TestAdminMCPInitializeAdvertisesToolsCapability(t *testing.T) {
	gin.SetMode(gin.TestMode)
	router := gin.New()
	router.POST("/admin/mcp", NewAdminMCPServer(router).Handle)

	body := mcpTestJSON(t, gin.H{
		"jsonrpc": "2.0",
		"id":      "init-1",
		"method":  "initialize",
		"params": gin.H{
			"protocolVersion": "2025-06-18",
			"clientInfo": gin.H{
				"name":    "test-client",
				"version": "0.0.1",
			},
		},
	})
	req := httptest.NewRequest(http.MethodPost, "/admin/mcp", bytes.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	rec := httptest.NewRecorder()

	router.ServeHTTP(rec, req)

	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d, body = %s", rec.Code, rec.Body.String())
	}
	if !strings.Contains(rec.Body.String(), `"tools"`) {
		t.Fatalf("expected initialize response to advertise tools capability, got %s", rec.Body.String())
	}
}

func mcpTestJSON(t *testing.T, value any) []byte {
	t.Helper()
	body, err := json.Marshal(value)
	if err != nil {
		t.Fatalf("marshal request: %v", err)
	}
	return body
}

func mcpResultText(t *testing.T, body []byte) string {
	t.Helper()
	var payload map[string]any
	if err := json.Unmarshal(body, &payload); err != nil {
		t.Fatalf("invalid JSON-RPC response: %v", err)
	}
	result := payload["result"].(map[string]any)
	content := result["content"].([]any)
	return content[0].(map[string]any)["text"].(string)
}
