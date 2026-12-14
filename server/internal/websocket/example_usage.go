package websocket

import (
	"fmt"
)

// This file contains examples of how to use the WebSocket service

// Example 1: Client-side WebSocket connection
/*
// JavaScript/TypeScript client example:

class WAClient {
  constructor(url, token) {
    this.url = url;
    this.token = token;
    this.ws = null;
    this.requestID = 0;
    this.pendingRequests = new Map();
  }

  connect() {
    this.ws = new WebSocket(`${this.url}?token=${this.token}`);

    this.ws.onopen = () => {
      console.log('WebSocket connected');
    };

    this.ws.onmessage = (event) => {
      const message = JSON.parse(event.data);
      this.handleMessage(message);
    };

    this.ws.onerror = (error) => {
      console.error('WebSocket error:', error);
    };

    this.ws.onclose = () => {
      console.log('WebSocket disconnected');
    };
  }

  async send(action, params = {}, method = 'GET') {
    const id = `req_${++this.requestID}`;

    return new Promise((resolve, reject) => {
      this.pendingRequests.set(id, { resolve, reject });

      const message = {
        id,
        action,
        method,
        params,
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

  handleMessage(message) {
    if (message.type === 'response') {
      const { resolve, reject } = this.pendingRequests.get(message.id) || {};
      if (resolve) {
        this.pendingRequests.delete(message.id);
        if (message.success) {
          resolve(message.data);
        } else {
          reject(new Error(message.error));
        }
      }
    } else if (message.type === 'event') {
      // Handle server-sent events
      console.log('Event:', message.action, message.data);
      this.onEvent(message.action, message.data);
    }
  }

  onEvent(event, data) {
    // Override to handle events
    console.log('Received event:', event, data);
  }
}

// Usage:
const client = new WAClient('ws://localhost:8080/api/ws', 'your-jwt-token');
client.connect();

// List contacts
const contacts = await client.send('user.contacts.list', {}, 'GET');
console.log('Contacts:', contacts);

// Create a campaign
const campaign = await client.send('user.campaigns.create', {
  name: 'My Campaign',
  messageContent: 'Hello {name}!',
  contactIds: ['contact1', 'contact2']
}, 'POST');
console.log('Created campaign:', campaign);

// Get a specific campaign
const campaignDetails = await client.send('user.campaigns.get', {}, 'GET', {
  pathParams: { campaignId: campaign.id }
});
console.log('Campaign details:', campaignDetails);

// Update a campaign
const updated = await client.send('user.campaigns.update', {
  name: 'Updated Campaign'
}, 'PATCH', {
  pathParams: { campaignId: campaign.id }
});
console.log('Updated campaign:', updated);

// Delete a campaign
await client.send('user.campaigns.delete', {}, 'DELETE', {
  pathParams: { campaignId: campaign.id }
});
*/

// Example 2: Server-side broadcast
/*
// In your server code, you can broadcast events to all connected clients:

// Broadcast to all clients
handler.BroadcastEvent("campaign.started", map[string]interface{}{
  "campaignId": "123",
  "name": "My Campaign",
  "contactCount": 100,
})

// Send to specific user
handler.SendEventToUser("user123", "message.received", map[string]interface{}{
  "messageId": "msg456",
  "from": "contact789",
})

// Broadcast campaign progress
handler.BroadcastToAll(&Message{
  Type: "event",
  Action: "campaign.progress",
  Data: map[string]interface{}{
    "campaignId": campaignID,
    "sent": 50,
    "total": 100,
    "percentage": 50,
  },
})
*/

// Example 3: Command mapping reference
/*
This document shows how HTTP endpoints map to WebSocket commands:

General pattern:
- GET /resource -> resource.list
- GET /resource/:id -> resource.get
- POST /resource -> resource.create
- PATCH /resource/:id -> resource.update
- DELETE /resource/:id -> resource.delete

Examples:
GET /user/contacts -> user.contacts.list
GET /user/contacts/:externalId -> user.contacts.get
POST /user/contacts -> user.contacts.create
PATCH /user/contacts/:externalId -> user.contacts.update
DELETE /user/contacts/:externalId -> user.contacts.delete

GET /user/campaigns -> user.campaigns.list
GET /user/campaigns/:campaignId -> user.campaigns.get
POST /user/campaigns -> user.campaigns.create
PATCH /user/campaigns/:campaignId -> user.campaigns.update
DELETE /user/campaigns/:campaignId -> user.campaigns.delete

POST /user/ai/generateTextVariations -> user.ai.generateTextVariations

WebSocket request format:
{
  "id": "unique_request_id",
  "action": "user.campaigns.create",
  "method": "POST",
  "params": {
    "name": "My Campaign",
    "messageContent": "Hello {name}!"
  },
  "pathParams": {},  // Only needed for :id parameters
  "type": "request"
}

WebSocket response format:
{
  "id": "unique_request_id",
  "success": true,
  "data": {
    "id": "campaign123",
    "name": "My Campaign",
    "status": "created"
  },
  "error": "",
  "type": "response"
}

WebSocket event format (server-initiated):
{
  "action": "campaign.progress",
  "data": {
    "campaignId": "123",
    "sent": 50,
    "total": 100
  },
  "type": "event"
}
*/

