package api

import (
	"net/http"
	"sort"
	"strings"

	"github.com/gin-gonic/gin"

	"github.com/wa-plus/wa-plus-extension/server/internal/middleware"
)

func BuildAdminOpenAPISpec(routes gin.RoutesInfo) gin.H {
	paths := gin.H{}
	adminRoutes := make([]gin.RouteInfo, 0, len(routes))
	for _, route := range routes {
		if route.Path == "/admin/swagger" {
			continue
		}
		if strings.HasPrefix(route.Path, "/admin") {
			adminRoutes = append(adminRoutes, route)
		}
	}
	sort.Slice(adminRoutes, func(i, j int) bool {
		if adminRoutes[i].Path == adminRoutes[j].Path {
			return adminRoutes[i].Method < adminRoutes[j].Method
		}
		return adminRoutes[i].Path < adminRoutes[j].Path
	})

	for _, route := range adminRoutes {
		path := convertGinPathToOpenAPI(route.Path)
		method := strings.ToLower(route.Method)
		if _, exists := paths[path]; !exists {
			paths[path] = gin.H{}
		}

		operation := gin.H{
			"tags":        []string{adminTagForPath(route.Path)},
			"operationId": operationID(route.Method, route.Path),
			"summary":     summaryForRoute(route.Method, route.Path),
			"description": operationDescription(route.Method, route.Path),
			"responses":   operationResponses(route.Method, route.Path),
		}

		if !isPublicAdminOpenAPIRoute(route.Path) {
			operation["security"] = []gin.H{
				{"BearerAuth": []string{}},
				{"AdminAPIKey": []string{}},
			}
		}
		// Sending and confirming account-email codes needs an Admin Portal session (#64, #72).
		if route.Method == "POST" && (strings.HasPrefix(route.Path, "/admin/auth/email/") || route.Path == "/admin/change-password") {
			operation["security"] = []gin.H{
				{"BearerAuth": []string{}},
			}
		}
		if isAdminAPIKeyOnlyRoute(route.Path) {
			operation["security"] = []gin.H{
				{"AdminAPIKey": []string{}},
			}
		}
		if permission := adminRoutePermission(route.Method, route.Path); permission != "" {
			operation["x-admin-permission"] = permission
		}
		if isPublicAdminOpenAPIRoute(route.Path) {
			operation["security"] = []gin.H{}
		}
		if requestBody := operationRequestBody(route.Method, route.Path); requestBody != nil {
			operation["requestBody"] = requestBody
		}
		parameters := pathParameters(route.Path)
		parameters = append(parameters, queryParameters(route.Method, route.Path)...)
		if len(parameters) > 0 {
			operation["parameters"] = parameters
		}

		paths[path].(gin.H)[method] = operation
	}

	return gin.H{
		"openapi": "3.0.3",
		"info": gin.H{
			"title":       "WA Plus Admin Portal API",
			"version":     "1.0.0",
			"description": "Admin portal APIs. Protected routes support either Bearer admin sessions or X-Admin-API-Key.",
		},
		"servers": []gin.H{
			{"url": "/"},
		},
		"components": gin.H{
			"securitySchemes": gin.H{
				"BearerAuth": gin.H{
					"type":         "http",
					"scheme":       "bearer",
					"bearerFormat": "admin-session-token",
				},
				"AdminAPIKey": gin.H{
					"type": "apiKey",
					"in":   "header",
					"name": "X-Admin-API-Key",
				},
			},
			"schemas": adminOpenAPISchemas(),
		},
		"paths": paths,
	}
}

