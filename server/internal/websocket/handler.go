package websocket

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"net/http/httptest"
	"net/url"
	"runtime/debug"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/go-redis/redis/v8"
	"github.com/google/uuid"
	"github.com/wa-plus/wa-plus-extension/server/internal/logger"
	"github.com/wa-plus/wa-plus-extension/server/internal/middleware"
	"github.com/wa-plus/wa-plus-extension/server/internal/models"
	"github.com/wa-plus/wa-plus-extension/server/internal/services"
)

// UserOnlineListener 在用户（配置账号）的扩展 WebSocket 连接上线时被调用。
type UserOnlineListener func(userID string)

// whatsAppOnlineRetryDelay 用户上线后等待扩展初始化完成的时间，
// 避免上线即重试时扩展端事件监听尚未就绪导致请求全部超时。
const whatsAppOnlineRetryDelay = 5 * time.Second

// Handler manages WebSocket connections
type Handler struct {
	hub                  *Hub
	ginEngine            *gin.Engine
	auth                 *services.AuthService
	pendingRequests      map[string]*pendingResponse
	pendingRequestsMu    sync.RWMutex
	userOnlineListener   UserOnlineListener
	userOnlineListenerMu sync.RWMutex
}

// NewHandler creates a new WebSocket handler
func NewHandler(auth *services.AuthService, ginEngine *gin.Engine) *Handler {
	hub := NewHub()
	go hub.Run()

	return &Handler{
		hub:             hub,
		ginEngine:       ginEngine,
		auth:            auth,
		pendingRequests: make(map[string]*pendingResponse),
	}
}

// SetUserOnlineListener 注册用户上线监听器。
func (h *Handler) SetUserOnlineListener(listener UserOnlineListener) {
	if h == nil {
		return
	}
	h.userOnlineListenerMu.Lock()
	defer h.userOnlineListenerMu.Unlock()
	h.userOnlineListener = listener
}

// notifyUserOnline 异步通知监听器，避免阻塞 WebSocket 握手流程。
func (h *Handler) notifyUserOnline(userID string) {
	h.userOnlineListenerMu.RLock()
	listener := h.userOnlineListener
	h.userOnlineListenerMu.RUnlock()
	if listener == nil {
		return
	}
	go func() {
		defer func() {
			if r := recover(); r != nil {
				log.Printf("[WebSocket] Panic recovered in user online listener: %s\nStack: %s", logger.PanicSummary(r), debug.Stack())
			}
		}()
		listener(userID)
	}()
}

// SetGinEngine sets the Gin engine used to route WebSocket HTTP bridge requests.
func (h *Handler) SetGinEngine(ginEngine *gin.Engine) {
	if h != nil {
		h.ginEngine = ginEngine
	}
}

// StartPubSub enables cross-instance WebSocket message relay via Redis Pub/Sub.
func (h *Handler) StartPubSub(ctx context.Context, client *redis.Client) error {
	if h == nil || h.hub == nil {
		return errors.New("websocket hub not initialized")
	}
	return h.hub.StartPubSub(ctx, client)
}

// StopPubSub stops the Redis Pub/Sub relay subscription without closing local hub delivery.
func (h *Handler) StopPubSub() {
	if h == nil || h.hub == nil {
		return
	}
	h.hub.StopPubSub()
}

// GetUserConnectionCount returns the number of active extension WebSocket connections for a user.
func (h *Handler) GetUserConnectionCount(userID string) int {
	if h == nil || h.hub == nil || strings.TrimSpace(userID) == "" {
		return 0
	}
	return len(h.hub.GetUserClients(userID))
}

// IsUserOnline reports whether a user currently has at least one extension WebSocket connection.
func (h *Handler) IsUserOnline(userID string) bool {
	return h.GetUserConnectionCount(userID) > 0
}

// RegisterRoutes registers WebSocket routes
func (h *Handler) RegisterRoutes(api *gin.RouterGroup) {
	api.GET("/ws", middleware.AuthResolver(h.auth), h.HandleWebSocket)
	api.GET("/ws/pending", middleware.AuthResolver(h.auth), h.GetPendingMessages)
}

