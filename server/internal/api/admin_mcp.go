package api

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"sort"
	"strings"

	"github.com/gin-gonic/gin"
)

const adminMCPProtocolVersion = "2025-06-18"

type AdminMCPServer struct {
	router *gin.Engine
}

type AdminMCPTool struct {
	Name        string `json:"name"`
	Description string `json:"description,omitempty"`
	InputSchema gin.H  `json:"inputSchema"`
}

type adminMCPToolRoute struct {
	Tool   AdminMCPTool
	Method string
	Path   string
}

type adminMCPRequest struct {
	JSONRPC string          `json:"jsonrpc"`
	ID      any             `json:"id,omitempty"`
	Method  string          `json:"method"`
	Params  json.RawMessage `json:"params,omitempty"`
}

type adminMCPCallParams struct {
	Name      string         `json:"name"`
	Arguments map[string]any `json:"arguments"`
}

func NewAdminMCPServer(router *gin.Engine) *AdminMCPServer {
	return &AdminMCPServer{router: router}
}

func (s *AdminMCPServer) Handle(c *gin.Context) {
	var req adminMCPRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, adminMCPError(nil, -32700, "Parse error", err.Error()))
		return
	}

	if req.JSONRPC != "" && req.JSONRPC != "2.0" {
		c.JSON(http.StatusOK, adminMCPError(req.ID, -32600, "Invalid Request", "jsonrpc must be 2.0"))
		return
	}

	switch req.Method {
	case "initialize":
		c.JSON(http.StatusOK, adminMCPResult(req.ID, gin.H{
			"protocolVersion": adminMCPProtocolVersion,
			"capabilities": gin.H{
				"tools": gin.H{
					"listChanged": false,
				},
			},
			"serverInfo": gin.H{
				"name":    "wa-plus-admin-portal",
				"version": "1.0.0",
			},
		}))
	case "notifications/initialized":
		c.Status(http.StatusNoContent)
	case "tools/list":
		tools, _ := s.toolsAndRoutes()
		c.JSON(http.StatusOK, adminMCPResult(req.ID, gin.H{"tools": tools}))
	case "tools/call":
		result, err := s.callTool(c, req.Params)
		if err != nil {
			c.JSON(http.StatusOK, adminMCPError(req.ID, -32602, "Invalid params", err.Error()))
			return
		}
		c.JSON(http.StatusOK, adminMCPResult(req.ID, result))
	default:
		c.JSON(http.StatusOK, adminMCPError(req.ID, -32601, "Method not found", req.Method))
	}
}

func BuildAdminMCPTools(spec gin.H) []AdminMCPTool {
	tools, _ := buildAdminMCPToolsAndRoutes(spec)
	return tools
}

func (s *AdminMCPServer) toolsAndRoutes() ([]AdminMCPTool, map[string]adminMCPToolRoute) {
	spec := BuildAdminOpenAPISpec(s.router.Routes())
	return buildAdminMCPToolsAndRoutes(spec)
}

func buildAdminMCPToolsAndRoutes(spec gin.H) ([]AdminMCPTool, map[string]adminMCPToolRoute) {
	paths, ok := asMap(spec["paths"])
	if !ok {
		return nil, map[string]adminMCPToolRoute{}
	}

	pathKeys := make([]string, 0, len(paths))
	for path := range paths {
		pathKeys = append(pathKeys, path)
	}
	sort.Strings(pathKeys)

	tools := make([]AdminMCPTool, 0)
	routes := map[string]adminMCPToolRoute{}
	for _, path := range pathKeys {
		if shouldExcludeAdminMCPPath(path) {
			continue
		}

		pathItem, ok := asMap(paths[path])
		if !ok {
			continue
		}
		methods := make([]string, 0, len(pathItem))
		for method := range pathItem {
			methods = append(methods, method)
		}
		sort.Strings(methods)

		for _, method := range methods {
			operation, ok := asMap(pathItem[method])
			if !ok {
				continue
			}
			operationID, _ := operation["operationId"].(string)
			if operationID == "" {
				continue
			}

			description, _ := operation["description"].(string)
			if summary, _ := operation["summary"].(string); summary != "" {
				description = strings.TrimSpace(summary + "\n\n" + description)
			}

			tool := AdminMCPTool{
				Name:        operationID,
				Description: description,
				InputSchema: adminMCPInputSchema(operation),
			}
			tools = append(tools, tool)
			routes[tool.Name] = adminMCPToolRoute{
				Tool:   tool,
				Method: strings.ToUpper(method),
				Path:   path,
			}
		}
	}

	return tools, routes
}

func (s *AdminMCPServer) callTool(c *gin.Context, rawParams json.RawMessage) (gin.H, error) {
	var params adminMCPCallParams
	if len(rawParams) == 0 {
		return nil, fmt.Errorf("missing params")
	}
	if err := json.Unmarshal(rawParams, &params); err != nil {
		return nil, err
	}
	if params.Name == "" {
		return nil, fmt.Errorf("missing tool name")
	}
	if params.Arguments == nil {
		params.Arguments = map[string]any{}
	}

	_, routes := s.toolsAndRoutes()
	route, ok := routes[params.Name]
	if !ok {
		return nil, fmt.Errorf("unknown tool %q", params.Name)
	}

	targetPath, usedArgs, err := fillOpenAPIPath(route.Path, params.Arguments)
	if err != nil {
		return nil, err
	}

	var body io.Reader
	if route.Method == http.MethodGet || route.Method == http.MethodDelete {
		query := url.Values{}
		for key, value := range params.Arguments {
			if usedArgs[key] {
				continue
			}
			addQueryValue(query, key, value)
		}
		if encoded := query.Encode(); encoded != "" {
			targetPath += "?" + encoded
		}
	} else {
		payload := adminMCPWritePayload(params.Arguments, usedArgs)
		encoded, err := json.Marshal(payload)
		if err != nil {
			return nil, err
		}
		body = bytes.NewReader(encoded)
	}

	req := httptest.NewRequest(route.Method, targetPath, body)
	copyAdminMCPForwardHeaders(c.Request.Header, req.Header)
	if body != nil && req.Header.Get("Content-Type") == "" {
		req.Header.Set("Content-Type", "application/json")
	}

	rec := httptest.NewRecorder()
	s.router.ServeHTTP(rec, req)

	return gin.H{
		"content": []gin.H{
			{
				"type": "text",
				"text": strings.TrimSpace(rec.Body.String()),
			},
		},
		"isError": rec.Code >= 400,
		"structuredContent": gin.H{
			"status": rec.Code,
		},
	}, nil
}