func adminOpenAPISchemas() gin.H {
	schemas := gin.H{
		"SuccessEnvelope": gin.H{
			"type":        "object",
			"description": "Standard success response wrapper used by admin APIs.",
			"properties": gin.H{
				"code": gin.H{"type": "integer", "example": 0},
				"data": gin.H{"description": "Response payload."},
				"pagination": gin.H{
					"allOf": []gin.H{schemaRef("Pagination")},
				},
			},
		},
		"AuthErrorEnvelope": gin.H{
			"type":        "object",
			"description": "Auth contract error (COMMERCIAL_CONTRACT.md §4.1.1): a string code. A malformed JSON body (400) and the per-IP rate limit (429) answer with the numeric ErrorEnvelope instead.",
			"properties": gin.H{
				"code":              gin.H{"type": "string", "example": "NO_ACCOUNT_EMAIL"},
				"message":           gin.H{"type": "string", "example": "This workspace has no account email to verify."},
				"retryAfterSeconds": gin.H{"type": "integer", "description": "Seconds; RESEND_COOLDOWN only (also in the Retry-After header).", "example": 42},
			},
		},
		"ErrorEnvelope": gin.H{
			"type":        "object",
			"description": "Standard error response wrapper.",
			"properties": gin.H{
				"code":    gin.H{"type": "integer", "example": 400},
				"data":    gin.H{"nullable": true, "example": nil},
				"message": gin.H{"type": "string", "example": "Invalid request"},
			},
		},
		"Pagination": gin.H{
			"type":        "object",
			"description": "Pagination metadata returned by list endpoints.",
			"properties": gin.H{
				"page":       gin.H{"type": "integer", "example": 1},
				"pageSize":   gin.H{"type": "integer", "example": 20},
				"total":      gin.H{"type": "integer", "format": "int64", "example": 128},
				"totalPages": gin.H{"type": "integer", "format": "int64", "example": 7},
			},
		},
		"LoginRequest": gin.H{
			"type":        "object",
			"required":    []string{"username", "password"},
			"description": "Admin login payload. tenantCode is required for tenant-scoped admins when usernames overlap by tenant.",
			"properties": gin.H{
				"username":   gin.H{"type": "string", "example": "admin"},
				"password":   gin.H{"type": "string", "format": "password", "example": "your-admin-password"},
				"tenantCode": gin.H{"type": "string", "example": "tenant-a"},
			},
		},
		"GoogleSignInRequest": gin.H{
			"type":        "object",
			"required":    []string{"idToken"},
			"description": "Google sign-in of an existing workspace administrator.",
			"properties": gin.H{
				"idToken": gin.H{"type": "string", "description": "Google ID token from Google Identity Services."},
			},
		},
		"LoginResponse": gin.H{
			"type": "object",
			"properties": gin.H{
				"token":       gin.H{"type": "string", "description": "Admin session token. Send as Authorization: Bearer <token>.", "example": "6f8b2a..."},
				"user":        schemaRef("AdminUser"),
				"permissions": stringArrayExample([]string{"analytics:dashboard", "api_keys:list"}),
				"expiresAt":   gin.H{"type": "string", "format": "date-time", "example": "2026-04-25T09:00:00Z"},
			},
		},
		"RegisterRequest": gin.H{
			"type":        "object",
			"required":    []string{"email", "password"},
			"description": "Self-serve workspace registration payload.",
			"properties": gin.H{
				"email":         gin.H{"type": "string", "format": "email", "description": "Owner email address.", "example": "owner@example.com"},
				"password":      gin.H{"type": "string", "format": "password", "description": "Account password (at least 8 characters).", "example": "StrongPassword123!"},
				"displayName":   gin.H{"type": "string", "description": "Display name for the owner account. Defaults to the part of the email address before the @.", "example": "Alex Chen"},
				"workspaceName": gin.H{"type": "string", "description": "Workspace name. Defaults to a name in the language of `locale`, such as \"Alex Chen's Workspace\".", "example": "Acme Sales"},
				"locale":        gin.H{"type": "string", "description": "Preferred UI locale.", "example": "en"},
				"code":          gin.H{"type": "string", "description": "6-digit `register` code from POST /api/auth/email/send-code. Required unless the server runs with AUTH_EMAIL_CODE_REQUIRED=false; code errors use a string `code` such as INVALID_CODE.", "example": "123456"},
			},
		},
		"BillingSubscription": gin.H{
			"type":        "object",
			"description": "Current workspace subscription, seat limits, AI credits usage, and entitlement lease.",
			"properties": gin.H{
				"tenantId":           gin.H{"type": "integer", "description": "Workspace tenant ID.", "example": 3},
				"planCode":           gin.H{"type": "string", "description": "Stored subscription plan code.", "example": "pro"},
				"effectivePlanCode":  gin.H{"type": "string", "description": "Active effective plan code after trial/grace evaluation.", "example": "pro"},
				"status":             gin.H{"type": "string", "description": "Subscription status.", "example": "trialing"},
				"seatLimit":          gin.H{"type": "integer", "description": "Maximum WhatsApp accounts allowed.", "example": 1},
				"seatsUsed":          gin.H{"type": "integer", "description": "Currently bound WhatsApp accounts.", "example": 1},
				"aiCreditsLimit":     gin.H{"type": "integer", "description": "Monthly AI credits limit.", "example": 2000},
				"aiCreditsUsed":      gin.H{"type": "integer", "description": "AI credits used in current period.", "example": 120},
				"aiCreditsRemaining": gin.H{"type": "integer", "description": "Remaining AI credits in current period.", "example": 1880},
				"storageLimitMb":     gin.H{"type": "integer", "description": "Cloud storage of the workspace in MB.", "example": 2048},
				"storageUsedBytes":   gin.H{"type": "integer", "format": "int64", "description": "What the files of the workspace take.", "example": 734003200},
				"currentPeriodStart": gin.H{"type": "string", "format": "date-time", "description": "Start of the last paid billing period or of the trial. Left out when there is none.", "example": "2026-12-14T08:00:00Z"},
				"currentPeriodEnd":   gin.H{"type": "string", "format": "date-time", "description": "End of the last paid billing period or of the trial. Left out when there is none.", "example": "2027-01-14T08:00:00Z"},
			},
		},
		"BillingCheckoutRequest": gin.H{
			"type":        "object",
			"required":    []string{"planCode"},
			"description": "Payload for creating a Stripe Checkout session.",
			"properties": gin.H{
				"planCode": gin.H{"type": "string", "description": "Target plan code (pro or business).", "example": "pro"},
				"interval": gin.H{"type": "string", "description": "Billing interval (month or year).", "example": "month"},
				"quantity": gin.H{"type": "integer", "description": "Total number of seats for business (3 to 100). Always 1 for pro.", "example": 1},
			},
		},
		"BillingPortalRequest": gin.H{
			"type":        "object",
			"description": "Payload for creating a Stripe Billing Portal session.",
			"properties": gin.H{
				"returnUrl": gin.H{"type": "string", "description": "URL to redirect back to after leaving the portal.", "example": "https://admin-portal.wapro.ai/billing"},
			},
		},
		"BillingSeatsRequest": gin.H{
			"type":        "object",
			"required":    []string{"seats", "current"},
			"description": "Payload for changing the number of seats of a Business plan.",
			"properties": gin.H{
				"seats": gin.H{"type": "integer", "description": "New total number of seats, 3 to 100.", "example": 6},
				"current": gin.H{
					"type":        "object",
					"required":    []string{"seats", "interval", "cancelAtPeriodEnd"},
					"description": "What the customer saw when choosing. It is compared with the subscription in Stripe.",
					"properties": gin.H{
						"seats":             gin.H{"type": "integer", "description": "Total number of seats (seatLimit).", "example": 5},
						"interval":          gin.H{"type": "string", "enum": []string{"month", "year"}, "example": "month"},
						"periodEnd":         gin.H{"type": "string", "format": "date-time", "nullable": true, "description": "End of the paid period (currentPeriodEnd). Null when the customer saw no such date; it is then not compared.", "example": "2027-01-14T08:00:00Z"},
						"cancelAtPeriodEnd": gin.H{"type": "boolean", "description": "Whether the plan ends at the end of the period.", "example": false},
					},
				},
				"returnUrl": gin.H{"type": "string", "description": "URL to return to after the confirmation.", "example": "https://admin-portal.wapro.ai/billing"},
			},
		},
		"BillingSessionResponse": gin.H{
			"type":        "object",
			"description": "Stripe Checkout or Customer Portal redirect URL response.",
			"properties": gin.H{
				"checkoutUrl": gin.H{"type": "string", "description": "Stripe page that starts the subscription, or that confirms the change of an existing one.", "example": "https://checkout.stripe.com/c/pay/cs_test_123"},
				"portalUrl":   gin.H{"type": "string", "description": "Stripe Billing Portal URL.", "example": "https://billing.stripe.com/p/session/bps_test_123"},
			},
		},
		"AccountEmailStatus": gin.H{
			"type":        "object",
			"description": "Verification state of the workspace's account email (issue #64).",
			"properties": gin.H{
				"emailHint":            gin.H{"type": "string", "description": "Masked account email.", "example": "o***@example.com"},
				"emailVerified":        gin.H{"type": "boolean", "example": false},
				"verificationRequired": gin.H{"type": "boolean", "description": "Whether the server refuses unverified workspaces.", "example": true},
			},
		},
		"AccountVerificationSendRequest": gin.H{
			"type":        "object",
			"description": "Optional body: the language of the verification email.",
			"properties": gin.H{
				"locale": gin.H{"type": "string", "example": "en"},
			},
		},
		"RecoveryConfirmation": gin.H{
			"type": "object", "required": []string{"email", "token", "code"},
			"properties": gin.H{"email": gin.H{"type": "string", "format": "email"}, "token": gin.H{"type": "string", "pattern": "^[0-9a-f]{64}$", "writeOnly": true}, "code": gin.H{"type": "string", "pattern": "^[0-9]{6}$", "writeOnly": true}},
		},
		"MailboxChangeRequest": gin.H{
			"type": "object", "required": []string{"email"},
			"description": "Send to the current mailbox without a code. Submit that code to send to the new mailbox. Platform recovery instead supplies tenantId and caseReference. Confirmation requires the new code.",
			"properties": gin.H{
				"email":         gin.H{"type": "string", "format": "email", "description": "The new account mailbox."},
				"code":          gin.H{"type": "string", "pattern": "^[0-9]{6}$", "description": "Current proof on the second send, new proof on confirmation."},
				"locale":        gin.H{"type": "string", "description": "Email language."},
				"tenantId":      gin.H{"type": "integer", "minimum": 1, "description": "Workspace identifier for platform recovery only."},
				"caseReference": gin.H{"type": "string", "pattern": "^[A-Za-z0-9][A-Za-z0-9._-]{2,95}$", "description": "Required manual recovery reference for platform operators only."},
			},
		},
		"AccountAttachSendRequest": gin.H{
			"type":        "object",
			"description": "Email a code to the address to bind as the workspace's account email (issue #72).",
			"required":    []string{"email"},
			"properties": gin.H{
				"email":  gin.H{"type": "string", "format": "email", "example": "owner@example.com"},
				"locale": gin.H{"type": "string", "example": "en"},
			},
		},
		"AccountAttachConfirmRequest": gin.H{
			"type":        "object",
			"description": "Bind the address with the code sent to it (issue #72). A later repeat answers 409 ACCOUNT_EMAIL_EXISTS.",
			"required":    []string{"email", "code"},
			"properties": gin.H{
				"email": gin.H{"type": "string", "format": "email", "example": "owner@example.com"},
				"code":  gin.H{"type": "string", "example": "123456"},
			},
		},
		"AccountVerificationConfirmRequest": gin.H{
			"type":        "object",
			"description": "The 6-digit verify_email code. Not needed when the account is already verified.",
			"properties": gin.H{
				"code": gin.H{"type": "string", "example": "123456"},
			},
		},
		"ChangePasswordRequest": gin.H{
			"type":     "object",
			"required": []string{"currentPassword", "newPassword"},
			"properties": gin.H{
				"currentPassword": gin.H{"type": "string", "format": "password", "example": "old-password"},
				"newPassword":     gin.H{"type": "string", "format": "password", "example": "NewPassword123!"},
			},
		},
		"AdminUser": gin.H{
			"type":        "object",
			"description": "Admin operator account. Tenant admins are scoped by tenantId; super admins have tenantId omitted.",
			"properties": gin.H{
				"id":           gin.H{"type": "integer", "example": 1},
				"tenantId":     gin.H{"type": "integer", "nullable": true, "example": 3},
				"tenantCode":   gin.H{"type": "string", "example": "tenant-a"},
				"tenantName":   gin.H{"type": "string", "example": "Tenant A"},
				"username":     gin.H{"type": "string", "example": "ops-admin"},
				"email":        gin.H{"type": "string", "format": "email", "example": "ops@example.com"},
				"displayName":  gin.H{"type": "string", "example": "Ops Admin"},
				"role":         gin.H{"type": "string", "example": "admin"},
				"isSuperAdmin": gin.H{"type": "boolean", "example": false},
				"isActive":     gin.H{"type": "boolean", "example": true},
				"createdAt":    gin.H{"type": "string", "format": "date-time"},
				"updatedAt":    gin.H{"type": "string", "format": "date-time"},
			},
		},
		"CreateAdminUserRequest": gin.H{
			"type":     "object",
			"required": []string{"username", "email", "password"},
			"properties": gin.H{
				"tenantId":     gin.H{"type": "integer", "nullable": true, "example": 3},
				"username":     gin.H{"type": "string", "example": "tenant-admin"},
				"email":        gin.H{"type": "string", "format": "email", "example": "tenant-admin@example.com"},
				"password":     gin.H{"type": "string", "format": "password", "example": "ChangeMe123!"},
				"displayName":  gin.H{"type": "string", "example": "Tenant Admin"},
				"role":         gin.H{"type": "string", "example": "admin"},
				"isSuperAdmin": gin.H{"type": "boolean", "example": false},
			},
		},
		"Permission": gin.H{
			"type":        "object",
			"description": "Single admin RBAC permission. Names use resource:action format.",
			"properties": gin.H{
				"id":          gin.H{"type": "integer", "example": 91},
				"name":        gin.H{"type": "string", "example": "api_keys:create"},
				"displayName": gin.H{"type": "string", "example": "Create API Keys"},
				"resource":    gin.H{"type": "string", "example": "api_keys"},
				"action":      gin.H{"type": "string", "example": "create"},
				"description": gin.H{"type": "string", "example": "Create new api keys"},
			},
		},
		"PermissionRequest": gin.H{
			"type":     "object",
			"required": []string{"name", "displayName", "resource", "action"},
			"properties": gin.H{
				"name":        gin.H{"type": "string", "example": "reports:list"},
				"displayName": gin.H{"type": "string", "example": "List Reports"},
				"resource":    gin.H{"type": "string", "example": "reports"},
				"action":      gin.H{"type": "string", "example": "list"},
				"description": gin.H{"type": "string", "example": "List reports in admin portal"},
			},
		},
		"Role": gin.H{
			"type":        "object",
			"description": "Tenant-aware admin RBAC role. permissions can be a comma-separated string or JSON array string.",
			"properties": gin.H{
				"id":          gin.H{"type": "integer", "example": 5},
				"tenantId":    gin.H{"type": "integer", "nullable": true, "example": 3},
				"tenantName":  gin.H{"type": "string", "example": "Tenant A"},
				"tenantCode":  gin.H{"type": "string", "example": "tenant-a"},
				"name":        gin.H{"type": "string", "example": "support"},
				"displayName": gin.H{"type": "string", "example": "Support"},
				"description": gin.H{"type": "string", "example": "Support team scoped access"},
				"permissions": gin.H{"type": "string", "example": "analytics:dashboard,contacts:list,contacts:get"},
				"isActive":    gin.H{"type": "boolean", "example": true},
			},
		},
		"RoleRequest": gin.H{
			"type":     "object",
			"required": []string{"name", "displayName"},
			"properties": gin.H{
				"tenantId":    gin.H{"type": "integer", "nullable": true, "example": 3},
				"name":        gin.H{"type": "string", "example": "support"},
				"displayName": gin.H{"type": "string", "example": "Support"},
				"description": gin.H{"type": "string", "example": "Support team scoped access"},
				"permissions": gin.H{"type": "string", "example": "analytics:dashboard,contacts:list,contacts:get"},
				"isActive":    gin.H{"type": "boolean", "example": true},
			},
		},
		"APIKey": gin.H{
			"type":        "object",
			"description": "Admin API key metadata. Raw key is only returned when created.",
			"properties": gin.H{
				"id":            gin.H{"type": "integer", "example": 11},
				"tenantId":      gin.H{"type": "integer", "nullable": true, "example": 3},
				"tenantCode":    gin.H{"type": "string", "example": "tenant-a"},
				"tenantName":    gin.H{"type": "string", "example": "Tenant A"},
				"adminUserId":   gin.H{"type": "integer", "example": 1},
				"adminUsername": gin.H{"type": "string", "example": "admin"},
				"name":          gin.H{"type": "string", "example": "Partner reporting key"},
				"keyPrefix":     gin.H{"type": "string", "example": "wak_123456789abc"},
				"permissions":   stringArrayExample([]string{"analytics:dashboard", "contacts:list"}),
				"isActive":      gin.H{"type": "boolean", "example": true},
				"lastUsedAt":    gin.H{"type": "string", "format": "date-time", "nullable": true},
				"expiresAt":     gin.H{"type": "string", "format": "date-time", "nullable": true},
				"createdAt":     gin.H{"type": "string", "format": "date-time"},
				"updatedAt":     gin.H{"type": "string", "format": "date-time"},
			},
		},
		"CreateAPIKeyRequest": gin.H{
			"type":     "object",
			"required": []string{"name", "permissions"},
			"properties": gin.H{
				"tenantId":    gin.H{"type": "integer", "nullable": true, "description": "Super admin only. Omit for global key; set for tenant-scoped key.", "example": 3},
				"name":        gin.H{"type": "string", "example": "Partner reporting key"},
				"permissions": stringArrayExample([]string{"analytics:dashboard", "contacts:list"}),
				"expiresAt":   gin.H{"type": "string", "format": "date-time", "nullable": true, "example": "2026-05-01T00:00:00Z"},
			},
		},
		"UpdateAPIKeyRequest": gin.H{
			"type": "object",
			"properties": gin.H{
				"name":        gin.H{"type": "string", "example": "Partner reporting key"},
				"permissions": stringArrayExample([]string{"analytics:dashboard", "contacts:list", "contacts:get"}),
				"isActive":    gin.H{"type": "boolean", "example": true},
				"expiresAt":   gin.H{"type": "string", "format": "date-time", "nullable": true, "example": "2026-05-01T00:00:00Z"},
				"clearExpiresAt": gin.H{
					"type":        "boolean",
					"description": "Set true to clear an existing expiration. Takes precedence over expiresAt.",
					"example":     false,
				},
			},
		},
		"CreateAPIKeyResponse": gin.H{
			"type": "object",
			"properties": gin.H{
				"apiKey": schemaRef("APIKey"),
				"key":    gin.H{"type": "string", "description": "Raw API key. Store immediately; it is not returned again.", "example": "wak_4e5f..."},
			},
		},
		"Tenant": gin.H{
			"type": "object",
			"properties": gin.H{
				"id":       gin.H{"type": "integer", "example": 3},
				"name":     gin.H{"type": "string", "example": "Tenant A"},
				"code":     gin.H{"type": "string", "example": "tenant-a"},
				"isActive": gin.H{"type": "boolean", "example": true},
			},
		},
		"TenantPublicConfig": gin.H{
			"type":        "object",
			"description": "Public extension configuration for one tenant. tenantId=0 is a super-admin global default applied to all tenants unless a tenant-specific enabled config exists.",
			"properties": gin.H{
				"id":                gin.H{"type": "integer", "example": 1},
				"tenantId":          gin.H{"type": "integer", "description": "Use 0 for global config; use a positive tenant ID for tenant-specific config.", "example": 0},
				"enabled":           gin.H{"type": "boolean", "example": true},
				"allowedContactIds": stringArrayExample([]string{"6580844907@c.us", "6580844908"}),
				"allowedIps":        stringArrayExample([]string{"203.0.113.10", "10.0.0.0/24"}),
				"messageTemplates":  gin.H{"type": "array", "items": gin.H{"type": "object"}, "example": []gin.H{{"id": "welcome", "content": "Hello"}}},
				"knowledgeBase":     gin.H{"type": "array", "items": gin.H{"type": "object"}, "example": []gin.H{{"id": "faq-hours", "title": "Business hours"}}},
				"tasks":             gin.H{"type": "array", "items": gin.H{"type": "object"}, "example": []gin.H{{"id": "follow-up", "title": "Follow up customer"}}},
				"flows":             gin.H{"type": "array", "items": gin.H{"type": "object"}, "example": []gin.H{{"id": "quote-flow", "name": "Quote Flow", "action": gin.H{"actionId": "act_5f0c", "contextCount": 0}}}},
				"plugins":           gin.H{"type": "array", "items": gin.H{"type": "object"}, "example": []gin.H{{"id": "crm", "name": "CRM", "actionId": "act_5f0c"}}},
				"updatedAt":         gin.H{"type": "string", "format": "date-time"},
			},
		},
		"TenantPublicConfigRequest": gin.H{
			"type":        "object",
			"description": "Update public extension configuration. Arrays must be JSON arrays. Path tenantId=0 updates the global config and is super-admin only. Flows and plugins may only name team actions of the workspace, and the global config has none.",
			"properties": gin.H{
				"enabled":           gin.H{"type": "boolean", "example": true},
				"allowedContactIds": stringArrayExample([]string{"6580844907@c.us", "6580844908"}),
				"allowedIps":        stringArrayExample([]string{"203.0.113.10", "10.0.0.0/24"}),
				"messageTemplates":  gin.H{"type": "array", "items": gin.H{"type": "object"}, "example": []gin.H{{"id": "welcome", "content": "Hello"}}},
				"knowledgeBase":     gin.H{"type": "array", "items": gin.H{"type": "object"}, "example": []gin.H{{"id": "faq-hours", "title": "Business hours"}}},
				"tasks":             gin.H{"type": "array", "items": gin.H{"type": "object"}, "example": []gin.H{{"id": "follow-up", "title": "Follow up customer"}}},
				"flows":             gin.H{"type": "array", "items": gin.H{"type": "object"}, "example": []gin.H{{"id": "quote-flow", "name": "Quote Flow", "action": gin.H{"actionId": "act_5f0c", "contextCount": 0}}}},
				"plugins":           gin.H{"type": "array", "items": gin.H{"type": "object"}, "example": []gin.H{{"id": "crm", "name": "CRM", "actionId": "act_5f0c"}}},
			},
		},
		"Contact": gin.H{
			"type":        "object",
			"description": "Synced WhatsApp contact detail in admin portal format.",
			"properties": gin.H{
				"id":               gin.H{"type": "integer", "example": 31},
				"tenantId":         gin.H{"type": "integer", "example": 3},
				"userId":           gin.H{"type": "integer", "example": 12},
				"externalId":       gin.H{"type": "string", "example": "6580844907@c.us"},
				"displayName":      gin.H{"type": "string", "example": "John Tan"},
				"phoneNumber":      gin.H{"type": "string", "example": "6580844907"},
				"email":            gin.H{"type": "string", "example": "john@example.com"},
				"avatar":           gin.H{"type": "string", "example": "https://example.com/avatar.jpg"},
				"lastMessage":      gin.H{"type": "string", "example": "Hello"},
				"lastMessageTime":  gin.H{"type": "string", "nullable": true, "example": "2026-05-14T10:00:00Z"},
				"previewMessageId": gin.H{"type": "string", "example": "3EB095B5B3BBB1202757D7"},
				"previewTimestamp": gin.H{"type": "integer", "format": "int64", "example": 1778127779},
				"hasChat":          gin.H{"type": "boolean", "nullable": true, "example": true},
				"server":           gin.H{"type": "string", "example": "c.us"},
				"isActive":         gin.H{"type": "boolean", "example": true},
				"createdAt":        gin.H{"type": "string", "format": "date-time"},
				"updatedAt":        gin.H{"type": "string", "format": "date-time"},
			},
		},
		"ChatMessage": gin.H{
			"type":        "object",
			"description": "WhatsApp chat message. userId identifies the WhatsApp user whose mailbox/contact scope produced this message.",
			"properties": gin.H{
				"id":              gin.H{"type": "string", "example": "false_6580844907@c.us_3EB095B5B3BBB1202757D7"},
				"userId":          gin.H{"type": "integer", "example": 12},
				"chatId":          gin.H{"type": "string", "example": "6580844907@c.us"},
				"from":            gin.H{"type": "string", "example": "6580844907@c.us"},
				"to":              gin.H{"type": "string", "example": "6586424504@c.us"},
				"body":            gin.H{"type": "string", "example": "Hello"},
				"type":            gin.H{"type": "string", "example": "chat"},
				"timestamp":       gin.H{"type": "integer", "format": "int64", "example": 1778127779},
				"isFromMe":        gin.H{"type": "boolean", "example": false},
				"isMedia":         gin.H{"type": "boolean", "example": false},
				"ack":             gin.H{"type": "integer", "example": 2},
				"hasReaction":     gin.H{"type": "boolean", "example": false},
				"isForwarded":     gin.H{"type": "boolean", "example": false},
				"deleted":         gin.H{"type": "boolean", "example": false},
				"source":          gin.H{"type": "string", "example": "client"},
				"quotedMessageId": gin.H{"type": "string", "example": "quoted-message-id"},
				"updatedAt":       gin.H{"type": "string", "format": "date-time"},
				"version":         gin.H{"type": "integer", "example": 1},
				"extra":           gin.H{"type": "object", "additionalProperties": true},
			},
		},
		"ChatList": gin.H{
			"type":        "object",
			"description": "Admin chat conversation summary.",
			"properties": gin.H{
				"chatId":            gin.H{"type": "string", "example": "6580844907@c.us"},
				"lastMessageBody":   gin.H{"type": "string", "example": "Hello"},
				"lastMessageTime":   gin.H{"type": "integer", "format": "int64", "example": 1778127779},
				"unreadCount":       gin.H{"type": "integer", "format": "int64", "example": 2},
				"totalMessageCount": gin.H{"type": "integer", "format": "int64", "example": 128},
			},
		},
		"PhoneChatMessages": gin.H{
			"type":        "object",
			"description": "Messages for the WhatsApp user resolved by phone, grouped by date and then contact external ID.",
			"properties": gin.H{
				"phone":  gin.H{"type": "string", "example": "+65 8642 4504"},
				"userId": gin.H{"type": "integer", "example": 309},
				"dates": gin.H{
					"type": "object",
					"additionalProperties": gin.H{
						"type": "object",
						"additionalProperties": gin.H{
							"type":        "object",
							"description": "Contact detail and messages for one contact under the date bucket.",
							"properties": gin.H{
								"contact":  schemaRef("PhoneChatContact"),
								"messages": gin.H{"type": "array", "items": schemaRef("ChatMessage")},
							},
						},
					},
				},
				"callLogs": gin.H{
					"type": "object",
					"additionalProperties": gin.H{
						"type": "object",
						"additionalProperties": gin.H{
							"type":        "object",
							"description": "Contact detail and call logs for one contact under the date bucket.",
							"properties": gin.H{
								"contact": schemaRef("PhoneChatContact"),
								"logs":    gin.H{"type": "array", "items": schemaRef("CallLog")},
							},
						},
					},
				},
			},
		},
		"CallLog": gin.H{
			"type":        "object",
			"description": "WhatsApp call log entry.",
			"properties": gin.H{
				"id":                gin.H{"type": "string", "example": "call-1"},
				"remote":            gin.H{"type": "string", "example": "6580844907@c.us"},
				"from":              gin.H{"type": "string", "example": "6586424504@c.us"},
				"to":                gin.H{"type": "string", "example": "6580844907@c.us"},
				"fromMe":            gin.H{"type": "boolean", "example": true},
				"type":              gin.H{"type": "string", "example": "voice"},
				"timestamp":         gin.H{"type": "string", "format": "date-time"},
				"callOutcome":       gin.H{"type": "string", "example": "answered"},
				"isVideoCall":       gin.H{"type": "boolean", "example": false},
				"callDuration":      gin.H{"type": "integer", "example": 42},
				"callCreator":       gin.H{"type": "string", "example": "6586424504@c.us"},
				"callParticipants":  gin.H{"type": "array", "items": gin.H{"type": "object", "additionalProperties": true}},
				"viewMode":          gin.H{"type": "string", "example": "default"},
				"messageRangeIndex": gin.H{"type": "string", "example": "0"},
				"rowId":             gin.H{"type": "integer", "format": "int64", "example": 1001},
				"isMdHistoryMsg":    gin.H{"type": "boolean", "example": false},
				"isCallLink":        gin.H{"type": "boolean", "example": false},
				"star":              gin.H{"type": "boolean", "example": false},
				"ephemeralDuration": gin.H{"type": "integer", "example": 0},
				"version":           gin.H{"type": "integer", "example": 1},
				"source":            gin.H{"type": "string", "example": "client"},
				"deleted":           gin.H{"type": "boolean", "example": false},
				"updatedAt":         gin.H{"type": "string", "format": "date-time"},
				"remoteContact":     schemaRef("CallLogContact"),
				"fromContact":       schemaRef("CallLogContact"),
			},
		},
		"CallLogContact": gin.H{
			"type":        "object",
			"description": "Minimal contact summary for a call participant. fromContact is the caller, remoteContact is the receiver.",
			"properties": gin.H{
				"externalId":  gin.H{"type": "string", "example": "6580844907@c.us"},
				"displayName": gin.H{"type": "string", "example": "John Tan"},
				"phone":       gin.H{"type": "string", "example": "6580844907"},
			},
		},
		"SendWhatsAppMessageRequest": gin.H{
			"type":        "object",
			"required":    []string{"phone", "message"},
			"description": "Payload for pushing a WhatsApp text message to a recipient phone. The recipient must be a known user in the system.",
			"properties": gin.H{
				"phone":   gin.H{"type": "string", "example": "+65 8084 4907", "description": "Recipient phone number. Accepts spaces, plus signs, or country-code variants; matched against the users table with normalization."},
				"message": gin.H{"type": "string", "example": "Your order has shipped. Reply here if you have any questions.", "description": "Text content of the WhatsApp message to send."},
				"userId":  gin.H{"type": "string", "example": "12", "description": "Optional sender account user id. Defaults to the system-configured sender phone when omitted."},
			},
		},
		"WhatsAppMessageTask": gin.H{
			"type":        "object",
			"description": "WhatsApp message delivery task enqueued for background processing.",
			"properties": gin.H{
				"taskId": gin.H{"type": "integer", "format": "int64", "example": 42, "description": "Id of the created message task used to track delivery."},
				"chatId": gin.H{"type": "string", "example": "6580844907@c.us", "description": "WhatsApp chat id derived from the recipient phone."},
			},
		},
		"PhoneChatContact": gin.H{
			"type":        "object",
			"description": "Synced contact detail included in /admin/chat-messages/by-phone grouped results.",
			"properties": gin.H{
				"id":            gin.H{"type": "integer", "example": 88},
				"tenantId":      gin.H{"type": "integer", "example": 3},
				"userId":        gin.H{"type": "integer", "example": 309},
				"externalId":    gin.H{"type": "string", "example": "6580844907@c.us"},
				"displayName":   gin.H{"type": "string", "example": "John Tan"},
				"phone":         gin.H{"type": "string", "example": "6580844907"},
				"server":        gin.H{"type": "string", "example": "c.us"},
				"isActive":      gin.H{"type": "boolean", "example": true},
				"contactInfo":   gin.H{"type": "object", "additionalProperties": true},
				"customData":    gin.H{"type": "object", "additionalProperties": true},
				"createdAt":     gin.H{"type": "string", "format": "date-time"},
				"updatedAt":     gin.H{"type": "string", "format": "date-time"},
				"dataUpdatedAt": gin.H{"type": "string", "format": "date-time"},
			},
		},
		"User": gin.H{
			"type":        "object",
			"description": "WhatsApp extension user account managed from the admin portal.",
			"properties": gin.H{
				"id":              gin.H{"type": "integer", "example": 12},
				"tenantId":        gin.H{"type": "integer", "example": 3},
				"name":            gin.H{"type": "string", "example": "John Tan"},
				"email":           gin.H{"type": "string", "format": "email", "example": "john@example.com"},
				"phone":           gin.H{"type": "string", "example": "6586424504"},
				"whatsappId":      gin.H{"type": "string", "example": "6586424504@c.us"},
				"roleId":          gin.H{"type": "integer", "nullable": true, "example": 2},
				"extensionOnline": gin.H{"type": "boolean", "example": true},
				"lastOnlineAt":    gin.H{"type": "string", "format": "date-time", "nullable": true},
				"isActive":        gin.H{"type": "boolean", "example": true},
				"createdAt":       gin.H{"type": "string", "format": "date-time"},
				"updatedAt":       gin.H{"type": "string", "format": "date-time"},
			},
		},
		"Seat": gin.H{
			"type":        "object",
			"description": "The owner or a member of a workspace.",
			"properties": gin.H{
				"id":             gin.H{"type": "integer", "example": 12},
				"displayName":    gin.H{"type": "string", "example": "John Tan"},
				"email":          gin.H{"type": "string", "example": "john@example.com"},
				"externalId":     gin.H{"type": "string", "description": "Empty until the account has a WhatsApp number.", "example": "6586424504@c.us"},
				"phone":          gin.H{"type": "string", "example": "6586424504"},
				"whatsappRoleId": gin.H{"type": "integer", "nullable": true, "example": 2},
				"status":         gin.H{"type": "string", "enum": []string{"active", "inactive"}, "example": "active"},
				"isOwner":        gin.H{"type": "boolean", "example": false},
				"usesSeat":       gin.H{"type": "boolean", "example": true},
				"overLimit":      gin.H{"type": "boolean", "description": "The seat has only the functions of the Free plan, because more seats are in use than the plan includes.", "example": false},
				"createdAt":      gin.H{"type": "string", "format": "date-time"},
				"lastLoginAt":    gin.H{"type": "string", "format": "date-time", "nullable": true},
			},
		},
		"SeatList": gin.H{
			"type":        "object",
			"description": "The seats of a workspace, the owner first, then in the order they joined.",
			"properties": gin.H{
				"seatLimit":   gin.H{"type": "integer", "example": 3},
				"seatsUsed":   gin.H{"type": "integer", "example": 1},
				"seats":       gin.H{"type": "array", "items": schemaRef("Seat")},
				"invitations": gin.H{"type": "array", "items": schemaRef("SeatInvitation")},
			},
		},
		"SeatInvitation": gin.H{
			"type":        "object",
			"description": "An invitation that was not accepted yet. It takes a seat until it expires.",
			"properties": gin.H{
				"id":             gin.H{"type": "integer", "example": 7},
				"email":          gin.H{"type": "string", "format": "email", "example": "mei@example.com"},
				"whatsappRoleId": gin.H{"type": "integer", "nullable": true, "example": 2},
				"seatId":         gin.H{"type": "integer", "nullable": true, "description": "The seat that the person takes over.", "example": nil},
				"sentAt":         gin.H{"type": "string", "format": "date-time"},
				"expiresAt":      gin.H{"type": "string", "format": "date-time"},
				"expired":        gin.H{"type": "boolean", "example": false},
			},
		},
		"SeatInvitationRequest": gin.H{
			"type":        "object",
			"description": "Invite an email address. Without a role the seat gets the default one, or keeps its role when it is handed over.",
			"required":    []string{"email"},
			"properties": gin.H{
				"email":          gin.H{"type": "string", "format": "email", "example": "mei@example.com"},
				"whatsappRoleId": gin.H{"type": "integer", "nullable": true, "example": 2},
				"locale":         gin.H{"type": "string", "description": "Language of the email.", "example": "en"},
			},
		},
		"SeatInvitationResendRequest": gin.H{
			"type":        "object",
			"description": "Send a new link.",
			"properties": gin.H{
				"locale": gin.H{"type": "string", "description": "Language of the email.", "example": "en"},
			},
		},
		"SeatRequest": gin.H{
			"type":        "object",
			"description": "Change a seat. A field that is left out keeps its value.",
			"properties": gin.H{
				"displayName":    gin.H{"type": "string", "example": "John Tan"},
				"whatsappRoleId": gin.H{"type": "integer", "nullable": true, "example": 2},
				"status":         gin.H{"type": "string", "enum": []string{"active", "inactive"}, "example": "active"},
			},
		},
		"UserRequest": gin.H{
			"type":        "object",
			"description": "Create or update a WhatsApp extension user.",
			"properties": gin.H{
				"tenantId":   gin.H{"type": "integer", "example": 3},
				"name":       gin.H{"type": "string", "example": "John Tan"},
				"email":      gin.H{"type": "string", "format": "email", "example": "john@example.com"},
				"phone":      gin.H{"type": "string", "example": "6586424504"},
				"whatsappId": gin.H{"type": "string", "example": "6586424504@c.us"},
				"roleId":     gin.H{"type": "integer", "nullable": true, "example": 2},
				"isActive":   gin.H{"type": "boolean", "example": true},
			},
		},
		"TenantRequest": gin.H{
			"type":        "object",
			"description": "Create or update a tenant workspace.",
			"properties": gin.H{
				"name":     gin.H{"type": "string", "example": "Tenant A"},
				"code":     gin.H{"type": "string", "example": "tenant-a"},
				"isActive": gin.H{"type": "boolean", "example": true},
			},
		},
		"ContactRequest": gin.H{
			"type":        "object",
			"description": "Create or update a synced contact record.",
			"properties": gin.H{
				"tenantId":    gin.H{"type": "integer", "example": 3},
				"userId":      gin.H{"type": "integer", "example": 12},
				"externalId":  gin.H{"type": "string", "example": "6580844907@c.us"},
				"displayName": gin.H{"type": "string", "example": "John Tan"},
				"phoneNumber": gin.H{"type": "string", "example": "6580844907"},
				"email":       gin.H{"type": "string", "example": "john@example.com"},
				"avatar":      gin.H{"type": "string", "example": "https://example.com/avatar.jpg"},
				"tags":        gin.H{"type": "string", "description": "Names separated by commas.", "example": "VIP,Singapore"},
				"notes":       gin.H{"type": "string", "example": "Prefers calls after 6 pm"},
				"locale":      gin.H{"type": "string", "example": "en"},
				"isActive":    gin.H{"type": "boolean", "example": true},
			},
		},
		"AnalyticsResult": gin.H{
			"type":        "object",
			"description": "Analytics payload for dashboard, growth, activity, health, and recent activity endpoints.",
			"properties": gin.H{
				"tenantId":    gin.H{"type": "integer", "nullable": true, "example": 3},
				"metric":      gin.H{"type": "string", "example": "activeUsers"},
				"value":       gin.H{"type": "number", "example": 128},
				"series":      gin.H{"type": "array", "items": schemaRef("AnalyticsPoint"), "example": []gin.H{{"label": "2026-05-29", "value": 12}}},
				"generatedAt": gin.H{"type": "string", "format": "date-time", "example": "2026-05-29T10:00:00Z"},
			},
		},
		"AnalyticsPoint": gin.H{
			"type":        "object",
			"description": "Single chart point returned by analytics endpoints.",
			"properties": gin.H{
				"label": gin.H{"type": "string", "example": "2026-05-29"},
				"value": gin.H{"type": "number", "example": 12},
			},
		},
		"KnowledgeEntry": gin.H{
			"type":        "object",
			"description": "Knowledge base entry available to extension AI features.",
			"properties": gin.H{
				"id":        gin.H{"type": "integer", "example": 101},
				"tenantId":  gin.H{"type": "integer", "example": 3},
				"title":     gin.H{"type": "string", "example": "Business hours"},
				"question":  gin.H{"type": "string", "example": "What are your business hours?"},
				"answer":    gin.H{"type": "string", "example": "We are open from 9 AM to 6 PM."},
				"tags":      stringArrayExample([]string{"faq", "support"}),
				"isActive":  gin.H{"type": "boolean", "example": true},
				"createdAt": gin.H{"type": "string", "format": "date-time"},
				"updatedAt": gin.H{"type": "string", "format": "date-time"},
			},
		},
		"KnowledgeEntryRequest": gin.H{
			"type":        "object",
			"description": "Create or update a knowledge base entry.",
			"properties": gin.H{
				"userId": gin.H{"type": "integer", "example": 12, "description": "User who owns the entry. Only used when creating it."},
				"title":  gin.H{"type": "string", "example": "Business hours"},
				"answer": gin.H{"type": "string", "example": "We are open from 9 AM to 6 PM."},
				"tags":   stringArrayExample([]string{"faq", "support"}),
			},
		},
		"Message": gin.H{
			"type":        "object",
			"description": "Message template or message record managed by the admin portal.",
			"properties": gin.H{
				"id":        gin.H{"type": "integer", "example": 501},
				"tenantId":  gin.H{"type": "integer", "example": 3},
				"title":     gin.H{"type": "string", "example": "Follow-up template"},
				"body":      gin.H{"type": "string", "example": "Hi {name}, following up on {plate}."},
				"type":      gin.H{"type": "string", "example": "template"},
				"isActive":  gin.H{"type": "boolean", "example": true},
				"createdAt": gin.H{"type": "string", "format": "date-time"},
				"updatedAt": gin.H{"type": "string", "format": "date-time"},
			},
		},
		"Todo": gin.H{
			"type":        "object",
			"description": "Synced task or todo item from extension data.",
			"properties": gin.H{
				"id":          gin.H{"type": "integer", "example": 701},
				"tenantId":    gin.H{"type": "integer", "example": 3},
				"userId":      gin.H{"type": "integer", "example": 12},
				"title":       gin.H{"type": "string", "example": "Call customer"},
				"description": gin.H{"type": "string", "example": "Follow up on the pricing request."},
				"status":      gin.H{"type": "string", "example": "open"},
				"dueAt":       gin.H{"type": "string", "format": "date-time", "nullable": true},
				"createdAt":   gin.H{"type": "string", "format": "date-time"},
				"updatedAt":   gin.H{"type": "string", "format": "date-time"},
			},
		},
		"Campaign": gin.H{
			"type":        "object",
			"description": "Bulk message campaign and delivery status summary.",
			"properties": gin.H{
				"id":                  gin.H{"type": "integer", "example": 9001},
				"tenantId":            gin.H{"type": "integer", "example": 3},
				"userId":              gin.H{"type": "integer", "example": 12},
				"name":                gin.H{"type": "string", "example": "May renewal reminders"},
				"status":              gin.H{"type": "string", "example": "running"},
				"assignedDeviceLabel": gin.H{"type": "string", "description": "Device responsible for sending the campaign.", "example": "Chrome A"},
				"cancelRequestedAt":   gin.H{"type": "string", "nullable": true, "description": "Time of the cancellation request.", "example": "2026-12-26 10:20:00"},
				"forceCancelled":      gin.H{"type": "boolean", "description": "Ended without confirmation from the sending device.", "example": false},
				"failureReason":       gin.H{"type": "string", "description": "Reason the campaign paused or failed.", "example": "SCHEDULE_MISSED"},
				"successCount":        gin.H{"type": "integer", "example": 86},
				"failedCount":         gin.H{"type": "integer", "example": 3},
				"createdAt":           gin.H{"type": "string", "format": "date-time"},
				"updatedAt":           gin.H{"type": "string", "format": "date-time"},
			},
		},
		"TimeBasedReply": gin.H{
			"type":        "object",
			"description": "Time-based auto reply rule configured for extension auto reply.",
			"properties": gin.H{
				"id":        gin.H{"type": "integer", "example": 61},
				"tenantId":  gin.H{"type": "integer", "example": 3},
				"userId":    gin.H{"type": "integer", "example": 12},
				"name":      gin.H{"type": "string", "example": "After-hours reply"},
				"startTime": gin.H{"type": "string", "example": "18:00"},
				"endTime":   gin.H{"type": "string", "example": "09:00"},
				"replyText": gin.H{"type": "string", "example": "We will reply during business hours."},
				"isActive":  gin.H{"type": "boolean", "example": true},
				"createdAt": gin.H{"type": "string", "format": "date-time"},
				"updatedAt": gin.H{"type": "string", "format": "date-time"},
			},
		},
		"CustomTag": gin.H{
			"type":        "object",
			"description": "Custom tag synced from extension contact data.",
			"properties": gin.H{
				"id":        gin.H{"type": "integer", "example": 44},
				"tenantId":  gin.H{"type": "integer", "example": 3},
				"userId":    gin.H{"type": "integer", "example": 12},
				"name":      gin.H{"type": "string", "example": "VIP"},
				"color":     gin.H{"type": "string", "example": "#2563eb"},
				"createdAt": gin.H{"type": "string", "format": "date-time"},
				"updatedAt": gin.H{"type": "string", "format": "date-time"},
			},
		},
		"MediaTag": gin.H{
			"type":        "object",
			"description": "Tag used to classify uploaded media assets.",
			"properties": gin.H{
				"id":         gin.H{"type": "integer", "example": 30},
				"tenantId":   gin.H{"type": "integer", "example": 3},
				"name":       gin.H{"type": "string", "example": "invoice"},
				"color":      gin.H{"type": "string", "example": "#0f766e"},
				"usageCount": gin.H{"type": "integer", "example": 18},
				"createdAt":  gin.H{"type": "string", "format": "date-time"},
				"updatedAt":  gin.H{"type": "string", "format": "date-time"},
			},
		},
		"MediaTagRequest": gin.H{
			"type":        "object",
			"description": "Create or update a media tag.",
			"properties": gin.H{
				"tenantId": gin.H{"type": "integer", "example": 3},
				"name":     gin.H{"type": "string", "example": "invoice"},
				"color":    gin.H{"type": "string", "example": "#0f766e"},
			},
		},
		"Media": gin.H{
			"type":        "object",
			"description": "Uploaded media asset metadata.",
			"properties": gin.H{
				"id":          gin.H{"type": "integer", "example": 81},
				"tenantId":    gin.H{"type": "integer", "example": 3},
				"userId":      gin.H{"type": "integer", "example": 12},
				"url":         gin.H{"type": "string", "example": "https://wamedia.example.com/asset"},
				"contentType": gin.H{"type": "string", "example": "image/jpeg"},
				"fileName":    gin.H{"type": "string", "example": "photo.jpg"},
				"fileSize":    gin.H{"type": "integer", "format": "int64", "example": 843211},
				"tags":        stringArrayExample([]string{"invoice"}),
				"createdAt":   gin.H{"type": "string", "format": "date-time"},
				"updatedAt":   gin.H{"type": "string", "format": "date-time"},
			},
		},
		"MediaRequest": gin.H{
			"type":        "object",
			"description": "Create or update uploaded media metadata.",
			"properties": gin.H{
				"tenantId":    gin.H{"type": "integer", "example": 3},
				"userId":      gin.H{"type": "integer", "example": 12},
				"url":         gin.H{"type": "string", "example": "https://wamedia.example.com/asset"},
				"contentType": gin.H{"type": "string", "example": "image/jpeg"},
				"fileName":    gin.H{"type": "string", "example": "photo.jpg"},
				"fileSize":    gin.H{"type": "integer", "format": "int64", "example": 843211},
				"tags":        stringArrayExample([]string{"invoice"}),
			},
		},
		"MediaStats": gin.H{
			"type":        "object",
			"description": "Aggregate media storage and usage statistics.",
			"properties": gin.H{
				"totalFiles": gin.H{"type": "integer", "example": 128},
				"totalBytes": gin.H{"type": "integer", "format": "int64", "example": 94561230},
				"byType":     gin.H{"type": "object", "additionalProperties": gin.H{"type": "integer"}, "example": gin.H{"image/jpeg": 80}},
			},
		},
		"Setting": gin.H{
			"type":        "object",
			"description": "Admin-visible system setting.",
			"properties": gin.H{
				"key":       gin.H{"type": "string", "example": "sync.batchSize"},
				"value":     gin.H{"type": "string", "example": "200"},
				"group":     gin.H{"type": "string", "example": "sync"},
				"updatedAt": gin.H{"type": "string", "format": "date-time"},
			},
		},
		"Session": gin.H{
			"type":        "object",
			"description": "Admin session created by login.",
			"properties": gin.H{
				"id":          gin.H{"type": "integer", "example": 3001},
				"adminUserId": gin.H{"type": "integer", "example": 1},
				"username":    gin.H{"type": "string", "example": "admin"},
				"ipAddress":   gin.H{"type": "string", "example": "203.0.113.10"},
				"userAgent":   gin.H{"type": "string", "example": "Mozilla/5.0"},
				"isActive":    gin.H{"type": "boolean", "example": true},
				"expiresAt":   gin.H{"type": "string", "format": "date-time"},
				"createdAt":   gin.H{"type": "string", "format": "date-time"},
				"updatedAt":   gin.H{"type": "string", "format": "date-time"},
			},
		},
		"Action": gin.H{
			"type":        "object",
			"description": "WhatsApp extension page or operation permission action.",
			"properties": gin.H{
				"id":          gin.H{"type": "integer", "example": 15},
				"tenantId":    gin.H{"type": "integer", "nullable": true, "example": 3},
				"key":         gin.H{"type": "string", "example": "bulk-message:send"},
				"name":        gin.H{"type": "string", "example": "Send bulk message"},
				"module":      gin.H{"type": "string", "example": "bulk-message"},
				"type":        gin.H{"type": "string", "example": "operation"},
				"description": gin.H{"type": "string", "example": "Allows sending a bulk message campaign."},
				"isActive":    gin.H{"type": "boolean", "example": true},
			},
		},
		"ActionRequest": gin.H{
			"type":        "object",
			"description": "Create or update an extension permission action.",
			"properties": gin.H{
				"tenantId":    gin.H{"type": "integer", "nullable": true, "example": 3},
				"key":         gin.H{"type": "string", "example": "bulk-message:send"},
				"name":        gin.H{"type": "string", "example": "Send bulk message"},
				"module":      gin.H{"type": "string", "example": "bulk-message"},
				"type":        gin.H{"type": "string", "example": "operation"},
				"description": gin.H{"type": "string", "example": "Allows sending a bulk message campaign."},
				"isActive":    gin.H{"type": "boolean", "example": true},
			},
		},
		"WhatsAppRole": gin.H{
			"type":        "object",
			"description": "Tenant-scoped extension role that controls pages and operations in the WhatsApp extension.",
			"properties": gin.H{
				"id":          gin.H{"type": "integer", "example": 6},
				"tenantId":    gin.H{"type": "integer", "example": 3},
				"name":        gin.H{"type": "string", "example": "Sales"},
				"description": gin.H{"type": "string", "example": "Sales team access."},
				"isActive":    gin.H{"type": "boolean", "example": true},
				"permissions": stringArrayExample([]string{"contacts", "bulk-message:send"}),
				"createdAt":   gin.H{"type": "string", "format": "date-time"},
				"updatedAt":   gin.H{"type": "string", "format": "date-time"},
			},
		},
		"WhatsAppRoleRequest": gin.H{
			"type":        "object",
			"description": "Create or update a WhatsApp extension role.",
			"properties": gin.H{
				"tenantId":    gin.H{"type": "integer", "example": 3},
				"name":        gin.H{"type": "string", "example": "Sales"},
				"description": gin.H{"type": "string", "example": "Sales team access."},
				"isActive":    gin.H{"type": "boolean", "example": true},
			},
		},
		"WhatsAppRolePermissionSet": gin.H{
			"type":        "object",
			"description": "Page and operation permissions assigned to a WhatsApp extension role.",
			"properties": gin.H{
				"roleId":     gin.H{"type": "integer", "example": 6},
				"pages":      stringArrayExample([]string{"contacts", "bulk-message"}),
				"operations": stringArrayExample([]string{"bulk-message:send", "contacts:sync"}),
			},
		},
		"WhatsAppRolePermissionRequest": gin.H{
			"type":        "object",
			"description": "Replace page and operation permissions for a WhatsApp extension role.",
			"properties": gin.H{
				"pages":      stringArrayExample([]string{"contacts", "bulk-message"}),
				"operations": stringArrayExample([]string{"bulk-message:send", "contacts:sync"}),
			},
		},
		"LogEntry": gin.H{
			"type":        "object",
			"description": "Application log entry visible in the admin portal.",
			"properties": gin.H{
				"id":        gin.H{"type": "integer", "example": 12001},
				"level":     gin.H{"type": "string", "example": "ERROR"},
				"message":   gin.H{"type": "string", "example": "GORM query error"},
				"source":    gin.H{"type": "string", "example": "gorm_logger.go:97"},
				"traceId":   gin.H{"type": "string", "example": "20260529100000-abcd1234"},
				"fields":    gin.H{"type": "object", "additionalProperties": true},
				"createdAt": gin.H{"type": "string", "format": "date-time"},
			},
		},
		"ErrorStatistics": gin.H{
			"type":        "object",
			"description": "Aggregated error counts and recent error summary.",
			"properties": gin.H{
				"totalErrors": gin.H{"type": "integer", "example": 12},
				"bySource":    gin.H{"type": "object", "additionalProperties": gin.H{"type": "integer"}, "example": gin.H{"gorm_logger.go": 3}},
				"recent":      gin.H{"type": "array", "items": schemaRef("LogEntry")},
			},
		},
		"AdminMCPResponse": gin.H{
			"type":        "object",
			"description": "Streamable HTTP MCP JSON-RPC response for admin OpenAPI tools.",
			"properties": gin.H{
				"jsonrpc": gin.H{"type": "string", "example": "2.0"},
				"id":      gin.H{"type": "integer", "nullable": true, "example": 1},
				"result":  gin.H{"type": "object", "additionalProperties": true},
				"error":   gin.H{"type": "object", "additionalProperties": true, "nullable": true},
			},
		},
		"AdminMCPRequest": gin.H{
			"type":        "object",
			"description": "Streamable HTTP MCP JSON-RPC request sent to the admin MCP endpoint.",
			"properties": gin.H{
				"jsonrpc": gin.H{"type": "string", "example": "2.0"},
				"id":      gin.H{"type": "integer", "nullable": true, "example": 1},
				"method":  gin.H{"type": "string", "example": "tools/list"},
				"params":  gin.H{"type": "object", "additionalProperties": true, "example": gin.H{}},
			},
		},
	}

	ensureAdminOpenAPISchemaDescriptions(schemas)
	return schemas
}