// HandleWebSocket handles WebSocket connection requests
func (h *Handler) HandleWebSocket(c *gin.Context) {
	userInterface, exists := c.Get(string(middleware.UserContextKey))
	if !exists {
		c.JSON(http.StatusUnauthorized, gin.H{"error": "Unauthorized"})
		return
	}

	user, ok := userInterface.(*models.User)
	if !ok {
		c.JSON(http.StatusUnauthorized, gin.H{"error": "Invalid user"})
		return
	}

	userIDStr := fmt.Sprintf("%d", user.ID)
	tenantID, _ := c.Get(string(middleware.TenantContextKey))

	token := middleware.RequestAuthToken(c)

	conn, err := Upgrader.Upgrade(c.Writer, c.Request, nil)
	if err != nil {
		log.Printf("[WebSocket] Failed to upgrade connection: %s", logger.SafeErrorText(err))
		return
	}

	// Create client with configuration
	// By default, BatchSendMessages is disabled for better compatibility
	// Enable it via environment variable WS_BATCH_SEND=true if needed for high-volume scenarios
	batchSend := c.GetHeader("X-WS-Batch-Send") == "true" || c.Query("batchSend") == "true"
	clientConfig := &ClientConfig{
		BatchSendMessages: batchSend,
	}

	client := NewClient(h.hub, conn, userIDStr, clientConfig)
	client.SetMetadata("tenantID", tenantID)
	client.SetMetadata("upgradePrincipal", models.User{
		BaseModel: models.BaseModel{ID: user.ID}, TenantID: user.TenantID,
		CredentialVersion: user.CredentialVersion, ExternalID: user.ExternalID, Phone: user.Phone,
	})
	client.credentialValid = h.socketCredentialValid
	// Bridged HTTP requests inherit the upgrade request's client IP, so per-IP rate limits apply
	// per WebSocket client instead of to one shared empty-IP bucket.
	client.SetMetadata("clientIP", c.ClientIP())
	if token != "" {
		client.SetMetadata("token", token)
	}

	// 记录上线前的连接状态，用于检测用户从离线到在线的转变
	wasOffline := !h.IsUserOnline(userIDStr)

	// 同步注册客户端：返回时连接已可被路由，避免上线立即重试时事件被丢弃。
	h.hub.RegisterClientSync(client)

	// Send pending messages from previous disconnection
	if pendingCount := h.hub.GetPendingMessagesCount(userIDStr); pendingCount > 0 {
		log.Printf("[WebSocket] Sending %d pending messages to reconnected user %s", pendingCount, userIDStr)
		go func() {
			defer func() {
				if r := recover(); r != nil {
					log.Printf("[WebSocket] Panic recovered in pending messages sender: %s\nStack: %s",
						logger.PanicSummary(r), debug.Stack())
				}
			}()

			sent := 0
			pendingMessages := h.hub.GetPendingMessages(userIDStr)
			for _, pending := range pendingMessages {
				if err := client.SendMessage(pending.Message); err != nil {
					log.Printf("[WebSocket] Failed to send pending message to client %s: %s", client.ID, sendFailure(err))
				} else {
					sent++
				}
			}
			log.Printf("[WebSocket] Sent %d of %d pending messages to user %s", sent, len(pendingMessages), userIDStr)
		}()
	}

	go client.WritePump()
	go client.ReadPump(func(c *Client, message []byte) {
		// Process message in separate goroutine to avoid blocking ReadPump
		// This allows ReadPump to continue handling pings and other messages
		go h.handleMessage(c, message)
	})

	log.Printf("[WebSocket] New connection: %s (User: %s)", client.ID, userIDStr)

	// 用户从离线变为在线时，通知监听器立即重试等待上线的消息。
	// 延迟触发：给扩展端留出初始化时间（事件监听注册完成），避免过早重试全部超时。
	if wasOffline {
		log.Printf("[WebSocket] User %s came online", userIDStr)
		go func() {
			time.Sleep(whatsAppOnlineRetryDelay)
			h.notifyUserOnline(userIDStr)
		}()
	}
}

