package api

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"

	"github.com/wa-plus/wa-plus-extension/server/internal/middleware"
)

func TestAdminOpenAPISpecDocumentsEveryAdminRoute(t *testing.T) {
	spec := BuildAdminOpenAPISpec(adminOpenAPIRoutesForTest())
	paths := spec["paths"].(gin.H)

	for _, route := range adminOpenAPIRoutesForTest() {
		openAPIPath := convertGinPathToOpenAPI(route.Path)
		pathItem, ok := paths[openAPIPath].(gin.H)
		if !ok {
			t.Fatalf("missing path %s", openAPIPath)
		}
		operation, ok := pathItem[strings.ToLower(route.Method)].(gin.H)
		if !ok {
			t.Fatalf("missing operation %s %s", route.Method, openAPIPath)
		}

		requireNonEmptyString(t, operation, "summary", route.Method+" "+route.Path)
		requireNonEmptyString(t, operation, "description", route.Method+" "+route.Path)
		requireNonEmptyString(t, operation, "operationId", route.Method+" "+route.Path)
		if tags, ok := operation["tags"].([]string); !ok || len(tags) == 0 || strings.TrimSpace(tags[0]) == "" {
			t.Fatalf("%s %s missing tags", route.Method, route.Path)
		}

		responses := operation["responses"].(gin.H)
		successStatus := "200"
		if route.Method == "GET" && route.Path == "/admin/mcp" {
			successStatus = "405"
		}
		successResponse := responses[successStatus].(gin.H)
		requireNonEmptyString(t, successResponse, "description", route.Method+" "+route.Path+" "+successStatus)
		content := successResponse["content"].(gin.H)
		jsonContent := content["application/json"].(gin.H)
		if _, ok := jsonContent["schema"].(gin.H); !ok {
			t.Fatalf("%s %s missing 200 response schema", route.Method, route.Path)
		}

		if parameters, ok := operation["parameters"].([]gin.H); ok {
			for _, parameter := range parameters {
				requireNonEmptyString(t, parameter, "name", route.Method+" "+route.Path+" parameter")
				requireNonEmptyString(t, parameter, "description", route.Method+" "+route.Path+" parameter "+parameter["name"].(string))
				if _, ok := parameter["example"]; !ok {
					t.Fatalf("%s %s parameter %s missing example", route.Method, route.Path, parameter["name"])
				}
				schema, ok := parameter["schema"].(gin.H)
				if !ok {
					t.Fatalf("%s %s parameter %s missing schema", route.Method, route.Path, parameter["name"])
				}
				requireNonEmptyString(t, schema, "type", route.Method+" "+route.Path+" parameter "+parameter["name"].(string))
			}
		}

		if requestBody, ok := operation["requestBody"].(gin.H); ok {
			content := requestBody["content"].(gin.H)
			jsonContent := content["application/json"].(gin.H)
			if _, ok := jsonContent["schema"].(gin.H); !ok {
				t.Fatalf("%s %s request body missing schema", route.Method, route.Path)
			}
			if _, ok := jsonContent["example"]; !ok {
				t.Fatalf("%s %s request body missing example", route.Method, route.Path)
			}
		}
	}
}

func TestAdminOpenAPIPublicDocsRoutesDoNotRequireAuthorization(t *testing.T) {
	gin.SetMode(gin.TestMode)
	router := gin.New()
	SetupAdminRoutes(router, Dependencies{})

	for _, path := range []string{"/admin/openapi.json", "/admin/swagger.json"} {
		req := httptest.NewRequest(http.MethodGet, path, nil)
		res := httptest.NewRecorder()

		router.ServeHTTP(res, req)

		if res.Code != http.StatusOK {
			t.Fatalf("GET %s without authorization returned %d, want 200", path, res.Code)
		}
	}
}

func TestAdminOpenAPIPublicDocsRoutesHaveNoSecurityRequirement(t *testing.T) {
	spec := BuildAdminOpenAPISpec(adminOpenAPIRoutesForTest())
	paths := spec["paths"].(gin.H)

	for _, path := range []string{"/admin/openapi.json", "/admin/swagger.json"} {
		operation := paths[path].(gin.H)["get"].(gin.H)
		security, ok := operation["security"].([]gin.H)
		if !ok {
			t.Fatalf("GET %s missing explicit security declaration", path)
		}
		if len(security) != 0 {
			t.Fatalf("GET %s should be public in OpenAPI spec, got security=%v", path, security)
		}
		if permission, ok := operation["x-admin-permission"]; ok {
			t.Fatalf("GET %s should not expose x-admin-permission, got %v", path, permission)
		}
	}
}