// Admin authentication and permission middleware return an error name instead
// of the numeric or string code used by application handlers.
func adminMiddlewareError(name string) gin.H {
	return gin.H{
		"type":     "object",
		"required": []string{"error", "message"},
		"properties": gin.H{
			"error":   gin.H{"type": "string", "enum": []string{name}},
			"message": gin.H{"type": "string"},
		},
	}
}

func codedErrorSchema(envelope string, code any, message string) gin.H {
	return gin.H{
		"allOf":    []gin.H{schemaRef(envelope)},
		"required": []string{"code"},
		"example":  gin.H{"code": code, "message": message},
	}
}

func operationResponses(method, path string) gin.H {
	responses := gin.H{
		"200": operationSuccessResponse(method, path),
		"400": errorResponse("Bad Request", "Invalid query, path parameter, or request body."),
		"401": errorResponse("Unauthorized", "Missing or invalid Bearer token / admin API key."),
		"403": errorResponse("Forbidden", "Authenticated admin does not have the required permission."),
		"404": errorResponse("Not Found", "Resource was not found."),
		"500": errorResponse("Internal Server Error", "Unexpected server-side error."),
	}
	protected := !isPublicAdminOpenAPIRoute(path)
	if protected {
		responses["401"] = jsonResponse("Unauthorized", gin.H{"anyOf": []gin.H{
			adminMiddlewareError("unauthorized"),
			codedErrorSchema("ErrorEnvelope", 401, "Unauthorized"),
		}})
	}
	if protected && !middleware.VerifiedEmailExempt(path, adminVerifiedEmailExempt("/admin")) {
		responses["403"] = jsonResponse("Forbidden by permissions or email verification policy", gin.H{"anyOf": []gin.H{
			adminMiddlewareError("forbidden"),
			codedErrorSchema("ErrorEnvelope", 403, "Forbidden"),
			codedErrorSchema("AuthErrorEnvelope", "EMAIL_VERIFICATION_REQUIRED", "Verify your account email to use this feature."),
		}})
		responses["500"] = jsonResponse("Internal Server Error", gin.H{"anyOf": []gin.H{
			adminMiddlewareError("internal_error"),
			codedErrorSchema("ErrorEnvelope", 500, "Unexpected server-side error."),
		}})
	}
	if protected && !middleware.RouteExempt(method, path, adminTeamPortalExempt("/admin")) {
		responses["402"] = jsonResponse("Payment Required. The plan of the workspace does not include this function.",
			codedErrorSchema("AuthErrorEnvelope", "UPGRADE_REQUIRED", "This feature requires a paid plan upgrade"))
	}
	if path == "/admin/change-password" {
		responses["403"] = jsonResponse("A signed-in administrator session is required.", adminMiddlewareError("forbidden"))
		responses["409"] = errorResponse("Conflict", "The administrator changed before the password update completed.")
	}
	if (method == http.MethodPut || method == http.MethodDelete) && (path == "/admin/users/:id" || path == "/admin/admin-users/:id") {
		responses["409"] = errorResponse("Conflict", "Protected owner or linked administrator identity, conflicting edit or duplicate identity.")
	}
	if method == http.MethodPatch && path == "/admin/seats/:id" {
		responses["402"] = errorResponse("Payment Required", "All seats are in use (SEAT_LIMIT_REACHED) or the workspace has no Business plan (UPGRADE_REQUIRED).")
		responses["409"] = errorResponse("Conflict", "Protected owner, conflicting edit or a disabled workspace.")
	}
	if method == http.MethodPost && strings.HasPrefix(path, "/admin/seats/") {
		responses["402"] = errorResponse("Payment Required", "All seats are in use (SEAT_LIMIT_REACHED) or the workspace has no Business plan (UPGRADE_REQUIRED).")
		responses["409"] = errorResponse("Conflict", "EMAIL_IN_USE, INVITATION_EXISTS, the seat of the owner or a disabled workspace.")
		responses["429"] = errorResponse("Too Many Requests", "RESEND_COOLDOWN with retryAfterSeconds.")
		responses["503"] = errorResponse("Service Unavailable", "Emails cannot be sent (EMAIL_CODE_UNAVAILABLE).")
	}
	if method == http.MethodPost && path == "/admin/billing/seats" {
		responses["402"] = errorResponse("Payment Required", "The workspace has no paid Business plan (UPGRADE_REQUIRED).")
		responses["409"] = errorResponse("Conflict", "SUBSCRIPTION_PAYMENT_DUE, SEAT_CHANGE_SCHEDULED, SUBSCRIPTION_CHANGED or RENEWAL_CANCELED.")
		responses["503"] = errorResponse("Service Unavailable", "Stripe is not configured or could not be read.")
	}
	if method == http.MethodPost && path == "/admin/users" {
		responses["402"] = errorResponse("Payment Required", "All seats are in use (SEAT_LIMIT_REACHED) or the workspace has no Business plan (UPGRADE_REQUIRED).")
	}
	if method == http.MethodPut && path == "/admin/users/:id" {
		responses["402"] = errorResponse("Payment Required", "All seats are in use (SEAT_LIMIT_REACHED).")
	}
	// Authentication and verification run before the GET method rejection.
	if method == http.MethodGet && path == "/admin/mcp" {
		return gin.H{
			"401": responses["401"],
			"402": responses["402"],
			"403": responses["403"],
			"405": jsonResponse("Method Not Allowed. Use POST /admin/mcp for Streamable HTTP JSON-RPC requests.", adminMiddlewareError("method_not_allowed")),
			"500": responses["500"],
		}
	}
	if strings.HasPrefix(path, "/admin/auth/email/") {
		addAccountEmailResponses(responses, method, path)
	}
	return responses
}

