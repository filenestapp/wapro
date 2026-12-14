package websocket

import (
	"log"
	"runtime/debug"
	"sync"
	"time"
)

// PendingMessage represents a message that couldn't be sent
type PendingMessage struct {
	Message    *Message
	Timestamp  time.Time
	RetryCount int
}

// registerRequest 携带注册确认通道，使调用方可同步等待注册完成。
type registerRequest struct {
	client *Client
	done   chan struct{}
}

// Hub maintains the set of active clients and broadcasts messages
type Hub struct {
	// Registered clients
	clients map[*Client]bool

	// Inbound messages from the clients
	broadcast chan []byte

	// Register requests from the clients
	register chan registerRequest

	// Unregister requests from clients
	unregister chan *Client

	// Map of user ID to their clients (for user-specific messaging)
	userClients map[string][]*Client

	// Mutex for concurrent access to userClients
	userClientsMutex sync.RWMutex

	// Pending messages for offline clients (userID -> messages)
	pendingMessages map[string][]*PendingMessage

	// Mutex for pending messages
	pendingMutex sync.RWMutex
}

// NewHub creates a new Hub
func NewHub() *Hub {
	return &Hub{
		broadcast:       make(chan []byte),
		register:        make(chan registerRequest),
		unregister:      make(chan *Client),
		clients:         make(map[*Client]bool),
		userClients:     make(map[string][]*Client),
		pendingMessages: make(map[string][]*PendingMessage),
	}
}

// Run starts the hub's main loop
func (h *Hub) Run() {
	// Panic protection for hub main loop
	defer func() {
		if r := recover(); r != nil {
			log.Printf("[WebSocket] Panic recovered in Hub main loop: %v\nStack: %s",
				r, debug.Stack())
			// Restart the hub loop after panic
			go h.Run()
		}
	}()

	for {
		select {
		case req := <-h.register:
			h.registerClient(req.client)
			close(req.done)

		case client := <-h.unregister:
			h.unregisterClient(client)

		case message := <-h.broadcast:
			h.broadcastMessage(message)
		}
	}
}

// RegisterClientSync 同步注册客户端：返回时客户端已进入 hub 的映射，
// 后续 SendToUser 能立即路由到该连接，避免上线即重试时事件被丢弃。
func (h *Hub) RegisterClientSync(client *Client) {
	done := make(chan struct{})
	h.register <- registerRequest{client: client, done: done}
	<-done
}

// registerClient registers a new client
func (h *Hub) registerClient(client *Client) {
	h.clients[client] = true
	log.Printf("[WebSocket] Client registered: %s (User: %s)", client.ID, client.UserID)

	// Add to user's client list
	if client.UserID != "" {
		h.userClientsMutex.Lock()
		h.userClients[client.UserID] = append(h.userClients[client.UserID], client)
		h.userClientsMutex.Unlock()
	}
}

// unregisterClient unregisters a client
func (h *Hub) unregisterClient(client *Client) {
	if _, ok := h.clients[client]; ok {
		delete(h.clients, client)

		// Safely close the client
		client.Close()

		log.Printf("[WebSocket] Client unregistered: %s (User: %s)", client.ID, client.UserID)

		// Remove from user's client list
		if client.UserID != "" {
			h.userClientsMutex.Lock()
			clients := h.userClients[client.UserID]
			for i, c := range clients {
				if c == client {
					h.userClients[client.UserID] = append(clients[:i], clients[i+1:]...)
					break
				}
			}
			if len(h.userClients[client.UserID]) == 0 {
				delete(h.userClients, client.UserID)
			}
			h.userClientsMutex.Unlock()
		}
	}
}

// broadcastMessage broadcasts a message to all clients
func (h *Hub) broadcastMessage(message []byte) {
	for client := range h.clients {
		// Check if client is already closed
		if client.IsClosed() {
			delete(h.clients, client)
			continue
		}

		select {
		case client.Send <- message:
		default:
			// Send buffer full, skip this client
			log.Printf("[WebSocket] Send buffer full for client %s, skipping broadcast", client.ID)
		}
	}
}