func TestAdminOpenAPISpecHasNoGenericPayloadsForKnownAdminRoutes(t *testing.T) {
	spec := BuildAdminOpenAPISpec(adminOpenAPIRoutesForTest())
	paths := spec["paths"].(gin.H)
	schemas := spec["components"].(gin.H)["schemas"].(gin.H)
	if _, ok := schemas["GenericAdminObject"]; ok {
		t.Fatalf("components still expose GenericAdminObject")
	}

	for _, route := range adminOpenAPIRoutesForTest() {
		operation := paths[convertGinPathToOpenAPI(route.Path)].(gin.H)[strings.ToLower(route.Method)].(gin.H)
		if containsRef(operation, "#/components/schemas/GenericAdminObject") {
			t.Fatalf("%s %s still uses GenericAdminObject", route.Method, route.Path)
		}
	}
}

func TestAdminOpenAPISchemaPropertiesHaveDescriptions(t *testing.T) {
	spec := BuildAdminOpenAPISpec(adminOpenAPIRoutesForTest())
	components := spec["components"].(gin.H)
	schemas := components["schemas"].(gin.H)

	for schemaName, rawSchema := range schemas {
		schema, ok := rawSchema.(gin.H)
		if !ok {
			continue
		}
		assertSchemaPropertiesDescribed(t, schemaName, schema)
	}
}

func assertSchemaPropertiesDescribed(t *testing.T, path string, schema gin.H) {
	properties, ok := schema["properties"].(gin.H)
	if !ok {
		return
	}
	for propertyName, rawProperty := range properties {
		property, ok := rawProperty.(gin.H)
		if !ok {
			continue
		}
		propertyPath := path + "." + propertyName
		if _, ok := property["$ref"]; !ok {
			requireNonEmptyString(t, property, "description", propertyPath)
		}
		assertSchemaPropertiesDescribed(t, propertyPath, property)
	}
}

func requireNonEmptyString(t *testing.T, object gin.H, key string, context string) {
	t.Helper()
	value, ok := object[key].(string)
	if !ok || strings.TrimSpace(value) == "" {
		t.Fatalf("%s missing non-empty %s", context, key)
	}
}

func containsRef(value any, ref string) bool {
	switch typed := value.(type) {
	case gin.H:
		for key, child := range typed {
			if key == "$ref" && child == ref {
				return true
			}
			if containsRef(child, ref) {
				return true
			}
		}
	case map[string]any:
		for key, child := range typed {
			if key == "$ref" && child == ref {
				return true
			}
			if containsRef(child, ref) {
				return true
			}
		}
	case []gin.H:
		for _, child := range typed {
			if containsRef(child, ref) {
				return true
			}
		}
	case []any:
		for _, child := range typed {
			if containsRef(child, ref) {
				return true
			}
		}
	}
	return false
}

