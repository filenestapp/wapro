package websocket

import (
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"net/http"
	"runtime/debug"
	"sync"
	"time"

	"github.com/google/uuid"
	"github.com/gorilla/websocket"

	"github.com/wa-plus/wa-plus-extension/server/internal/logger"
)

const (
	// Time allowed to write a message to the peer.
	writeWait = 10 * time.Second

	// Time allowed to read the next pong message from the peer.
	pongWait = 60 * time.Second

	// Send pings to peer with this period. Must be less than pongWait.
	pingPeriod = (pongWait * 9) / 10

	// Maximum message size allowed from peer.
	// Increased to 8MB to handle large contact lists and chat histories
	maxMessageSize = 8 * 1024 * 1024 // 8MB

	// SendMessage waits this long for room in a full send buffer.
	sendTimeout = 5 * time.Second
)

// ClientConfig holds configuration for creating a new Client
type ClientConfig struct {
	// BatchSendMessages enables batching multiple messages into a single WebSocket frame.
	//
	// When true:
	//   - Messages queued in the Send channel are combined with newline separators
	//   - Reduces WebSocket frame overhead for high-volume message scenarios
	//   - Client must parse multiple JSON objects from a single frame
	//   - Better for: Chat applications, real-time updates with high frequency
	//
	// When false (default):
	//   - Each message is sent as a separate WebSocket frame
	//   - Easier to parse, one JSON object per frame
	//   - Better compatibility with standard WebSocket clients
	//   - Better for: API responses, low-frequency messages, debugging
	//
	// How to enable:
	//   - Via request header: X-WS-Batch-Send: true
	//   - Via query parameter: ?batchSend=true
	//
	// Default: false (send each message individually for better compatibility)
	BatchSendMessages bool
}

// DefaultClientConfig returns the default client configuration
func DefaultClientConfig() *ClientConfig {
	return &ClientConfig{
		BatchSendMessages: false,
	}
}

// Client is a middleman between the websocket connection and the hub.
type Client struct {
	Hub *Hub

	// The websocket connection.
	Conn *websocket.Conn

	// Buffered channel of outbound messages.
	Send chan []byte

	// Unique client ID
	ID string

	// User ID (from JWT token)
	UserID string

	// Reuse the regular ping cycle to retire idle authenticated connections.
	credentialValid func(*Client) bool

	// Client configuration
	Config *ClientConfig

	// Client metadata
	Metadata map[string]interface{}

	// Mutex for safe concurrent access to Send channel
	sendMutex sync.RWMutex

	// Flag to track if client is closed
	closed bool

	// done is closed first in Close, which releases the senders waiting for buffer room.
	done     chan struct{}
	doneOnce sync.Once

	// waitMutex is read-held by those senders and write-held while Send is closed.
	waitMutex sync.RWMutex
}

var (
	originCheckerMu sync.RWMutex
	originChecker   = func(r *http.Request) bool { return true }
)

// SetOriginChecker configures the WebSocket origin validation callback.
func SetOriginChecker(fn func(*http.Request) bool) {
	originCheckerMu.Lock()
	defer originCheckerMu.Unlock()
	if fn == nil {
		originChecker = func(r *http.Request) bool { return true }
		return
	}
	originChecker = fn
}

// Upgrader specifies the parameters for upgrading an HTTP connection to a WebSocket connection
var Upgrader = websocket.Upgrader{
	ReadBufferSize:  8192, // 8KB to handle large messages (contact lists, etc.)
	WriteBufferSize: 8192, // 8KB to handle large messages
	CheckOrigin: func(r *http.Request) bool {
		originCheckerMu.RLock()
		fn := originChecker
		originCheckerMu.RUnlock()
		return fn(r)
	},
}