// handleMessage processes incoming WebSocket messages
func (h *Handler) handleMessage(client *Client, data []byte) {
	// Panic recovery to prevent goroutine crashes
	defer func() {
		if r := recover(); r != nil {
			log.Printf("[WebSocket] Panic recovered in handleMessage: %s\nStack: %s",
				logger.PanicSummary(r), debug.Stack())
			client.SendMessage(NewResponse("", false, nil, "Internal server error processing request"))
		}
	}()

	msg, err := ParseMessage(data)
	if err != nil {
		log.Printf("[WebSocket] Failed to parse message from client %s: %s", client.ID, logger.SafeErrorText(err))
		client.SendMessage(NewResponse("", false, nil, "Invalid message format"))
		return
	}

	// The client's own message ID is free text, so logs correlate by an ID made here.
	requestID, action := uuid.NewString()[:8], h.loggableAction(msg.Action)
	log.Printf("[WebSocket] Received %s from client %s: %s (starting async processing)", requestID, client.ID, action)

	if msg.Type == "response" {
		h.deliverPendingResponse(client, msg)
		return
	}

	response := h.routeToHTTPHandler(client, msg)

	log.Printf("[WebSocket] Completed %s for client %s: %s (success: %t)", requestID, client.ID, action, response.Success)
	if err := client.SendMessage(response); err != nil {
		log.Printf("[WebSocket] Response %s not delivered: %s", requestID, sendFailure(err))
	}
}

// routeToHTTPHandler converts WebSocket message to HTTP request and routes through Gin
func (h *Handler) routeToHTTPHandler(client *Client, msg *Message) (response *Message) {
	// Panic recovery for Gin engine calls
	defer func() {
		if r := recover(); r != nil {
			log.Printf("[WebSocket] Panic recovered in routeToHTTPHandler: %s\nStack: %s",
				logger.PanicSummary(r), debug.Stack())
			// Return error response
			response = NewResponse(msg.ID, false, nil, "Internal server error in request routing")
		}
	}()

	method, path := h.parseAction(msg.Action)
	path = apiPath(path)

	// Queries, bodies and responses carry credentials, contact details and message text, so none of
	// them is logged here. The HTTP logging middleware records the route, status and sizes.
	// An action may carry an inline query ("GET:/api/x?a=1"): route on the path, keep the query.
	var inlineQuery url.Values
	if i := strings.IndexByte(path, '?'); i >= 0 {
		inlineQuery, _ = url.ParseQuery(path[i+1:])
		path = path[:i]
	}

	// Prepare request body and query parameters
	var body []byte
	var queryParams url.Values = make(url.Values)
	for key, values := range inlineQuery {
		queryParams[key] = values
	}

	if msg.Params != nil {
		if method == "GET" {
			// For GET requests, convert params to query parameters
			if bodyObj, ok := msg.Params["body"]; ok {
				// Client wrapped data in "body" field, unwrap it
				if bodyMap, ok := bodyObj.(map[string]interface{}); ok {
					for key, value := range bodyMap {
						queryParams.Set(key, fmt.Sprintf("%v", value))
					}
				}
			} else {
				// Direct format - convert all params to query string
				for key, value := range msg.Params {
					queryParams.Set(key, fmt.Sprintf("%v", value))
				}
			}
		} else {
			// For POST/PUT/PATCH requests, put params in body
			var bodyData interface{}
			if bodyObj, ok := msg.Params["body"]; ok {
				// Client wrapped data in "body" field, unwrap it
				bodyData = bodyObj
			} else {
				// Direct format
				bodyData = msg.Params
			}

			if bodyData != nil {
				body, _ = json.Marshal(bodyData)
			}
		}
	}

	// Build URL with query parameters
	parsedURL := &url.URL{
		Path:     path,
		RawPath:  path,
		RawQuery: queryParams.Encode(),
	}

	// Create request
	req := &http.Request{
		Method: method,
		URL:    parsedURL,
		Header: http.Header{},
		Body:   nil,
	}
	if ip, ok := client.GetMetadata("clientIP"); ok {
		if s, ok := ip.(string); ok && s != "" {
			req.RemoteAddr = net.JoinHostPort(s, "0")
		}
	}

	if body != nil {
		req.Body = io.NopCloser(bytes.NewReader(body))
		req.ContentLength = int64(len(body))
	}

	// CRITICAL: Set RequestURI to preserve URL encoding (including query params)
	req.RequestURI = path
	if queryParams.Encode() != "" {
		req.RequestURI = path + "?" + queryParams.Encode()
	}

	// Set headers
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("X-User-ID", client.UserID)
	if tenantID, ok := client.GetMetadata("tenantID"); ok {
		req.Header.Set("X-Tenant-ID", fmt.Sprintf("%v", tenantID))
	}
	if token, ok := client.GetMetadata("token"); ok {
		req.Header.Set("Authorization", fmt.Sprintf("Bearer %v", token))
	}

	// Create response recorder
	w := httptest.NewRecorder()

	// Serve through Gin
	h.ginEngine.ServeHTTP(w, req)

	log.Printf("[WebSocket] Response: %d (%d bytes)", w.Code, w.Body.Len())

	return h.convertHTTPResponse(w, msg.ID)
}

