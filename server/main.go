package main

import (
	"context"
	"log"
	"net/http"
	"os"
	"os/signal"
	"strings"
	"sync"
	"syscall"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/go-redis/redis/v8"
	"github.com/wa-plus/wa-plus-extension/server/internal/api"
	"github.com/wa-plus/wa-plus-extension/server/internal/config"
	"github.com/wa-plus/wa-plus-extension/server/internal/db"
	"github.com/wa-plus/wa-plus-extension/server/internal/i18n"
	"github.com/wa-plus/wa-plus-extension/server/internal/logger"
	"github.com/wa-plus/wa-plus-extension/server/internal/repositories"
	"github.com/wa-plus/wa-plus-extension/server/internal/services"
	"github.com/wa-plus/wa-plus-extension/server/internal/services/integrations"
	"github.com/wa-plus/wa-plus-extension/server/internal/websocket"
	"gorm.io/gorm"
)

type App struct {
	cfg                  *config.Config
	srv                  *http.Server
	translator           *i18n.Manager
	database             *gorm.DB
	redis                *redis.Client
	logger               *logger.Logger
	wsHandler            *websocket.Handler
	wsPubSubCancel       context.CancelFunc
	whatsAppWorkerCancel context.CancelFunc
	emailCodes           *services.EmailCodeService
	integrations         *integrations.Service
	mu                   sync.RWMutex
}

func main() {
	app := &App{}
	app.initialize()

	// Setup signal handling
	sigChan := make(chan os.Signal, 1)
	signal.Notify(sigChan, syscall.SIGINT, syscall.SIGTERM, syscall.SIGHUP)

	// Start server in goroutine
	go func() {
		log.Printf("WA Plus SaaS API listening on %s", app.srv.Addr)
		if err := app.srv.ListenAndServe(); err != nil && err != http.ErrServerClosed {
			log.Fatalf("server error: %v", err)
		}
	}()

	// Wait for signals
	for sig := range sigChan {
		switch sig {
		case syscall.SIGHUP:
			log.Println("Received SIGHUP, reloading configuration...")
			app.reload()
		case syscall.SIGINT, syscall.SIGTERM:
			log.Printf("Received %s, starting graceful shutdown...", sig)
			app.shutdown()
			return
		}
	}
}