func addAccountEmailResponses(responses gin.H, method, path string) {
	delete(responses, "404")
	responses["503"] = authErrorResponse("Service Unavailable", "EMAIL_CODE_UNAVAILABLE", "Email codes are not configured.")
	conflict := codedErrorSchema("AuthErrorEnvelope", "NO_ACCOUNT_EMAIL", "The workspace has no account email.")
	if method == http.MethodGet && path == "/admin/auth/email/verification" {
		delete(responses, "403")
		conflict["properties"] = gin.H{
			"verificationRequired": gin.H{
				"type":        "boolean",
				"description": "Whether email verification is enforced. Present for a workspace without an account email, omitted for a platform admin without a workspace.",
			},
		}
		conflict["example"].(gin.H)["verificationRequired"] = true
		responses["409"] = jsonResponse("No account email", conflict)
		return
	}

	send := strings.HasSuffix(path, "/send-code")
	badCode, badMessage := "INVALID_CODE", "Invalid or expired verification code."
	if send {
		badCode, badMessage = "EMAIL_TOO_LONG", "The account email is too long."
	}
	responses["403"] = jsonResponse("API keys cannot send or confirm email codes.", adminMiddlewareError("forbidden"))
	if strings.HasPrefix(path, "/admin/auth/email/attach/") || strings.HasPrefix(path, "/admin/auth/email/transfer/") {
		responses["403"] = jsonResponse("A binding-capable user session is required.", gin.H{"anyOf": []gin.H{
			adminMiddlewareError("forbidden"),
			codedErrorSchema("AuthErrorEnvelope", "ATTACH_REQUIRES_ADMIN", "Only the built-in admin role may bind."),
		}})
		conflict = codedErrorSchema("AuthErrorEnvelope", "ACCOUNT_EMAIL_EXISTS", "ACCOUNT_EMAIL_EXISTS, EMAIL_IN_USE or NO_ACCOUNT_EMAIL.")
		badCode, badMessage = "INVALID_EMAIL", "The email is invalid or too long."
		if !send {
			badMessage += " Confirmation also rejects invalid or expired codes."
		}
	}
	if strings.HasPrefix(path, "/admin/auth/email/transfer/") || strings.HasPrefix(path, "/admin/auth/email/verification/") {
		conflict = gin.H{"anyOf": []gin.H{conflict, codedErrorSchema("AuthErrorEnvelope", "ACCOUNT_EMAIL_CHANGED", "Restart the change."), codedErrorSchema("AuthErrorEnvelope", "ACCOUNT_RECOVERY_REQUIRED", "Manual reconciliation required.")}}
		badMessage = "Invalid target or verification code."
	}
	responses["409"] = jsonResponse("Conflict", conflict)
	responses["400"] = jsonResponse("Bad Request", gin.H{"oneOf": []gin.H{
		codedErrorSchema("AuthErrorEnvelope", badCode, badMessage),
		codedErrorSchema("ErrorEnvelope", 400, "Invalid request body."),
	}})
	limit := codedErrorSchema("AuthErrorEnvelope", "TOO_MANY_ATTEMPTS", "Too many incorrect attempts.")
	if send {
		limit = codedErrorSchema("AuthErrorEnvelope", "RESEND_COOLDOWN", "Wait before requesting another code.")
		limit["example"].(gin.H)["retryAfterSeconds"] = 42
	}
	limited := jsonResponse("Too Many Requests", gin.H{"oneOf": []gin.H{
		limit, codedErrorSchema("ErrorEnvelope", 429, "Too many requests"),
	}})
	if send {
		limited["headers"] = gin.H{"Retry-After": gin.H{
			"description": "Seconds until resend, only for RESEND_COOLDOWN.",
			"schema":      gin.H{"type": "integer", "minimum": 1},
			"example":     42,
		}}
	}
	responses["429"] = limited
	if path == "/admin/auth/email/recovery/confirm" {
		delete(responses, "403")
		delete(responses, "409")
		responses["429"] = jsonResponse("Too Many Requests", codedErrorSchema("ErrorEnvelope", 429, "Too many requests"))
	}
}

func operationSuccessResponse(method, path string) gin.H {
	if path == "/admin/openapi.json" || path == "/admin/swagger.json" {
		return jsonResponse("OpenAPI document.", gin.H{
			"type":                 "object",
			"additionalProperties": true,
			"example": gin.H{
				"openapi": "3.0.3",
				"info":    gin.H{"title": "WA Plus Admin Portal API", "version": "1.0.0"},
				"paths":   gin.H{},
			},
		})
	}
	if method == http.MethodDelete || strings.HasSuffix(path, "/cleanup") || strings.Contains(path, "/deactivate") || path == "/admin/logout" || path == "/admin/change-password" {
		return jsonResponse("Operation completed successfully.", gin.H{
			"allOf":   []gin.H{schemaRef("SuccessEnvelope")},
			"example": gin.H{"code": 0, "data": "OK"},
		})
	}

	if isListRoute(method, path) {
		return paginatedResponse(schemaForRoute(path), listExampleForPath(path))
	}

	switch method + " " + path {
	case "POST /admin/auth/google":
		return successDataResponse("Admin sign-in succeeded.", schemaRef("LoginResponse"), gin.H{
			"token":       "6f8b2a...",
			"user":        gin.H{"id": 12, "tenantId": 3, "username": "owner@example.com", "email": "owner@example.com", "role": "admin", "isSuperAdmin": false, "isActive": true},
			"permissions": []string{"contacts:read", "billing:manage"},
			"expiresAt":   "2026-04-25T09:00:00Z",
		})
	case "POST /admin/login":
		return successDataResponse("Admin login succeeded.", schemaRef("LoginResponse"), gin.H{
			"token":       "6f8b2a...",
			"user":        gin.H{"id": 1, "username": "admin", "role": "super_admin", "isSuperAdmin": true, "isActive": true},
			"permissions": []string{"*"},
			"expiresAt":   "2026-04-25T09:00:00Z",
		})
	case "GET /admin/contacts/by-chat-id":
		return successDataResponse("Matching synced contacts for the chat ID.", gin.H{
			"type":  "array",
			"items": schemaRef("Contact"),
		}, listExampleForPath(path))
	case "GET /admin/seats/invitations":
		return successDataResponse("The invitations of the workspace that were not accepted yet.", gin.H{
			"type":  "array",
			"items": schemaRef("SeatInvitation"),
		}, []gin.H{exampleForSchema("SeatInvitation")})
	case "GET /admin/integrations/actions":
		return successDataResponse("Team actions of the workspace.", gin.H{
			"type": "array",
			"items": gin.H{"type": "object", "properties": gin.H{
				"id":             gin.H{"type": "string", "example": "act_5f0c"},
				"name":           gin.H{"type": "string", "example": "Find order"},
				"kind":           gin.H{"type": "string", "enum": []string{"read", "write"}},
				"connectionName": gin.H{"type": "string", "example": "Order system"},
				"inputs":         stringArrayExample([]string{"contact.phone"}),
			}},
		}, []gin.H{{"id": "act_5f0c", "name": "Find order", "kind": "read", "connectionName": "Order system", "inputs": []string{"contact.phone"}}})
	case "POST /admin/auth/email/recovery/confirm", "POST /admin/auth/email/transfer/send-code", "POST /admin/auth/email/transfer/confirm":
		stages := []string{"current", "new", "pending"}
		if strings.HasSuffix(path, "/confirm") {
			stages = []string{"complete"}
		}
		return successDataResponse("Mailbox change stage.", gin.H{"type": "object", "required": []string{"stage"}, "properties": gin.H{"stage": gin.H{"type": "string", "enum": stages}}}, gin.H{"stage": stages[0]})
	case "POST /admin/auth/email/attach/send-code":
		return successDataResponse("Code sent to the address.", gin.H{"type": "object", "properties": gin.H{"sent": gin.H{"type": "boolean", "example": true}}},
			gin.H{"sent": true})
	case "POST /admin/auth/email/verification/confirm", "POST /admin/auth/email/attach/confirm":
		return successDataResponse("The account email is verified.", schemaRef("AccountEmailStatus"),
			gin.H{"emailHint": "o***@example.com", "emailVerified": true, "verificationRequired": true})
	case "GET /admin/auth/email/verification", "POST /admin/auth/email/verification/send-code":
		return successDataResponse("Account email verification state.", schemaRef("AccountEmailStatus"),
			gin.H{"emailHint": "o***@example.com", "emailVerified": false, "verificationRequired": true})
	case "GET /admin/me":
		return successDataResponse("Current admin profile and permissions.", gin.H{
			"type": "object",
			"properties": gin.H{
				"user":        schemaRef("AdminUser"),
				"permissions": stringArrayExample([]string{"analytics:dashboard", "api_keys:list"}),
			},
		}, gin.H{
			"user":        gin.H{"id": 1, "username": "admin", "role": "super_admin", "isSuperAdmin": true},
			"permissions": []string{"*"},
		})
	case "POST /admin/api-keys":
		return successDataResponse("API key created. The raw key is returned once.", schemaRef("CreateAPIKeyResponse"), gin.H{
			"apiKey": gin.H{"id": 11, "name": "Partner reporting key", "keyPrefix": "wak_123456789abc", "permissions": []string{"analytics:dashboard"}},
			"key":    "wak_4e5f...",
		})
	}

	return successDataResponse("Resource payload.", schemaForRoute(path), exampleForSchema(schemaNameForPath(path)))
}