// parseAction extracts HTTP method and path from WebSocket action
func (h *Handler) parseAction(action string) (method, path string) {
	if m, p, ok := splitMethod(action); ok {
		return m, p
	}
	return "GET", action
}

// splitMethod splits "METHOD:path" when the prefix is an HTTP method.
func splitMethod(action string) (method, path string, ok bool) {
	i := strings.Index(action, ":")
	if i <= 0 || strings.HasPrefix(action, "/") {
		return "", "", false
	}
	switch m := strings.ToUpper(action[:i]); m {
	case "GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS":
		return m, action[i+1:], true
	}
	return "", "", false
}

// convertHTTPResponse converts HTTP response to WebSocket message
func (h *Handler) convertHTTPResponse(w *httptest.ResponseRecorder, requestID string) *Message {
	var responseData interface{}
	responseBody := w.Body.String()
	statusCode := w.Code

	if responseBody != "" && statusCode < 400 {
		json.Unmarshal([]byte(responseBody), &responseData)
	}

	if statusCode >= 400 {
		return NewResponse(requestID, false, nil, responseBody)
	}

	return NewResponse(requestID, true, responseData, "")
}

// GetHub returns the hub instance
func (h *Handler) GetHub() *Hub {
	return h.hub
}

// BroadcastToAll sends a message to all connected clients
func (h *Handler) BroadcastToAll(msg *Message) error {
	data, _ := msg.ToJSON()
	h.hub.broadcast <- data
	return nil
}

// SendToUser sends a message to a specific user
func (h *Handler) SendToUser(userID string, msg *Message) error {
	data, _ := msg.ToJSON()
	h.hub.SendToUser(userID, data)
	return nil
}

// GetOnlineUsers returns a list of online user IDs
func (h *Handler) GetOnlineUsers() []string {
	return h.hub.GetOnlineUserIDs()
}

// GetConnectedClientCount returns the number of connected clients
func (h *Handler) GetConnectedClientCount() int {
	return h.hub.GetClientCount()
}

// BroadcastEvent broadcasts an event to all clients
func (h *Handler) BroadcastEvent(event string, data interface{}) error {
	msg := NewEvent(event, data)
	return h.BroadcastToAll(msg)
}

// SendEventToUser sends an event to a specific user
func (h *Handler) SendEventToUser(userID, event string, data interface{}) error {
	msg := NewEvent(event, data)
	return h.SendToUser(userID, msg)
}