// NewClient creates a new Client with optional configuration
func NewClient(hub *Hub, conn *websocket.Conn, userID string, config ...*ClientConfig) *Client {
	// Use provided config or default
	clientConfig := DefaultClientConfig()
	if len(config) > 0 && config[0] != nil {
		clientConfig = config[0]
	}

	return &Client{
		Hub:       hub,
		Conn:      conn,
		Send:      make(chan []byte, 256),
		ID:        uuid.New().String(),
		UserID:    userID,
		Config:    clientConfig,
		Metadata:  make(map[string]interface{}),
		sendMutex: sync.RWMutex{},
		closed:    false,
		done:      make(chan struct{}),
	}
}

// ReadPump pumps messages from the websocket connection to the hub.
func (c *Client) ReadPump(messageHandler func(*Client, []byte)) {
	// Main panic recovery for read loop - ensures cleanup always happens
	defer func() {
		if r := recover(); r != nil {
			log.Printf("[WebSocket] Panic recovered in ReadPump for client %s: %s\nStack: %s",
				c.ID, logger.PanicSummary(r), debug.Stack())
			c.Conn.Close()
		}
		// Always unregister client when ReadPump exits, even after panic
		c.Hub.unregister <- c
		c.Conn.Close()
	}()

	c.Conn.SetReadLimit(maxMessageSize)
	c.Conn.SetReadDeadline(time.Now().Add(pongWait))
	c.Conn.SetPongHandler(func(string) error {
		c.Conn.SetReadDeadline(time.Now().Add(pongWait))
		return nil
	})

	for {
		_, message, err := c.Conn.ReadMessage()
		if err != nil {
			if websocket.IsUnexpectedCloseError(err, websocket.CloseGoingAway, websocket.CloseAbnormalClosure) {
				log.Printf("[WebSocket] Unexpected close for client %s: %s", c.ID, closeReason(err))
			}
			break
		}

		// Handle the message with additional panic protection
		if messageHandler != nil && len(message) > 0 {
			func() {
				defer func() {
					if r := recover(); r != nil {
						log.Printf("[WebSocket] Panic in message handler for client %s: %s\nStack: %s",
							c.ID, logger.PanicSummary(r), debug.Stack())
					}
				}()
				messageHandler(c, message)
			}()
		}
	}
}

// WritePump pumps messages from the hub to the websocket connection.
func (c *Client) WritePump() {
	ticker := time.NewTicker(pingPeriod)
	defer ticker.Stop()
	c.writePump(ticker.C)
}

func (c *Client) writePump(heartbeat <-chan time.Time) {
	defer c.Conn.Close()

	// Panic protection for write loop
	defer func() {
		if r := recover(); r != nil {
			log.Printf("[WebSocket] Panic recovered in WritePump for client %s: %s\nStack: %s",
				c.ID, logger.PanicSummary(r), debug.Stack())
			c.Conn.Close()
		}
	}()

	for {
		select {
		case message, ok := <-c.Send:
			c.Conn.SetWriteDeadline(time.Now().Add(writeWait))
			if !ok {
				// The hub closed the channel.
				c.Conn.WriteMessage(websocket.CloseMessage, []byte{})
				return
			}

			if c.Config.BatchSendMessages {
				// Batch mode: combine multiple queued messages into one WebSocket frame
				w, err := c.Conn.NextWriter(websocket.TextMessage)
				if err != nil {
					log.Printf("[WebSocket] Error creating writer: %s", logger.SafeErrorText(err))
					return
				}
				w.Write(message)

				// Add queued chat messages to the current websocket message.
				// Safe channel reading with panic protection
				n := len(c.Send)
				for i := 0; i < n; i++ {
					w.Write([]byte{'\n'})
					// Safely read from channel with timeout and panic protection
					func() {
						defer func() {
							if r := recover(); r != nil {
								log.Printf("[WebSocket] Panic reading batch message for client %s: %s\nStack: %s",
									c.ID, logger.PanicSummary(r), debug.Stack())
							}
						}()
						select {
						case additionalMsg, ok := <-c.Send:
							if ok {
								w.Write(additionalMsg)
							}
						case <-time.After(100 * time.Millisecond):
							// Timeout preventing infinite wait
							log.Printf("[WebSocket] Timeout reading batch message for client %s", c.ID)
						}
					}()
				}

				if err := w.Close(); err != nil {
					log.Printf("[WebSocket] Error closing writer: %s", logger.SafeErrorText(err))
					return
				}
			} else {
				// Single-message mode: send each message as a separate WebSocket frame
				// This ensures each message is independently readable and easier to parse
				err := c.Conn.WriteMessage(websocket.TextMessage, message)
				if err != nil {
					log.Printf("[WebSocket] Error writing message: %s", logger.SafeErrorText(err))
					return
				}
			}

		case <-heartbeat:
			if c.credentialValid != nil && !c.credentialValid(c) {
				return
			}
			c.Conn.SetWriteDeadline(time.Now().Add(writeWait))
			if err := c.Conn.WriteMessage(websocket.PingMessage, nil); err != nil {
				return
			}
		}
	}
}