func adminMCPWritePayload(arguments map[string]any, usedArgs map[string]bool) map[string]any {
	payload := map[string]any{}
	if bodyArg, ok := arguments["body"]; ok && !usedArgs["body"] {
		if bodyMap, ok := asMap(bodyArg); ok {
			for key, value := range bodyMap {
				payload[key] = value
			}
		} else if bodyArg != nil {
			payload["body"] = bodyArg
		}
	}

	for key, value := range arguments {
		if usedArgs[key] || key == "body" {
			continue
		}
		payload[key] = value
	}
	return payload
}

func adminMCPInputSchema(operation map[string]any) gin.H {
	properties := gin.H{}
	required := make([]string, 0)

	if params, ok := operation["parameters"].([]gin.H); ok {
		for _, param := range params {
			addAdminMCPParameterSchema(properties, &required, param)
		}
	} else if params, ok := operation["parameters"].([]any); ok {
		for _, raw := range params {
			if param, ok := asMap(raw); ok {
				addAdminMCPParameterSchema(properties, &required, param)
			}
		}
	}

	if requestBody, ok := asMap(operation["requestBody"]); ok {
		if requestBody["required"] == true {
			required = append(required, "body")
		}
		properties["body"] = gin.H{
			"type":                 "object",
			"description":          "JSON request body. Fields may also be passed at the top level for convenience.",
			"additionalProperties": true,
		}
	}

	schema := gin.H{
		"type":       "object",
		"properties": properties,
	}
	if len(required) > 0 {
		schema["required"] = required
	}
	return schema
}

func addAdminMCPParameterSchema(properties gin.H, required *[]string, param map[string]any) {
	name, _ := param["name"].(string)
	if name == "" {
		return
	}
	paramSchema, _ := asMap(param["schema"])
	if len(paramSchema) == 0 {
		paramSchema = gin.H{"type": "string"}
	}
	if description, _ := param["description"].(string); description != "" {
		paramSchema["description"] = description
	}
	if example, ok := param["example"]; ok {
		paramSchema["example"] = example
	}
	properties[name] = paramSchema
	if param["required"] == true {
		*required = append(*required, name)
	}
}

func fillOpenAPIPath(path string, args map[string]any) (string, map[string]bool, error) {
	used := map[string]bool{}
	parts := strings.Split(path, "/")
	for index, part := range parts {
		if !strings.HasPrefix(part, "{") || !strings.HasSuffix(part, "}") {
			continue
		}
		name := strings.TrimSuffix(strings.TrimPrefix(part, "{"), "}")
		value, exists := args[name]
		if !exists || value == nil || fmt.Sprint(value) == "" {
			return "", nil, fmt.Errorf("missing path parameter %q", name)
		}
		parts[index] = url.PathEscape(fmt.Sprint(value))
		used[name] = true
	}
	return strings.Join(parts, "/"), used, nil
}

func shouldExcludeAdminMCPPath(path string) bool {
	switch path {
	case "/admin/login", "/admin/auth/google", "/admin/swagger", "/admin/mcp":
		return true
	default:
		// Account email verification is for the signed-in person (the MCP route itself is gated
		// for unverified workspaces, so it could never be used for recovery). Issue #64.
		return strings.HasPrefix(path, "/admin/auth/email/")
	}
}

func addQueryValue(values url.Values, key string, value any) {
	switch typed := value.(type) {
	case []any:
		for _, item := range typed {
			values.Add(key, fmt.Sprint(item))
		}
	case []string:
		for _, item := range typed {
			values.Add(key, item)
		}
	default:
		if value != nil {
			values.Add(key, fmt.Sprint(value))
		}
	}
}

func copyAdminMCPForwardHeaders(source http.Header, target http.Header) {
	for _, name := range []string{"Authorization", "X-Admin-API-Key", "Accept-Language", "X-Locale"} {
		if value := source.Get(name); value != "" {
			target.Set(name, value)
		}
	}
}

func adminMCPResult(id any, result any) gin.H {
	return gin.H{
		"jsonrpc": "2.0",
		"id":      id,
		"result":  result,
	}
}

func adminMCPError(id any, code int, message string, data any) gin.H {
	err := gin.H{
		"code":    code,
		"message": message,
	}
	if data != nil {
		err["data"] = data
	}
	return gin.H{
		"jsonrpc": "2.0",
		"id":      id,
		"error":   err,
	}
}

func asMap(value any) (map[string]any, bool) {
	switch typed := value.(type) {
	case gin.H:
		return map[string]any(typed), true
	case map[string]any:
		return typed, true
	default:
		return nil, false
	}
}
