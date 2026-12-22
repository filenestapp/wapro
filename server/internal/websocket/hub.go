package websocket

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"runtime/debug"
	"slices"
	"sync"
	"time"

	"github.com/go-redis/redis/v8"
	"github.com/google/uuid"

	"github.com/wa-plus/wa-plus-extension/server/internal/logger"
)

// PendingMessage represents a message that couldn't be sent
type PendingMessage struct {
	Message    *Message
	Timestamp  time.Time
	RetryCount int
}

// registerRequest acknowledges registration after both client indexes are updated.
type registerRequest struct {
	client *Client
	done   chan struct{}
}

// Hub maintains the set of active clients and broadcasts messages
type Hub struct {
	// mutex protects both client indexes, including slice backing arrays.
	mutex   sync.RWMutex
	clients map[*Client]bool

	// Inbound messages from the clients
	broadcast chan []byte

	// Register requests from the clients
	register chan registerRequest

	// Unregister requests from clients
	unregister chan *Client

	// Map of user ID to their clients (for user-specific messaging)
	userClients map[string][]*Client

	relayMutex sync.Mutex
	instanceID string
	relay      *hubRelay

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
			log.Printf("[WebSocket] Panic recovered in Hub main loop: %s\nStack: %s",
				logger.PanicSummary(r), debug.Stack())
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

// RegisterClientSync waits until the connection is ready for immediate delivery.
func (h *Hub) RegisterClientSync(client *Client) {
	done := make(chan struct{})
	h.register <- registerRequest{client: client, done: done}
	<-done
}

func (h *Hub) registerClient(client *Client) {
	h.mutex.Lock()
	if !h.clients[client] {
		h.clients[client] = true
		if client.UserID != "" {
			h.userClients[client.UserID] = append(h.userClients[client.UserID], client)
		}
	}
	h.mutex.Unlock()
	log.Printf("[WebSocket] Client registered: %s (User: %s)", client.ID, client.UserID)
}

func (h *Hub) unregisterClient(client *Client) {
	h.mutex.Lock()
	if !h.clients[client] {
		h.mutex.Unlock()
		return
	}
	delete(h.clients, client)
	if clients := h.userClients[client.UserID]; len(clients) > 0 {
		if i := slices.Index(clients, client); i >= 0 {
			clients = slices.Delete(clients, i, i+1)
			if len(clients) == 0 {
				delete(h.userClients, client.UserID)
			} else {
				h.userClients[client.UserID] = clients
			}
		}
	}
	h.mutex.Unlock()

	client.Close()
	log.Printf("[WebSocket] Client unregistered: %s (User: %s)", client.ID, client.UserID)
}

// trySend holds the same lock as Client.Close across both the check and enqueue.
func (c *Client) trySend(message []byte) bool {
	c.sendMutex.RLock()
	defer c.sendMutex.RUnlock()
	if c.closed {
		return false
	}
	select {
	case c.Send <- message:
		return true
	default:
		return false
	}
}

func (h *Hub) broadcastMessage(message []byte) {
	h.mutex.RLock()
	clients := make([]*Client, 0, len(h.clients))
	for client := range h.clients {
		clients = append(clients, client)
	}
	h.mutex.RUnlock()

	for _, client := range clients {
		if !client.trySend(message) {
			if client.IsClosed() {
				h.unregisterClient(client)
			} else {
				log.Printf("[WebSocket] Send buffer full for client %s, skipping broadcast", client.ID)
			}
		}
	}
}

func (h *Hub) userSnapshot(userID string) []*Client {
	h.mutex.RLock()
	defer h.mutex.RUnlock()
	return slices.Clone(h.userClients[userID])
}

func (h *Hub) sendLocal(userID string, message []byte) {
	for _, client := range h.userSnapshot(userID) {
		if !client.trySend(message) && !client.IsClosed() {
			log.Printf("[WebSocket] Send buffer full for client %s, skipping", client.ID)
		}
	}
}

// SendToUser delivers locally first, then relays even if the user is only online remotely.
func (h *Hub) SendToUser(userID string, message []byte) {
	h.sendLocal(userID, message)
	h.relayMutex.Lock()
	relay := h.relay
	h.relayMutex.Unlock()
	if relay == nil || relay.ctx.Err() != nil || userID == "" {
		return
	}

	payload, err := json.Marshal(relayMessage{InstanceID: h.instanceID, UserID: userID, Message: message})
	if err != nil {
		log.Printf("[WebSocket] Failed to encode relay message: %s", logger.SafeErrorText(err))
		return
	}
	ctx, cancel := context.WithTimeout(relay.ctx, 2*time.Second)
	defer cancel()
	if err := relay.client.Publish(ctx, relayChannel, payload).Err(); err != nil && relay.ctx.Err() == nil {
		log.Printf("[WebSocket] Failed to publish relay message: %s", logger.SafeErrorText(err))
	}
}

// SendToUserNewest tries local connections in reverse registration order.
// Single-execution commands must never fan out across connections or replicas.
func (h *Hub) SendToUserNewest(userID string, message []byte) bool {
	clients := h.userSnapshot(userID)
	for i := len(clients) - 1; i >= 0; i-- {
		client := clients[i]
		if client.trySend(message) {
			log.Printf("[WebSocket] Message sent to newest client %s (User: %s, connections: %d)", client.ID, userID, len(clients))
			return true
		}
		if !client.IsClosed() {
			log.Printf("[WebSocket] Send buffer full for newest client %s (User: %s), trying older connection", client.ID, userID)
		}
	}
	log.Printf("[WebSocket] No usable connection for user %s (connections: %d)", userID, len(clients))
	return false
}

// GetOnlineUserIDs returns a list of all online user IDs
func (h *Hub) GetOnlineUserIDs() []string {
	h.mutex.RLock()
	defer h.mutex.RUnlock()

	userIDs := make([]string, 0, len(h.userClients))
	for userID := range h.userClients {
		userIDs = append(userIDs, userID)
	}
	return userIDs
}

// GetUserClients returns all clients for a specific user
func (h *Hub) GetUserClients(userID string) []*Client {
	clients := h.userSnapshot(userID)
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
	h.mutex.RLock()
	defer h.mutex.RUnlock()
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

const relayChannel = "wapro:ws:relay"

type relayMessage struct {
	InstanceID string `json:"instanceID"`
	UserID     string `json:"userID"`
	Message    []byte `json:"message"`
}

type hubRelay struct {
	client *redis.Client
	ctx    context.Context
	cancel context.CancelFunc
	done   chan struct{}
}

// StartPubSub enables best-effort delivery across hubs sharing a Redis deployment.
// It waits for the subscription acknowledgement. The caller owns the Redis client
// and can cancel ctx or call StopPubSub to close just this hub's subscription.
func (h *Hub) StartPubSub(ctx context.Context, client *redis.Client) error {
	if client == nil {
		return errors.New("websocket relay requires a Redis client")
	}
	if err := ctx.Err(); err != nil {
		return err
	}

	sub := client.Subscribe(ctx, relayChannel)
	reply, err := sub.ReceiveTimeout(ctx, 5*time.Second)
	if err != nil {
		sub.Close()
		return fmt.Errorf("subscribe to websocket relay: %w", err)
	}
	ack, ok := reply.(*redis.Subscription)
	if !ok || ack.Kind != "subscribe" || ack.Channel != relayChannel {
		sub.Close()
		return errors.New("unexpected websocket relay subscription response")
	}

	h.relayMutex.Lock()
	defer h.relayMutex.Unlock()
	if h.relay != nil {
		sub.Close()
		return errors.New("websocket relay already running")
	}
	// Keep the same origin across restarts so an in-flight publish cannot echo.
	if h.instanceID == "" {
		h.instanceID = uuid.NewString()
	}
	ctx, cancel := context.WithCancel(ctx)
	relay := &hubRelay{
		client: client,
		ctx:    ctx,
		cancel: cancel,
		done:   make(chan struct{}),
	}
	h.relay = relay
	go h.receiveRelay(relay, sub)
	return nil
}

func (h *Hub) receiveRelay(relay *hubRelay, sub *redis.PubSub) {
	defer func() {
		relay.cancel()
		sub.Close()
		h.relayMutex.Lock()
		h.relay = nil
		close(relay.done)
		h.relayMutex.Unlock()
	}()

	messages := sub.Channel()
	for {
		select {
		case <-relay.ctx.Done():
			return
		case msg, ok := <-messages:
			if !ok {
				return
			}
			var envelope relayMessage
			if err := json.Unmarshal([]byte(msg.Payload), &envelope); err != nil ||
				envelope.InstanceID == "" || envelope.InstanceID == h.instanceID ||
				envelope.UserID == "" || envelope.Message == nil {
				continue
			}
			// Received messages must never be published again.
			h.sendLocal(envelope.UserID, envelope.Message)
		}
	}
}

// StopPubSub waits for the subscription to close and leaves local delivery active.
func (h *Hub) StopPubSub() {
	h.relayMutex.Lock()
	relay := h.relay
	h.relayMutex.Unlock()
	if relay != nil {
		relay.cancel()
		<-relay.done
	}
}