// SendEventToUserAndWait sends a WebSocket event to a user and waits for response.
func (h *Handler) SendEventToUserAndWait(userID, event string, data map[string]interface{}) (interface{}, error) {
	log.Printf("[WebSocket] Sending event to user %s: %s", userID, event)

	requestID := fmt.Sprintf("event_%d_%s", time.Now().UnixNano(), userID)
	pending := &pendingResponse{userID: userID, response: make(chan *Message, 1)}
	defer h.registerPendingResponse(requestID, pending)()

	payload := make(map[string]interface{}, len(data)+1)
	for k, v := range data {
		payload[k] = v
	}
	payload["requestId"] = requestID

	msg := NewEvent(event, payload)
	raw, err := msg.ToJSON()
	if err != nil {
		return nil, fmt.Errorf("failed to marshal event: %w", err)
	}

	h.hub.SendToUser(userID, raw)
	log.Printf("[WebSocket] Event sent: %s (id: %s)", event, requestID)

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	select {
	case response := <-pending.response:
		log.Printf("[WebSocket] Event response received: %s", requestID)
		if response.Success {
			return response.Data, nil
		}
		return nil, fmt.Errorf("extension error: %s", response.Error)
	case <-ctx.Done():
		log.Printf("[WebSocket] Event request timeout: %s", requestID)
		return nil, fmt.Errorf("request timeout after 30 seconds")
	}
}

// GetPendingMessages returns pending messages for the authenticated user
func (h *Handler) GetPendingMessages(c *gin.Context) {
	userInterface, exists := c.Get(string(middleware.UserContextKey))
	if !exists {
		c.JSON(http.StatusUnauthorized, gin.H{"error": "Unauthorized"})
		return
	}

	user, ok := userInterface.(*models.User)
	if !ok {
		c.JSON(http.StatusUnauthorized, gin.H{"error": "Invalid user"})
		return
	}

	userIDStr := fmt.Sprintf("%d", user.ID)
	pendingMessages := h.hub.GetPendingMessages(userIDStr)

	if pendingMessages == nil {
		c.JSON(http.StatusOK, gin.H{"code": 0, "data": gin.H{"messages": []interface{}{}}})
		return
	}

	messages := make([]interface{}, 0, len(pendingMessages))
	for _, pending := range pendingMessages {
		messages = append(messages, pending.Message)
	}

	log.Printf("[WebSocket] Returned %d pending messages to user %s", len(messages), userIDStr)
	c.JSON(http.StatusOK, gin.H{"code": 0, "data": gin.H{"messages": messages}})
}

// SendRequestToUserAndWait sends a WebSocket event to a user and waits for response
// This enables bidirectional communication: HTTP → WebSocket → Extension → WPP API → HTTP
//
// Parameters:
// - userID: target user ID
// - action: WebSocket action string (e.g., "POST:/user/whatsapp/cmd")
// - params: request parameters
//
// Returns the response data from the extension, or error if timeout/failure
func (h *Handler) SendRequestToUserAndWait(userID string, _ string, params map[string]interface{}) (interface{}, error) {
	return h.sendWhatsAppCommand(context.Background(), userID, nil, params)
}

// SendWhatsAppCommandForUser requires the connection to match the original principal.
func (h *Handler) SendWhatsAppCommandForUser(ctx context.Context, user *models.User, params map[string]interface{}) (interface{}, error) {
	return h.sendWhatsAppCommand(ctx, strconv.FormatUint(uint64(user.ID), 10), user, params)
}

func (h *Handler) sendWhatsAppCommand(ctx context.Context, userID string, expected *models.User, params map[string]interface{}) (interface{}, error) {
	ctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()

	requestID := fmt.Sprintf("http_%d_%s", time.Now().UnixNano(), userID)
	payload := make(map[string]interface{}, len(params)+1)
	for k, v := range params {
		payload[k] = v
	}
	payload["requestId"] = requestID
	data, err := NewEvent("whatsapp.cmd", payload).ToJSON()
	if err != nil {
		return nil, fmt.Errorf("failed to marshal request: %w", err)
	}

	clients := h.hub.GetUserClients(userID)
	for i := len(clients) - 1; i >= 0; i-- {
		client := clients[i]
		user := h.currentSocketUser(ctx, client)
		if user == nil || (expected != nil && !sameSocketCredential(expected, user)) {
			continue
		}
		pending := &pendingResponse{userID: userID, user: user, client: client, response: make(chan *Message, 1)}
		remove := h.registerPendingResponse(requestID, pending)
		if !client.trySend(data) {
			remove()
			continue
		}
		defer remove()
		select {
		case response := <-pending.response:
			current := h.currentSocketUser(ctx, client)
			if current == nil || !sameSocketCredential(user, current) {
				return nil, services.ErrInvalidToken
			}
			if !response.Success {
				return nil, fmt.Errorf("extension error: %s", response.Error)
			}
			return response.Data, nil
		case <-ctx.Done():
			return nil, fmt.Errorf("request timeout after 30 seconds: %w", ctx.Err())
		}
	}
	return nil, fmt.Errorf("WhatsApp extension is not connected for user %s", userID)
}