// SendMessage sends a message to this client and waits up to sendTimeout for room in its buffer.
// On a timeout the message goes to the Hub's pending queue. For a closed client it returns an
// error without storing the message.
func (c *Client) SendMessage(msg *Message) error {
	data, err := json.Marshal(msg)
	if err != nil {
		return err
	}
	queued, closed := c.waitSend(data, sendTimeout)
	switch {
	case queued:
		return nil
	case closed:
		return &MessageSendError{ClientID: c.ID, Reason: "Client closed"}
	}
	c.Hub.StorePendingMessage(c.UserID, msg)
	return &MessageSendError{ClientID: c.ID, Reason: "Send timeout, message queued"}
}

// waitSend enqueues data in arrival order with other waiting senders. It holds only waitMutex, so
// a full buffer delays neither Close nor trySend.
func (c *Client) waitSend(data []byte, timeout time.Duration) (queued, closed bool) {
	c.waitMutex.RLock()
	defer c.waitMutex.RUnlock()
	if c.IsClosed() {
		return false, true
	}
	timer := time.NewTimer(timeout)
	defer timer.Stop()
	select {
	case c.Send <- data:
		return true, false
	case <-c.done:
		return false, true
	case <-timer.C:
		return false, false
	}
}

// closeReason keeps the close code and drops the text, which the peer writes.
func closeReason(err error) string {
	var closeErr *websocket.CloseError
	if errors.As(err, &closeErr) {
		return fmt.Sprintf("close code %d", closeErr.Code)
	}
	return logger.SafeErrorText(err)
}

// Close safely closes the client connection
func (c *Client) Close() {
	c.doneOnce.Do(func() {
		if c.done != nil {
			close(c.done)
		}
	})
	c.waitMutex.Lock()
	defer c.waitMutex.Unlock()
	c.sendMutex.Lock()
	defer c.sendMutex.Unlock()

	if c.closed {
		return // Already closed
	}

	c.closed = true
	close(c.Send)
}

// IsClosed returns whether the client is closed
func (c *Client) IsClosed() bool {
	c.sendMutex.RLock()
	defer c.sendMutex.RUnlock()
	return c.closed
}

// SetMetadata sets a metadata value
func (c *Client) SetMetadata(key string, value interface{}) {
	c.sendMutex.Lock()
	defer c.sendMutex.Unlock()
	c.Metadata[key] = value
}

// GetMetadata gets a metadata value
func (c *Client) GetMetadata(key string) (interface{}, bool) {
	c.sendMutex.Lock()
	defer c.sendMutex.Unlock()
	val, ok := c.Metadata[key]
	return val, ok
}

// MessageSendError represents an error when sending a message
type MessageSendError struct {
	ClientID string
	Reason   string
}

func (e *MessageSendError) Error() string {
	return "Failed to send message to client " + e.ClientID + ": " + e.Reason
}