func operationRequestBody(method, path string) gin.H {
	if method != http.MethodPost && method != http.MethodPut && method != http.MethodPatch {
		return nil
	}
	if noRequestBody(method, path) {
		return nil
	}

	schemaName := requestSchemaName(method, path)
	schema := schemaRef(schemaName)
	if path == "/admin/auth/email/transfer/confirm" {
		schema = gin.H{"allOf": []gin.H{schema, {"required": []string{"code"}}}}
	}
	return gin.H{
		"required": !strings.HasPrefix(path, "/admin/auth/email/verification/"),
		"content": gin.H{
			"application/json": gin.H{
				"schema":  schema,
				"example": requestExample(method, path),
			},
		},
	}
}

func noRequestBody(method, path string) bool {
	noBodyRoutes := map[string]bool{
		"POST /admin/logout":           true,
		"POST /admin/sessions/cleanup": true,
		"POST /admin/logs/cleanup":     true,
	}
	return noBodyRoutes[method+" "+path]
}

func queryParameters(method, path string) []gin.H {
	params := make([]gin.H, 0)
	if isListRoute(method, path) {
		params = append(params,
			queryParam("page", "integer", "Page number, starting from 1.", 1),
			queryParam("pageSize", "integer", "Number of records per page. Server caps large values.", 20),
		)
	}

	switch path {
	case "/admin/permissions":
		params = append(params,
			queryParam("resource", "string", "Filter by permission resource/module, for example api_keys or contacts.", "api_keys"),
			queryParam("search", "string", "Search name, display name, resource, action, or description.", "key"),
		)
	case "/admin/sessions":
		params = append(params, queryParam("adminUserId", "string", "Filter sessions by admin user ID.", "1"))
	case "/admin/analytics/top-tenants", "/admin/analytics/recent-activity":
		params = append(params, queryParam("limit", "integer", "Maximum number of records to return.", 10))
	case "/admin/contacts", "/admin/messages", "/admin/todos", "/admin/campaigns", "/admin/time-based-replies", "/admin/custom-tags", "/admin/media", "/admin/media-tags":
		params = append(params,
			queryParam("tenantId", "string", "Super admin only. Restrict data to a tenant.", "3"),
			queryParam("userId", "string", "Restrict data to a WhatsApp user where supported.", "12"),
			queryParam("search", "string", "Free-text search where supported.", "john"),
		)
	case "/admin/contacts/by-whatsapp-user-phone":
		params = append(params,
			queryParam("phone", "string", "Required WhatsApp user phone number. Accepts spaces, plus signs, or country-code variants.", "+65 8084 4907"),
			queryParam("tenantId", "string", "Super admin only. Restrict data to a tenant. Tenant admins are automatically scoped to their tenant.", "3"),
			queryParam("search", "string", "Free-text search within the matched user's contacts.", "john"),
		)
	case "/admin/integrations/actions":
		params = append(params,
			queryParam("tenantId", "string", "Workspace whose team actions are listed. Required for super admins. Tenant admins can only name their own.", "3"),
		)
	case "/admin/whatsapp/messages/send":
		params = append(params,
			queryParam("tenantId", "string", "Super admin only. Restrict the recipient lookup to a tenant. Tenant admins are automatically scoped to their tenant.", "3"),
		)
	case "/admin/contacts/by-chat-user":
		params = append(params,
			queryParam("chatId", "string", "Required WhatsApp chat/contact ID, for example 6580844907@c.us or 120363123456789012@g.us.", "6580844907@c.us"),
			queryParam("userId", "string", "Required WhatsApp user ID that owns the synced contact.", "12"),
			queryParam("tenantId", "string", "Super admin only. Restrict data to a tenant. Tenant admins are automatically scoped to their tenant.", "3"),
		)
	case "/admin/contacts/by-chat-id":
		params = append(params,
			queryParam("chatId", "string", "Required WhatsApp chat/contact ID. Returns all matching synced contacts for this chat ID in the current tenant scope.", "6580844907@c.us"),
			queryParam("tenantId", "string", "Super admin only. Restrict data to a tenant. Tenant admins are automatically scoped to their tenant.", "3"),
		)
	case "/admin/call-logs":
		params = append(params,
			queryParam("tenantId", "string", "Super admin only. Restrict data to a tenant. Tenant admins are automatically scoped to their tenant.", "3"),
			queryParam("userId", "string", "Restrict call logs to a synced WhatsApp user ID from the admin WhatsApp user list.", "309"),
			queryParam("search", "string", "Search call ID, remote, from, or to fields.", "6580844907"),
			queryParam("startTimestamp", "integer", "Optional start time as Unix seconds or Unix milliseconds. Takes precedence over startDate when provided.", 1777507200),
			queryParam("endTimestamp", "integer", "Optional end time as Unix seconds or Unix milliseconds. Takes precedence over endDate when provided.", 1777593599),
			queryParam("startDate", "string", "Optional start date/time. Supports YYYY-MM-DD, RFC3339, Unix seconds, or Unix milliseconds when startTimestamp is omitted.", "2026-05-01"),
			queryParam("endDate", "string", "Optional end date/time. Supports YYYY-MM-DD, RFC3339, Unix seconds, or Unix milliseconds when endTimestamp is omitted.", "2026-05-29"),
		)
	case "/admin/call-logs/:id":
		description := "The WhatsApp user whose record is meant. Both sides of a call have the same call ID."
		if method == http.MethodDelete {
			description += " Required."
		}
		params = append(params,
			queryParam("tenantId", "string", "Super admin only. Restrict data to a tenant. Tenant admins are automatically scoped to their tenant.", "3"),
			queryParam("userId", "string", description, "309"),
		)
	case "/admin/call-logs/by-participants":
		params = append(params,
			queryParam("from", "string", "Optional exact caller/from WhatsApp ID or phone value. At least one of from or to is required.", "6580844907@c.us"),
			queryParam("to", "string", "Optional exact callee/to WhatsApp ID or phone value. At least one of from or to is required.", "6586424504@c.us"),
			queryParam("tenantId", "string", "Super admin only. Restrict data to a tenant. Tenant admins are automatically scoped to their tenant.", "3"),
			queryParam("userId", "string", "Restrict call logs to a synced WhatsApp user ID from the admin WhatsApp user list.", "309"),
			queryParam("startTimestamp", "integer", "Optional start time as Unix seconds or Unix milliseconds. Takes precedence over startDate when provided.", 1777507200),
			queryParam("endTimestamp", "integer", "Optional end time as Unix seconds or Unix milliseconds. Takes precedence over endDate when provided.", 1777593599),
			queryParam("startDate", "string", "Optional start date/time. Supports YYYY-MM-DD, RFC3339, Unix seconds, or Unix milliseconds when startTimestamp is omitted.", "2026-05-01"),
			queryParam("endDate", "string", "Optional end date/time. Supports YYYY-MM-DD, RFC3339, Unix seconds, or Unix milliseconds when endTimestamp is omitted.", "2026-05-29"),
		)
	case "/admin/chat-messages/contact-messages":
		params = append(params,
			queryParam("userId", "string", "WhatsApp user ID that owns the contact.", "12"),
			queryParam("contactExternalId", "string", "WhatsApp contact external ID, for example 6580844907@c.us.", "6580844907@c.us"),
		)
	case "/admin/chat-messages/group-messages":
		params = append(params,
			queryParam("chatId", "string", "Required WhatsApp group chat ID. Must end with @g.us.", "120363123456789012@g.us"),
			queryParam("startDate", "string", "Optional start date/time. Supports YYYY-MM-DD, RFC3339, Unix seconds, or Unix milliseconds.", "2026-04-01"),
			queryParam("endDate", "string", "Optional end date/time. Supports YYYY-MM-DD, RFC3339, Unix seconds, or Unix milliseconds.", "2026-04-27"),
			queryParam("tenantId", "string", "Super admin only. Restrict data to a tenant. Tenant admins are automatically scoped to their tenant.", "3"),
		)
	case "/admin/chat-messages/group-messages/search":
		params = append(params,
			queryParam("startDate", "string", "Required start date/time. Supports YYYY-MM-DD, RFC3339, Unix seconds, or Unix milliseconds.", "2026-04-01"),
			queryParam("endDate", "string", "Required end date/time. Supports YYYY-MM-DD, RFC3339, Unix seconds, or Unix milliseconds.", "2026-04-27"),
			queryParam("keyword", "string", "Keyword matched case-insensitively against message bodies. Defaults to gearbox overhaul.", "gearbox overhaul"),
			queryParam("tenantId", "string", "Super admin only. Restrict data to a tenant. Tenant admins are automatically scoped to their tenant.", "3"),
		)
	case "/admin/chat-messages/by-phone":
		params = append(params,
			queryParam("phone", "string", "WhatsApp user phone number. The server resolves this to a WhatsApp user, then returns that user's contact chat history in the date range.", "+65 8642 4504"),
			queryParam("startDate", "string", "Start date/time. Supports YYYY-MM-DD, RFC3339, Unix seconds, or Unix milliseconds.", "2026-04-01"),
			queryParam("endDate", "string", "End date/time. Supports YYYY-MM-DD, RFC3339, Unix seconds, or Unix milliseconds.", "2026-04-27"),
			queryParam("tenantId", "string", "Super admin only. Restrict data to a tenant.", "3"),
		)
	case "/admin/chat-messages/by-contact-phone":
		params = append(params,
			queryParam("phone", "string", "Required contact phone number. The server searches cloud contacts, keeps contacts with contact_info.hasChat=true, deduplicates contact_external_id, then returns chat messages for those chat IDs.", "+65 8084 4907"),
			queryParam("startTimestamp", "integer", "Optional start time as Unix seconds or milliseconds. startDate is also accepted for compatibility.", 1777516200),
			queryParam("endTimestamp", "integer", "Optional end time as Unix seconds or milliseconds. endDate is also accepted for compatibility.", 1777602600),
			queryParam("tenantId", "string", "Super admin only. Restrict data to a tenant. Tenant admins are automatically scoped to their tenant.", "3"),
		)
	case "/admin/seats", "/admin/seats/invitations", "/admin/seats/invitations/:id", "/admin/seats/invitations/:id/resend":
		params = append(params, queryParam("tenantId", "integer", "Super admin only. The workspace. Tenant admins are automatically scoped to their tenant.", 3))
	case "/admin/whatsapp-roles", "/admin/actions":
		params = append(params, queryParam("tenantId", "integer", "Tenant scope for workspace-level RBAC resources.", 3))
	}

	return params
}

func isListRoute(method, path string) bool {
	if method != http.MethodGet {
		return false
	}
	listRoutes := map[string]bool{
		"/admin/admin-users":                         true,
		"/admin/users":                               true,
		"/admin/tenants":                             true,
		"/admin/contacts":                            true,
		"/admin/contacts/by-whatsapp-user-phone":     true,
		"/admin/knowledge":                           true,
		"/admin/messages":                            true,
		"/admin/call-logs":                           true,
		"/admin/call-logs/by-participants":           true,
		"/admin/todos":                               true,
		"/admin/campaigns":                           true,
		"/admin/time-based-replies":                  true,
		"/admin/chat-messages":                       true,
		"/admin/chat-messages/group-messages":        true,
		"/admin/chat-messages/group-messages/search": true,
		"/admin/custom-tags":                         true,
		"/admin/media-tags":                          true,
		"/admin/media":                               true,
		"/admin/settings":                            true,
		"/admin/permissions":                         true,
		"/admin/roles":                               true,
		"/admin/sessions":                            true,
		"/admin/api-keys":                            true,
		"/admin/actions":                             true,
		"/admin/whatsapp-roles":                      true,
		"/admin/logs":                                true,
	}
	return listRoutes[path]
}

func schemaForRoute(path string) gin.H {
	return schemaRef(schemaNameForPath(path))
}

func schemaNameForPath(path string) string {
	switch {
	case path == "/admin/mcp":
		return "AdminMCPResponse"
	case path == "/admin/seats":
		return "SeatList"
	case strings.HasPrefix(path, "/admin/seats/invitations"), path == "/admin/seats/:id/handover":
		return "SeatInvitation"
	case strings.HasPrefix(path, "/admin/seats/"):
		return "Seat"
	case strings.HasPrefix(path, "/admin/users"):
		return "User"
	case strings.HasPrefix(path, "/admin/analytics"):
		return "AnalyticsResult"
	case strings.HasPrefix(path, "/admin/admin-users"):
		return "AdminUser"
	case strings.HasPrefix(path, "/admin/knowledge"):
		return "KnowledgeEntry"
	case strings.HasPrefix(path, "/admin/messages"):
		return "Message"
	case strings.HasPrefix(path, "/admin/call-logs"):
		return "CallLog"
	case strings.HasPrefix(path, "/admin/todos"):
		return "Todo"
	case strings.HasPrefix(path, "/admin/campaigns"):
		return "Campaign"
	case strings.HasPrefix(path, "/admin/time-based-replies"):
		return "TimeBasedReply"
	case strings.HasPrefix(path, "/admin/custom-tags"):
		return "CustomTag"
	case strings.HasPrefix(path, "/admin/media-tags"):
		return "MediaTag"
	case path == "/admin/media/stats":
		return "MediaStats"
	case strings.HasPrefix(path, "/admin/media"):
		return "Media"
	case strings.HasPrefix(path, "/admin/settings"):
		return "Setting"
	case strings.HasPrefix(path, "/admin/permissions"):
		return "Permission"
	case strings.HasPrefix(path, "/admin/roles"):
		return "Role"
	case strings.HasPrefix(path, "/admin/sessions"):
		return "Session"
	case strings.HasPrefix(path, "/admin/api-keys"):
		return "APIKey"
	case strings.HasPrefix(path, "/admin/actions"):
		return "Action"
	case strings.Contains(path, "/whatsapp-roles/") && (strings.HasSuffix(path, "/permissions") || strings.HasSuffix(path, "/actions")):
		return "WhatsAppRolePermissionSet"
	case strings.HasPrefix(path, "/admin/whatsapp-roles"):
		return "WhatsAppRole"
	case path == "/admin/logs/statistics/errors":
		return "ErrorStatistics"
	case strings.HasPrefix(path, "/admin/logs"):
		return "LogEntry"
	case path == "/admin/whatsapp/messages/send":
		return "WhatsAppMessageTask"
	case path == "/admin/register":
		return "LoginResponse"
	case path == "/admin/billing/subscription":
		return "BillingSubscription"
	case strings.HasPrefix(path, "/admin/billing/"):
		return "BillingSessionResponse"
	case strings.HasPrefix(path, "/admin/tenants"):
		return "Tenant"
	case strings.HasPrefix(path, "/admin/tenant-public-configs"):
		return "TenantPublicConfig"
	case strings.HasPrefix(path, "/admin/contacts"):
		return "Contact"
	case path == "/admin/chat-messages/chats":
		return "ChatList"
	case path == "/admin/chat-messages/group-messages/search":
		return "GroupMessageSearchItem"
	case path == "/admin/chat-messages/by-phone" || path == "/admin/chat-messages/by-contact-phone":
		return "PhoneChatMessages"
	case path == "/admin/chat-messages" || path == "/admin/chat-messages/chats/:chatId" || path == "/admin/chat-messages/group-messages" || path == "/admin/chat-messages/contact-messages" || path == "/admin/chat-messages/test-contact-messages":
		return "ChatMessage"
	default:
		return "AdminMCPResponse"
	}
}

