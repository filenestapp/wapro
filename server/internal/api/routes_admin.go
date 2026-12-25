package api

import (
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/wa-plus/wa-plus-extension/server/internal/api/handlers/admin"
	"github.com/wa-plus/wa-plus-extension/server/internal/middleware"
)

// SetupAdminRoutes configures all admin-related routes
func SetupAdminRoutes(router *gin.Engine, deps Dependencies) {
	// Initialize admin handlers
	adminAuth := admin.NewAdminAuthHandler(deps.AdminAuthService, deps.Translator)
	adminAdminUser := admin.NewAdminAdminUsersHandler(deps.Database, deps.Translator)
	adminUser := admin.NewAdminUsersHandler(deps.Database, deps.Translator, deps.WebSocketHandler)
	if deps.AuthService != nil {
		adminUser.SetSeatPolicy(deps.AuthService.SeatPolicy)
		adminUser.SetSeatInvitations(deps.AuthService)
		adminAuth.SetAccounts(deps.AuthService)
	}
	adminAnalytics := admin.NewAdminAnalyticsHandler(deps.AnalyticsService, deps.Translator)
	adminTenant := admin.NewAdminTenantHandler(deps.Database, deps.Translator)
	adminContact := admin.NewAdminContactHandler(deps.AdminContactService, deps.Translator)
	adminKnowledge := admin.NewAdminKnowledgeHandler(deps.Database, deps.Translator)
	adminMessage := admin.NewAdminMessageHandler(deps.AdminMessageService, deps.Translator)
	adminTodo := admin.NewAdminTodoHandler(deps.AdminTodoService, deps.Translator)
	adminCampaign := admin.NewAdminCampaignHandler(deps.AdminCampaignService, deps.Translator)
	adminTimeBasedReply := admin.NewAdminCloudTimeBasedReplyHandler(deps.AdminCloudTimeBasedReplyService, deps.Translator)
	adminChatMessage := admin.NewAdminChatMessageHandler(deps.CloudChatMessages, deps.CloudContacts, deps.CloudCallLogs, deps.AdminContactService, deps.Translator)
	adminCustomTag := admin.NewAdminCloudCustomTagHandler(deps.AdminCloudCustomTagService, deps.Translator)
	adminSetting := admin.NewAdminSettingHandler(deps.AdminSettingService, deps.Translator)
	adminPermission := admin.NewAdminPermissionHandler(deps.Database, deps.Translator)
	adminRole := admin.NewAdminRoleHandler(deps.Database, deps.Translator)
	adminSession := admin.NewAdminSessionHandler(deps.Database, deps.Translator)
	adminAPIKey := admin.NewAdminAPIKeyHandler(deps.AdminAuthService, deps.Translator)
	adminAction := admin.NewAdminActionHandler(deps.ActionService, deps.Translator)
	adminCloudAction := admin.NewAdminCloudActionHandler(deps.Database, deps.CloudActions, deps.Translator)
	adminWhatsAppRole := admin.NewWhatsAppRoleHandler(deps.WhatsAppRoleService, deps.Translator)
	adminLog := admin.NewLogHandler(deps.LogService)
	adminCallLog := admin.NewAdminCallLogHandler(deps.AdminCallLogService, deps.Translator)
	adminMediaTag := admin.NewAdminMediaTagHandler(deps.AdminMediaTagService, deps.AdminContactService, deps.Translator)
	adminMedia := admin.NewAdminMediaHandler(deps.AdminMediaService, deps.AdminContactService, deps.Translator)
	adminTenantPublicConfig := admin.NewTenantPublicConfigHandler(deps.Database, deps.Integrations, deps.Translator)
	adminIntegration := admin.NewIntegrationHandler(deps.Integrations, deps.BillingService)
	adminDesktopUpdate := admin.NewDesktopUpdateHandler(deps.DesktopUpdateService)
	var whatsAppUserPhones []string
	if deps.Config != nil {
		whatsAppUserPhones = deps.Config.Messaging.DefaultSenderPhones
	}
	adminWhatsAppMessage := admin.NewWhatsAppMessageHandler(deps.Translator, deps.AdminContactService, deps.WhatsAppMessageTasks, whatsAppUserPhones)
	adminBilling := admin.NewAdminBillingHandler(deps.AuthService, deps.BillingService, deps.FileUploadService, deps.Translator)

	adminGroup := router.Group("/admin")
	{
		// Public admin routes
		adminAccountEmail := admin.NewAccountEmailHandler(deps.AuthService)
		adminGroup.POST("/auth/email/recovery/confirm", middleware.RateLimit("admin_recovery_complete", 10, time.Minute), adminAccountEmail.CompleteRecovery)
		adminGroup.POST("/login", middleware.RateLimit("admin_login", 15, time.Minute), adminAuth.Login)
		adminGroup.POST("/auth/google", middleware.RateLimit("admin_google", 30, time.Minute), adminAuth.GoogleSignIn)
		adminGroup.POST("/register", middleware.RateLimit("admin_register", 10, time.Minute), adminBilling.Register)
		allowPublicSwagger := deps.Config == nil ||
			!strings.EqualFold(deps.Config.Logging.Environment, "production") ||
			deps.Config.App.EnablePublicSwagger
		if allowPublicSwagger {
			adminGroup.GET("/swagger", func(c *gin.Context) {
				c.Data(200, "text/html; charset=utf-8", []byte(AdminSwaggerUIHTML()))
			})
			adminGroup.GET("/openapi.json", func(c *gin.Context) {
				c.JSON(200, BuildAdminOpenAPISpec(router.Routes()))
			})
			adminGroup.GET("/swagger.json", func(c *gin.Context) {
				c.JSON(200, BuildAdminOpenAPISpec(router.Routes()))
			})
		}

		// Protected admin routes
		protected := adminGroup.Group("")
		protected.Use(middleware.AdminAuthRequired(deps.AdminAuthService))
		protected.Use(middleware.AdminRequireWorkspace(adminVerifiedEmailExempt(protected.BasePath())...))
		protected.Use(middleware.AdminRequireVerifiedEmail(deps.AuthService, adminVerifiedEmailExempt(protected.BasePath())...))
		protected.Use(middleware.AdminRequireFeature(deps.BillingService, "team_portal", adminTeamPortalExempt(protected.BasePath())...))
		{
			// Auth routes
			protected.POST("/logout", adminAuth.Logout)
			protected.GET("/me", adminAuth.Me)

			protected.GET("/auth/email/verification", adminAccountEmail.Status)
			protected.POST("/auth/email/verification/send-code", middleware.RateLimit("admin_account_verify_send", 10, time.Minute), adminAccountEmail.SendCode)
			protected.POST("/auth/email/verification/confirm", middleware.RateLimit("admin_account_verify_confirm", 10, time.Minute), adminAccountEmail.Confirm)
			protected.POST("/auth/email/attach/send-code", middleware.RateLimit("admin_account_attach_send", 10, time.Minute), adminAccountEmail.AttachSendCode)
			protected.POST("/auth/email/attach/confirm", middleware.RateLimit("admin_account_attach_confirm", 10, time.Minute), adminAccountEmail.AttachConfirm)
			protected.POST("/auth/email/transfer/send-code", middleware.RateLimit("admin_email_transfer_send", 10, time.Minute), adminAccountEmail.TransferSend)
			protected.POST("/auth/email/transfer/confirm", middleware.RateLimit("admin_email_transfer_confirm", 10, time.Minute), adminAccountEmail.TransferConfirm)
			protected.POST("/change-password", adminAuth.ChangePassword)
			adminMCP := NewAdminMCPServer(router)
			protected.POST("/mcp", adminMCP.Handle)
			protected.GET("/mcp", func(c *gin.Context) {
				c.JSON(405, gin.H{
					"error":   "method_not_allowed",
					"message": "Use POST /admin/mcp for Streamable HTTP JSON-RPC requests",
				})
			})

			// Admin User management routes (require admin_users:* permissions)
			adminUsers := protected.Group("/admin-users")
			{
				adminUsers.GET("", middleware.AdminPermissionRequired(deps.AdminAuthService, "admin_users:list"), adminAdminUser.List)
				adminUsers.GET("/:id", middleware.AdminPermissionRequired(deps.AdminAuthService, "admin_users:get"), adminAdminUser.Get)

				// Write operations require additional permissions
				adminUsers.POST("", middleware.AdminPermissionRequired(deps.AdminAuthService, "admin_users:create"), adminAdminUser.Create)
				adminUsers.PUT("/:id", middleware.AdminPermissionRequired(deps.AdminAuthService, "admin_users:update"), adminAdminUser.Update)
				adminUsers.DELETE("/:id", middleware.AdminPermissionRequired(deps.AdminAuthService, "admin_users:delete"), adminAdminUser.Delete)
			}

			// Seats of a workspace
			seats := protected.Group("/seats")
			{
				seats.GET("", middleware.AdminPermissionRequired(deps.AdminAuthService, "seats:list"), adminUser.ListSeats)
				seats.GET("/invitations", middleware.AdminPermissionRequired(deps.AdminAuthService, "seats:list"), adminUser.ListSeatInvitations)
				seats.POST("/invitations", middleware.AdminPermissionRequired(deps.AdminAuthService, "seats:manage"), adminUser.InviteToSeat)
				seats.POST("/invitations/:id/resend", middleware.AdminPermissionRequired(deps.AdminAuthService, "seats:manage"), adminUser.ResendSeatInvitation)
				seats.DELETE("/invitations/:id", middleware.AdminPermissionRequired(deps.AdminAuthService, "seats:manage"), adminUser.WithdrawSeatInvitation)
				seats.POST("/:id/handover", middleware.AdminPermissionRequired(deps.AdminAuthService, "seats:manage"), adminUser.HandOverSeat)
				seats.PATCH("/:id", middleware.AdminPermissionRequired(deps.AdminAuthService, "seats:manage"), adminUser.UpdateSeat)
			}

			// User management routes (require users:* permissions) - WhatsApp users
			users := protected.Group("/users")
			{
				users.GET("", middleware.AdminPermissionRequired(deps.AdminAuthService, "users:list"), adminUser.List)
				users.GET("/:id", middleware.AdminPermissionRequired(deps.AdminAuthService, "users:get"), adminUser.Get)

				// Write operations require additional permissions
				users.POST("", middleware.AdminPermissionRequired(deps.AdminAuthService, "users:create"), adminUser.Create)
				users.PUT("/:id", middleware.AdminPermissionRequired(deps.AdminAuthService, "users:update"), adminUser.Update)
				users.DELETE("/:id", middleware.AdminPermissionRequired(deps.AdminAuthService, "users:delete"), adminUser.Delete)
			}

			// Analytics routes (require analytics:read permission)
			analytics := protected.Group("/analytics")
			{
				analytics.GET("/dashboard", middleware.AdminPermissionRequired(deps.AdminAuthService, "analytics:dashboard"), adminAnalytics.GetDashboardStats)
				analytics.GET("/tenant-growth", middleware.AdminPermissionRequired(deps.AdminAuthService, "analytics:tenant_growth"), adminAnalytics.GetTenantGrowth)
				analytics.GET("/user-activity", middleware.AdminPermissionRequired(deps.AdminAuthService, "analytics:user_activity"), adminAnalytics.GetUserActivity)
				analytics.GET("/top-tenants", middleware.AdminPermissionRequired(deps.AdminAuthService, "analytics:top_tenants"), adminAnalytics.GetTopTenants)
				analytics.GET("/system-health", middleware.AdminPermissionRequired(deps.AdminAuthService, "analytics:system_health"), adminAnalytics.GetSystemHealth)
				analytics.GET("/recent-activity", middleware.AdminPermissionRequired(deps.AdminAuthService, "analytics:recent_activity"), adminAnalytics.GetRecentActivity)
			}

			// Tenant management routes (require tenants:* permissions)
			tenants := protected.Group("/tenants")
			{
				tenants.GET("", middleware.AdminPermissionRequired(deps.AdminAuthService, "tenants:list"), adminTenant.ListTenants)
				tenants.GET("/:id", middleware.AdminPermissionRequired(deps.AdminAuthService, "tenants:get"), adminTenant.GetTenant)

				// Write operations require additional permissions
				tenants.POST("", middleware.AdminPermissionRequired(deps.AdminAuthService, "tenants:create"), adminTenant.CreateTenant)
				tenants.PUT("/:id", middleware.AdminPermissionRequired(deps.AdminAuthService, "tenants:update"), adminTenant.UpdateTenant)
				tenants.DELETE("/:id", middleware.AdminPermissionRequired(deps.AdminAuthService, "tenants:delete"), adminTenant.DeleteTenant)
			}

			// Contact management routes (require contacts:* permissions)
			contacts := protected.Group("/contacts")
			{
				contacts.GET("", middleware.AdminPermissionRequired(deps.AdminAuthService, "contacts:list"), adminContact.ListContacts)
				contacts.GET("/by-whatsapp-user-phone", middleware.AdminPermissionRequired(deps.AdminAuthService, "contacts:list_by_whatsapp_user_phone"), adminContact.ListContactsByWhatsAppUserPhone)
				contacts.GET("/by-chat-user", middleware.AdminPermissionRequired(deps.AdminAuthService, "contacts:get_by_chat_user"), adminContact.GetContactByChatUser)
				contacts.GET("/by-chat-id", middleware.AdminPermissionRequired(deps.AdminAuthService, "contacts:get_by_chat_id"), adminContact.GetContactsByChatID)
				contacts.GET("/:id", middleware.AdminPermissionRequired(deps.AdminAuthService, "contacts:get"), adminContact.GetContact)

				// Write operations require additional permissions
				contacts.POST("", middleware.AdminPermissionRequired(deps.AdminAuthService, "contacts:create"), adminContact.CreateContact)
				contacts.PUT("/:id", middleware.AdminPermissionRequired(deps.AdminAuthService, "contacts:update"), adminContact.UpdateContact)
				contacts.DELETE("/:id", middleware.AdminPermissionRequired(deps.AdminAuthService, "contacts:delete"), adminContact.DeleteContact)
			}

			// Knowledge management routes (require knowledge:* permissions)
			knowledge := protected.Group("/knowledge")
			{
				knowledge.GET("", middleware.AdminPermissionRequired(deps.AdminAuthService, "knowledge:list"), adminKnowledge.ListKnowledgeEntries)
				knowledge.GET("/:id", middleware.AdminPermissionRequired(deps.AdminAuthService, "knowledge:get"), adminKnowledge.GetKnowledgeEntry)

				// Write operations require additional permissions
				knowledge.POST("", middleware.AdminPermissionRequired(deps.AdminAuthService, "knowledge:create"), adminKnowledge.CreateKnowledgeEntry)
				knowledge.PUT("/:id", middleware.AdminPermissionRequired(deps.AdminAuthService, "knowledge:update"), adminKnowledge.UpdateKnowledgeEntry)
				knowledge.DELETE("/:id", middleware.AdminPermissionRequired(deps.AdminAuthService, "knowledge:delete"), adminKnowledge.DeleteKnowledgeEntry)
			}

			// Message management routes (require messages:* permissions)
			messages := protected.Group("/messages")
			{
				messages.GET("", middleware.AdminPermissionRequired(deps.AdminAuthService, "messages:list"), adminMessage.ListMessages)
				messages.GET("/:id", middleware.AdminPermissionRequired(deps.AdminAuthService, "messages:get"), adminMessage.GetMessage)

				// Write operations require additional permissions
				messages.DELETE("/:id", middleware.AdminPermissionRequired(deps.AdminAuthService, "messages:delete"), adminMessage.DeleteMessage)
			}

			callLogs := protected.Group("/call-logs")
			{
				callLogs.GET("", middleware.AdminPermissionRequired(deps.AdminAuthService, "call_logs:list"), adminCallLog.List)
				callLogs.GET("/by-participants", middleware.AdminPermissionRequired(deps.AdminAuthService, "call_logs:list_by_participants"), adminCallLog.ListByParticipants)
				callLogs.GET("/:id", middleware.AdminPermissionRequired(deps.AdminAuthService, "call_logs:get"), adminCallLog.Get)
				callLogs.DELETE("/:id", middleware.AdminPermissionRequired(deps.AdminAuthService, "call_logs:delete"), adminCallLog.Delete)
			}

			// WhatsApp 消息推送开放 API（需 X-Admin-API-Key）
			whatsAppMessages := protected.Group("/whatsapp/messages")
			{
				whatsAppMessages.POST("/send", middleware.AdminPermissionRequired(deps.AdminAuthService, "whatsapp_messages:send"), adminWhatsAppMessage.Send)
			}

			// Todo management routes (require todos:* permissions)
			todos := protected.Group("/todos")
			{
				todos.GET("", middleware.AdminPermissionRequired(deps.AdminAuthService, "todos:list"), adminTodo.ListTodos)
				todos.GET("/:id", middleware.AdminPermissionRequired(deps.AdminAuthService, "todos:get"), adminTodo.GetTodo)

				// Write operations require additional permissions
				todos.DELETE("/:id", middleware.AdminPermissionRequired(deps.AdminAuthService, "todos:delete"), adminTodo.DeleteTodo)
			}

			// Campaign management routes (require campaigns:* permissions)
			campaigns := protected.Group("/campaigns")
			{
				campaigns.GET("", middleware.AdminPermissionRequired(deps.AdminAuthService, "campaigns:list"), adminCampaign.ListCampaigns)
				campaigns.GET("/:id", middleware.AdminPermissionRequired(deps.AdminAuthService, "campaigns:get"), adminCampaign.GetCampaign)

				// Write operations require additional permissions
				campaigns.DELETE("/:id", middleware.AdminPermissionRequired(deps.AdminAuthService, "campaigns:delete"), adminCampaign.DeleteCampaign)
			}

			// Time-based reply management routes (require time_based_replies:* permissions)
			timeBasedReplies := protected.Group("/time-based-replies")
			{
				timeBasedReplies.GET("", middleware.AdminPermissionRequired(deps.AdminAuthService, "time_based_replies:list"), adminTimeBasedReply.ListTimeBasedReplies)
				timeBasedReplies.GET("/:id", middleware.AdminPermissionRequired(deps.AdminAuthService, "time_based_replies:get"), adminTimeBasedReply.GetTimeBasedReply)

				// Write operations require additional permissions
				timeBasedReplies.DELETE("/:id", middleware.AdminPermissionRequired(deps.AdminAuthService, "time_based_replies:delete"), adminTimeBasedReply.DeleteTimeBasedReply)
			}

			// Chat message management routes (require chat_messages:* permissions)
			chatMessages := protected.Group("/chat-messages")
			{
				chatMessages.GET("", middleware.AdminPermissionRequired(deps.AdminAuthService, "chat_messages:list"), adminChatMessage.ListMessages)
				chatMessages.GET("/chats", middleware.AdminPermissionRequired(deps.AdminAuthService, "chat_messages:list_chats"), adminChatMessage.GetChatList)
				chatMessages.GET("/chats/:chatId", middleware.AdminPermissionRequired(deps.AdminAuthService, "chat_messages:get_chat"), adminChatMessage.GetMessagesByChatID)
				chatMessages.GET("/group-messages", middleware.AdminPermissionRequired(deps.AdminAuthService, "chat_messages:get_group_chat"), adminChatMessage.GetGroupMessagesByChatID)
				chatMessages.GET("/group-messages/search", middleware.AdminPermissionRequired(deps.AdminAuthService, "chat_messages:search_group_messages"), adminChatMessage.SearchGroupMessages)
				chatMessages.GET("/contact-messages", middleware.AdminPermissionRequired(deps.AdminAuthService, "chat_messages:get_contact_messages"), adminChatMessage.GetMessagesByContactExternalId)
				chatMessages.GET("/by-phone", middleware.AdminPermissionRequired(deps.AdminAuthService, "chat_messages:get_by_phone"), adminChatMessage.GetMessagesByPhone)
				chatMessages.GET("/by-contact-phone", middleware.AdminPermissionRequired(deps.AdminAuthService, "chat_messages:get_by_contact_phone"), adminChatMessage.GetMessagesByContactPhone)
				chatMessages.GET("/test-contact-messages", middleware.AdminPermissionRequired(deps.AdminAuthService, "chat_messages:test_contact_messages"), adminChatMessage.TestContactMessagesEndpoint)

			}

			// Custom tag management routes (require custom_tags:* permissions)
			customTags := protected.Group("/custom-tags")
			{
				customTags.GET("", middleware.AdminPermissionRequired(deps.AdminAuthService, "custom_tags:list"), adminCustomTag.ListCustomTags)
				customTags.GET("/:id", middleware.AdminPermissionRequired(deps.AdminAuthService, "custom_tags:get"), adminCustomTag.GetCustomTag)

				// Write operations require additional permissions
				customTags.DELETE("/:id", middleware.AdminPermissionRequired(deps.AdminAuthService, "custom_tags:delete"), adminCustomTag.DeleteCustomTag)
			}

			// Media tag management routes (require media_tags:* permissions)
			mediaTags := protected.Group("/media-tags")
			{
				mediaTags.GET("", middleware.AdminPermissionRequired(deps.AdminAuthService, "media_tags:list"), adminMediaTag.ListMediaTags)
				mediaTags.GET("/:id", middleware.AdminPermissionRequired(deps.AdminAuthService, "media_tags:get"), adminMediaTag.GetMediaTag)
				mediaTags.GET("/popular", middleware.AdminPermissionRequired(deps.AdminAuthService, "media_tags:popular"), adminMediaTag.GetPopularMediaTags)

				// Write operations require additional permissions
				mediaTags.POST("", middleware.AdminPermissionRequired(deps.AdminAuthService, "media_tags:create"), adminMediaTag.CreateMediaTag)
				mediaTags.PUT("/:id", middleware.AdminPermissionRequired(deps.AdminAuthService, "media_tags:update"), adminMediaTag.UpdateMediaTag)
				mediaTags.DELETE("/:id", middleware.AdminPermissionRequired(deps.AdminAuthService, "media_tags:delete"), adminMediaTag.DeleteMediaTag)
			}

			// Media management routes (require media:* permissions)
			media := protected.Group("/media")
			{
				media.GET("", middleware.AdminPermissionRequired(deps.AdminAuthService, "media:list"), adminMedia.ListMedia)
				media.GET("/:id", middleware.AdminPermissionRequired(deps.AdminAuthService, "media:get"), adminMedia.GetMedia)
				media.GET("/stats", middleware.AdminPermissionRequired(deps.AdminAuthService, "media:stats"), adminMedia.GetMediaStats)

				// Write operations require additional permissions
				media.POST("", middleware.AdminPermissionRequired(deps.AdminAuthService, "media:create"), adminMedia.CreateMedia)
				media.PUT("/:id", middleware.AdminPermissionRequired(deps.AdminAuthService, "media:update"), adminMedia.UpdateMedia)
				media.DELETE("/:id", middleware.AdminPermissionRequired(deps.AdminAuthService, "media:delete"), adminMedia.DeleteMedia)
			}

			// Setting management routes (require settings:* permissions)
			settings := protected.Group("/settings")
			{
				settings.GET("", middleware.AdminPermissionRequired(deps.AdminAuthService, "settings:list"), adminSetting.ListSettings)
				settings.GET("/:key", middleware.AdminPermissionRequired(deps.AdminAuthService, "settings:get"), adminSetting.GetSetting)
			}

			// Permission management routes (require permissions:* permissions)
			permissions := protected.Group("/permissions")
			{
				permissions.GET("", middleware.AdminPermissionRequired(deps.AdminAuthService, "permissions:list"), adminPermission.ListPermissions)
				permissions.GET("/:id", middleware.AdminPermissionRequired(deps.AdminAuthService, "permissions:get"), adminPermission.GetPermission)

				// Write operations require additional permissions
				permissions.POST("", middleware.AdminRoleRequired("super_admin"), middleware.AdminPermissionRequired(deps.AdminAuthService, "permissions:create"), adminPermission.CreatePermission)
				permissions.PUT("/:id", middleware.AdminRoleRequired("super_admin"), middleware.AdminPermissionRequired(deps.AdminAuthService, "permissions:update"), adminPermission.UpdatePermission)
				permissions.DELETE("/:id", middleware.AdminRoleRequired("super_admin"), middleware.AdminPermissionRequired(deps.AdminAuthService, "permissions:delete"), adminPermission.DeletePermission)
			}

			// Role management routes (require roles:* permissions)
			roles := protected.Group("/roles")
			{
				roles.GET("", middleware.AdminPermissionRequired(deps.AdminAuthService, "roles:list"), adminRole.ListRoles)
				roles.GET("/:id", middleware.AdminPermissionRequired(deps.AdminAuthService, "roles:get"), adminRole.GetRole)

				// Write operations require additional permissions
				roles.POST("", middleware.AdminPermissionRequired(deps.AdminAuthService, "roles:create"), adminRole.CreateRole)
				roles.PUT("/:id", middleware.AdminPermissionRequired(deps.AdminAuthService, "roles:update"), adminRole.UpdateRole)
				roles.DELETE("/:id", middleware.AdminPermissionRequired(deps.AdminAuthService, "roles:delete"), adminRole.DeleteRole)
			}

			// Session management routes (require sessions:* permissions)
			sessions := protected.Group("/sessions")
			{
				sessions.GET("", middleware.AdminPermissionRequired(deps.AdminAuthService, "sessions:list"), adminSession.ListSessions)
				sessions.GET("/:id", middleware.AdminPermissionRequired(deps.AdminAuthService, "sessions:get"), adminSession.GetSession)

				// Session management operations
				sessions.PUT("/:id/deactivate", middleware.AdminPermissionRequired(deps.AdminAuthService, "sessions:deactivate"), adminSession.DeactivateSession)
				sessions.DELETE("/:id", middleware.AdminPermissionRequired(deps.AdminAuthService, "sessions:delete"), adminSession.DeleteSession)
				sessions.POST("/cleanup", middleware.AdminPermissionRequired(deps.AdminAuthService, "sessions:cleanup"), adminSession.CleanupExpiredSessions)
				sessions.PUT("/users/:adminUserId/deactivate", middleware.AdminPermissionRequired(deps.AdminAuthService, "sessions:deactivate_user"), adminSession.DeactivateUserSessions)
			}

			apiKeys := protected.Group("/api-keys")
			{
				apiKeys.GET("", middleware.AdminPermissionRequired(deps.AdminAuthService, "api_keys:list"), adminAPIKey.List)
				apiKeys.GET("/:id", middleware.AdminPermissionRequired(deps.AdminAuthService, "api_keys:get"), adminAPIKey.Get)
				apiKeys.POST("", middleware.AdminPermissionRequired(deps.AdminAuthService, "api_keys:create"), adminAPIKey.Create)
				apiKeys.PUT("/:id", middleware.AdminPermissionRequired(deps.AdminAuthService, "api_keys:update"), adminAPIKey.Update)
				apiKeys.DELETE("/:id", middleware.AdminPermissionRequired(deps.AdminAuthService, "api_keys:delete"), adminAPIKey.Delete)
			}

			// Action management routes (require actions:* permissions)
			adminActions := protected.Group("/actions")
			{
				adminActions.GET("", middleware.AdminPermissionRequired(deps.AdminAuthService, "actions:list"), adminAction.ListActions)
				adminActions.GET("/:id", middleware.AdminPermissionRequired(deps.AdminAuthService, "actions:get"), adminAction.GetAction)

				// The actions are shared by all workspaces
				adminActions.POST("", middleware.AdminRoleRequired("super_admin"), middleware.AdminPermissionRequired(deps.AdminAuthService, "actions:create"), adminAction.CreateAction)
				adminActions.PUT("/:id", middleware.AdminRoleRequired("super_admin"), middleware.AdminPermissionRequired(deps.AdminAuthService, "actions:update"), adminAction.UpdateAction)
				adminActions.DELETE("/:id", middleware.AdminRoleRequired("super_admin"), middleware.AdminPermissionRequired(deps.AdminAuthService, "actions:delete"), adminAction.DeleteAction)
			}

			cloudActions := protected.Group("/cloud-actions")
			{
				cloudActions.GET("", middleware.AdminPermissionRequired(deps.AdminAuthService, "cloud_actions:list"), adminCloudAction.List)
				cloudActions.GET("/:actionId", middleware.AdminPermissionRequired(deps.AdminAuthService, "cloud_actions:get"), adminCloudAction.Get)
				cloudActions.POST("", middleware.AdminPermissionRequired(deps.AdminAuthService, "cloud_actions:create"), adminCloudAction.Create)
				cloudActions.PUT("/:actionId", middleware.AdminPermissionRequired(deps.AdminAuthService, "cloud_actions:update"), adminCloudAction.Update)
				cloudActions.DELETE("/:actionId", middleware.AdminPermissionRequired(deps.AdminAuthService, "cloud_actions:delete"), adminCloudAction.Delete)
			}

			// WhatsApp Role management routes (require whatsapp_roles:* permissions)
			// Note: These routes are NOT tenant-scoped as admin can manage roles across tenants
			// For tenant-scoped operations, use /admin/tenants/:tenantId/whatsapp-roles
			whatsappRoles := protected.Group("/whatsapp-roles")
			{
				whatsappRoles.GET("", middleware.AdminPermissionRequired(deps.AdminAuthService, "whatsapp_roles:list"), adminWhatsAppRole.ListRoles)
				whatsappRoles.GET("/:roleId", middleware.AdminPermissionRequired(deps.AdminAuthService, "whatsapp_roles:get"), adminWhatsAppRole.GetRole)

				// Write operations require additional permissions
				whatsappRoles.POST("", middleware.AdminPermissionRequired(deps.AdminAuthService, "whatsapp_roles:create"), adminWhatsAppRole.CreateRole)
				whatsappRoles.PUT("/:roleId", middleware.AdminPermissionRequired(deps.AdminAuthService, "whatsapp_roles:update"), adminWhatsAppRole.UpdateRole)
				whatsappRoles.DELETE("/:roleId", middleware.AdminPermissionRequired(deps.AdminAuthService, "whatsapp_roles:delete"), adminWhatsAppRole.DeleteRole)

				// Role permissions
				whatsappRoles.GET("/:roleId/permissions", middleware.AdminPermissionRequired(deps.AdminAuthService, "whatsapp_roles:get_permissions"), adminWhatsAppRole.GetRolePermissions)
				whatsappRoles.PUT("/:roleId/permissions", middleware.AdminPermissionRequired(deps.AdminAuthService, "whatsapp_roles:update_permissions"), adminWhatsAppRole.UpdateRolePermissions)

				// Role actions
				whatsappRoles.GET("/:roleId/actions", middleware.AdminPermissionRequired(deps.AdminAuthService, "whatsapp_roles:get_actions"), adminWhatsAppRole.GetRoleActions)
				whatsappRoles.PUT("/:roleId/actions", middleware.AdminPermissionRequired(deps.AdminAuthService, "whatsapp_roles:update_actions"), adminWhatsAppRole.UpdateRoleActions)
			}

			// Log management routes (require logs:* permissions)
			logs := protected.Group("/logs")
			{
				logs.GET("", middleware.AdminPermissionRequired(deps.AdminAuthService, "logs:list"), adminLog.ListLogs)
				logs.GET("/:id", middleware.AdminPermissionRequired(deps.AdminAuthService, "logs:get"), adminLog.GetLog)
				logs.GET("/statistics/errors", middleware.AdminPermissionRequired(deps.AdminAuthService, "logs:error_statistics"), adminLog.GetErrorStatistics)

				// Cleanup operations require delete permission
				logs.POST("/cleanup", middleware.AdminPermissionRequired(deps.AdminAuthService, "logs:cleanup"), adminLog.CleanupOldLogs)
			}

			publicConfigs := protected.Group("/tenant-public-configs")
			{
				publicConfigs.GET("/:tenantId", middleware.AdminPermissionRequired(deps.AdminAuthService, "tenant_public_configs:get"), adminTenantPublicConfig.Get)
				publicConfigs.PUT("/:tenantId", middleware.AdminPermissionRequired(deps.AdminAuthService, "tenant_public_configs:update"), adminTenantPublicConfig.Update)
			}
			protected.GET("/integrations/actions", middleware.AdminPermissionRequired(deps.AdminAuthService, "tenant_public_configs:get"), adminIntegration.ListActions)

			desktopUpdates := protected.Group("/desktop-updates")
			desktopUpdates.Use(middleware.AdminRoleRequired("super_admin"))
			{
				desktopUpdates.POST(
					"/releases",
					middleware.AdminPermissionRequired(deps.AdminAuthService, "desktop_updates:prepare"),
					adminDesktopUpdate.Prepare,
				)
				desktopUpdates.POST(
					"/releases/:version/publish",
					middleware.AdminPermissionRequired(deps.AdminAuthService, "desktop_updates:publish"),
					adminDesktopUpdate.Publish,
				)
			}

			// Self-serve tenant billing routes
			billing := protected.Group("/billing")
			{
				billing.GET("/subscription", adminBilling.GetSubscription)
				billing.POST("/checkout-session", middleware.AdminPermissionRequired(deps.AdminAuthService, "billing:manage"), adminBilling.CreateCheckoutSession)
				billing.POST("/portal-session", middleware.AdminPermissionRequired(deps.AdminAuthService, "billing:manage"), adminBilling.CreatePortalSession)
				billing.POST("/seats", middleware.AdminPermissionRequired(deps.AdminAuthService, "billing:manage"), adminBilling.ChangeSeats)
			}
		}
	}
}
