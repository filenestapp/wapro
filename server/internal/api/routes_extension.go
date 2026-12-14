package api

import (
	"github.com/gin-gonic/gin"
	"github.com/wa-plus/wa-plus-extension/server/internal/api/handlers/extension"
	"github.com/wa-plus/wa-plus-extension/server/internal/middleware"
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
	campaignHandler := extension.NewCampaignHandler(deps.CloudCampaigns, deps.Translator)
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
	uploadHandler := extension.NewUploadHandler(deps.S3StorageService, deps.FileUploadService, deps.Translator)
	callLogSyncHandler := extension.NewCallLogSyncHandler(deps.CloudCallLogs, deps.Translator)
	callLogHandler := extension.NewCallLogHandler(deps.CloudCallLogs, deps.Translator)
	mediaTagSyncHandler := extension.NewMediaTagSyncHandler(deps.CloudMediaTags, deps.Translator)
	mediaSyncHandler := extension.NewMediaSyncHandler(deps.CloudMedia, deps.Translator)
	mediaTagHandler := extension.NewMediaTagHandler(deps.CloudMediaTags, deps.Translator)
	mediaHandler := extension.NewMediaHandler(deps.CloudMedia, deps.Translator)
	pluginSyncHandler := extension.NewPluginSyncHandler(deps.CloudPlugins, deps.Translator)
	pluginHandler := extension.NewPluginHandler(deps.CloudPlugins, deps.Translator)
	publicConfigSyncHandler := extension.NewPublicConfigSyncHandler(deps.Database, deps.Translator)
	proxyHandler := extension.NewProxyHandler()
	promptExecutorHandler := extension.NewPromptExecutorHandler(deps.PromptExecutorService, deps.Translator)
	desktopUpdateHandler := extension.NewDesktopUpdateHandler(deps.DesktopUpdateService)
	zohoHandler := extension.NewZohoHandler(deps.Translator, deps.ZohoService)

	// Public auth routes
	auth := api.Group("/auth")
	auth.POST("/identify", authHandler.Identify)
	auth.GET("/tenant/:code", authHandler.GetTenantInfo)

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

	// Auth routes
	secured.GET("/auth/permissions", authHandler.Permissions)
	secured.POST("/auth/bind-tenant", authHandler.BindToTenant)
	secured.POST("/auth/refresh-token", authHandler.RefreshToken)

	// Sync routes (tenant-scoped)
	secured.GET("/sync/contacts", contactSyncHandler.Pull)
	secured.POST("/sync/contacts", contactSyncHandler.Push)
	secured.GET("/sync/messages", messageSyncHandler.Pull)
	secured.POST("/sync/messages", messageSyncHandler.Push)
	secured.GET("/sync/todos", todoSyncHandler.Pull)
	secured.POST("/sync/todos", todoSyncHandler.Push)
	secured.GET("/sync/knowledge", knowledgeSyncHandler.Pull)
	secured.POST("/sync/knowledge", knowledgeSyncHandler.Push)
	secured.GET("/sync/campaigns", campaignSyncHandler.Pull)
	secured.POST("/sync/campaigns", campaignSyncHandler.Push)
	secured.PUT("/sync/campaigns/:campaignId", campaignSyncHandler.Push)
	secured.POST("/sync/settings", settingHandler.Sync)
	secured.GET("/sync/timebased-replies", timeBasedReplySyncHandler.Pull)
	secured.POST("/sync/timebased-replies", timeBasedReplySyncHandler.Push)
	secured.GET("/sync/chat-messages", chatMessageSyncHandler.Pull)
	secured.POST("/sync/chat-messages", chatMessageSyncHandler.Push)
	secured.POST("/sync/custom-tags", customTagSyncHandler.Sync)
	secured.GET("/sync/media-tags", mediaTagSyncHandler.Pull)
	secured.POST("/sync/media-tags", mediaTagSyncHandler.Push)
	secured.POST("/sync/media-tags/sync", mediaTagSyncHandler.Sync)
	secured.GET("/sync/media", mediaSyncHandler.Pull)
	secured.POST("/sync/media", mediaSyncHandler.Push)
	secured.POST("/sync/media/sync", mediaSyncHandler.Sync)
	secured.GET("/sync/actions", actionSyncHandler.Pull)
	secured.POST("/sync/actions", actionSyncHandler.Push)
	secured.GET("/sync/ai-prompts", aiPromptSyncHandler.Pull)
	secured.POST("/sync/ai-prompts", aiPromptSyncHandler.Push)
	secured.GET("/sync/ai-reports", aiAnalysisReportSyncHandler.Pull)
	secured.POST("/sync/ai-reports", aiAnalysisReportSyncHandler.Push)
	secured.GET("/sync/call-logs", callLogSyncHandler.Pull)
	secured.POST("/sync/call-logs", callLogSyncHandler.Push)
	secured.PUT("/sync/call-logs/:callId", callLogSyncHandler.Push)

	// User-optimized sync routes (use user ID for better performance)
	secured.GET("/user/sync/contacts", contactSyncHandler.PullByUser)
	secured.POST("/user/sync/contacts", contactSyncHandler.PushByUser)
	secured.GET("/user/sync/messages", messageSyncHandler.PullByUser)
	secured.POST("/user/sync/messages", messageSyncHandler.PushByUser)
	secured.GET("/user/sync/todos", todoSyncHandler.PullByUser)
	secured.POST("/user/sync/todos", todoSyncHandler.PushByUser)
	secured.GET("/user/sync/knowledge", knowledgeSyncHandler.PullByUser)
	secured.POST("/user/sync/knowledge", knowledgeSyncHandler.PushByUser)
	secured.GET("/user/sync/campaigns", campaignSyncHandler.PullByUser)
	secured.POST("/user/sync/campaigns", campaignSyncHandler.PushByUser)
	secured.PUT("/user/sync/campaigns/:campaignId", campaignSyncHandler.PushByUser)
	secured.POST("/user/sync/settings", settingHandler.SyncByUser)
	secured.GET("/user/sync/chat-messages", chatMessageSyncHandler.PullByUser)
	secured.POST("/user/sync/chat-messages", chatMessageSyncHandler.PushByUser)
	secured.GET("/user/chat-list", chatMessageSyncHandler.GetChatListByUser)
	secured.GET("/user/chats/:chatId/messages", chatMessageSyncHandler.GetMessagesByChatIDByUser)
	secured.POST("/user/sync/timebased-replies", timeBasedReplySyncHandler.PushByUser)

	// WhatsApp event handlers
	secured.POST("/events/msg-ack-change", chatMessageSyncHandler.HandleMessageAckChange)
	secured.POST("/events/msg-revoke", chatMessageSyncHandler.HandleMessageRevoke)
	secured.POST("/events/contact-label-update", chatMessageSyncHandler.HandleContactLabelUpdate)

	// Additional sync routes
	secured.GET("/user/sync/timebased-replies", timeBasedReplySyncHandler.PullByUser)
	secured.POST("/user/sync/custom-tags", customTagSyncHandler.SyncByUser)
	secured.GET("/user/sync/plugins", pluginSyncHandler.PullByUser)
	secured.POST("/user/sync/plugins", pluginSyncHandler.PushByUser)
	secured.GET("/user/sync/custom-tags", customTagSyncHandler.PullByUser)
	secured.GET("/user/sync/media-tags", mediaTagSyncHandler.PullByUser)
	secured.POST("/user/sync/media-tags", mediaTagSyncHandler.PushByUser)
	secured.POST("/user/sync/media-tags/sync", mediaTagSyncHandler.SyncByUser)
	secured.GET("/user/sync/media", mediaSyncHandler.PullByUser)
	secured.POST("/user/sync/media", mediaSyncHandler.PushByUser)
	secured.POST("/user/sync/media/sync", mediaSyncHandler.SyncByUser)
	secured.GET("/user/sync/actions", actionSyncHandler.PullByUser)
	secured.POST("/user/sync/actions", actionSyncHandler.PushByUser)
	secured.GET("/user/sync/ai-prompts", aiPromptSyncHandler.PullByUser)
	secured.POST("/user/sync/ai-prompts", aiPromptSyncHandler.PushByUser)
	secured.GET("/user/sync/ai-reports", aiAnalysisReportSyncHandler.PullByUser)
	secured.POST("/user/sync/ai-reports", aiAnalysisReportSyncHandler.PushByUser)
	secured.GET("/user/sync/call-logs", callLogSyncHandler.PullByUser)
	secured.POST("/user/sync/call-logs", callLogSyncHandler.PushByUser)
	secured.PUT("/user/sync/call-logs/:callId", callLogSyncHandler.PushByUser)
	secured.GET("/user/sync/public-config", publicConfigSyncHandler.PullByUser)

	// Knowledge routes
	knowledge := secured.Group("/knowledge")
	knowledge.GET("", knowledgeHandler.List)
	knowledge.POST("", knowledgeHandler.Create)
	knowledge.PATCH("/:entryId", knowledgeHandler.Update)
	knowledge.DELETE("/:entryId", knowledgeHandler.Delete)

	// Message routes
	messages := secured.Group("/messages")
	messages.GET("", messageHandler.List)
	messages.POST("", messageHandler.Create)
	messages.PATCH("/:messageId", messageHandler.Update)
	messages.DELETE("/:messageId", messageHandler.Delete)

	// Todo routes
	todos := secured.Group("/todos")
	todos.GET("", todoHandler.List)
	todos.POST("", todoHandler.Create)
	todos.PATCH("/:todoId", todoHandler.Update)
	todos.DELETE("/:todoId", todoHandler.Delete)

	// Contact routes
	contacts := secured.Group("/contacts")
	contacts.GET("", contactHandler.List)
	contacts.GET("/:externalId", contactHandler.Get)
	contacts.POST("", contactHandler.Create)
	contacts.PATCH("/:externalId", contactHandler.Update)
	contacts.DELETE("/:externalId", contactHandler.Delete)
	contacts.POST("/sync", contactHandler.SyncByUser)

	// Setting routes
	settings := secured.Group("/settings")
	settings.GET("", settingHandler.List)
	settings.GET("/:key", settingHandler.Get)
	settings.PUT("/:key", settingHandler.Set)
	settings.DELETE("/:key", settingHandler.Delete)

	// Campaign routes
	campaigns := secured.Group("/campaigns")
	campaigns.GET("", campaignHandler.List)
	campaigns.GET("/:campaignId", campaignHandler.Get)
	campaigns.POST("", campaignHandler.Create)
	campaigns.PATCH("/:campaignId", campaignHandler.Update)
	campaigns.DELETE("/:campaignId", campaignHandler.Delete)

	// Action routes
	actions := secured.Group("/actions")
	actions.GET("", actionHandler.List)
	actions.GET("/:actionId", actionHandler.Get)
	actions.POST("", actionHandler.Create)
	actions.PATCH("/:actionId", actionHandler.Update)
	actions.DELETE("/:actionId", actionHandler.Delete)
	actions.GET("/defaults", actionHandler.GetDefaults)

	// Time-based reply routes
	timeBasedReplies := secured.Group("/timebased-replies")
	timeBasedReplies.GET("", timeBasedReplyHandler.List)
	timeBasedReplies.POST("", timeBasedReplyHandler.Create)
	timeBasedReplies.PATCH("/:replyId", timeBasedReplyHandler.Update)
	timeBasedReplies.DELETE("/:replyId", timeBasedReplyHandler.Delete)

	// User-optimized API routes (use user ID for better performance)
	userKnowledge := secured.Group("/user/knowledge")
	userKnowledge.GET("", knowledgeHandler.ListByUser)
	userKnowledge.POST("", knowledgeHandler.CreateByUser)
	userKnowledge.PATCH("/:entryId", knowledgeHandler.UpdateByUser)
	userKnowledge.DELETE("/:entryId", knowledgeHandler.DeleteByUser)

	userMessages := secured.Group("/user/messages")
	userMessages.GET("", messageHandler.ListByUser)
	userMessages.POST("", messageHandler.CreateByUser)
	userMessages.PATCH("/:messageId", messageHandler.UpdateByUser)
	userMessages.DELETE("/:messageId", messageHandler.DeleteByUser)

	userTodos := secured.Group("/user/todos")
	userTodos.GET("", todoHandler.ListByUser)
	userTodos.POST("", todoHandler.CreateByUser)
	userTodos.PATCH("/:todoId", todoHandler.UpdateByUser)
	userTodos.DELETE("/:todoId", todoHandler.DeleteByUser)

	userContacts := secured.Group("/user/contacts")
	userContacts.GET("", contactHandler.List) // Uses ListContactsByUser internally
	userContacts.GET("/:externalId", contactHandler.GetByUser)
	userContacts.POST("", contactHandler.CreateByUser)
	userContacts.PATCH("/:externalId", contactHandler.UpdateByUser)
	userContacts.DELETE("/:externalId", contactHandler.DeleteByUser)

	userSettings := secured.Group("/user/settings")
	userSettings.GET("", settingHandler.ListByUser)
	userSettings.GET("/:key", settingHandler.GetByUser)
	userSettings.PUT("/:key", settingHandler.SetByUser)
	userSettings.DELETE("/:key", settingHandler.DeleteByUser)

	userCampaigns := secured.Group("/user/campaigns")
	userCampaigns.GET("", campaignHandler.ListByUser)
	userCampaigns.GET("/:campaignId", campaignHandler.GetByUser)
	userCampaigns.POST("", campaignHandler.CreateByUser)
	userCampaigns.PATCH("/:campaignId", campaignHandler.UpdateByUser)
	userCampaigns.DELETE("/:campaignId", campaignHandler.DeleteByUser)

	userTimeBasedReplies := secured.Group("/user/timebased-replies")
	userTimeBasedReplies.GET("", timeBasedReplyHandler.ListByUser)
	userTimeBasedReplies.POST("", timeBasedReplyHandler.CreateByUser)
	userTimeBasedReplies.PATCH("/:replyId", timeBasedReplyHandler.UpdateByUser)
	userTimeBasedReplies.DELETE("/:replyId", timeBasedReplyHandler.DeleteByUser)

	userActions := secured.Group("/user/actions")
	userActions.GET("", actionHandler.ListByUser)
	userActions.GET("/:actionId", actionHandler.GetByUser)
	userActions.POST("", actionHandler.CreateByUser)
	userActions.PATCH("/:actionId", actionHandler.UpdateByUser)
	userActions.DELETE("/:actionId", actionHandler.DeleteByUser)
	userActions.GET("/defaults", actionHandler.GetDefaults)

	userCustomTags := secured.Group("/user/custom-tags")
	userCustomTags.GET("", customTagHandler.ListByUser)
	userCustomTags.POST("", customTagHandler.CreateByUser)
	userCustomTags.PATCH("/:tagId", customTagHandler.UpsertByUser)
	userCustomTags.DELETE("/:tagId", customTagHandler.DeleteByUser)

	// Media Tag routes
	userMediaTags := secured.Group("/user/media-tags")
	userMediaTags.GET("", mediaTagHandler.ListByUser)
	userMediaTags.POST("", mediaTagHandler.CreateByUser)
	userMediaTags.GET("/:tagId", mediaTagHandler.GetByUser)
	userMediaTags.PATCH("/:tagId", mediaTagHandler.UpdateByUser)
	userMediaTags.DELETE("/:tagId", mediaTagHandler.DeleteByUser)

	// Media routes
	userMedia := secured.Group("/user/media")
	userMedia.GET("", mediaHandler.ListByUser)
	userMedia.POST("", mediaHandler.CreateByUser)
	userMedia.GET("/:mediaId", mediaHandler.GetByUser)
	userMedia.PATCH("/:mediaId", mediaHandler.UpdateByUser)
	userMedia.DELETE("/:mediaId", mediaHandler.DeleteByUser)
	userMedia.GET("/chat/:chatId", mediaHandler.GetByChatId)
	userMedia.GET("/search", mediaHandler.SearchByUser)

	// AI Prompts routes
	userAIPrompts := secured.Group("/user/ai-prompts")
	userAIPrompts.GET("", aiPromptHandler.ListByUser)
	userAIPrompts.GET("/:promptId", aiPromptHandler.GetByUser)
	userAIPrompts.POST("", aiPromptHandler.CreateByUser)
	userAIPrompts.PUT("/:promptId", aiPromptHandler.UpdateByUser)
	userAIPrompts.DELETE("/:promptId", aiPromptHandler.DeleteByUser)

	// AI Analysis Reports routes
	userAIReports := secured.Group("/user/ai-reports")
	userAIReports.GET("", aiAnalysisReportHandler.ListByUser)
	userAIReports.GET("/:reportId", aiAnalysisReportHandler.GetByUser)
	userAIReports.POST("", aiAnalysisReportHandler.CreateByUser)
	userAIReports.PUT("/:reportId", aiAnalysisReportHandler.UpdateByUser)
	userAIReports.DELETE("/:reportId", aiAnalysisReportHandler.DeleteByUser)

	// Plugin routes
	userPlugins := secured.Group("/user/plugins")
	userPlugins.GET("", pluginHandler.GetPlugins)
	userPlugins.POST("", pluginHandler.CreatePlugin)
	userPlugins.GET("/:id", pluginHandler.GetPlugin)
	userPlugins.PATCH("/:id", pluginHandler.UpdatePlugin)
	userPlugins.DELETE("/:id", pluginHandler.DeletePlugin)

	// AI routes
	userAI := secured.Group("/user/ai")
	userAI.POST("/normalTranslator", aiTranslatorHandler.Translate)
	userAI.POST("/translator", aiTranslatorHandler.TranslateChat)
	userAI.POST("/generateSmartReplies", aiTranslatorHandler.GenerateSmartReplies)
	userAI.POST("/functionClick", aiTranslatorHandler.FunctionClick)
	userAI.POST("/generateTextVariations", aiTranslatorHandler.GenerateTextVariations)
	userAI.POST("/analyze-conversations", aiAnalysisHandler.AnalyzeConversations)
	userAI.POST("/analyze-conversations-sync", aiAnalysisHandler.AnalyzeConversationsSync)

	// AI Assistant routes
	userAI.POST("/assistant/analyze", aiAssistantHandler.Analyze)
	userAI.GET("/assistant/health", aiAssistantHandler.HealthCheck)

	// Prompt Executor routes (RESTful style)
	userAI.GET("/execute", promptExecutorHandler.ListPrompts)
	userAI.GET("/execute/:promptName", promptExecutorHandler.GetPrompt)
	userAI.POST("/execute/:promptName", promptExecutorHandler.ExecutePrompt)

	// Upload routes
	upload := secured.Group("/upload")
	upload.POST("", uploadHandler.UploadFile)
	upload.POST("/multiple", uploadHandler.UploadMultipleFiles)
	upload.DELETE("", uploadHandler.DeleteFile)
	upload.POST("/presigned-url", uploadHandler.GetPresignedURL)
	upload.POST("/checksum", uploadHandler.GetFileByChecksum)

	// Proxy route - for external URL requests (forced POST)
	secured.POST("/proxy", proxyHandler.ProxyRequest)

	// Call Log routes
	callLogs := secured.Group("/call-logs")
	callLogs.GET("", callLogHandler.List)
	callLogs.GET("/:callId", callLogHandler.Get)
	callLogs.POST("", callLogHandler.Create)
	callLogs.PATCH("/:callId", callLogHandler.Update)
	callLogs.DELETE("/:callId", callLogHandler.Delete)

	// User-optimized Call Log routes
	userCallLogs := secured.Group("/user/call-logs")
	userCallLogs.GET("", callLogHandler.ListByUser)
	userCallLogs.GET("/:callId", callLogHandler.GetByUser)
	userCallLogs.POST("", callLogHandler.CreateByUser)
	userCallLogs.PATCH("/:callId", callLogHandler.UpdateByUser)
	userCallLogs.DELETE("/:callId", callLogHandler.DeleteByUser)

	// WebSocket endpoint - pass gin.Engine to reuse existing HTTP routes.
	// Keep both /api/ws and /ws available because some extension/runtime clients
	// resolve the websocket path from the API origin instead of the /api prefix.
	wsHandler.RegisterRoutes(secured)
	wsHandler.RegisterRoutes(engine.Group(""))

	// HTTP to WebSocket bridge for WhatsApp commands (now bidirectional)
	secured.POST("/ws/whatsapp-command", wsHandler.SendWhatsAppCommandToUser)
	secured.POST("/ws/task-push", wsHandler.SendTaskPushToUser)

	waproAuth := api.Group("/wapro/auth")
	waproAuth.POST("/send-otp", waproAuthHandler.SendOTP)
	waproAuth.POST("/verify-otp", waproAuthHandler.VerifyOTP)
	// Zoho CRM integration routes
	zoho := secured.Group("/user/plugin/zoho")
	zoho.POST("", zohoHandler.SyncToZoho)
	zoho.GET("/deals", zohoHandler.GetDealsByContact)
	zoho.GET("/deals/paginated", zohoHandler.GetDealsByContactWithPagination)
}