// SendWhatsAppCommandToUser sends a WhatsApp command to a specific user via WebSocket
// and waits for the response (bidirectional flow)
// Admin endpoint: allows sending commands to any user by userId
// Requires admin privileges
func (h *Handler) SendWhatsAppCommandToUser(c *gin.Context) {
	// Get authenticated user (admin)
	userInterface, exists := c.Get(string(middleware.UserContextKey))
	if !exists {
		c.JSON(http.StatusUnauthorized, gin.H{"error": "Unauthorized"})
		return
	}

	adminUser, ok := userInterface.(*models.User)
	if !ok {
		c.JSON(http.StatusUnauthorized, gin.H{"error": "Invalid user"})
		return
	}

	// TODO: Add admin role check here if needed
	// For now, any authenticated user can use this endpoint
	// Consider adding: if !adminUser.IsAdmin { return forbidden }

	// Parse request body
	var request struct {
		UserID    string                 `json:"userId" binding:"required"`
		Namespace string                 `json:"namespace" binding:"required"`
		Function  string                 `json:"function" binding:"required"`
		Params    map[string]interface{} `json:"params"`
	}

	if err := c.ShouldBindJSON(&request); err != nil {
		log.Printf("[WebSocket] Invalid request body: %s", logger.SafeErrorText(err))
		c.JSON(http.StatusBadRequest, gin.H{"error": "Invalid request body", "details": err.Error()})
		return
	}

	// Validate required fields
	if request.UserID == "" || request.Namespace == "" || request.Function == "" {
		c.JSON(http.StatusBadRequest, gin.H{"error": "userId, namespace and function are required"})
		return
	}

	targetUserID := strings.TrimSpace(request.UserID)
	authenticatedUserID := fmt.Sprintf("%d", adminUser.ID)
	if targetUserID != authenticatedUserID {
		c.JSON(http.StatusForbidden, gin.H{"error": "Forbidden: cannot send commands to another user"})
		return
	}

	// CRITICAL: Normalize chatId if present in params to decode URL-encoded characters
	// This handles cases where chatId comes in as "6586424504%40c.us" instead of "6586424504@c.us"
	if request.Params != nil {
		if chatIdValue, exists := request.Params["chatId"]; exists {
			if chatIdStr, ok := chatIdValue.(string); ok {
				// Try to URL-decode the chatId
				if unescaped, err := url.QueryUnescape(chatIdStr); err == nil {
					// Only update if decoding changed something (e.g., %40 → @)
					if unescaped != chatIdStr {
						log.Printf("[WebSocket] Decoded chatId")
						request.Params["chatId"] = unescaped
					}
				}
			}
		}
	}

	// Construct WebSocket request for bidirectional communication
	params := map[string]interface{}{
		"namespace": request.Namespace,
		"function":  request.Function,
		"params":    request.Params,
	}

	log.Printf("[WebSocket] User %d sending WhatsApp command to self (params: %d keys)",
		adminUser.ID, len(request.Params))

	// CRITICAL: Check if user has active WebSocket connection before sending command
	// This prevents 30-second timeout when user is offline
	userClients := h.hub.GetUserClients(request.UserID)
	if len(userClients) == 0 {
		log.Printf("[WebSocket] User %s has no active WebSocket connection (requested by admin %d)",
			targetUserID, adminUser.ID)
		c.JSON(http.StatusServiceUnavailable, gin.H{
			"code":    503,
			"message": "User is not connected via WebSocket",
			"error":   "EXTENSION_NOT_CONNECTED",
			"details": "Please ensure the WhatsApp extension is connected and try again",
		})
		return
	}

	log.Printf("[WebSocket] User %s has %d active connection(s), proceeding with command",
		targetUserID, len(userClients))

	// Send request and wait for response (bidirectional flow)
	result, err := h.SendWhatsAppCommandForUser(c.Request.Context(), adminUser, params)
	if err != nil {
		log.Printf("[WebSocket] WhatsApp command execution failed for user %s (requested by admin %d): %s",
			targetUserID, adminUser.ID, logger.SafeErrorText(err))
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to execute WhatsApp command", "details": err.Error()})
		return
	}

	log.Printf("[WebSocket] WhatsApp command executed successfully for user %s (requested by admin %d)",
		targetUserID, adminUser.ID)

	c.JSON(http.StatusOK, gin.H{
		"code":    0,
		"message": "WhatsApp command executed successfully",
		"data":    result,
	})
}

