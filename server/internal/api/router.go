package api

import (
	"log"
	"net/http"
	"time"

	"github.com/gin-contrib/cors"
	"github.com/gin-gonic/gin"
	"github.com/go-redis/redis/v8"
	"gorm.io/gorm"

	"github.com/wa-plus/wa-plus-extension/server/internal/api/handlers/extension"
	"github.com/wa-plus/wa-plus-extension/server/internal/api/response"
	"github.com/wa-plus/wa-plus-extension/server/internal/config"
	"github.com/wa-plus/wa-plus-extension/server/internal/i18n"
	"github.com/wa-plus/wa-plus-extension/server/internal/logger"
	"github.com/wa-plus/wa-plus-extension/server/internal/middleware"
	"github.com/wa-plus/wa-plus-extension/server/internal/services"
	"github.com/wa-plus/wa-plus-extension/server/internal/services/integrations"
	"github.com/wa-plus/wa-plus-extension/server/internal/websocket"
)

var (
	// serverTimezone is cached at package initialization for performance
	// This avoids repeated lookups of time.Local which can be slow
	serverTimezone *time.Location
)

func init() {
	// Cache the server's local timezone at startup
	// This is called once when the package is initialized
	serverTimezone = time.Local
}

type Dependencies struct {
	Config                          *config.Config
	Translator                      *i18n.Manager
	Logger                          *logger.Logger
	TenantService                   *services.TenantService
	AuthService                     *services.AuthService
	BillingService                  services.BillingService
	CloudContacts                   services.CloudContactService
	CloudMessages                   services.CloudMessageService
	CloudTodos                      services.CloudTodoService
	CloudKnowledge                  services.CloudKnowledgeService
	CloudCampaigns                  services.CloudCampaignService
	CloudTimeBasedReplies           services.CloudTimeBasedReplyService
	CloudActions                    services.CloudActionService
	CloudChatMessages               services.CloudChatMessageService
	CloudCallLogs                   services.CloudCallLogService
	CloudCustomTags                 services.CloudCustomTagService
	CloudMediaTags                  services.CloudMediaTagService
	CloudMedia                      services.CloudMediaService
	CloudAIPrompts                  services.CloudAIPromptService
	CloudAIAnalysisReports          services.CloudAIAnalysisReportService
	CloudPlugins                    services.CloudPluginService
	ActionService                   services.ActionService
	SettingService                  *services.SettingService
	WhatsAppRoleService             services.WhatsAppRoleService
	AITranslatorService             services.AITranslatorService
	AIAnalysisService               services.AIAnalysisService
	AIAssistantService              services.AIAssistantService
	PromptExecutorService           services.PromptExecutorService
	DesktopUpdateService            *services.DesktopUpdateService
	FileUploadService               services.FileUploadService
	AdminAuthService                *services.AdminAuthService
	AnalyticsService                services.AnalyticsService
	AdminMessageService             services.AdminMessageService
	AdminTodoService                services.AdminTodoService
	AdminCampaignService            services.AdminCampaignService
	AdminCloudTimeBasedReplyService services.AdminCloudTimeBasedReplyService
	AdminCloudCustomTagService      services.AdminCloudCustomTagService
	AdminMediaTagService            services.AdminMediaTagService
	AdminMediaService               services.AdminMediaService
	AdminSettingService             services.AdminSettingService
	LogService                      services.LogService
	AdminCallLogService             services.AdminCallLogService
	AdminContactService             services.AdminContactService
	WhatsAppMessageTasks            services.WhatsAppMessageTaskService
	WebSocketHandler                *websocket.Handler
	Database                        *gorm.DB
	Redis                           *redis.Client
	Integrations                    *integrations.Service
}

// configureTrustedProxies limits whose forwarding headers decide the client IP. Gin trusts every
// peer by default. Without a valid setting no proxy is trusted.
func configureTrustedProxies(router *gin.Engine, cfg *config.Config) {
	var proxies []string
	if cfg != nil {
		proxies = cfg.App.TrustedProxies
	}
	// Gin also reads X-Real-IP by default, which a proxy may pass through from the client.
	router.RemoteIPHeaders = []string{"X-Forwarded-For"}
	proxies, err := config.NormalizeTrustedProxies(proxies)
	if err == nil {
		err = router.SetTrustedProxies(proxies)
	}
	if err != nil {
		log.Printf("Warning: %v; no proxy is trusted", err)
		_ = router.SetTrustedProxies(nil)
	}
}