func requestSchemaName(method, path string) string {
	switch {
	case path == "/admin/auth/email/recovery/confirm":
		return "RecoveryConfirmation"
	case path == "/admin/login":
		return "LoginRequest"
	case path == "/admin/auth/google":
		return "GoogleSignInRequest"
	case path == "/admin/register":
		return "RegisterRequest"
	case path == "/admin/billing/checkout-session":
		return "BillingCheckoutRequest"
	case path == "/admin/billing/portal-session":
		return "BillingPortalRequest"
	case path == "/admin/billing/seats":
		return "BillingSeatsRequest"
	case path == "/admin/mcp":
		return "AdminMCPRequest"
	case path == "/admin/change-password":
		return "ChangePasswordRequest"
	case path == "/admin/auth/email/verification/send-code":
		return "AccountVerificationSendRequest"
	case path == "/admin/auth/email/verification/confirm":
		return "AccountVerificationConfirmRequest"
	case strings.HasPrefix(path, "/admin/auth/email/transfer/"):
		return "MailboxChangeRequest"
	case path == "/admin/auth/email/attach/send-code":
		return "AccountAttachSendRequest"
	case path == "/admin/auth/email/attach/confirm":
		return "AccountAttachConfirmRequest"
	case strings.HasPrefix(path, "/admin/admin-users") && method == http.MethodPost:
		return "CreateAdminUserRequest"
	case path == "/admin/seats/invitations/:id/resend":
		return "SeatInvitationResendRequest"
	case path == "/admin/seats/invitations", path == "/admin/seats/:id/handover":
		return "SeatInvitationRequest"
	case strings.HasPrefix(path, "/admin/seats/"):
		return "SeatRequest"
	case strings.HasPrefix(path, "/admin/users"):
		return "UserRequest"
	case path == "/admin/register":
		return "LoginResponse"
	case path == "/admin/billing/subscription":
		return "BillingSubscription"
	case strings.HasPrefix(path, "/admin/billing/"):
		return "BillingSessionResponse"
	case strings.HasPrefix(path, "/admin/tenants"):
		return "TenantRequest"
	case strings.HasPrefix(path, "/admin/contacts"):
		return "ContactRequest"
	case strings.HasPrefix(path, "/admin/knowledge"):
		return "KnowledgeEntryRequest"
	case strings.HasPrefix(path, "/admin/permissions"):
		return "PermissionRequest"
	case strings.HasPrefix(path, "/admin/roles"):
		return "RoleRequest"
	case strings.HasPrefix(path, "/admin/media-tags"):
		return "MediaTagRequest"
	case strings.HasPrefix(path, "/admin/media"):
		return "MediaRequest"
	case path == "/admin/api-keys" && method == http.MethodPost:
		return "CreateAPIKeyRequest"
	case strings.HasPrefix(path, "/admin/api-keys") && method == http.MethodPut:
		return "UpdateAPIKeyRequest"
	case strings.HasPrefix(path, "/admin/actions"):
		return "ActionRequest"
	case strings.Contains(path, "/whatsapp-roles/") && (strings.HasSuffix(path, "/permissions") || strings.HasSuffix(path, "/actions")):
		return "WhatsAppRolePermissionRequest"
	case strings.HasPrefix(path, "/admin/whatsapp-roles"):
		return "WhatsAppRoleRequest"
	case path == "/admin/whatsapp/messages/send" && method == http.MethodPost:
		return "SendWhatsAppMessageRequest"
	case strings.HasPrefix(path, "/admin/tenant-public-configs") && method == http.MethodPut:
		return "TenantPublicConfigRequest"
	default:
		return schemaNameForPath(path)
	}
}

func operationDescription(method, path string) string {
	if strings.HasPrefix(path, "/admin/auth/email/transfer/") {
		return "Requires a signed-in workspace administrator and proof of both addresses. Platform operators can only initiate recovery with a manual case reference. The recipient confirms separately. The recipient budget is 5/hour and 10/24h with 60 seconds between sends."
	}
	if isPublicAdminOpenAPIRoute(path) {
		switch path {
		case "/admin/auth/email/recovery/confirm":
			return "Only the intended recipient can submit the private recovery link token, email and code. No session required."
		case "/admin/login":
			return "Authenticate an admin user and create a 24-hour admin session token."
		case "/admin/auth/google":
			return "Sign in an existing workspace administrator with a Google ID token. Never creates an account or a workspace."
		case "/admin/register":
			return "Self-serve workspace registration. Creates a tenant, owner admin account, and starter trial subscription."
		case "/admin/openapi.json", "/admin/swagger.json":
			return "Public documentation endpoint. Returns the admin OpenAPI document without requiring admin authentication."
		default:
			return "Public admin documentation endpoint."
		}
	}
	if strings.HasPrefix(path, "/admin/tenant-public-configs") {
		return "Requires admin permission `" + adminRoutePermission(method, path) + "`. Super admins may use tenantId=0 to manage the global config for all tenants. Tenant admins can only access their own positive tenant ID."
	}
	if isAdminAPIKeyOnlyRoute(path) {
		if path == "/admin/whatsapp/messages/send" {
			return "Requires a valid `X-Admin-API-Key` header. Verifies the recipient phone exists as a user in the system, enqueues the WhatsApp text message, and returns the created message task id. Returns 404 when the recipient phone is not a known user."
		}
		return "Requires a valid `X-Admin-API-Key` header. Callback processing is idempotent; duplicate/no-op callbacks return success with processed=false."
	}
	if permission := adminRoutePermission(method, path); permission != "" {
		return "Requires admin permission `" + permission + "`. Tenant admins only see data within their tenant scope; super admins can access all tenant data."
	}
	return "Authenticated admin operation."
}

func isPublicAdminOpenAPIRoute(path string) bool {
	switch path {
	case "/admin/auth/email/recovery/confirm", "/admin/login", "/admin/auth/google", "/admin/register", "/admin/openapi.json", "/admin/swagger.json":
		return true
	default:
		return false
	}
}

func isAdminAPIKeyOnlyRoute(path string) bool {
	switch path {
	case "/admin/whatsapp/messages/send":
		return true
	default:
		return false
	}
}

func schemaRef(name string) gin.H {
	return gin.H{"$ref": "#/components/schemas/" + name}
}

func stringArrayExample(example []string) gin.H {
	return gin.H{
		"type":    "array",
		"items":   gin.H{"type": "string"},
		"example": example,
	}
}

func ensureAdminOpenAPISchemaDescriptions(schemas gin.H) {
	for schemaName, rawSchema := range schemas {
		schema, ok := rawSchema.(gin.H)
		if !ok {
			continue
		}
		ensureSchemaPropertyDescriptions(schemaName, schema)
	}
}

func ensureSchemaPropertyDescriptions(schemaName string, schema gin.H) {
	properties, ok := schema["properties"].(gin.H)
	if !ok {
		return
	}
	for propertyName, rawProperty := range properties {
		property, ok := rawProperty.(gin.H)
		if !ok {
			continue
		}
		if _, hasRef := property["$ref"]; !hasRef {
			if description, ok := property["description"].(string); !ok || strings.TrimSpace(description) == "" {
				property["description"] = adminOpenAPIPropertyDescription(propertyName, schemaName)
			}
		}
		ensureSchemaPropertyDescriptions(schemaName+"."+propertyName, property)
	}
}

func adminOpenAPIPropertyDescription(propertyName, schemaName string) string {
	descriptions := map[string]string{
		"ack":                       "WhatsApp delivery acknowledgement status for the message.",
		"action":                    "Operation name within the permission resource.",
		"adminUserId":               "Admin user ID associated with the resource.",
		"adminUsername":             "Username of the admin user associated with the API key.",
		"allowedContactIds":         "Contact IDs allowed by this public configuration.",
		"allowedIps":                "IP addresses or CIDR ranges allowed by this public configuration.",
		"answer":                    "Knowledge base answer text.",
		"apiKey":                    "API key metadata returned after creation.",
		"avatar":                    "Contact avatar URL from synced WhatsApp contact data.",
		"body":                      "Message body or template content.",
		"bySource":                  "Error counts grouped by source file or component.",
		"byType":                    "Media counts grouped by MIME content type.",
		"cachedName":                "Display name cached by the Android call log provider.",
		"calleeNumber":              "Phone number that received the call.",
		"callCreator":               "WhatsApp ID that initiated the call.",
		"callDuration":              "Call duration in seconds.",
		"callLogs":                  "Call logs grouped by date and contact external ID.",
		"callOutcome":               "Call outcome reported by WhatsApp, such as answered or missed.",
		"callParticipants":          "Participants included in the WhatsApp call.",
		"callerNumber":              "Phone number that initiated the call.",
		"chatId":                    "WhatsApp chat ID, for example a personal @c.us ID or group @g.us ID.",
		"clearExpiresAt":            "Whether to clear an existing expiration timestamp.",
		"code":                      "Application-level response code. Successful responses use 0.",
		"color":                     "UI color associated with the tag.",
		"contact":                   "Detailed contact data for the grouped chat or call records.",
		"contactInfo":               "Raw contact_info JSON synchronized from the extension.",
		"contentType":               "MIME content type of the media asset.",
		"countryIso":                "ISO country code from Android call log metadata.",
		"createdAt":                 "Creation timestamp in ISO 8601 format.",
		"customData":                "Raw customData JSON synchronized from the extension.",
		"data":                      "Response payload for the operation.",
		"dataUpdatedAt":             "Timestamp when synchronized data was last updated.",
		"date":                      "Call date/time in ISO 8601 format.",
		"dates":                     "Messages grouped by date and then contact external ID.",
		"deleted":                   "Whether the resource has been soft deleted.",
		"description":               "Human-readable description of the resource.",
		"deviceId":                  "Android device ID that uploaded the report.",
		"displayName":               "Human-readable display name shown in the admin portal.",
		"dueAt":                     "Optional todo due timestamp.",
		"email":                     "Email address associated with the user or contact.",
		"enabled":                   "Whether this configuration is enabled.",
		"endTime":                   "Rule end time in local HH:mm format.",
		"ephemeralDuration":         "WhatsApp ephemeral message duration in seconds.",
		"error":                     "JSON-RPC error object when the MCP operation fails.",
		"expiresAt":                 "Expiration timestamp in ISO 8601 format.",
		"externalId":                "External WhatsApp contact ID.",
		"extra":                     "Additional provider-specific message fields.",
		"failedCount":               "Number of failed campaign recipients.",
		"fields":                    "Structured log fields captured with the log entry.",
		"fileName":                  "Original or generated file name.",
		"fileSize":                  "Media file size in bytes.",
		"flows":                     "Workflow definitions exposed to the extension.",
		"from":                      "Caller or sender WhatsApp ID.",
		"fromMe":                    "Whether the message or call was initiated by the current WhatsApp user.",
		"generatedAt":               "Timestamp when the device generated the report.",
		"geocodedLocation":          "Location string supplied by Android call log metadata.",
		"group":                     "Configuration group or module name.",
		"hasChat":                   "Whether the contact has chat history available.",
		"hasReaction":               "Whether the message has reactions.",
		"id":                        "Stable identifier for the resource.",
		"ipAddress":                 "IP address associated with the admin session.",
		"isActive":                  "Whether the resource is active and usable.",
		"isCallLink":                "Whether the call came from a WhatsApp call link.",
		"isForwarded":               "Whether the message was forwarded.",
		"isFromMe":                  "Whether the message was sent by the current WhatsApp user.",
		"isMdHistoryMsg":            "Whether the record came from WhatsApp multi-device history.",
		"isMedia":                   "Whether the message contains media.",
		"isSuperAdmin":              "Whether the admin can manage all tenants and global resources.",
		"jsonrpc":                   "JSON-RPC protocol version.",
		"key":                       "Setting key, API key value, or action key depending on schema.",
		"keyPrefix":                 "Non-secret API key prefix shown for identification.",
		"knowledgeBase":             "Knowledge base entries exposed to the extension.",
		"label":                     "Human-readable label for a chart point.",
		"lastMessage":               "Latest preview message body for the contact.",
		"lastMessageBody":           "Latest message body in a chat conversation.",
		"lastMessageTime":           "Latest message timestamp for a chat conversation.",
		"lastOnlineAt":              "Last time the extension reported the user as online.",
		"lastUsedAt":                "Last time the API key was used.",
		"level":                     "Log severity level.",
		"localNumber":               "Local device phone number involved in the call.",
		"message":                   "Human-readable response or log message.",
		"messageRangeIndex":         "WhatsApp internal message range index.",
		"messageTemplates":          "Message templates exposed to the extension.",
		"messages":                  "Message records for the grouped contact and date.",
		"metric":                    "Analytics metric name.",
		"module":                    "Admin or extension module that owns the permission/action.",
		"name":                      "Resource name.",
		"newPassword":               "Replacement password for the current admin.",
		"normalizedNumber":          "Normalized Android call log phone number.",
		"normalizedRemoteNumber":    "Normalized remote phone number.",
		"number":                    "Raw phone number reported by Android call logs.",
		"operations":                "Operation permission keys assigned to the role.",
		"page":                      "Current page number.",
		"pageSize":                  "Number of records requested per page.",
		"pages":                     "Extension page permission keys assigned to the role.",
		"pagination":                "Pagination metadata for list responses.",
		"password":                  "Password used for admin authentication.",
		"permissions":               "Permission keys assigned to the role or API key.",
		"phone":                     "Phone number associated with the user or contact.",
		"phoneAccountComponentName": "Android phone account component name.",
		"phoneAccountId":            "Android phone account identifier.",
		"phoneNumber":               "Contact phone number without WhatsApp server suffix.",
		"plugins":                   "Plugin definitions exposed to the extension.",
		"previewMessageId":          "ID of the latest preview message from contact_info.preview.",
		"previewTimestamp":          "Timestamp of the latest preview message from contact_info.preview.",
		"question":                  "Knowledge base question text.",
		"quotedMessageId":           "ID of the message quoted by this message.",
		"recent":                    "Recent log entries included in the statistic response.",
		"recordId":                  "External Android call log record ID.",
		"remote":                    "Remote WhatsApp ID or phone number for the call.",
		"remoteNumber":              "Remote phone number involved in the call.",
		"replyText":                 "Auto reply text returned when the rule matches.",
		"resource":                  "RBAC resource/module name.",
		"result":                    "JSON-RPC result payload returned by the MCP operation.",
		"role":                      "Admin role name.",
		"roleId":                    "Role ID associated with the resource.",
		"rowId":                     "Internal database row ID.",
		"sentCount":                 "Number of campaign messages sent.",
		"series":                    "Time series or grouped values for analytics responses.",
		"server":                    "WhatsApp server suffix such as c.us or g.us.",
		"source":                    "System component or synchronization source that produced the record.",
		"star":                      "Whether the message or call was starred.",
		"startTime":                 "Rule start time in local HH:mm format.",
		"status":                    "Current status of the resource.",
		"tags":                      "Tag names assigned to the resource.",
		"tasks":                     "Task definitions exposed to the extension.",
		"tenantCode":                "Tenant code used for tenant-scoped login and filtering.",
		"tenantId":                  "Tenant ID. Null means global/super-admin scope when supported.",
		"tenantName":                "Tenant display name.",
		"title":                     "Resource title.",
		"to":                        "Callee or recipient WhatsApp ID.",
		"token":                     "Admin session bearer token.",
		"total":                     "Total number of records matching the query.",
		"totalBytes":                "Total media storage size in bytes.",
		"totalContacts":             "Total contacts in the campaign.",
		"totalErrors":               "Total error count in the selected period.",
		"totalFiles":                "Total number of media files.",
		"totalMessageCount":         "Total messages in the chat conversation.",
		"totalPages":                "Total page count for the current query.",
		"traceId":                   "Trace ID used to correlate logs for one request.",
		"type":                      "Resource type, message type, call type, or action type depending on schema.",
		"typeName":                  "Android call type name such as INCOMING or OUTGOING.",
		"unreadCount":               "Unread message count for the chat conversation.",
		"updatedAt":                 "Last update timestamp in ISO 8601 format.",
		"uploadMode":                "Upload mode used by the Android call log reporter.",
		"url":                       "Public or signed URL for the media asset.",
		"user":                      "Admin user profile included in the response.",
		"userAgent":                 "Browser user agent associated with the admin session.",
		"userId":                    "WhatsApp extension user ID that owns the data.",
		"username":                  "Admin username.",
		"usageCount":                "Number of resources using the tag.",
		"value":                     "Stored setting value or numeric analytics value.",
		"version":                   "Optimistic version counter for synchronized records.",
		"viewMode":                  "WhatsApp view mode associated with the call log.",
		"whatsappId":                "WhatsApp ID for the extension user.",
	}
	if description, ok := descriptions[propertyName]; ok {
		return description
	}
	return "Field `" + propertyName + "` on `" + schemaName + "`."
}

func jsonResponse(description string, schema gin.H) gin.H {
	return gin.H{
		"description": description,
		"content": gin.H{
			"application/json": gin.H{
				"schema": schema,
			},
		},
	}
}

func successDataResponse(description string, dataSchema gin.H, example any) gin.H {
	return jsonResponse(description, gin.H{
		"allOf": []gin.H{schemaRef("SuccessEnvelope")},
		"properties": gin.H{
			"data": dataSchema,
		},
		"example": gin.H{
			"code": 0,
			"data": example,
		},
	})
}

func paginatedResponse(itemSchema gin.H, example []gin.H) gin.H {
	return jsonResponse("Paginated list response.", gin.H{
		"allOf": []gin.H{schemaRef("SuccessEnvelope")},
		"properties": gin.H{
			"data": gin.H{
				"type":  "array",
				"items": itemSchema,
			},
			"pagination": schemaRef("Pagination"),
		},
		"example": gin.H{
			"code":       0,
			"data":       example,
			"pagination": gin.H{"page": 1, "pageSize": 20, "total": len(example), "totalPages": 1},
		},
	})
}

func authErrorResponse(description, code, message string) gin.H {
	return jsonResponse(description, codedErrorSchema("AuthErrorEnvelope", code, message))
}