func (app *App) initialize() {
	app.mu.Lock()
	defer app.mu.Unlock()

	app.cfg = config.Load()
	if err := app.cfg.ValidateProduction(); err != nil {
		log.Fatalf("invalid production configuration: %v", err)
	}

	if _, err := config.NormalizeTrustedProxies(app.cfg.App.TrustedProxies); err != nil {
		log.Fatalf("invalid configuration: %v", err)
	}

	// Initialize logger
	app.logger = logger.Initialize(logger.Config{
		Level:        app.cfg.Logging.Level,
		EnableFile:   app.cfg.Logging.EnableFile,
		LogDir:       app.cfg.Logging.LogDir,
		EnableDB:     app.cfg.Logging.EnableDB,
		EnableCaller: app.cfg.Logging.EnableCaller,
		Environment:  app.cfg.Logging.Environment,
		EnableSQL:    app.cfg.Logging.EnableSQL,
	})

	logger.SetContentLogging(app.cfg.Logging.SensitiveContent)
	if app.cfg.Logging.SensitiveContent {
		log.Printf("Warning: LOG_SENSITIVE_CONTENT=true; customer messages and IDs are printed to the process output, which may be stored by whatever runs this server")
	}

	app.logger.Info("Starting WA Plus SaaS API server", map[string]interface{}{
		"version":     "1.0.0",
		"environment": app.cfg.Logging.Environment,
	})

	app.translator = i18n.NewManager(app.cfg.App.DefaultLocale)
	for locale, data := range i18n.DefaultLocales() {
		app.translator.LoadLocale(locale, data)
	}

	app.database = db.MustConnect(app.cfg)

	// Initialize Redis client
	app.redis = redis.NewClient(&redis.Options{
		Addr:     app.cfg.Redis.Address,
		Password: app.cfg.Redis.Password,
		DB:       app.cfg.Redis.DB,
	})

	// Test Redis connection
	ctx := context.Background()
	redisReady := true
	if _, err := app.redis.Ping(ctx).Result(); err != nil {
		redisReady = false
		log.Printf("Warning: Failed to connect to Redis: %v", err)
		log.Printf("Redis features will be disabled. Chat message service will fall back to database only.")
	}

	tenantRepo := repositories.NewTenantRepository(app.database)
	userRepo := repositories.NewUserRepository(app.database)
	cloudContactRepo := repositories.NewCloudContactRepository(app.database)
	cloudMessageRepo := repositories.NewCloudMessageRepository(app.database)
	cloudTodoRepo := repositories.NewCloudTodoRepository(app.database)
	cloudKnowledgeRepo := repositories.NewCloudKnowledgeRepository(app.database)
	cloudCampaignRepo := repositories.NewCloudCampaignRepository(app.database)
	cloudTimeBasedReplyRepo := repositories.NewCloudTimeBasedReplyRepository(app.database)
	cloudActionRepo := repositories.NewCloudActionRepository(app.database)
	cloudChatMessageRepo := repositories.NewCloudChatMessageRepository(app.database)
	cloudCustomTagRepo := repositories.NewCloudCustomTagRepository(app.database)
	cloudCallLogRepo := repositories.NewCloudCallLogRepository(app.database)
	cloudPluginRepo := repositories.NewCloudPluginRepository(app.database)
	actionRepo := repositories.NewActionRepository(app.database)
	settingRepo := repositories.NewSettingRepository(app.database)
	whatsAppRoleRepo := repositories.NewWhatsAppRoleRepository(app.database)
	logRepo := repositories.NewLogRepository(app.database)

	// Admin repositories
	adminUserRepo := repositories.NewAdminUserRepository(app.database)
	adminRoleRepo := repositories.NewAdminRoleRepository(app.database)
	adminSessionRepo := repositories.NewAdminSessionRepository(app.database)
	adminAPIKeyRepo := repositories.NewAdminAPIKeyRepository(app.database)
	analyticsRepo := repositories.NewAnalyticsRepository(app.database)
	adminMessageRepo := repositories.NewAdminMessageRepository(app.database)
	adminTodoRepo := repositories.NewAdminTodoRepository(app.database)
	adminCampaignRepo := repositories.NewAdminCampaignRepository(app.database)
	adminSettingRepo := repositories.NewAdminSettingRepository(app.database)
	adminCallLogRepo := repositories.NewAdminCallLogRepository(app.database)

	// AI repositories
	cloudAIPromptRepo := repositories.NewCloudAIPromptRepository(app.database)
	cloudAIAnalysisReportRepo := repositories.NewCloudAIAnalysisReportRepository(app.database)
	fileUploadRepo := repositories.NewFileUploadRepository(app.database)
	whatsAppMessageTaskRepo := repositories.NewWhatsAppMessageTaskRepository(app.database)
	billingRepo := repositories.NewBillingRepository(app.database)

	tenantService := services.NewTenantService(tenantRepo)
	stripeClient := services.NewHTTPStripeClient(app.cfg.Billing.StripeSecretKey, app.cfg.Billing.StripeAPIBaseURL)
	billingService := services.NewBillingService(billingRepo, tenantRepo, userRepo, stripeClient, app.cfg)
	if err := billingService.SeedDefaultPlans(context.Background()); err != nil {
		log.Printf("Warning: Failed to seed default billing plans: %s", logger.SafeErrorText(err))
	}

	authService := services.NewAuthService(
		userRepo,
		tenantRepo,
		whatsAppRoleRepo,
		app.cfg.Security.JWTSecret,
		app.cfg.Security.JWTAccessTokenExpiry,
		app.cfg.Security.JWTRefreshTokenExpiry,
		app.cfg.Security.JWTRefreshThreshold,
	)
	authService.SetAdminRepositories(adminUserRepo, adminSessionRepo)
	// Subscription snapshots follow the verified-email gate (issue #64).
	billingService = services.WithVerifiedEmailEntitlements(billingService, authService)
	authService.SetBillingService(billingService)
	authService.SetAllowLegacyIdentify(app.cfg.Security.AllowLegacyIdentify)
	authIdentityRepo := repositories.NewAuthIdentityRepository(app.database)
	authService.SetIdentityRepository(authIdentityRepo)
	isProduction := strings.EqualFold(app.cfg.Logging.Environment, "production")
	if isProduction || os.Getenv("GIN_MODE") == "" {
		// Gin's debug mode prints redirect targets, including credential queries, before the
		// application's redacting logger runs; debug output is opt-in with GIN_MODE=debug.
		gin.SetMode(gin.ReleaseMode)
	}
	mailer := selectMailer(app.cfg, isProduction)
	// The requirement is wired even without a mailer, so registration fails closed (503
	// EMAIL_CODE_UNAVAILABLE) instead of silently skipping verification.
	var emailCodeService *services.EmailCodeService
	if mailer != nil {
		emailCodeService = services.NewEmailCodeService(authIdentityRepo, mailer, app.cfg.Auth.EmailCodeSecret)
		emailCodeService.SetRecoveryPortalOrigin(app.cfg.Auth.RecoveryPortalOrigin)
	} else if app.cfg.Auth.EmailCodeRequired {
		log.Printf("Warning: sign-up needs an email code but there is no mail transport; registration returns EMAIL_CODE_UNAVAILABLE. Set RESEND_API_KEY, or MAIL_LOG_ONLY=true for local work")
	}
	app.emailCodes = emailCodeService
	authService.SetEmailCodeService(emailCodeService, app.cfg.Auth.EmailCodeRequired)
	authService.SetRequireVerifiedEmail(app.cfg.Auth.RequireVerifiedEmail)
	authService.SetGoogleAuth(
		services.NewJWTGoogleVerifier(services.NewHTTPGoogleKeySource(), app.cfg.Auth.GoogleClientIDs),
		services.NewHTTPGoogleCodeExchanger(app.cfg.Auth.GoogleDesktopClientID, app.cfg.Auth.GoogleDesktopClientSecret),
	)
	cloudContactService := services.NewCloudContactService(cloudContactRepo)
	cloudMessageService := services.NewCloudMessageService(cloudMessageRepo)
	cloudTodoService := services.NewCloudTodoService(cloudTodoRepo)
	cloudKnowledgeService := services.NewCloudKnowledgeService(cloudKnowledgeRepo)
	cloudCampaignService := services.NewCloudCampaignService(cloudCampaignRepo)
	cloudTimeBasedReplyService := services.NewCloudTimeBasedReplyService(cloudTimeBasedReplyRepo)
	cloudActionService := services.NewCloudActionService(cloudActionRepo)
	cloudChatMessageService := services.NewCloudChatMessageService(cloudChatMessageRepo)
	cloudCustomTagService := services.NewCloudCustomTagService(cloudCustomTagRepo)
	cloudCallLogService := services.NewCloudCallLogService(cloudCallLogRepo)
	cloudPluginService := services.NewCloudPluginService(cloudPluginRepo)
	actionService := services.NewActionService(actionRepo)
	settingService := services.NewSettingService(settingRepo)
	whatsAppRoleService := services.NewWhatsAppRoleService(whatsAppRoleRepo)
	aiTranslatorService := services.NewAITranslatorService(app.cfg.OpenAI.APIKey, app.cfg.OpenAI.BaseURL, app.cfg.OpenAI.Model)
	aiAnalysisService := services.NewAIAnalysisService(app.cfg.OpenAI.APIKey, app.cfg.OpenAI.BaseURL, app.cfg.OpenAI.Model)
	aiAssistantService := services.NewAIAssistantService(app.cfg.OpenAI.APIKey, app.cfg.OpenAI.BaseURL, app.cfg.OpenAI.Model)
	aiPromptService := services.NewAIPromptService(app.cfg.OpenAI.APIKey, app.cfg.OpenAI.BaseURL, app.cfg.OpenAI.Model)
	cloudAIPromptService := services.NewCloudAIPromptService(cloudAIPromptRepo)
	cloudAIAnalysisReportService := services.NewCloudAIAnalysisReportService(cloudAIAnalysisReportRepo)
	logService := services.NewLogService(logRepo)

	// Media services
	cloudMediaTagsService, cloudMediaService, adminMediaTagsService, adminMediaService, err := services.BootstrapMediaServices(app.database, services.NewStorageLimit(billingService))
	if err != nil {
		log.Fatalf("Failed to initialize media services: %v", err)
	}

	// Setup database callback for logger
	if app.cfg.Logging.EnableDB {
		app.logger.SetDBCallback(func(entry logger.LogEntry) {
			if err := logService.SaveLogEntry(entry); err != nil {
				log.Printf("Failed to save log to database: %s", logger.SafeErrorText(err))
			}
		})
	}

	// S3 Storage Service (Cloudflare R2)
	s3StorageService, err := services.NewS3StorageService(services.S3Config{
		AccessKeyID:     app.cfg.S3.AccessKeyID,
		SecretAccessKey: app.cfg.S3.SecretAccessKey,
		Region:          app.cfg.S3.Region,
		Endpoint:        app.cfg.S3.Endpoint,
		BucketName:      app.cfg.S3.BucketName,
		PublicURL:       app.cfg.S3.PublicURL,
	})
	if err != nil {
		log.Fatalf("Failed to initialize S3 storage service: %v", err)
	}

	// File Upload Service (depends on S3 Storage)
	fileUploadService := services.NewFileUploadService(fileUploadRepo, s3StorageService, billingService)
	desktopUpdateService := services.NewDesktopUpdateService(
		s3StorageService,
		app.cfg.DesktopUpdates.Prefix,
		app.cfg.DesktopUpdates.UploadURLExpiry,
		app.cfg.DesktopUpdates.DownloadURLExpiry,
		services.NewRedisDesktopUpdateIndexCache(app.redis),
	)

	// Admin services
	adminAuthService := services.NewAdminAuthService(adminUserRepo, adminRoleRepo, adminSessionRepo, tenantRepo, adminAPIKeyRepo)
	analyticsService := services.NewAnalyticsService(analyticsRepo)
	adminMessageService := services.NewAdminMessageService(adminMessageRepo)
	adminTodoService := services.NewAdminTodoService(adminTodoRepo)
	adminCampaignService := services.NewAdminCampaignService(adminCampaignRepo)
	adminCloudTimeBasedReplyService := services.NewAdminCloudTimeBasedReplyService(cloudTimeBasedReplyRepo)
	adminCloudCustomTagService := services.NewAdminCloudCustomTagService(cloudCustomTagRepo)
	adminSettingService := services.NewAdminSettingService(adminSettingRepo)
	adminCallLogService := services.NewAdminCallLogService(adminCallLogRepo)
	adminContactService := services.NewAdminContactService(app.database, cloudContactRepo)
	permissionSyncService := services.NewPermissionSyncService(app.database)

	// Seed default actions and roles
	if err := actionService.SeedDefaultActions(context.Background()); err != nil {
		log.Printf("Failed to seed default actions: %s", logger.SafeErrorText(err))
	}
	if err := actionService.SeedDefaultRoles(context.Background()); err != nil {
		log.Printf("Failed to seed default roles: %s", logger.SafeErrorText(err))
	}

	// Sync admin permissions on startup
	if err := permissionSyncService.SyncAdminPermissions(context.Background()); err != nil {
		log.Printf("Failed to sync admin permissions: %s", logger.SafeErrorText(err))
	}

	integrationKeys, err := integrations.ParseKeyring(app.cfg.Integrations.SecretKeys)
	if err != nil {
		log.Fatalf("invalid INTEGRATION_SECRET_KEYS: %v", err)
	}
	if integrationKeys == nil {
		log.Printf("Warning: INTEGRATION_SECRET_KEYS is empty; integration connections are disabled")
	}
	integrationService := integrations.NewService(repositories.NewIntegrationRepository(app.database), integrationKeys)
	app.integrations = integrationService

	// Prompt executor for registered server-side prompts
	promptExecutorService := services.NewPromptExecutorService(aiPromptService)

	// 提前创建 WebSocket Handler，供路由和消息任务服务共享同一个实例（共享 Hub 连接）
	wsHandler := websocket.NewHandler(authService, nil)
	app.wsHandler = wsHandler
	if redisReady && app.redis != nil {
		pubSubCtx, pubSubCancel := context.WithCancel(context.Background())
		if err := wsHandler.StartPubSub(pubSubCtx, app.redis); err != nil {
			pubSubCancel()
			log.Printf("Warning: Failed to start WebSocket Redis Pub/Sub relay: %v", err)
		} else {
			app.wsPubSubCancel = pubSubCancel
			log.Println("WebSocket Redis Pub/Sub relay enabled")
		}
	}
	whatsAppMessageTaskService := services.NewWhatsAppMessageTaskService(whatsAppMessageTaskRepo, wsHandler)
	// 账号上线时立即重试因不在线而发送失败的消息
	wsHandler.SetUserOnlineListener(func(userID string) {
		whatsAppMessageTaskService.HandleUserOnline(context.Background(), userID)
	})
	workerCtx, workerCancel := context.WithCancel(context.Background())
	app.whatsAppWorkerCancel = workerCancel
	whatsAppMessageTaskService.Start(workerCtx)
	go purgeExpiredEmailState(workerCtx, app.database)
	go integrationService.PurgeRuns(workerCtx)
	go fileUploadService.DeleteReleasedFiles(workerCtx)

	router := api.NewRouter(api.Dependencies{
		Config:                          app.cfg,
		Translator:                      app.translator,
		Logger:                          app.logger,
		TenantService:                   tenantService,                // *TenantService
		AuthService:                     authService,                  // *AuthService
		BillingService:                  billingService,               // BillingService interface
		CloudContacts:                   cloudContactService,          // CloudContactService interface
		CloudMessages:                   cloudMessageService,          // CloudMessageService interface
		CloudTodos:                      cloudTodoService,             // CloudTodoService interface
		CloudKnowledge:                  cloudKnowledgeService,        // CloudKnowledgeService interface
		CloudCampaigns:                  cloudCampaignService,         // CloudCampaignService interface
		CloudTimeBasedReplies:           cloudTimeBasedReplyService,   // CloudTimeBasedReplyService interface
		CloudActions:                    cloudActionService,           // CloudActionService interface
		CloudChatMessages:               cloudChatMessageService,      // CloudChatMessageService interface
		CloudCallLogs:                   cloudCallLogService,          // CloudCallLogService interface
		CloudCustomTags:                 cloudCustomTagService,        // CloudCustomTagService interface
		CloudAIPrompts:                  cloudAIPromptService,         // CloudAIPromptService interface
		CloudAIAnalysisReports:          cloudAIAnalysisReportService, // CloudAIAnalysisReportService interface
		CloudPlugins:                    cloudPluginService,           // CloudPluginService interface
		ActionService:                   actionService,
		SettingService:                  settingService,
		WhatsAppRoleService:             whatsAppRoleService,
		AITranslatorService:             aiTranslatorService,
		AIAnalysisService:               aiAnalysisService,
		AIAssistantService:              aiAssistantService,
		PromptExecutorService:           promptExecutorService,
		DesktopUpdateService:            desktopUpdateService,
		FileUploadService:               fileUploadService, // File Upload Service
		AdminAuthService:                adminAuthService,
		AnalyticsService:                analyticsService,
		AdminMessageService:             adminMessageService,
		AdminTodoService:                adminTodoService,
		AdminCampaignService:            adminCampaignService,
		AdminCloudTimeBasedReplyService: adminCloudTimeBasedReplyService,
		AdminCloudCustomTagService:      adminCloudCustomTagService,
		AdminSettingService:             adminSettingService,
		LogService:                      logService,
		AdminCallLogService:             adminCallLogService,
		AdminContactService:             adminContactService,
		WhatsAppMessageTasks:            whatsAppMessageTaskService,
		CloudMediaTags:                  cloudMediaTagsService,
		CloudMedia:                      cloudMediaService,
		AdminMediaTagService:            adminMediaTagsService,
		AdminMediaService:               adminMediaService,
		Database:                        app.database,
		Redis:                           app.redis,
		Integrations:                    integrationService,
		WebSocketHandler:                wsHandler,
	})

	app.srv = &http.Server{
		Addr:           ":" + app.cfg.App.Port,
		Handler:        router,
		ReadTimeout:    app.cfg.App.ReadTimeout,
		WriteTimeout:   app.cfg.App.WriteTimeout,
		IdleTimeout:    65 * time.Second, // For HTTP/2 connections
		MaxHeaderBytes: 1 << 20,
	}
}