// Example 4: Integrating with existing HTTP routes
/*
// In your main.go or route setup:

// Import the WebSocket handler
import "github.com/wa-plus/wa-plus-extension/server/internal/websocket"

// Create WebSocket handler
wsHandler := websocket.NewHandler(authService)

// Register all HTTP routes as WebSocket commands
websocket.RegisterAllRoutes(wsHandler.GetRouter(), websocket.HandlerDependencies{
  CloudContacts: cloudContacts,
  AuthService: authService,
  // ... add all other dependencies
})

// Register the WebSocket endpoint
api.GET("/ws", middleware.AuthResolver(authService), wsHandler.HandleWebSocket)

// Now you can broadcast events from anywhere in your code:
wsHandler.BroadcastEvent("sync.completed", map[string]interface{}{
  "type": "contacts",
  "count": 150,
})
*/

// PrintUsageInstructions prints instructions for using the WebSocket service
func PrintUsageInstructions() {
	fmt.Print(`
========================================
WebSocket Service Usage Guide
========================================

CONNECTION:
-----------
URL: ws://localhost:PORT/api/ws
Authentication: JWT token via query parameter or header

Example (JavaScript):
  const ws = new WebSocket('ws://localhost:8080/api/ws?token=YOUR_JWT_TOKEN');

MESSAGE FORMAT:
--------------
Request:
{
  "id": "unique_request_id",           // Required for request/response correlation
  "action": "user.contacts.list",       // The command to execute
  "method": "GET",                      // HTTP method (GET, POST, PATCH, DELETE)
  "params": {                           // Request body parameters
    "limit": 10,
    "offset": 0
  },
  "pathParams": {                       // URL path parameters (for :id parameters)
    "campaignId": "123"
  },
  "type": "request"
}

Response:
{
  "id": "unique_request_id",            // Same as request ID
  "success": true,                      // Success status
  "data": {                             // Response data (if successful)
    "contacts": [...]
  },
  "error": "",                          // Error message (if failed)
  "type": "response"
}

Event (server-initiated):
{
  "action": "campaign.progress",        // Event name
  "data": {                             // Event data
    "campaignId": "123",
    "sent": 50,
    "total": 100
  },
  "type": "event"
}

AVAILABLE COMMANDS:
-------------------

Auth:
  - auth.identify
  - auth.getTenant
  - auth.permissions
  - auth.bindTenant
  - auth.refreshToken

Contacts:
  - user.contacts.list
  - user.contacts.get
  - user.contacts.create
  - user.contacts.update
  - user.contacts.delete
  - user.contacts.search

Campaigns:
  - user.campaigns.list
  - user.campaigns.get
  - user.campaigns.create
  - user.campaigns.update
  - user.campaigns.delete

Messages:
  - user.messages.list
  - user.messages.get
  - user.messages.create
  - user.messages.update
  - user.messages.delete

Todos:
  - user.todos.list
  - user.todos.get
  - user.todos.create
  - user.todos.update
  - user.todos.delete

Knowledge:
  - user.knowledge.list
  - user.knowledge.get
  - user.knowledge.create
  - user.knowledge.update
  - user.knowledge.delete

Media:
  - user.media.list
  - user.media.get
  - user.media.create
  - user.media.update
  - user.media.delete
  - user.media.search

AI Features:
  - user.ai.translator
  - user.ai.generateSmartReplies
  - user.ai.generateTextVariations
  - user.ai.analyzeConversations

And many more! Check routes_extension.go for the complete list.

EXAMPLES:
---------

1. List all contacts:
{
  "id": "req1",
  "action": "user.contacts.list",
  "method": "GET",
  "params": {
    "limit": 20
  }
}

2. Create a campaign:
{
  "id": "req2",
  "action": "user.campaigns.create",
  "method": "POST",
  "params": {
    "name": "My Campaign",
    "messageContent": "Hello {name}!",
    "contactIds": ["contact1", "contact2"]
  }
}

3. Get specific campaign:
{
  "id": "req3",
  "action": "user.campaigns.get",
  "method": "GET",
  "params": {},
  "pathParams": {
    "campaignId": "123"
  }
}

4. Update campaign:
{
  "id": "req4",
  "action": "user.campaigns.update",
  "method": "PATCH",
  "params": {
    "name": "Updated Campaign"
  },
  "pathParams": {
    "campaignId": "123"
  }
}

5. Generate text variations:
{
  "id": "req5",
  "action": "user.ai.generateTextVariations",
  "method": "POST",
  "params": {
    "text": "Hello, how are you?",
    "count": 3
  }
}

SERVER EVENTS:
--------------
The server can push events to clients:

- campaign.progress: Campaign sending progress
- campaign.completed: Campaign sending completed
- campaign.paused: Campaign was paused
- contact.updated: Contact was updated
- message.received: New message received
- sync.completed: Sync operation completed

Example event:
{
  "action": "campaign.progress",
  "data": {
    "campaignId": "123",
    "sent": 50,
    "total": 100,
    "percentage": 50
  },
  "type": "event"
}

========================================
`)
}