func errorResponse(description, message string) gin.H {
	return jsonResponse(description, gin.H{
		"allOf": []gin.H{schemaRef("ErrorEnvelope")},
		"example": gin.H{
			"code":    httpStatusCodeFromDescription(description),
			"data":    nil,
			"message": message,
		},
	})
}

func httpStatusCodeFromDescription(description string) int {
	switch description {
	case "Bad Request":
		return 400
	case "Unauthorized":
		return 401
	case "Forbidden":
		return 403
	case "Not Found":
		return 404
	default:
		return 500
	}
}

func queryParam(name, typ, description string, example any) gin.H {
	return gin.H{
		"name":        name,
		"in":          "query",
		"required":    false,
		"description": description,
		"schema":      gin.H{"type": typ},
		"example":     example,
	}
}

func listExampleForPath(path string) []gin.H {
	return []gin.H{exampleForSchema(schemaNameForPath(path))}
}

func exampleForSchema(name string) gin.H {
	switch name {
	case "AdminUser":
		return gin.H{"id": 1, "username": "ops-admin", "email": "ops@example.com", "role": "admin", "tenantId": 3, "isActive": true, "isSuperAdmin": false}
	case "Permission":
		return gin.H{"id": 91, "name": "api_keys:create", "displayName": "Create API Keys", "resource": "api_keys", "action": "create", "description": "Create new api keys"}
	case "Role":
		return gin.H{"id": 5, "tenantId": 3, "name": "support", "displayName": "Support", "permissions": "analytics:dashboard,contacts:list", "isActive": true}
	case "APIKey":
		return gin.H{"id": 11, "tenantId": 3, "name": "Partner reporting key", "keyPrefix": "wak_123456789abc", "permissions": []string{"analytics:dashboard"}, "isActive": true}
	case "Tenant":
		return gin.H{"id": 3, "name": "Tenant A", "code": "tenant-a", "isActive": true}
	case "TenantPublicConfig":
		return gin.H{"id": 1, "tenantId": 0, "enabled": true, "allowedContactIds": []string{}, "allowedIps": []string{}, "messageTemplates": []gin.H{{"id": "welcome", "content": "Hello"}}, "knowledgeBase": []gin.H{}, "tasks": []gin.H{}, "flows": []gin.H{}, "plugins": []gin.H{}, "updatedAt": "2026-05-15T09:00:00Z"}
	case "WhatsAppMessageTask":
		return gin.H{"taskId": 42, "chatId": "6580844907@c.us"}
	case "Contact":
		return gin.H{"id": 31, "tenantId": 3, "userId": 12, "externalId": "6580844907@c.us", "displayName": "John Tan", "phoneNumber": "6580844907", "avatar": "https://example.com/avatar.jpg", "hasChat": true}
	case "ChatMessage":
		return gin.H{"id": "false_6580844907@c.us_3EB095B5B3BBB1202757D7", "userId": 12, "chatId": "6580844907@c.us", "from": "6580844907@c.us", "to": "6586424504@c.us", "body": "Hello", "type": "chat", "timestamp": 1778127779, "isFromMe": false, "ack": 2}
	case "ChatList":
		return gin.H{"chatId": "6580844907@c.us", "lastMessageBody": "Hello", "lastMessageTime": 1778127779, "unreadCount": 2, "totalMessageCount": 128}
	case "PhoneChatMessages":
		contact := gin.H{"id": 88, "tenantId": 3, "userId": 309, "externalId": "6580844907@c.us", "displayName": "John Tan", "phone": "6580844907", "server": "c.us"}
		return gin.H{
			"phone":  "+65 8642 4504",
			"userId": 309,
			"dates": gin.H{"2026-05-14": gin.H{"6580844907@c.us": gin.H{
				"contact":  contact,
				"messages": []gin.H{{"id": "false_6580844907@c.us_3EB095B5B3BBB1202757D7", "userId": 309, "chatId": "6580844907@c.us", "body": "Hello", "timestamp": 1778127779}},
			}}},
			"callLogs": gin.H{"2026-05-14": gin.H{"6580844907@c.us": gin.H{
				"contact": contact,
				"logs":    []gin.H{{"id": "call-1", "remote": "6580844907@c.us", "type": "voice", "timestamp": "2026-05-14T10:00:00Z", "callOutcome": "answered"}},
			}}},
		}
	case "User":
		return gin.H{"id": 12, "tenantId": 3, "name": "John Tan", "email": "john@example.com", "phone": "6586424504", "whatsappId": "6586424504@c.us", "extensionOnline": true, "isActive": true}
	case "AnalyticsResult":
		return gin.H{"tenantId": 3, "metric": "activeUsers", "value": 128, "series": []gin.H{{"label": "2026-05-29", "value": 12}}, "generatedAt": "2026-05-29T10:00:00Z"}
	case "KnowledgeEntry":
		return gin.H{"id": 101, "tenantId": 3, "title": "Business hours", "question": "What are your business hours?", "answer": "We are open from 9 AM to 6 PM.", "tags": []string{"faq"}, "isActive": true}
	case "Message":
		return gin.H{"id": 501, "tenantId": 3, "title": "Follow-up template", "body": "Hi {name}, following up on {plate}.", "type": "template", "isActive": true}
	case "CallLog":
		return gin.H{"id": "call-1", "remote": "6580844907@c.us", "from": "6586424504@c.us", "to": "6580844907@c.us", "fromMe": true, "type": "voice", "timestamp": "2026-05-14T10:00:00Z", "callOutcome": "answered", "fromContact": gin.H{"externalId": "6586424504@c.us", "displayName": "Support Agent", "phone": "6586424504"}, "remoteContact": gin.H{"externalId": "6580844907@c.us", "displayName": "John Tan", "phone": "6580844907"}}
	case "Todo":
		return gin.H{"id": 701, "tenantId": 3, "userId": 12, "title": "Call customer", "status": "open"}
	case "Campaign":
		return gin.H{"id": 9001, "tenantId": 3, "userId": 12, "name": "May renewal reminders", "status": "running", "assignedDeviceLabel": "Chrome A", "cancelRequestedAt": "2026-12-26 10:20:00", "forceCancelled": false, "failureReason": "", "successCount": 86, "failedCount": 3}
	case "TimeBasedReply":
		return gin.H{"id": 61, "tenantId": 3, "userId": 12, "name": "After-hours reply", "startTime": "18:00", "endTime": "09:00", "replyText": "We will reply during business hours.", "isActive": true}
	case "CustomTag":
		return gin.H{"id": 44, "tenantId": 3, "userId": 12, "name": "VIP", "color": "#2563eb"}
	case "MediaTag":
		return gin.H{"id": 30, "tenantId": 3, "name": "invoice", "color": "#0f766e", "usageCount": 18}
	case "Media":
		return gin.H{"id": 81, "tenantId": 3, "userId": 12, "url": "https://wamedia.example.com/asset", "contentType": "image/jpeg", "fileName": "photo.jpg", "fileSize": 843211, "tags": []string{"invoice"}}
	case "MediaStats":
		return gin.H{"totalFiles": 128, "totalBytes": 94561230, "byType": gin.H{"image/jpeg": 80}}
	case "Setting":
		return gin.H{"key": "sync.batchSize", "value": "200", "group": "sync"}
	case "Session":
		return gin.H{"id": 3001, "adminUserId": 1, "username": "admin", "ipAddress": "203.0.113.10", "isActive": true}
	case "Action":
		return gin.H{"id": 15, "tenantId": 3, "key": "bulk-message:send", "name": "Send bulk message", "module": "bulk-message", "type": "operation", "isActive": true}
	case "WhatsAppRole":
		return gin.H{"id": 6, "tenantId": 3, "name": "Sales", "description": "Sales team access.", "isActive": true, "permissions": []string{"contacts", "bulk-message:send"}}
	case "WhatsAppRolePermissionSet":
		return gin.H{"roleId": 6, "pages": []string{"contacts", "bulk-message"}, "operations": []string{"bulk-message:send", "contacts:sync"}}
	case "LogEntry":
		return gin.H{"id": 12001, "level": "ERROR", "message": "GORM query error", "source": "gorm_logger.go:97", "traceId": "20260529100000-abcd1234"}
	case "ErrorStatistics":
		return gin.H{"totalErrors": 12, "bySource": gin.H{"gorm_logger.go": 3}, "recent": []gin.H{{"id": 12001, "level": "ERROR", "message": "GORM query error"}}}
	case "BillingSubscription":
		return gin.H{"tenantId": 3, "planCode": "pro", "effectivePlanCode": "pro", "status": "trialing", "seatLimit": 1, "seatsUsed": 1, "aiCreditsLimit": 2000, "aiCreditsUsed": 120, "aiCreditsRemaining": 1880, "storageLimitMb": 2048, "storageUsedBytes": 734003200}
	case "BillingSessionResponse":
		return gin.H{"checkoutUrl": "https://checkout.stripe.com/c/pay/cs_test_123"}
	case "AdminMCPResponse":
		return gin.H{"jsonrpc": "2.0", "id": 1, "result": gin.H{"tools": []gin.H{}}}
	default:
		return gin.H{"id": 1, "tenantId": 3, "createdAt": "2026-04-24T09:00:00Z"}
	}
}

func requestExample(method, path string) gin.H {
	switch requestSchemaName(method, path) {
	case "LoginRequest":
		return gin.H{"username": "admin", "password": "your-admin-password"}
	case "GoogleSignInRequest":
		return gin.H{"idToken": "eyJhbGciOi..."}
	case "RegisterRequest":
		return gin.H{"email": "owner@example.com", "password": "StrongPassword123!", "displayName": "Alex Chen", "workspaceName": "Acme Sales", "locale": "en", "code": "123456"}
	case "BillingCheckoutRequest":
		return gin.H{"planCode": "pro", "interval": "month", "quantity": 1}
	case "BillingPortalRequest":
		return gin.H{"returnUrl": "https://admin-portal.wapro.ai/billing"}
	case "BillingSeatsRequest":
		return gin.H{"seats": 6, "current": gin.H{"seats": 5, "interval": "month", "periodEnd": "2027-01-14T08:00:00Z", "cancelAtPeriodEnd": false}, "returnUrl": "https://admin-portal.wapro.ai/billing"}
	case "AdminMCPRequest":
		return gin.H{"jsonrpc": "2.0", "id": 1, "method": "tools/list", "params": gin.H{}}
	case "ChangePasswordRequest":
		return gin.H{"currentPassword": "old-password", "newPassword": "NewPassword123!"}
	case "AccountVerificationSendRequest":
		return gin.H{"locale": "en"}
	case "AccountVerificationConfirmRequest":
		return gin.H{"code": "123456"}
	case "MailboxChangeRequest":
		if strings.HasSuffix(path, "/confirm") {
			return gin.H{"email": "new@example.com", "code": "123456"}
		}
		return gin.H{"email": "new@example.com", "locale": "en"}
	case "AccountAttachSendRequest":
		return gin.H{"email": "owner@example.com", "locale": "en"}
	case "AccountAttachConfirmRequest":
		return gin.H{"email": "owner@example.com", "code": "123456"}
	case "CreateAdminUserRequest":
		return gin.H{"tenantId": 3, "username": "tenant-admin", "email": "tenant-admin@example.com", "password": "ChangeMe123!", "displayName": "Tenant Admin", "role": "admin", "isSuperAdmin": false}
	case "PermissionRequest":
		return gin.H{"name": "reports:list", "displayName": "List Reports", "resource": "reports", "action": "list", "description": "List reports in admin portal"}
	case "RoleRequest":
		return gin.H{"tenantId": 3, "name": "support", "displayName": "Support", "description": "Support team scoped access", "permissions": "analytics:dashboard,contacts:list,contacts:get", "isActive": true}
	case "CreateAPIKeyRequest":
		return gin.H{"tenantId": 3, "name": "Partner reporting key", "permissions": []string{"analytics:dashboard", "contacts:list"}, "expiresAt": "2026-05-01T00:00:00Z"}
	case "UpdateAPIKeyRequest":
		return gin.H{"name": "Partner reporting key", "permissions": []string{"analytics:dashboard", "contacts:list", "contacts:get"}, "isActive": true, "expiresAt": "2026-05-01T00:00:00Z", "clearExpiresAt": false}
	case "TenantPublicConfigRequest":
		return gin.H{"enabled": true, "allowedContactIds": []string{}, "allowedIps": []string{}, "messageTemplates": []gin.H{{"id": "welcome", "content": "Hello"}}, "knowledgeBase": []gin.H{}, "tasks": []gin.H{}, "flows": []gin.H{}, "plugins": []gin.H{}}
	case "SendWhatsAppMessageRequest":
		return gin.H{"phone": "+65 8084 4907", "message": "Your order has shipped. Reply here if you have any questions.", "userId": "12"}
	case "Seat":
		return gin.H{"id": 12, "displayName": "John Tan", "email": "john@example.com", "externalId": "6586424504@c.us", "phone": "6586424504", "whatsappRoleId": 2, "status": "active", "isOwner": false, "usesSeat": true, "overLimit": false, "createdAt": "2026-05-29T10:00:00Z", "lastLoginAt": nil}
	case "SeatList":
		return gin.H{"seatLimit": 3, "seatsUsed": 1, "seats": []gin.H{exampleForSchema("Seat")}, "invitations": []gin.H{}}
	case "SeatInvitation":
		return gin.H{"id": 7, "email": "mei@example.com", "whatsappRoleId": 2, "seatId": nil, "sentAt": "2026-05-29T10:00:00Z", "expiresAt": "2026-06-05T10:00:00Z", "expired": false}
	case "SeatInvitationRequest":
		return gin.H{"email": "mei@example.com", "whatsappRoleId": 2, "locale": "en"}
	case "SeatInvitationResendRequest":
		return gin.H{"locale": "en"}
	case "SeatRequest":
		return gin.H{"displayName": "John Tan", "whatsappRoleId": 2, "status": "active"}
	case "UserRequest":
		return gin.H{"tenantId": 3, "name": "John Tan", "email": "john@example.com", "phone": "6586424504", "whatsappId": "6586424504@c.us", "roleId": 2, "isActive": true}
	case "TenantRequest":
		return gin.H{"name": "Tenant A", "code": "tenant-a", "isActive": true}
	case "ContactRequest":
		return gin.H{"tenantId": 3, "userId": 12, "externalId": "6580844907@c.us", "displayName": "John Tan", "phoneNumber": "6580844907", "email": "john@example.com", "isActive": true}
	case "KnowledgeEntryRequest":
		return gin.H{"userId": 12, "title": "Business hours", "answer": "We are open from 9 AM to 6 PM.", "tags": []string{"faq"}}
	case "MediaTagRequest":
		return gin.H{"tenantId": 3, "name": "invoice", "color": "#0f766e"}
	case "MediaRequest":
		return gin.H{"tenantId": 3, "userId": 12, "url": "https://wamedia.example.com/asset", "contentType": "image/jpeg", "fileName": "photo.jpg", "fileSize": 843211, "tags": []string{"invoice"}}
	case "ActionRequest":
		return gin.H{"tenantId": 3, "key": "bulk-message:send", "name": "Send bulk message", "module": "bulk-message", "type": "operation", "description": "Allows sending a bulk message campaign.", "isActive": true}
	case "WhatsAppRoleRequest":
		return gin.H{"tenantId": 3, "name": "Sales", "description": "Sales team access.", "isActive": true}
	case "WhatsAppRolePermissionRequest":
		return gin.H{"pages": []string{"contacts", "bulk-message"}, "operations": []string{"bulk-message:send", "contacts:sync"}}
	default:
		return gin.H{"tenantId": 3, "name": "Example payload"}
	}
}

