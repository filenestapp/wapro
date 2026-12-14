package websocket

// This is an integration guide for adding WebSocket support to the WA Plus Extension server
// Follow these steps to integrate the WebSocket service into your existing codebase

/*
STEP-BY-STEP INTEGRATION GUIDE
================================

STEP 1: Install Dependencies
----------------------------
Add to your go.mod file:

require (
    github.com/gorilla/websocket v1.5.1
)

Run: go mod tidy

STEP 2: Update Route Setup
----------------------------
File: server/internal/api/routes_extension.go

Add the WebSocket route setup:

    // Import WebSocket package
    "github.com/wa-plus/wa-plus-extension/server/internal/websocket"

    // In SetupExtensionRoutes function, add:
    // Initialize WebSocket handler
    wsHandler := websocket.NewHandler(deps.AuthService)

    // Register all HTTP routes as WebSocket commands
    websocket.RegisterAllRoutes(wsHandler.GetRouter(), websocket.HandlerDependencies{
        CloudContacts:              deps.CloudContacts,
        AuthService:                 deps.AuthService,
        CloudMessages:               deps.CloudMessages,
        CloudTodos:                  deps.CloudTodos,
        CloudKnowledge:              deps.CloudKnowledge,
        CloudCampaigns:              deps.CloudCampaigns,
        CloudTimeBasedReplies:       deps.CloudTimeBasedReplies,
        CloudChatMessages:           deps.CloudChatMessages,
        CloudCustomTags:             deps.CloudCustomTags,
        CloudActions:                deps.CloudActions,
        ActionService:               deps.ActionService,
        SettingService:              deps.SettingService,
        CloudMediaTags:              deps.CloudMediaTags,
        CloudMedia:                  deps.CloudMedia,
        CloudAIPrompts:              deps.CloudAIPrompts,
        CloudAIAnalysisReports:      deps.CloudAIAnalysisReports,
        CloudCallLogs:               deps.CloudCallLogs,
        S3StorageService:            deps.S3StorageService,
        FileUploadService:           deps.FileUploadService,
        AITranslatorService:         deps.AITranslatorService,
        AIAnalysisService:           deps.AIAnalysisService,
    })

    // Register WebSocket endpoint (secured)
    secured.GET("/ws", wsHandler.HandleWebSocket)

STEP 3: Make WebSocket Handler Available Globally
----------------------------------------------------
Option A: Through Dependency Injection
--------------------------------------------
Pass the WebSocket handler through your dependency chain:

    // In your handler setup
    type AppHandlers struct {
        // ... existing handlers
        WebSocket *websocket.Handler
    }

    // Then access it anywhere you need to broadcast events
    appHandlers.WebSocket.BroadcastEvent("event.name", data)

Option B: Through Global Variable (simpler but less clean)
----------------------------------------------------------
    // In a package-level variable
    var GlobalWSHandler *websocket.Handler

    // In SetupExtensionRoutes
    GlobalWSHandler = wsHandler

    // Use anywhere
    GlobalWSHandler.BroadcastEvent("event.name", data)

STEP 4: Add Broadcasting to Existing Handlers
---------------------------------------------
File: server/internal/api/handlers/extension/campaign.go

When a campaign status changes, broadcast it:

    func (h *CampaignHandler) UpdateByUser(c *gin.Context) {
        // ... existing update logic ...

        // Broadcast campaign update to all connected clients
        if globalWSHandler != nil {
            globalWSHandler.BroadcastToAll(&websocket.Message{
                Type: "event",
                Action: "campaign.updated",
                Data: map[string]interface{}{
                    "campaignId": campaignID,
                    "status": "updated",
                },
            })
        }
    }

STEP 5: Update Main Application Entry Point
--------------------------------------------
File: server/cmd/server/main.go (or similar)

Add WebSocket initialization:

    package main

    import (
        "github.com/wa-plus/wa-plus-extension/server/internal/api"
        "github.com/wa-plus/wa-plus-extension/server/internal/websocket"
    )

    func main() {
        // ... existing setup ...

        // Create WebSocket handler (will be used in API routes)
        wsHandler := websocket.NewHandler(authService)

        // Setup API routes with WebSocket support
        api.SetupRoutes(router, deps, wsHandler)

        // Store globally if needed for event broadcasting
        websocket.SetGlobalHandler(wsHandler)

        // ... start server ...
    }

STEP 6: Test the WebSocket Connection
---------------------------------------
Create a test client (JavaScript):

    const testWebSocket = () => {
      const token = 'YOUR_JWT_TOKEN';
      const ws = new WebSocket(`ws://localhost:8080/api/ws?token=${token}`);

      ws.onopen = () => {
        console.log('✅ Connected!');

        // Test command
        ws.send(JSON.stringify({
          id: 'test_1',
          action: 'user.contacts.list',
          method: 'GET',
          params: { limit: 5 }
        }));
      };

      ws.onmessage = (event) => {
        const msg = JSON.parse(event.data);
        console.log('📨 Received:', msg);
      };

      ws.onerror = (error) => {
        console.error('❌ Error:', error);
      };

      ws.onclose = () => {
        console.log('🔌 Disconnected');
      };
    };

    testWebSocket();

STEP 7: Add Event Broadcasting to Key Operations
-------------------------------------------------
Broadcast important events to keep clients in sync:

A. Campaign Progress:
---------------------
When sending messages in a loop:

    for i, contact := range contacts {
        // Send message...

        // Broadcast progress every 10 messages
        if i % 10 == 0 {
            globalWSHandler.BroadcastEvent("campaign.progress", map[string]interface{}{
                "campaignId": campaignID,
                "sent": i + 1,
                "total": len(contacts),
                "percentage": int(float64(i+1) / float64(len(contacts)) * 100),
            })
        }
    }

B. Contact Updates:
-------------------
When a contact is updated:

    if globalWSHandler != nil {
        globalWSHandler.SendEventToUser(userID, "contact.updated", map[string]interface{}{
            "contactId": contactID,
            "changes": updatedFields,
        })
    }

C. Sync Completion:
-------------------
When sync finishes:

    if globalWSHandler != nil {
        globalWSHandler.BroadcastEvent("sync.completed", map[string]interface{}{
            "type": "contacts",
            "timestamp": time.Now(),
        })
    }

STEP 8: Update Extension Client
----------------------------------
File: extension/src/services/websocketClient.js

Create a WebSocket client service:

    class WAWebSocketClient {
      constructor(token) {
        this.token = token;
        this.ws = null;
        this.requestID = 0;
        this.pendingRequests = new Map();
        this.eventListeners = new Map();
        this.reconnectAttempts = 0;
        this.maxReconnectAttempts = 5;
      }

      connect() {
        return new Promise((resolve, reject) => {
          this.ws = new WebSocket(`ws://localhost:8080/api/ws?token=${this.token}`);

          this.ws.onopen = () => {
            console.log('[WebSocket] Connected');
            this.reconnectAttempts = 0;
            resolve();
          };

          this.ws.onmessage = (event) => {
            const message = JSON.parse(event.data);
            this.handleMessage(message);
          };

          this.ws.onerror = (error) => {
            console.error('[WebSocket] Error:', error);
            reject(error);
          };

          this.ws.onclose = () => {
            console.log('[WebSocket] Disconnected');
            this.attemptReconnect();
          };
        });
      }

      handleMessage(message) {
        if (message.type === 'response') {
          const pending = this.pendingRequests.get(message.id);
          if (pending) {
            this.pendingRequests.delete(message.id);
            if (message.success) {
              pending.resolve(message.data);
            } else {
              pending.reject(new Error(message.error));
            }
          }
        } else if (message.type === 'event') {
          this.emit(message.action, message.data);
        }
      }

      send(action, params = {}, method = 'GET', pathParams = {}) {
        return new Promise((resolve, reject) => {
          const id = `req_${++this.requestID}`;
          this.pendingRequests.set(id, { resolve, reject });

          const message = {
            id,
            action,
            method,
            params,
            pathParams,
            type: 'request'
          };

          this.ws.send(JSON.stringify(message));

          // Timeout after 30 seconds
          setTimeout(() => {
            if (this.pendingRequests.has(id)) {
              this.pendingRequests.delete(id);
              reject(new Error('Request timeout'));
            }
          }, 30000);
        });
      }

      on(event, callback) {
        if (!this.eventListeners.has(event)) {
          this.eventListeners.set(event, []);
        }
        this.eventListeners.get(event).push(callback);
      }

      off(event, callback) {
        const listeners = this.eventListeners.get(event);
        if (listeners) {
          const index = listeners.indexOf(callback);
          if (index > -1) {
            listeners.splice(index, 1);
          }
        }
      }

      emit(event, data) {
        const listeners = this.eventListeners.get(event);
        if (listeners) {
          listeners.forEach(callback => callback(data));
        }
      }

      attemptReconnect() {
        if (this.reconnectAttempts < this.maxReconnectAttempts) {
          this.reconnectAttempts++;
          console.log(`[WebSocket] Reconnecting... (${this.reconnectAttempts}/${this.maxReconnectAttempts})`);
          setTimeout(() => {
            this.connect().catch(err => {
              console.error('[WebSocket] Reconnect failed:', err);
            });
          }, 1000 * this.reconnectAttempts);
        }
      }

      // API Methods
      async listContacts(params = {}) {
        return this.send('user.contacts.list', params, 'GET');
      }

      async createCampaign(params) {
        return this.send('user.campaigns.create', params, 'POST');
      }

      async getCampaign(campaignId) {
        return this.send('user.campaigns.get', {}, 'GET', { campaignId });
      }

      async updateCampaign(campaignId, params) {
        return this.send('user.campaigns.update', params, 'PATCH', { campaignId });
      }

      async deleteCampaign(campaignId) {
        return this.send('user.campaigns.delete', {}, 'DELETE', { campaignId });
      }

      async generateTextVariations(text, count = 3) {
        return this.send('user.ai.generateTextVariations', { text, count }, 'POST');
      }
    }

    // Export singleton
    export const wsClient = new WAWebSocketClient();

    // Usage in components:
    // await wsClient.connect();
    // wsClient.on('campaign.progress', (data) => {
    //   console.log('Progress:', data);
    // });
    // const contacts = await wsClient.listContacts({ limit: 20 });

STEP 9: Monitor WebSocket Connections
--------------------------------------
Add monitoring endpoints:

File: server/internal/api/routes.go

    // WebSocket monitoring (admin only)
    admin.GET("/ws/stats", func(c *gin.Context) {
        c.JSON(200, gin.H{
            "connected_clients": wsHandler.GetConnectedClientCount(),
            "online_users": wsHandler.GetOnlineUsers(),
        })
    })

STEP 10: Production Considerations
-------------------------------------
A. CORS Configuration:
----------------------
Update Upgrader in client.go:

    var Upgrader = websocket.Upgrader{
        ReadBufferSize:  1024,
        WriteBufferSize: 1024,
        CheckOrigin: func(r *http.Request) bool {
            // Check origin against whitelist
            origin := r.Header.Get("Origin")
            return isOriginAllowed(origin)
        },
    }

B. Rate Limiting:
-----------------
Limit connections per user:

    type Handler struct {
        // ... existing fields
        maxConnectionsPerUser int
        userConnectionCounts   map[string]int
        connectionCountsMutex  sync.RWMutex
    }

C. Message Size Limits:
----------------------
Adjust in client.go:

    const maxMessageSize = 512000  // 512KB

D. Connection Timeouts:
-----------------------
Implement read/write deadlines:

    conn.SetReadDeadline(time.Now().Add(pongWait))
    conn.SetWriteDeadline(time.Now().Add(writeWait))

E. Error Handling:
-----------------
Add comprehensive error logging and monitoring:

    log.Printf("[WebSocket] Error for user %s: %v", userID, err)
    // Send error to monitoring service
    metrics.RecordWebSocketError(err)

TROUBLESHOOTING
===============

Problem: "No handler found for action"
---------------------------------------
Cause: The action name doesn't match registered routes
Solution: Check routes_registration.go and ensure action follows naming convention

Problem: "Send buffer full"
---------------------------
Cause: Client not reading messages fast enough
Solution: Increase buffer size in client.go (currently 256)

Problem: Frequent disconnections
---------------------------------
Cause: Network issues or ping/pong timeout
Solution: Increase pongWait and adjust pingPeriod

Problem: Events not received
---------------------------
Cause: Not listening to events or wrong event name
Solution: Ensure you're using wsClient.on('event.name', callback)

TESTING CHECKLIST
================

✅ WebSocket connection established successfully
✅ Authentication works with JWT token
✅ Basic request/response works
✅ Path parameters handled correctly
✅ Error responses returned properly
✅ Server events received by client
✅ Multiple simultaneous requests work
✅ Reconnection after disconnect works
✅ Broadcast messages reach all clients
✅ User-specific messages work
✅ Large messages handled correctly

NEXT STEPS
==========

1. Implement proper handler wrapping (complete handler_adapter.go)
2. Add message queue for offline message delivery
3. Implement message persistence and replay
4. Add WebSocket compression
5. Setup monitoring and metrics
6. Write comprehensive tests
7. Add API documentation
8. Implement rate limiting
9. Add support for message acknowledgments
10. Setup WebSocket load balancing for multi-instance deployments

For more information, see README.md in this directory.
*/