// SendToUser sends a message to all clients for a specific user
func (h *Hub) SendToUser(userID string, message []byte) {
	h.userClientsMutex.RLock()
	clients := h.userClients[userID]
	h.userClientsMutex.RUnlock()

	for _, client := range clients {
		// Check if client is already closed
		if client.IsClosed() {
			continue
		}

		select {
		case client.Send <- message:
		default:
			// Client send buffer is full, skip this client
			log.Printf("[WebSocket] Send buffer full for client %s, skipping", client.ID)
		}
	}
}

// SendToUserNewest 只向该用户“最新的一个活跃连接”投递消息，绝不复制到多个连接。
//
// userClients[userID] 按连接注册顺序追加，末尾即最新连接。选择规则：
//   - 从最新连接向旧连接回溯，跳过已关闭的连接；
//   - 只向第一个成功入队的连接投递，投递后立即返回，不再向其它连接发送；
//   - 没有任何可用连接（全部关闭或发送缓冲已满）时返回 false。
//
// 用于 sendTextMessage 这类“只能执行一次”的指令：同一账号存在多个扩展连接
// （多个标签页/设备）时，广播会导致重复发送。
func (h *Hub) SendToUserNewest(userID string, message []byte) bool {
	h.userClientsMutex.RLock()
	clients := make([]*Client, len(h.userClients[userID]))
	copy(clients, h.userClients[userID])
	h.userClientsMutex.RUnlock()

	for i := len(clients) - 1; i >= 0; i-- {
		client := clients[i]
		if client.IsClosed() {
			continue
		}

		select {
		case client.Send <- message:
			log.Printf("[WebSocket] Message sent to newest client %s (User: %s, connections: %d)", client.ID, userID, len(clients))
			return true
		default:
			log.Printf("[WebSocket] Send buffer full for newest client %s (User: %s), trying older connection", client.ID, userID)
		}
	}

	log.Printf("[WebSocket] No usable connection for user %s (connections: %d)", userID, len(clients))
	return false
}

// GetOnlineUserIDs returns a list of all online user IDs
func (h *Hub) GetOnlineUserIDs() []string {
	h.userClientsMutex.RLock()
	defer h.userClientsMutex.RUnlock()

	userIDs := make([]string, 0, len(h.userClients))
	for userID := range h.userClients {
		userIDs = append(userIDs, userID)
	}
	return userIDs
}

// GetUserClients returns all clients for a specific user
func (h *Hub) GetUserClients(userID string) []*Client {
	h.userClientsMutex.RLock()
	defer h.userClientsMutex.RUnlock()

	clients := h.userClients[userID]
	if clients == nil {
		return []*Client{}
	}

	result := make([]*Client, 0, len(clients))
	for _, client := range clients {
		if !client.IsClosed() {
			result = append(result, client)
		}
	}
	return result
}

// GetClientCount returns the number of connected clients
func (h *Hub) GetClientCount() int {
	return len(h.clients)
}

// StorePendingMessage stores a message for a user when they're offline
func (h *Hub) StorePendingMessage(userID string, msg *Message) {
	h.pendingMutex.Lock()
	defer h.pendingMutex.Unlock()

	maxPending := 100
	messages := h.pendingMessages[userID]

	if len(messages) >= maxPending {
		// Remove oldest message if queue is full
		messages = messages[1:]
		log.Printf("[WebSocket] Pending message queue full for user %s, removed oldest", userID)
	}

	pendingMsg := &PendingMessage{
		Message:    msg,
		Timestamp:  time.Now(),
		RetryCount: 0,
	}

	messages = append(messages, pendingMsg)
	h.pendingMessages[userID] = messages

	log.Printf("[WebSocket] Stored pending message for user %s (queue size: %d)", userID, len(messages))
}

// GetPendingMessages retrieves and clears pending messages for a user
func (h *Hub) GetPendingMessages(userID string) []*PendingMessage {
	h.pendingMutex.Lock()
	defer h.pendingMutex.Unlock()

	messages := h.pendingMessages[userID]
	if messages == nil {
		return nil
	}

	// Clear the queue
	delete(h.pendingMessages, userID)

	return messages
}

// GetPendingMessagesCount returns the count of pending messages for a user
func (h *Hub) GetPendingMessagesCount(userID string) int {
	h.pendingMutex.RLock()
	defer h.pendingMutex.RUnlock()

	return len(h.pendingMessages[userID])
}
