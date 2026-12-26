package api

import (
	"net/http"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/wa-plus/wa-plus-extension/server/internal/api/handlers/extension"
	"github.com/wa-plus/wa-plus-extension/server/internal/middleware"
	"github.com/wa-plus/wa-plus-extension/server/internal/services"
	"github.com/wa-plus/wa-plus-extension/server/internal/websocket"
)

// SetupExtensionRoutes configures all extension-related routes
func SetupExtensionRoutes(api *gin.RouterGroup, engine *gin.Engine, deps Dependencies) {
	// Initialize handlers
	contactHandler := extension.NewContactHandler(deps.CloudContacts, deps.Translator)
	authHandler := extension.NewAuthHandler(deps.AuthService, deps.Translator)
	wsHandler := deps.WebSocketHandler
	if wsHandler == nil {
		wsHandler = websocket.NewHandler(deps.AuthService, engine)
	}
	waproAuthHandler := extension.NewWaproAuthHandler(deps.Database, deps.AuthService, deps.Translator, wsHandler, deps.Redis)
	contactSyncHandler := extension.NewContactSyncHandler(deps.CloudContacts, deps.Translator)
	messageSyncHandler := extension.NewMessageSyncHandler(deps.CloudMessages, deps.Translator)
	todoSyncHandler := extension.NewTodoSyncHandler(deps.CloudTodos, deps.Translator)
	knowledgeSyncHandler := extension.NewKnowledgeSyncHandler(deps.CloudKnowledge, deps.Translator)
	campaignSyncHandler := extension.NewCampaignSyncHandler(deps.CloudCampaigns, deps.Translator)
	timeBasedReplySyncHandler := extension.NewTimeBasedReplySyncHandler(deps.CloudTimeBasedReplies, deps.Translator)
	chatMessageSyncHandler := extension.NewChatMessageSyncHandler(deps.CloudChatMessages, deps.Translator)
	customTagSyncHandler := extension.NewCustomTagSyncHandler(deps.CloudCustomTags, deps.Translator)
	actionSyncHandler := extension.NewActionSyncHandler(deps.CloudActions, deps.Translator)
	knowledgeHandler := extension.NewKnowledgeHandler(deps.CloudKnowledge, deps.Translator)
	messageHandler := extension.NewMessageHandler(deps.CloudMessages, deps.Translator)
	todoHandler := extension.NewTodoHandler(deps.CloudTodos, deps.Translator)
	timeBasedReplyHandler := extension.NewTimeBasedReplyHandler(deps.CloudTimeBasedReplies, deps.Translator)
	campaignHandler := extension.NewCampaignHandler(deps.CloudCampaigns, deps.BillingService, deps.Translator)
	actionHandler := extension.NewActionHandler(deps.CloudActions, deps.ActionService, deps.Translator)
	settingHandler := extension.NewSettingHandler(deps.SettingService, deps.Translator)
	customTagHandler := extension.NewCustomTagHandler(deps.CloudCustomTags, deps.Translator)
	aiTranslatorHandler := extension.NewAITranslatorHandler(deps.AITranslatorService, deps.Translator)
	aiAnalysisHandler := extension.NewAIAnalysisHandler(deps.AIAnalysisService, deps.Translator)
	aiAssistantHandler := extension.NewAIAssistantHandler(deps.AIAssistantService, deps.Translator)
	aiPromptHandler := extension.NewAIPromptHandler(deps.CloudAIPrompts, deps.Translator)
	aiPromptSyncHandler := extension.NewAIPromptSyncHandler(deps.CloudAIPrompts, deps.Translator)
	aiAnalysisReportHandler := extension.NewAIAnalysisReportHandler(deps.CloudAIAnalysisReports, deps.Translator)
	aiAnalysisReportSyncHandler := extension.NewAIAnalysisReportSyncHandler(deps.CloudAIAnalysisReports, deps.Translator)
	uploadHandler := extension.NewUploadHandler(deps.FileUploadService, deps.Translator)
	callLogSyncHandler := extension.NewCallLogSyncHandler(deps.CloudCallLogs, deps.Translator)
	callLogHandler := extension.NewCallLogHandler(deps.CloudCallLogs, deps.Translator)
	mediaTagSyncHandler := extension.NewMediaTagSyncHandler(deps.CloudMediaTags, deps.Translator)
	mediaSyncHandler := extension.NewMediaSyncHandler(deps.CloudMedia, deps.Translator)
	mediaTagHandler := extension.NewMediaTagHandler(deps.CloudMediaTags, deps.Translator)
	mediaHandler := extension.NewMediaHandler(deps.CloudMedia, deps.Translator)
	pluginSyncHandler := extension.NewPluginSyncHandler(deps.CloudPlugins, deps.Translator)
	pluginHandler := extension.NewPluginHandler(deps.CloudPlugins, deps.Translator)
	publicConfigSyncHandler := extension.NewPublicConfigSyncHandler(deps.Database, deps.BillingService, deps.Translator)
	promptExecutorHandler := extension.NewPromptExecutorHandler(deps.PromptExecutorService, deps.Translator)
	desktopUpdateHandler := extension.NewDesktopUpdateHandler(deps.DesktopUpdateService)
	billingHandler := extension.NewBillingHandler(deps.BillingService, deps.FileUploadService, deps.Translator)

	// Public auth & billing routes
	auth := api.Group("/auth")
	auth.POST("/identify", authHandler.Identify)
	auth.POST("/register", middleware.RateLimit("ext_register", 10, time.Minute), authHandler.Register)
	auth.POST("/login", middleware.RateLimit("ext_login", 20, time.Minute), authHandler.Login)
	auth.POST("/email/send-code", middleware.RateLimit("ext_email_code", 10, time.Minute), authHandler.SendEmailCode)
	auth.POST("/password/reset", middleware.RateLimit("ext_password_reset", 10, time.Minute), authHandler.ResetPassword)
	auth.POST("/invitations/inspect", middleware.RateLimit("ext_invitation_inspect", 30, time.Minute), authHandler.InspectInvitation)
	auth.POST("/invitations/accept", middleware.RateLimit("ext_invitation_accept", 10, time.Minute), authHandler.AcceptInvitation)
	auth.POST("/google", middleware.RateLimit("ext_google", 30, time.Minute), authHandler.GoogleSignIn)
	auth.POST("/google/exchange", middleware.RateLimit("ext_google_exchange", 30, time.Minute), authHandler.GoogleExchange)

	api.GET("/billing/plans", billingHandler.ListPlans)
	api.POST("/webhooks/stripe", billingHandler.HandleStripeWebhook)

	// Public desktop update feed and R2 download redirects.
	desktopUpdates := api.Group("/desktop-updates/:channel")
	desktopUpdates.GET("/latest", desktopUpdateHandler.Latest)
	desktopUpdates.GET("/releases", desktopUpdateHandler.Releases)
	desktopUpdates.GET("/latest-mac.yml", desktopUpdateHandler.Metadata)
	desktopUpdates.GET("/latest.yml", desktopUpdateHandler.Metadata)
	desktopUpdates.GET("/latest-linux.yml", desktopUpdateHandler.Metadata)
	desktopUpdates.GET(
		"/releases/:version/:platform/:filename",
		desktopUpdateHandler.Download,
	)
	desktopUpdates.HEAD(
		"/releases/:version/:platform/:filename",
		desktopUpdateHandler.Download,
	)

	// Secured routes (require authentication)
	secured := api.Group("")
	secured.Use(middleware.AuthResolver(deps.AuthService))
	// Decode URL-encoded path parameters (e.g., %40 → @)
	secured.Use(middleware.PathParamsDecoder())
	secured.Use(middleware.RequireVerifiedEmail(deps.AuthService, extensionVerifiedEmailExempt(secured.BasePath())...))

	// Auth routes
	secured.GET("/auth/permissions", authHandler.Permissions)
	secured.PUT("/auth/profile", authHandler.UpdateProfile)
	secured.POST("/auth/bind-whatsapp", authHandler.BindWhatsApp)
	secured.POST("/auth/refresh-token", authHandler.RefreshToken)
	secured.GET("/auth/email/verification", authHandler.AccountEmailStatus)
	secured.POST("/auth/email/verification/send-code", middleware.RateLimit("ext_account_verify_send", 10, time.Minute), authHandler.SendAccountVerificationCode)
	secured.POST("/auth/email/verification/confirm", middleware.RateLimit("ext_account_verify_confirm", 10, time.Minute), authHandler.ConfirmAccountVerification)
	secured.POST("/auth/email/attach/send-code", middleware.RateLimit("ext_account_attach_send", 10, time.Minute), authHandler.SendAttachEmailCode)
	secured.POST("/auth/email/attach/confirm", middleware.RateLimit("ext_account_attach_confirm", 10, time.Minute), authHandler.ConfirmAttachEmail)

	// Billing routes
	billing := secured.Group("/billing")
	billing.GET("/subscription", billingHandler.GetSubscription)
	billing.POST("/checkout-session", billingHandler.CreateCheckoutSession)
	billing.POST("/portal-session", billingHandler.CreatePortalSession)

	// Sync routes (records of the signed-in user, gated by cloud_sync entitlement)
	cloudSyncGate := middleware.RequireFeature(deps.BillingService, "cloud_sync")
	secured.GET("/user/sync/contacts", cloudSyncGate, contactSyncHandler.PullByUser)
	secured.POST("/user/sync/contacts", cloudSyncGate, contactSyncHandler.PushByUser)
	secured.GET("/user/sync/messages", cloudSyncGate, messageSyncHandler.PullByUser)
	secured.POST("/user/sync/messages", cloudSyncGate, messageSyncHandler.PushByUser)
	secured.GET("/user/sync/todos", cloudSyncGate, todoSyncHandler.PullByUser)
	secured.POST("/user/sync/todos", cloudSyncGate, todoSyncHandler.PushByUser)
	secured.GET("/user/sync/knowledge", cloudSyncGate, knowledgeSyncHandler.PullByUser)
	secured.POST("/user/sync/knowledge", cloudSyncGate, knowledgeSyncHandler.PushByUser)
	secured.GET("/user/sync/campaigns", cloudSyncGate, campaignSyncHandler.PullByUser)
	secured.POST("/user/sync/campaigns", cloudSyncGate, campaignSyncHandler.PushByUser)
	secured.PUT("/user/sync/campaigns/:campaignId", cloudSyncGate, campaignSyncHandler.PushByUser)
	secured.POST("/user/sync/settings", cloudSyncGate, settingHandler.SyncByUser)
	secured.GET("/user/sync/chat-messages", cloudSyncGate, chatMessageSyncHandler.PullByUser)
	secured.POST("/user/sync/chat-messages", cloudSyncGate, chatMessageSyncHandler.PushByUser)
	secured.GET("/user/chat-list", cloudSyncGate, chatMessageSyncHandler.GetChatListByUser)
	secured.GET("/user/chats/:chatId/messages", cloudSyncGate, chatMessageSyncHandler.GetMessagesByChatIDByUser)
	secured.POST("/user/sync/timebased-replies", cloudSyncGate, timeBasedReplySyncHandler.PushByUser)

	// WhatsApp event handlers
	secured.POST("/events/msg-ack-change", cloudSyncGate, chatMessageSyncHandler.HandleMessageAckChange)
	secured.POST("/events/msg-revoke", cloudSyncGate, chatMessageSyncHandler.HandleMessageRevoke)
	secured.POST("/events/contact-label-update", cloudSyncGate, chatMessageSyncHandler.HandleContactLabelUpdate)

	// Additional sync routes
	secured.GET("/user/sync/timebased-replies", cloudSyncGate, timeBasedReplySyncHandler.PullByUser)
	secured.POST("/user/sync/custom-tags", cloudSyncGate, customTagSyncHandler.SyncByUser)
	secured.GET("/user/sync/plugins", cloudSyncGate, pluginSyncHandler.PullByUser)
	secured.POST("/user/sync/plugins", cloudSyncGate, pluginSyncHandler.PushByUser)
	secured.GET("/user/sync/custom-tags", cloudSyncGate, customTagSyncHandler.PullByUser)
	secured.GET("/user/sync/media-tags", cloudSyncGate, mediaTagSyncHandler.PullByUser)
	secured.POST("/user/sync/media-tags", cloudSyncGate, mediaTagSyncHandler.PushByUser)
	secured.POST("/user/sync/media-tags/sync", cloudSyncGate, mediaTagSyncHandler.SyncByUser)
	secured.GET("/user/sync/media", cloudSyncGate, mediaSyncHandler.PullByUser)
	secured.POST("/user/sync/media", cloudSyncGate, mediaSyncHandler.PushByUser)
	secured.POST("/user/sync/media/sync", cloudSyncGate, mediaSyncHandler.SyncByUser)
	secured.GET("/user/sync/actions", cloudSyncGate, actionSyncHandler.PullByUser)
	secured.POST("/user/sync/actions", cloudSyncGate, actionSyncHandler.PushByUser)
	secured.GET("/user/sync/ai-prompts", cloudSyncGate, aiPromptSyncHandler.PullByUser)
	secured.POST("/user/sync/ai-prompts", cloudSyncGate, aiPromptSyncHandler.PushByUser)
	secured.GET("/user/sync/ai-reports", cloudSyncGate, aiAnalysisReportSyncHandler.PullByUser)
	secured.POST("/user/sync/ai-reports", cloudSyncGate, aiAnalysisReportSyncHandler.PushByUser)
	secured.GET("/user/sync/call-logs", cloudSyncGate, callLogSyncHandler.PullByUser)
	secured.POST("/user/sync/call-logs", cloudSyncGate, callLogSyncHandler.PushByUser)
	secured.PUT("/user/sync/call-logs/:callId", cloudSyncGate, callLogSyncHandler.PushByUser)
	secured.GET("/user/sync/public-config", publicConfigSyncHandler.PullByUser)

	// Single-record routes store the same cloud data as the sync routes above, so they need the
	// same entitlement. Deleting stays open: a workspace whose plan ended can still clear its data.
	cloudData := secured.Group("", middleware.ExceptMethod(http.MethodDelete, cloudSyncGate))

	// Built-in action templates hold no workspace data.
	secured.GET("/user/actions/defaults", actionHandler.GetDefaults)

	// Records of the signed-in user
	userKnowledge := cloudData.Group("/user/knowledge")
	userKnowledge.GET("", knowledgeHandler.ListByUser)
	userKnowledge.POST("", knowledgeHandler.CreateByUser)
	userKnowledge.PATCH("/:entryId", knowledgeHandler.UpdateByUser)
	userKnowledge.DELETE("/:entryId", knowledgeHandler.DeleteByUser)

	userMessages := cloudData.Group("/user/messages")
	userMessages.GET("", messageHandler.ListByUser)
	userMessages.POST("", messageHandler.CreateByUser)
	userMessages.PATCH("/:messageId", messageHandler.UpdateByUser)
	userMessages.DELETE("/:messageId", messageHandler.DeleteByUser)

	userTodos := cloudData.Group("/user/todos")
	userTodos.GET("", todoHandler.ListByUser)
	userTodos.POST("", todoHandler.CreateByUser)
	userTodos.PATCH("/:todoId", todoHandler.UpdateByUser)
	userTodos.DELETE("/:todoId", todoHandler.DeleteByUser)

	userContacts := cloudData.Group("/user/contacts")
	userContacts.GET("", contactHandler.List) // Uses ListContactsByUser internally
	userContacts.GET("/:externalId", contactHandler.GetByUser)
	userContacts.POST("", contactHandler.CreateByUser)
	userContacts.PATCH("/:externalId", contactHandler.UpdateByUser)
	userContacts.DELETE("/:externalId", contactHandler.DeleteByUser)

	userSettings := cloudData.Group("/user/settings")
	userSettings.GET("", settingHandler.ListByUser)
	userSettings.GET("/:key", settingHandler.GetByUser)
	userSettings.PUT("/:key", settingHandler.SetByUser)
	userSettings.DELETE("/:key", settingHandler.DeleteByUser)

	userCampaigns := cloudData.Group("/user/campaigns")
	userCampaigns.GET("", campaignHandler.ListByUser)
	userCampaigns.GET("/:campaignId", campaignHandler.GetByUser)
	userCampaigns.POST("", campaignHandler.CreateByUser)
	userCampaigns.PATCH("/:campaignId", campaignHandler.UpdateByUser)
	userCampaigns.DELETE("/:campaignId", campaignHandler.DeleteByUser)
	userCampaigns.POST("/:campaignId/transfer", campaignHandler.Transfer)
	userCampaigns.POST("/:campaignId/request-cancel", campaignHandler.RequestCancel)
	// The device that is responsible for a campaign in the cloud can finish or cancel it on every plan.
	ownCampaigns := secured.Group("/user/campaigns/:campaignId")
	ownCampaigns.POST("/claim", campaignHandler.Claim)
	ownCampaigns.POST("/resume", campaignHandler.Resume)
	ownCampaigns.POST("/progress", campaignHandler.Progress)
	ownCampaigns.POST("/release", campaignHandler.Release)
	ownCampaigns.POST("/cancel", campaignHandler.Cancel)

	userTimeBasedReplies := cloudData.Group("/user/timebased-replies")
	userTimeBasedReplies.GET("", timeBasedReplyHandler.ListByUser)
	userTimeBasedReplies.POST("", timeBasedReplyHandler.CreateByUser)
	userTimeBasedReplies.PATCH("/:replyId", timeBasedReplyHandler.UpdateByUser)
	userTimeBasedReplies.DELETE("/:replyId", timeBasedReplyHandler.DeleteByUser)

	userActions := cloudData.Group("/user/actions")
	userActions.GET("", actionHandler.ListByUser)
	userActions.GET("/:actionId", actionHandler.GetByUser)
	userActions.POST("", actionHandler.CreateByUser)
	userActions.PATCH("/:actionId", actionHandler.UpdateByUser)
	userActions.DELETE("/:actionId", actionHandler.DeleteByUser)

	userCustomTags := cloudData.Group("/user/custom-tags")
	userCustomTags.GET("", customTagHandler.ListByUser)
	userCustomTags.POST("", customTagHandler.CreateByUser)
	userCustomTags.PATCH("/:tagId", customTagHandler.UpsertByUser)
	userCustomTags.DELETE("/:tagId", customTagHandler.DeleteByUser)

	// Media Tag routes
	userMediaTags := cloudData.Group("/user/media-tags")
	userMediaTags.GET("", mediaTagHandler.ListByUser)
	userMediaTags.POST("", mediaTagHandler.CreateByUser)
	userMediaTags.GET("/:tagId", mediaTagHandler.GetByUser)
	userMediaTags.PATCH("/:tagId", mediaTagHandler.UpdateByUser)
	userMediaTags.DELETE("/:tagId", mediaTagHandler.DeleteByUser)

	// Media routes
	userMedia := cloudData.Group("/user/media")
	userMedia.GET("", mediaHandler.ListByUser)
	userMedia.POST("", mediaHandler.CreateByUser)
	userMedia.GET("/:mediaId", mediaHandler.GetByUser)
	userMedia.PATCH("/:mediaId", mediaHandler.UpdateByUser)
	userMedia.DELETE("/:mediaId", mediaHandler.DeleteByUser)
	userMedia.GET("/chat/:chatId", mediaHandler.GetByChatId)
	userMedia.GET("/search", mediaHandler.SearchByUser)

	// AI Prompts routes
	userAIPrompts := cloudData.Group("/user/ai-prompts")
	userAIPrompts.GET("", aiPromptHandler.ListByUser)
	userAIPrompts.GET("/:promptId", aiPromptHandler.GetByUser)
	userAIPrompts.POST("", aiPromptHandler.CreateByUser)
	userAIPrompts.PUT("/:promptId", aiPromptHandler.UpdateByUser)
	userAIPrompts.DELETE("/:promptId", aiPromptHandler.DeleteByUser)

	// AI Analysis Reports routes
	userAIReports := cloudData.Group("/user/ai-reports")
	userAIReports.GET("", aiAnalysisReportHandler.ListByUser)
	userAIReports.GET("/:reportId", aiAnalysisReportHandler.GetByUser)
	userAIReports.POST("", aiAnalysisReportHandler.CreateByUser)
	userAIReports.PUT("/:reportId", aiAnalysisReportHandler.UpdateByUser)
	userAIReports.DELETE("/:reportId", aiAnalysisReportHandler.DeleteByUser)

	// Plugin routes (gated by plugins_webhooks entitlement)
	pluginsGate := middleware.RequireFeature(deps.BillingService, "plugins_webhooks")
	userPlugins := secured.Group("/user/plugins")
	userPlugins.Use(pluginsGate)
	userPlugins.GET("", pluginHandler.GetPlugins)
	userPlugins.POST("", pluginHandler.CreatePlugin)
	userPlugins.GET("/:id", pluginHandler.GetPlugin)
	userPlugins.PATCH("/:id", pluginHandler.UpdatePlugin)
	userPlugins.DELETE("/:id", pluginHandler.DeletePlugin)

	// AI routes (metered by monthly AI credits)
	userAI := secured.Group("/user/ai")
	userAI.POST("/normalTranslator", middleware.MeterAICredits(deps.BillingService, "ai.normal_translator", 1), aiTranslatorHandler.Translate)
	userAI.POST("/translator", middleware.MeterAICredits(deps.BillingService, "ai.translator", 1), aiTranslatorHandler.TranslateChat)
	userAI.POST("/generateSmartReplies", middleware.MeterAICredits(deps.BillingService, "ai.smart_replies", 2), aiTranslatorHandler.GenerateSmartReplies)
	userAI.POST("/functionClick", middleware.MeterAICredits(deps.BillingService, "ai.function_click", 2), aiTranslatorHandler.FunctionClick)
	userAI.POST("/generateTextVariations", middleware.MeterAICredits(deps.BillingService, "ai.text_variations", 2), aiTranslatorHandler.GenerateTextVariations)
	userAI.POST("/analyze-conversations", middleware.MeterAICredits(deps.BillingService, "ai.analyze_conversations", 5), aiAnalysisHandler.AnalyzeConversations)
	userAI.POST("/analyze-conversations-sync", middleware.MeterAICredits(deps.BillingService, "ai.analyze_conversations_sync", 5), aiAnalysisHandler.AnalyzeConversationsSync)

	// Smart Follow-up. The handler deducts its credits after a successful analysis.
	var followUpAI services.FollowUpAnalysisService
	if deps.Config != nil {
		followUpAI = services.NewFollowUpAnalysisService(deps.Config.OpenAI.APIKey, deps.Config.OpenAI.BaseURL, deps.Config.OpenAI.Model)
	}
	followUpHandler := extension.NewFollowUpAnalysisHandler(followUpAI, deps.BillingService)
	userAI.POST("/follow-up/analyze", followUpHandler.Limit, middleware.ExtendDeadline(extension.FollowUpBudget),
		middleware.MaxBodySize(extension.FollowUpMaxBody), followUpHandler.Analyze)

	// AI Assistant routes
	userAI.POST("/assistant/analyze", middleware.MeterAICredits(deps.BillingService, "ai.assistant", 3), aiAssistantHandler.Analyze)
	userAI.GET("/assistant/health", aiAssistantHandler.HealthCheck)

	// Prompt Executor routes (RESTful style)
	userAI.GET("/execute", promptExecutorHandler.ListPrompts)
	userAI.GET("/execute/:promptName", promptExecutorHandler.GetPrompt)
	userAI.POST("/execute/:promptName", middleware.MeterAICredits(deps.BillingService, "ai.prompt_executor", 2), promptExecutorHandler.ExecutePrompt)

	// Upload routes (gated by cloud_media entitlement)
	upload := secured.Group("/upload")
	upload.Use(middleware.RequireFeature(deps.BillingService, "cloud_media"))
	upload.POST("", middleware.ExtendDeadline(extension.UploadBudget), uploadHandler.UploadFile)

	// Integration connections and actions (gated by plugins_webhooks)
	extension.NewIntegrationHandler(deps.Integrations, deps.AuthService).Register(secured.Group("/integrations", pluginsGate))

	// User-optimized Call Log routes
	userCallLogs := cloudData.Group("/user/call-logs")
	userCallLogs.GET("", callLogHandler.ListByUser)
	userCallLogs.GET("/:callId", callLogHandler.GetByUser)
	userCallLogs.DELETE("/:callId", callLogHandler.DeleteByUser)

	// WebSocket endpoint - pass gin.Engine to reuse existing HTTP routes.
	// Keep both /api/ws and /ws available because some extension/runtime clients
	// resolve the websocket path from the API origin instead of the /api prefix.
	wsHandler.RegisterRoutes(secured)
	wsHandler.RegisterRoutes(engine.Group(""))

	// HTTP to WebSocket bridge for WhatsApp commands (now bidirectional)
	workspaceOnly := middleware.RequireWorkspaceWhenVerifying(deps.AuthService)
	secured.POST("/ws/whatsapp-command", workspaceOnly, wsHandler.SendWhatsAppCommandToUser)
	secured.POST("/ws/task-push", workspaceOnly, wsHandler.SendTaskPushToUser)

	waproAuth := api.Group("/wapro/auth")
	waproAuth.Use(middleware.RateLimit("wapro_otp", 5, time.Minute))
	waproAuth.POST("/send-otp", waproAuthHandler.SendOTP)
	waproAuth.POST("/verify-otp", waproAuthHandler.VerifyOTP)
}