// SendTaskPushToUser pushes a task/todo to a user's extension via WebSocket and waits for the result.
func (h *Handler) SendTaskPushToUser(c *gin.Context) {
	userInterface, exists := c.Get(string(middleware.UserContextKey))
	if !exists {
		c.JSON(http.StatusUnauthorized, gin.H{"error": "Unauthorized"})
		return
	}

	requestingUser, ok := userInterface.(*models.User)
	if !ok {
		c.JSON(http.StatusUnauthorized, gin.H{"error": "Invalid user"})
		return
	}

	var request struct {
		UserID string                 `json:"userId"`
		Task   map[string]interface{} `json:"task" binding:"required"`
	}

	if err := c.ShouldBindJSON(&request); err != nil {
		log.Printf("[WebSocket] Invalid task push request body: %s", logger.SafeErrorText(err))
		c.JSON(http.StatusBadRequest, gin.H{"error": "Invalid request body", "details": err.Error()})
		return
	}

	targetUserID := strings.TrimSpace(request.UserID)
	authenticatedUserID := fmt.Sprintf("%d", requestingUser.ID)
	if targetUserID == "" {
		targetUserID = authenticatedUserID
	} else if targetUserID != authenticatedUserID {
		c.JSON(http.StatusForbidden, gin.H{"error": "Forbidden: cannot push tasks to another user"})
		return
	}

	title, _ := request.Task["title"].(string)
	if strings.TrimSpace(title) == "" {
		c.JSON(http.StatusBadRequest, gin.H{"error": "task.title is required"})
		return
	}

	userClients := h.hub.GetUserClients(targetUserID)
	if len(userClients) == 0 {
		log.Printf("[WebSocket] User %s has no active WebSocket connection for task push", targetUserID)
		c.JSON(http.StatusServiceUnavailable, gin.H{
			"code":    503,
			"message": "User is not connected via WebSocket",
			"error":   "EXTENSION_NOT_CONNECTED",
			"details": "Please ensure the WhatsApp extension is connected and try again",
		})
		return
	}

	log.Printf("[WebSocket] User %d pushing task to user %s", requestingUser.ID, targetUserID)

	result, err := h.SendEventToUserAndWait(targetUserID, "task.push", map[string]interface{}{
		"task": request.Task,
	})
	if err != nil {
		log.Printf("[WebSocket] Task push failed for user %s (requested by user %d): %s", targetUserID, requestingUser.ID, logger.SafeErrorText(err))
		c.JSON(http.StatusInternalServerError, gin.H{
			"error":   "Failed to push task",
			"details": err.Error(),
		})
		return
	}

	c.JSON(http.StatusOK, gin.H{
		"code":    0,
		"message": "Task pushed successfully",
		"data":    result,
	})
}

// apiPath adds the /api prefix that clients may leave out of an action.
func apiPath(path string) string {
	if strings.HasPrefix(path, "/api") {
		return path
	}
	if !strings.HasPrefix(path, "/") {
		path = "/" + path
	}
	return "/api" + path
}

// loggableAction names an action by its method and registered route.
func (h *Handler) loggableAction(action string) string {
	method, path := h.parseAction(action)
	return method + ":" + logger.SafePath(apiPath(path))
}

// sendFailure returns the reason of a failed send. SendMessage only uses fixed reasons.
func sendFailure(err error) string {
	var sendErr *MessageSendError
	if errors.As(err, &sendErr) {
		return sendErr.Reason
	}
	return logger.SafeErrorText(err)
}