func (app *App) reload() {
	app.mu.Lock()
	defer app.mu.Unlock()

	log.Println("Reloading configuration...")
	newCfg := config.Load()

	// Update configuration
	app.cfg = newCfg

	// Reload translator locales
	app.translator = i18n.NewManager(app.cfg.App.DefaultLocale)
	for locale, data := range i18n.DefaultLocales() {
		app.translator.LoadLocale(locale, data)
	}

	log.Println("Configuration reloaded successfully")
}

// purgeExpiredEmailState runs at startup and then every hour until ctx ends.
func purgeExpiredEmailState(ctx context.Context, db *gorm.DB) {
	ticker := time.NewTicker(time.Hour)
	defer ticker.Stop()
	for {
		if err := repositories.PurgeExpiredEmailState(ctx, db, time.Now().UTC()); err != nil && ctx.Err() == nil {
			log.Printf("Warning: Failed to delete expired email codes: %s", logger.SafeErrorText(err))
		}
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
		}
	}
}

func (app *App) shutdown() {
	app.mu.Lock()
	defer app.mu.Unlock()

	// Create shutdown context with timeout
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	// All three wait at the same time and share the timeout. An accepted message ends within 28 seconds. An
	// integration run can take longer, and one that came over the WebSocket is not part of srv.Shutdown.
	mailDone := make(chan bool, 1)
	go func() { mailDone <- app.emailCodes == nil || app.emailCodes.Drain(ctx) }()
	runsDone := make(chan bool, 1)
	go func() { runsDone <- app.integrations == nil || app.integrations.Drain(ctx) }()

	log.Println("Shutting down HTTP server...")
	if err := app.srv.Shutdown(ctx); err != nil {
		log.Printf("HTTP server shutdown error: %v", err)
	}

	if !<-mailDone {
		log.Println("Some verification emails were not sent before shutdown")
	}
	if !<-runsDone {
		log.Println("Some integration runs did not end before shutdown. Their result stays unknown")
	}

	// Stop background workers
	if app.whatsAppWorkerCancel != nil {
		app.whatsAppWorkerCancel()
	}

	// Stop WebSocket Redis Pub/Sub relay before closing Redis
	if app.wsPubSubCancel != nil {
		app.wsPubSubCancel()
	}
	if app.wsHandler != nil {
		app.wsHandler.StopPubSub()
	}

	log.Println("Closing database connections...")
	if sqlDB, err := app.database.DB(); err == nil {
		if err := sqlDB.Close(); err != nil {
			log.Printf("Database close error: %v", err)
		}
	}

	// Close Redis connection
	if app.redis != nil {
		if err := app.redis.Close(); err != nil {
			log.Printf("Redis close error: %v", err)
		}
	}

	log.Println("Graceful shutdown completed")
}

// selectMailer returns nil when no mail can be sent. Production never writes codes to the log.
func selectMailer(cfg *config.Config, isProduction bool) services.Mailer {
	switch {
	case cfg.Mail.ResendAPIKey != "":
		return services.NewResendMailer(cfg.Mail.ResendAPIKey, cfg.Mail.From, cfg.Mail.ReplyTo, cfg.Mail.ResendAPIBaseURL)
	case !isProduction && cfg.Mail.LogOnly:
		log.Printf("Warning: MAIL_LOG_ONLY=true; verification codes are written to the log, not emailed")
		return services.NewLogMailer(true)
	default:
		log.Printf("Warning: RESEND_API_KEY is empty; email verification codes are disabled")
		return nil
	}
}
