package websocket

import (
	"encoding/json"
)

// Message represents a WebSocket message
type Message struct {
	// ID is the unique identifier for the message (used for request/response correlation)
	ID string `json:"id,omitempty"`

	// Action is the API path to execute (e.g., "/user/contacts", "/user/campaigns")
	// For REST operations, combine with Method field: GET /user/contacts (list), POST /user/campaigns (create)
	Action string `json:"action"`

	// Method is the HTTP method to simulate (GET, POST, PATCH, DELETE)
	Method string `json:"method,omitempty"`

	// Params contains the parameters for the action
	Params map[string]interface{} `json:"params,omitempty"`

	// Path contains URL path parameters (e.g., :campaignId, :externalId)
	PathParams map[string]string `json:"pathParams,omitempty"`

	// Data contains the response data (for responses only)
	Data interface{} `json:"data,omitempty"`

	// Error contains error message (for error responses only)
	Error string `json:"error,omitempty"`

	// Success indicates if the operation was successful
	Success bool `json:"success,omitempty"`

	// Type indicates the message type (request, response, event, broadcast)
	Type string `json:"type,omitempty"`
}

// NewRequest creates a new request message
func NewRequest(id, action string, method string, params map[string]interface{}) *Message {
	return &Message{
		ID:     id,
		Action: action,
		Method: method,
		Params: params,
		Type:   "request",
	}
}

// NewResponse creates a new response message
func NewResponse(id string, success bool, data interface{}, errMsg string) *Message {
	return &Message{
		ID:      id,
		Success: success,
		Data:    data,
		Error:   errMsg,
		Type:    "response",
	}
}

// NewEvent creates a new event message (for server-initiated broadcasts)
func NewEvent(event string, data interface{}) *Message {
	return &Message{
		Action: event,
		Data:   data,
		Type:   "event",
	}
}

// ParseMessage parses a JSON message
func ParseMessage(data []byte) (*Message, error) {
	var msg Message
	if err := json.Unmarshal(data, &msg); err != nil {
		return nil, err
	}
	return &msg, nil
}

// ToJSON converts the message to JSON
func (m *Message) ToJSON() ([]byte, error) {
	return json.Marshal(m)
}

// ParsePathParams extracts path parameters from the action string
// For example: "user.campaigns.get" with pathParams {"campaignId": "123"}
func (m *Message) ParsePathParams() map[string]string {
	if m.PathParams != nil {
		return m.PathParams
	}
	return make(map[string]string)
}