// NewRouter wires http handlers and middleware.
func NewRouter(deps Dependencies) *gin.Engine {
	gin.DebugPrintFunc = middleware.GinDebugPrint
	router := gin.New()
	configureTrustedProxies(router, deps.Config)
	if deps.WebSocketHandler == nil && deps.AuthService != nil {
		deps.WebSocketHandler = websocket.NewHandler(deps.AuthService, router)
	} else if deps.WebSocketHandler != nil {
		deps.WebSocketHandler.SetGinEngine(router)
	}

	// Use custom recovery middleware with logging
	router.Use(middleware.RecoveryMiddleware(deps.Logger))

	// Use custom logging middleware
	router.Use(middleware.LoggingMiddleware(deps.Logger))

	// CORS配置与请求体大小限制
	var allowedOrigins []string
	env := "development"
	maxBodyBytes := int64(20 * 1024 * 1024)
	if deps.Config != nil {
		allowedOrigins = deps.Config.App.AllowedOrigins
		env = deps.Config.Logging.Environment
		if deps.Config.App.MaxBodyBytes > 0 {
			maxBodyBytes = deps.Config.App.MaxBodyBytes
		}
	}

	router.Use(func(c *gin.Context) {
		limit := maxBodyBytes
		if c.Request.Method == http.MethodPost && c.Request.URL.Path == "/api/upload" {
			limit = extension.MaxUploadBody
		}
		middleware.MaxBodySize(limit)(c)
	})

	corsConfig := cors.DefaultConfig()
	corsConfig.AllowOriginFunc = func(origin string) bool {
		return middleware.IsOriginAllowed(origin, allowedOrigins, env)
	}
	corsConfig.AllowMethods = []string{"GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"}
	corsConfig.AllowHeaders = []string{"Origin", "Content-Length", "Content-Type", "Authorization", "X-Admin-API-Key", "MCP-Protocol-Version", "X-Tenant-ID"}
	corsConfig.AllowCredentials = true
	corsConfig.ExposeHeaders = []string{"Retry-After"}
	router.Use(cors.New(corsConfig))

	websocket.SetOriginChecker(func(r *http.Request) bool {
		return middleware.IsOriginAllowed(r.Header.Get("Origin"), allowedOrigins, env)
	})

	// Health check endpoint with timezone debugging support
	router.GET("/health", func(c *gin.Context) {
		responseData := gin.H{
			"status": "ok",
		}

		// If 'since' parameter is provided, parse it and show timezone info
		if sinceStr := c.Query("since"); sinceStr != "" {
			// Try parsing with different RFC3339 formats
			layouts := []string{time.RFC3339}
			var parsed time.Time
			var err error

			for _, layout := range layouts {
				parsed, err = time.Parse(layout, sinceStr)
				if err == nil {
					break
				}
			}

			if err != nil {
				responseData["since_error"] = "Invalid time format. Expected RFC3339 or RFC3339Nano"
			} else {
				// Convert UTC time to local time zone using cached timezone
				localTime := parsed.In(serverTimezone)

				responseData["timezone_info"] = gin.H{
					"input_since":        sinceStr,
					"parsed_utc":         parsed.Format(time.RFC3339Nano),
					"parsed_local":       localTime.Format(time.RFC3339Nano),
					"server_timezone":    serverTimezone.String(),
					"utc_offset_seconds": localTime.Format("-0700"),
					"timestamp_utc":      parsed.Unix(),
					"timestamp_local":    localTime.Unix(),
				}
			}
		}

		response.Success(c, responseData)
	})

	// Handle 404 Not Found
	router.NoRoute(func(c *gin.Context) {
		response.Error(c, http.StatusNotFound, http.StatusNotFound, "error.route.notFound")
	})

	// Locale detector middleware
	router.Use(middleware.LocaleDetector(deps.Config))

	// Setup extension routes (API routes)
	api := router.Group("/api")
	SetupExtensionRoutes(api, router, deps)

	// Setup admin routes
	SetupAdminRoutes(router, deps)

	templates := make([]string, 0, len(router.Routes()))
	for _, route := range router.Routes() {
		templates = append(templates, route.Path)
	}
	logger.SetRouteTemplates(templates)

	return router
}