func adminOpenAPIRoutesForTest() gin.RoutesInfo {
	routeKeys := []string{
		"POST /admin/auth/email/recovery/confirm",
		"POST /admin/login",
		"POST /admin/auth/google",
		"POST /admin/logout",
		"GET /admin/me",
		"POST /admin/change-password",
		"GET /admin/auth/email/verification",
		"POST /admin/auth/email/verification/send-code",
		"POST /admin/auth/email/verification/confirm",
		"POST /admin/auth/email/attach/send-code",
		"POST /admin/auth/email/attach/confirm",
		"POST /admin/auth/email/transfer/send-code",
		"POST /admin/auth/email/transfer/confirm",
		"GET /admin/openapi.json",
		"GET /admin/swagger.json",
		"POST /admin/mcp",
		"GET /admin/mcp",
		"GET /admin/admin-users",
		"GET /admin/admin-users/:id",
		"POST /admin/admin-users",
		"PUT /admin/admin-users/:id",
		"DELETE /admin/admin-users/:id",
		"GET /admin/users",
		"GET /admin/users/:id",
		"POST /admin/users",
		"PUT /admin/users/:id",
		"DELETE /admin/users/:id",
		"GET /admin/seats",
		"PATCH /admin/seats/:id",
		"POST /admin/seats/:id/handover",
		"GET /admin/seats/invitations",
		"POST /admin/seats/invitations",
		"POST /admin/seats/invitations/:id/resend",
		"DELETE /admin/seats/invitations/:id",
		"GET /admin/analytics/dashboard",
		"GET /admin/analytics/tenant-growth",
		"GET /admin/analytics/user-activity",
		"GET /admin/analytics/top-tenants",
		"GET /admin/analytics/system-health",
		"GET /admin/analytics/recent-activity",
		"GET /admin/tenants",
		"GET /admin/tenants/:id",
		"POST /admin/tenants",
		"PUT /admin/tenants/:id",
		"DELETE /admin/tenants/:id",
		"GET /admin/contacts",
		"GET /admin/contacts/by-whatsapp-user-phone",
		"GET /admin/contacts/by-chat-user",
		"GET /admin/contacts/by-chat-id",
		"GET /admin/contacts/:id",
		"POST /admin/contacts",
		"PUT /admin/contacts/:id",
		"DELETE /admin/contacts/:id",
		"GET /admin/knowledge",
		"GET /admin/knowledge/:id",
		"POST /admin/knowledge",
		"PUT /admin/knowledge/:id",
		"DELETE /admin/knowledge/:id",
		"GET /admin/messages",
		"GET /admin/messages/:id",
		"DELETE /admin/messages/:id",
		"GET /admin/call-logs",
		"GET /admin/call-logs/by-participants",
		"GET /admin/call-logs/:id",
		"DELETE /admin/call-logs/:id",
		"GET /admin/phone-call-reports",
		"GET /admin/phone-call-reports/by-direction",
		"GET /admin/phone-call-reports/:id",
		"POST /admin/phone-call-reports",
		"PUT /admin/phone-call-reports/:id",
		"DELETE /admin/phone-call-reports/:id",
		"GET /admin/todos",
		"GET /admin/todos/:id",
		"DELETE /admin/todos/:id",
		"GET /admin/campaigns",
		"GET /admin/campaigns/:id",
		"DELETE /admin/campaigns/:id",
		"GET /admin/time-based-replies",
		"GET /admin/time-based-replies/:id",
		"DELETE /admin/time-based-replies/:id",
		"GET /admin/chat-messages",
		"GET /admin/chat-messages/chats",
		"GET /admin/chat-messages/chats/:chatId",
		"GET /admin/chat-messages/group-messages",
		"GET /admin/chat-messages/group-messages/search",
		"GET /admin/chat-messages/contact-messages",
		"GET /admin/chat-messages/by-phone",
		"GET /admin/chat-messages/by-contact-phone",
		"GET /admin/chat-messages/test-contact-messages",
		"GET /admin/custom-tags",
		"GET /admin/custom-tags/:id",
		"DELETE /admin/custom-tags/:id",
		"GET /admin/media-tags",
		"GET /admin/media-tags/:id",
		"GET /admin/media-tags/popular",
		"POST /admin/media-tags",
		"PUT /admin/media-tags/:id",
		"DELETE /admin/media-tags/:id",
		"GET /admin/media",
		"GET /admin/media/:id",
		"GET /admin/media/stats",
		"POST /admin/media",
		"PUT /admin/media/:id",
		"DELETE /admin/media/:id",
		"GET /admin/settings",
		"GET /admin/settings/:key",
		"GET /admin/permissions",
		"GET /admin/permissions/:id",
		"POST /admin/permissions",
		"PUT /admin/permissions/:id",
		"DELETE /admin/permissions/:id",
		"GET /admin/roles",
		"GET /admin/roles/:id",
		"POST /admin/roles",
		"PUT /admin/roles/:id",
		"DELETE /admin/roles/:id",
		"GET /admin/sessions",
		"GET /admin/sessions/:id",
		"PUT /admin/sessions/:id/deactivate",
		"DELETE /admin/sessions/:id",
		"POST /admin/sessions/cleanup",
		"PUT /admin/sessions/users/:adminUserId/deactivate",
		"GET /admin/api-keys",
		"GET /admin/api-keys/:id",
		"POST /admin/api-keys",
		"PUT /admin/api-keys/:id",
		"DELETE /admin/api-keys/:id",
		"GET /admin/actions",
		"GET /admin/actions/:id",
		"POST /admin/actions",
		"PUT /admin/actions/:id",
		"DELETE /admin/actions/:id",
		"GET /admin/whatsapp-roles",
		"GET /admin/whatsapp-roles/:roleId",
		"POST /admin/whatsapp-roles",
		"PUT /admin/whatsapp-roles/:roleId",
		"DELETE /admin/whatsapp-roles/:roleId",
		"GET /admin/whatsapp-roles/:roleId/permissions",
		"PUT /admin/whatsapp-roles/:roleId/permissions",
		"GET /admin/whatsapp-roles/:roleId/actions",
		"PUT /admin/whatsapp-roles/:roleId/actions",
		"GET /admin/logs",
		"GET /admin/logs/:id",
		"GET /admin/logs/statistics/errors",
		"POST /admin/logs/cleanup",
		"GET /admin/tenant-public-configs/:tenantId",
		"PUT /admin/tenant-public-configs/:tenantId",
		"GET /admin/integrations/actions",
		"POST /admin/whatsapp/messages/send",
	}

	routes := make(gin.RoutesInfo, 0, len(routeKeys))
	for _, key := range routeKeys {
		parts := strings.SplitN(key, " ", 2)
		routes = append(routes, gin.RouteInfo{Method: parts[0], Path: parts[1]})
	}
	return routes
}