func AdminSwaggerUIHTML() string {
	return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>WA Plus Admin API Swagger</title>
  <style>
    body { margin: 0; background: #f6f8fb; font-family: ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; }
    .topbar { display: none; }
    .admin-auth-bar {
      position: sticky;
      top: 0;
      z-index: 20;
      display: grid;
      grid-template-columns: minmax(160px, 220px) 1fr auto;
      gap: 12px;
      align-items: center;
      padding: 14px 18px;
      border-bottom: 1px solid #d9e2ef;
      background: rgba(255,255,255,0.95);
      backdrop-filter: blur(10px);
      box-shadow: 0 8px 26px rgba(21, 34, 56, 0.08);
    }
    .admin-auth-bar h1 { margin: 0; font-size: 16px; letter-spacing: 0.02em; color: #111827; }
    .admin-auth-controls { display: grid; grid-template-columns: 150px 1fr; gap: 10px; }
    .admin-auth-bar select,
    .admin-auth-bar input {
      height: 38px;
      border: 1px solid #cad6e3;
      border-radius: 10px;
      padding: 0 12px;
      font-size: 14px;
      background: white;
    }
    .admin-auth-bar button {
      height: 38px;
      border: 0;
      border-radius: 10px;
      padding: 0 16px;
      font-weight: 700;
      color: white;
      background: #0f766e;
      cursor: pointer;
    }
    .admin-auth-bar button:hover { background: #115e59; }
    .admin-hint { padding: 10px 18px; color: #526173; font-size: 13px; }
    #swagger-ui { background: white; }
    @media (max-width: 860px) {
      .admin-auth-bar { grid-template-columns: 1fr; }
      .admin-auth-controls { grid-template-columns: 1fr; }
    }
  </style>
</head>
<body>
  <div class="admin-auth-bar">
    <h1>WA Plus Admin API</h1>
    <div class="admin-auth-controls">
      <select id="authType">
        <option value="bearer">Bearer token</option>
        <option value="apiKey">API key</option>
      </select>
      <input id="authValue" type="password" autocomplete="off" placeholder="Paste admin token or API key" />
    </div>
    <button id="loadDocs">Load Swagger</button>
  </div>
  <div class="admin-hint">
    JSON spec: /admin/openapi.json. The admin portal API Explorer renders Swagger UI with bundled local assets.
  </div>
  <pre id="swagger-ui" style="margin:0;padding:24px;overflow:auto;min-height:560px"></pre>

  <script>
    const authTypeInput = document.getElementById('authType');
    const authValueInput = document.getElementById('authValue');
    const loadButton = document.getElementById('loadDocs');

    authValueInput.value = localStorage.getItem('admin_token') || '';

    function authHeaders() {
      const value = authValueInput.value.trim();
      if (!value) return {};
      if (authTypeInput.value === 'apiKey') return { 'X-Admin-API-Key': value };
      return { 'Authorization': 'Bearer ' + value.replace(/^Bearer\s+/i, '') };
    }

    async function loadDocs() {
      const response = await fetch('/admin/openapi.json', { headers: authHeaders() });
      if (!response.ok) {
        document.getElementById('swagger-ui').textContent = 'Failed to load OpenAPI spec: HTTP ' + response.status;
        return;
      }
      const spec = await response.json();
      document.getElementById('swagger-ui').textContent = JSON.stringify(spec, null, 2);
    }

    loadButton.addEventListener('click', loadDocs);
    if (authValueInput.value.trim()) loadDocs();
  </script>
</body>
</html>`
}

func convertGinPathToOpenAPI(path string) string {
	parts := strings.Split(path, "/")
	for i, part := range parts {
		if strings.HasPrefix(part, ":") {
			parts[i] = "{" + strings.TrimPrefix(part, ":") + "}"
		}
	}
	return strings.Join(parts, "/")
}

func pathParameters(path string) []gin.H {
	parts := strings.Split(path, "/")
	params := make([]gin.H, 0)
	for _, part := range parts {
		if !strings.HasPrefix(part, ":") {
			continue
		}
		name := strings.TrimPrefix(part, ":")
		description := pathParameterDescription(path, name)
		example := pathParameterExample(path, name)
		if path == "/admin/tenant-public-configs/:tenantId" && name == "tenantId" {
			description = "Tenant ID. Use 0 for the super-admin global config that applies to all tenants."
			example = 0
		}
		params = append(params, gin.H{
			"name":        name,
			"in":          "path",
			"required":    true,
			"description": description,
			"schema": gin.H{
				"type": "string",
			},
			"example": example,
		})
	}
	return params
}

func pathParameterDescription(path, name string) string {
	switch name {
	case "id":
		return "Resource ID from the path."
	case "roleId":
		return "WhatsApp extension role ID from the path."
	case "adminUserId":
		return "Admin user ID whose sessions should be deactivated."
	case "chatId":
		return "WhatsApp chat ID from the path. Use @c.us for contacts and @g.us for groups."
	case "key":
		return "Setting key from the path."
	case "tenantId":
		return "Tenant ID from the path."
	default:
		return "Path parameter `" + name + "` for " + path + "."
	}
}

func pathParameterExample(path, name string) any {
	switch name {
	case "id":
		return 1
	case "roleId":
		return 6
	case "adminUserId":
		return 1
	case "chatId":
		return "6580844907@c.us"
	case "key":
		return "sync.batchSize"
	case "tenantId":
		return 3
	default:
		return "example"
	}
}

func adminTagForPath(path string) string {
	parts := strings.Split(strings.Trim(path, "/"), "/")
	if len(parts) < 2 {
		return "admin"
	}
	return strings.ReplaceAll(parts[1], "-", " ")
}

func operationID(method, path string) string {
	cleaned := strings.NewReplacer("/", "_", "-", "_", ":", "", "{", "", "}", "").Replace(strings.Trim(path, "/"))
	return strings.ToLower(method) + "_" + cleaned
}

func summaryForRoute(method, path string) string {
	if summary, ok := routeSummaries()[method+" "+path]; ok {
		return summary
	}
	resource := adminTagForPath(path)
	switch method {
	case http.MethodGet:
		if strings.Contains(path, "/:") {
			return "Get " + resource + " detail"
		}
		return "List " + resource
	case http.MethodPost:
		return "Create or execute " + resource
	case http.MethodPut, http.MethodPatch:
		return "Update " + resource
	case http.MethodDelete:
		return "Delete " + resource
	default:
		return method + " " + path
	}
}

func routeSummaries() map[string]string {
	return map[string]string{
		"POST /admin/auth/email/recovery/confirm":           "Complete account recovery as the recipient",
		"POST /admin/login":                                 "Admin login",
		"POST /admin/auth/google":                           "Admin sign-in with Google",
		"POST /admin/register":                              "Self-serve workspace registration",
		"GET /admin/billing/subscription":                   "Get workspace subscription and usage",
		"POST /admin/billing/checkout-session":              "Create Stripe Checkout session",
		"POST /admin/billing/portal-session":                "Create Stripe Billing Portal session",
		"POST /admin/billing/seats":                         "Change the number of Business seats",
		"POST /admin/logout":                                "Admin logout",
		"GET /admin/me":                                     "Get current admin profile",
		"POST /admin/change-password":                       "Change current admin password",
		"GET /admin/auth/email/verification":                "Get account email verification state",
		"POST /admin/auth/email/verification/send-code":     "Email a code to verify the account email",
		"POST /admin/auth/email/verification/confirm":       "Verify the account email with a code",
		"POST /admin/auth/email/attach/send-code":           "Email a code to bind an account email",
		"POST /admin/auth/email/transfer/send-code":         "Send an account mailbox change code",
		"POST /admin/auth/email/transfer/confirm":           "Confirm the new account mailbox",
		"POST /admin/auth/email/attach/confirm":             "Bind and verify the account email",
		"GET /admin/openapi.json":                           "Get Admin OpenAPI JSON",
		"GET /admin/swagger.json":                           "Get Admin Swagger JSON",
		"GET /admin/seats":                                  "List the seats of a workspace",
		"PATCH /admin/seats/:id":                            "Change a seat",
		"POST /admin/seats/:id/handover":                    "Hand a seat over to another person",
		"GET /admin/seats/invitations":                      "List the invitations of a workspace",
		"POST /admin/seats/invitations":                     "Invite a member",
		"POST /admin/seats/invitations/:id/resend":          "Send an invitation again",
		"DELETE /admin/seats/invitations/:id":               "Withdraw an invitation",
		"GET /admin/analytics/dashboard":                    "Get tenant-scoped dashboard stats",
		"GET /admin/analytics/tenant-growth":                "Get tenant growth analytics",
		"GET /admin/analytics/user-activity":                "Get user activity analytics",
		"GET /admin/analytics/top-tenants":                  "Get top tenants analytics",
		"GET /admin/analytics/system-health":                "Get system health summary",
		"GET /admin/analytics/recent-activity":              "Get recent admin activity",
		"POST /admin/sessions/cleanup":                      "Cleanup expired admin sessions",
		"PUT /admin/sessions/:id/deactivate":                "Deactivate admin session",
		"PUT /admin/sessions/users/:adminUserId/deactivate": "Deactivate all sessions for admin user",
		"GET /admin/chat-messages/chats":                    "List chat conversations",
		"GET /admin/chat-messages/chats/:chatId":            "Get messages by chat ID",
		"GET /admin/chat-messages/group-messages":           "Get group chat messages directly from cloud chat messages",
		"GET /admin/chat-messages/group-messages/search":    "Search group chat messages by keyword with related messages",
		"GET /admin/chat-messages/contact-messages":         "Get messages by contact external ID",
		"GET /admin/chat-messages/by-phone":                 "Get messages by phone",
		"GET /admin/chat-messages/by-contact-phone":         "Get messages by contact phone",
		"GET /admin/chat-messages/test-contact-messages":    "Test contact message lookup",
		"GET /admin/contacts/by-whatsapp-user-phone":        "List contacts by WhatsApp user phone",
		"GET /admin/contacts/by-chat-user":                  "Get contact detail by chat ID and WhatsApp user ID",
		"GET /admin/contacts/by-chat-id":                    "List contact details by chat ID",
		"GET /admin/call-logs/by-participants":              "List call logs by from/to participants",
		"POST /admin/whatsapp/messages/send":                "Send a WhatsApp text message by phone",
		"POST /admin/api-keys":                              "Create admin API key",
		"GET /admin/api-keys":                               "List admin API keys",
		"GET /admin/tenant-public-configs/:tenantId":        "Get tenant or global public config",
		"GET /admin/integrations/actions":                   "List the team actions of a workspace",
		"PUT /admin/tenant-public-configs/:tenantId":        "Update tenant or global public config",
	}
}

func adminRoutePermission(method, path string) string {
	permissions := map[string]string{
		"GET /admin/me":                                     "",
		"POST /admin/logout":                                "",
		"POST /admin/change-password":                       "",
		"GET /admin/auth/email/verification":                "",
		"POST /admin/auth/email/verification/send-code":     "",
		"POST /admin/auth/email/verification/confirm":       "",
		"POST /admin/auth/email/attach/send-code":           "",
		"POST /admin/auth/email/transfer/send-code":         "",
		"POST /admin/auth/email/transfer/confirm":           "",
		"POST /admin/auth/email/attach/confirm":             "",
		"GET /admin/openapi.json":                           "",
		"GET /admin/swagger.json":                           "",
		"GET /admin/admin-users":                            "admin_users:list",
		"GET /admin/admin-users/:id":                        "admin_users:get",
		"POST /admin/admin-users":                           "admin_users:create",
		"PUT /admin/admin-users/:id":                        "admin_users:update",
		"DELETE /admin/admin-users/:id":                     "admin_users:delete",
		"GET /admin/users":                                  "users:list",
		"GET /admin/users/:id":                              "users:get",
		"POST /admin/users":                                 "users:create",
		"PUT /admin/users/:id":                              "users:update",
		"DELETE /admin/users/:id":                           "users:delete",
		"GET /admin/seats":                                  "seats:list",
		"PATCH /admin/seats/:id":                            "seats:manage",
		"POST /admin/seats/:id/handover":                    "seats:manage",
		"GET /admin/seats/invitations":                      "seats:list",
		"POST /admin/seats/invitations":                     "seats:manage",
		"POST /admin/seats/invitations/:id/resend":          "seats:manage",
		"DELETE /admin/seats/invitations/:id":               "seats:manage",
		"GET /admin/analytics/dashboard":                    "analytics:dashboard",
		"GET /admin/analytics/tenant-growth":                "analytics:tenant_growth",
		"GET /admin/analytics/user-activity":                "analytics:user_activity",
		"GET /admin/analytics/top-tenants":                  "analytics:top_tenants",
		"GET /admin/analytics/system-health":                "analytics:system_health",
		"GET /admin/analytics/recent-activity":              "analytics:recent_activity",
		"GET /admin/tenants":                                "tenants:list",
		"GET /admin/tenants/:id":                            "tenants:get",
		"POST /admin/tenants":                               "tenants:create",
		"PUT /admin/tenants/:id":                            "tenants:update",
		"DELETE /admin/tenants/:id":                         "tenants:delete",
		"GET /admin/contacts":                               "contacts:list",
		"GET /admin/contacts/by-whatsapp-user-phone":        "contacts:list_by_whatsapp_user_phone",
		"GET /admin/contacts/by-chat-user":                  "contacts:get_by_chat_user",
		"GET /admin/contacts/by-chat-id":                    "contacts:get_by_chat_id",
		"GET /admin/contacts/:id":                           "contacts:get",
		"POST /admin/contacts":                              "contacts:create",
		"PUT /admin/contacts/:id":                           "contacts:update",
		"DELETE /admin/contacts/:id":                        "contacts:delete",
		"GET /admin/knowledge":                              "knowledge:list",
		"GET /admin/knowledge/:id":                          "knowledge:get",
		"POST /admin/knowledge":                             "knowledge:create",
		"PUT /admin/knowledge/:id":                          "knowledge:update",
		"DELETE /admin/knowledge/:id":                       "knowledge:delete",
		"GET /admin/messages":                               "messages:list",
		"GET /admin/messages/:id":                           "messages:get",
		"DELETE /admin/messages/:id":                        "messages:delete",
		"GET /admin/call-logs":                              "call_logs:list",
		"GET /admin/call-logs/by-participants":              "call_logs:list_by_participants",
		"GET /admin/call-logs/:id":                          "call_logs:get",
		"DELETE /admin/call-logs/:id":                       "call_logs:delete",
		"GET /admin/todos":                                  "todos:list",
		"GET /admin/todos/:id":                              "todos:get",
		"DELETE /admin/todos/:id":                           "todos:delete",
		"GET /admin/campaigns":                              "campaigns:list",
		"GET /admin/campaigns/:id":                          "campaigns:get",
		"DELETE /admin/campaigns/:id":                       "campaigns:delete",
		"GET /admin/time-based-replies":                     "time_based_replies:list",
		"GET /admin/time-based-replies/:id":                 "time_based_replies:get",
		"DELETE /admin/time-based-replies/:id":              "time_based_replies:delete",
		"GET /admin/chat-messages":                          "chat_messages:list",
		"GET /admin/chat-messages/chats":                    "chat_messages:list_chats",
		"GET /admin/chat-messages/chats/:chatId":            "chat_messages:get_chat",
		"GET /admin/chat-messages/group-messages":           "chat_messages:get_group_chat",
		"GET /admin/chat-messages/group-messages/search":    "chat_messages:search_group_messages",
		"GET /admin/chat-messages/contact-messages":         "chat_messages:get_contact_messages",
		"GET /admin/chat-messages/by-phone":                 "chat_messages:get_by_phone",
		"GET /admin/chat-messages/by-contact-phone":         "chat_messages:get_by_contact_phone",
		"GET /admin/chat-messages/test-contact-messages":    "chat_messages:test_contact_messages",
		"GET /admin/custom-tags":                            "custom_tags:list",
		"GET /admin/custom-tags/:id":                        "custom_tags:get",
		"DELETE /admin/custom-tags/:id":                     "custom_tags:delete",
		"GET /admin/media-tags":                             "media_tags:list",
		"GET /admin/media-tags/:id":                         "media_tags:get",
		"GET /admin/media-tags/popular":                     "media_tags:popular",
		"POST /admin/media-tags":                            "media_tags:create",
		"PUT /admin/media-tags/:id":                         "media_tags:update",
		"DELETE /admin/media-tags/:id":                      "media_tags:delete",
		"GET /admin/media":                                  "media:list",
		"GET /admin/media/:id":                              "media:get",
		"GET /admin/media/stats":                            "media:stats",
		"POST /admin/media":                                 "media:create",
		"PUT /admin/media/:id":                              "media:update",
		"DELETE /admin/media/:id":                           "media:delete",
		"GET /admin/settings":                               "settings:list",
		"GET /admin/settings/:key":                          "settings:get",
		"GET /admin/permissions":                            "permissions:list",
		"GET /admin/permissions/:id":                        "permissions:get",
		"POST /admin/permissions":                           "permissions:create",
		"PUT /admin/permissions/:id":                        "permissions:update",
		"DELETE /admin/permissions/:id":                     "permissions:delete",
		"GET /admin/roles":                                  "roles:list",
		"GET /admin/roles/:id":                              "roles:get",
		"POST /admin/roles":                                 "roles:create",
		"PUT /admin/roles/:id":                              "roles:update",
		"DELETE /admin/roles/:id":                           "roles:delete",
		"GET /admin/sessions":                               "sessions:list",
		"GET /admin/sessions/:id":                           "sessions:get",
		"PUT /admin/sessions/:id/deactivate":                "sessions:deactivate",
		"DELETE /admin/sessions/:id":                        "sessions:delete",
		"POST /admin/sessions/cleanup":                      "sessions:cleanup",
		"PUT /admin/sessions/users/:adminUserId/deactivate": "sessions:deactivate_user",
		"GET /admin/api-keys":                               "api_keys:list",
		"GET /admin/api-keys/:id":                           "api_keys:get",
		"POST /admin/api-keys":                              "api_keys:create",
		"PUT /admin/api-keys/:id":                           "api_keys:update",
		"DELETE /admin/api-keys/:id":                        "api_keys:delete",
		"GET /admin/actions":                                "actions:list",
		"GET /admin/actions/:id":                            "actions:get",
		"POST /admin/actions":                               "actions:create",
		"PUT /admin/actions/:id":                            "actions:update",
		"DELETE /admin/actions/:id":                         "actions:delete",
		"GET /admin/whatsapp-roles":                         "whatsapp_roles:list",
		"GET /admin/whatsapp-roles/:roleId":                 "whatsapp_roles:get",
		"POST /admin/whatsapp-roles":                        "whatsapp_roles:create",
		"PUT /admin/whatsapp-roles/:roleId":                 "whatsapp_roles:update",
		"DELETE /admin/whatsapp-roles/:roleId":              "whatsapp_roles:delete",
		"GET /admin/whatsapp-roles/:roleId/permissions":     "whatsapp_roles:get_permissions",
		"PUT /admin/whatsapp-roles/:roleId/permissions":     "whatsapp_roles:update_permissions",
		"GET /admin/whatsapp-roles/:roleId/actions":         "whatsapp_roles:get_actions",
		"PUT /admin/whatsapp-roles/:roleId/actions":         "whatsapp_roles:update_actions",
		"GET /admin/logs":                                   "logs:list",
		"GET /admin/logs/:id":                               "logs:get",
		"GET /admin/logs/statistics/errors":                 "logs:error_statistics",
		"POST /admin/logs/cleanup":                          "logs:cleanup",
		"GET /admin/tenant-public-configs/:tenantId":        "tenant_public_configs:get",
		"GET /admin/integrations/actions":                   "tenant_public_configs:get",
		"PUT /admin/tenant-public-configs/:tenantId":        "tenant_public_configs:update",
		"POST /admin/billing/checkout-session":              "billing:manage",
		"POST /admin/billing/portal-session":                "billing:manage",
		"POST /admin/billing/seats":                         "billing:manage",
	}
	return permissions[method+" "+path]
}