func TestAdminOpenAPIEmailGateMatchesProtectedRoutes(t *testing.T) {
	router := gin.New()
	SetupAdminRoutes(router, Dependencies{})
	paths := BuildAdminOpenAPISpec(router.Routes())["paths"].(gin.H)
	for path, raw := range paths {
		for method, operation := range raw.(gin.H) {
			responses := operation.(gin.H)["responses"].(gin.H)
			forbidden, _ := json.Marshal(responses["403"])
			gated := !isPublicAdminOpenAPIRoute(path) && path != "/admin/me" && path != "/admin/logout" &&
				path != "/admin/change-password" && !strings.HasPrefix(path, "/admin/auth/email/")
			if strings.Contains(string(forbidden), "EMAIL_VERIFICATION_REQUIRED") != gated ||
				(gated && !containsRef(responses["403"], "#/components/schemas/AuthErrorEnvelope")) {
				t.Fatalf("%s %s has an incorrect gate response: %s", method, path, forbidden)
			}
			ginPath := strings.NewReplacer("{", ":", "}", "").Replace(path)
			planGated := gated && !middleware.RouteExempt(strings.ToUpper(method), ginPath, adminTeamPortalExempt("/admin"))
			if _, documented := responses["402"]; planGated && !documented {
				t.Fatalf("%s %s must document the plan refusal", method, path)
			}
		}
	}
	mcp := paths["/admin/mcp"].(gin.H)["get"].(gin.H)["responses"].(gin.H)
	for _, code := range []string{"401", "403", "405", "500"} {
		if mcp[code] == nil {
			t.Errorf("GET /admin/mcp missing %s", code)
		}
	}
	if mcp["200"] != nil {
		t.Error("GET /admin/mcp cannot succeed")
	}
}

func TestAdminOpenAPIEmailResponseShapes(t *testing.T) {
	paths := BuildAdminOpenAPISpec(adminOpenAPIRoutesForTest())["paths"].(gin.H)
	status := paths["/admin/auth/email/verification"].(gin.H)["get"].(gin.H)["responses"].(gin.H)
	conflict := status["409"].(gin.H)["content"].(gin.H)["application/json"].(gin.H)["schema"].(gin.H)
	props, _ := conflict["properties"].(gin.H)
	flag, _ := props["verificationRequired"].(gin.H)
	if flag["type"] != "boolean" || !containsRef(conflict, "#/components/schemas/AuthErrorEnvelope") {
		t.Error("missing verificationRequired boolean or auth envelope on status 409")
	}

	for _, flow := range []string{"verification", "attach", "transfer"} {
		for _, action := range []string{"send-code", "confirm"} {
			path := "/admin/auth/email/" + flow + "/" + action
			responses := paths[path].(gin.H)["post"].(gin.H)["responses"].(gin.H)
			for _, code := range []string{"400", "429"} {
				for _, name := range []string{"AuthErrorEnvelope", "ErrorEnvelope"} {
					if !containsRef(responses[code], "#/components/schemas/"+name) {
						t.Errorf("%s: %s missing %s", path, code, name)
					}
				}
			}
			if responses["403"] == nil {
				t.Errorf("%s must document the API key refusal", path)
			}
			headers, _ := responses["429"].(gin.H)["headers"].(gin.H)
			retry, _ := headers["Retry-After"].(gin.H)
			schema, _ := retry["schema"].(gin.H)
			if action == "send-code" && schema["type"] != "integer" {
				t.Errorf("%s missing Retry-After seconds", path)
			}
			if action == "confirm" && retry != nil {
				t.Errorf("%s incorrectly documents a resend cooldown header", path)
			}
		}
	}
}

func TestAccountTransferProtectedEditorSchemas(t *testing.T) {
	paths := BuildAdminOpenAPISpec(adminOpenAPIRoutesForTest())["paths"].(gin.H)
	for _, p := range []string{"/admin/users/{id}", "/admin/admin-users/{id}"} {
		for _, method := range []string{"put", "delete"} {
			if paths[p].(gin.H)[method].(gin.H)["responses"].(gin.H)["409"] == nil {
				t.Fatalf("missing conflict response for %s %s", method, p)
			}
		}
	}
	password := paths["/admin/change-password"].(gin.H)["post"].(gin.H)
	if password["responses"].(gin.H)["409"] == nil {
		t.Fatal("missing password conflict response")
	}
	security := password["security"].([]gin.H)
	if len(security) != 1 || security[0]["BearerAuth"] == nil {
		t.Fatal("password changes require a signed-in administrator")
	}
	if len(paths["/admin/auth/email/recovery/confirm"].(gin.H)["post"].(gin.H)["security"].([]gin.H)) != 0 {
		t.Fatal("recovery must be accessible by the recipient")
	}
}
