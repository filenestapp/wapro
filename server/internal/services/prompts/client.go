package prompts

import (
	"fmt"
	"sync"

	"github.com/openai/openai-go"
	"github.com/openai/openai-go/option"
)

var (
	// Map to store client instances by apiKey+baseURL key
	clients   map[string]*openai.Client
	clientsMu sync.RWMutex
)

func init() {
	clients = make(map[string]*openai.Client)
}

// GetOpenAIClient returns a singleton OpenAI client for the given apiKey and baseURL combination.
// Different apiKey+baseURL combinations will have different client instances.
// This ensures thread-safe access to shared client instances.
func GetOpenAIClient(apiKey, baseURL string) *openai.Client {
	// Create a unique key for this configuration
	key := fmt.Sprintf("%s::%s", apiKey, baseURL)

	// Try read lock first for better performance
	clientsMu.RLock()
	client, exists := clients[key]
	clientsMu.RUnlock()

	if exists {
		return client
	}

	// Acquire write lock to create new client
	clientsMu.Lock()
	defer clientsMu.Unlock()

	// Double-check in case another goroutine created it while we waited
	if client, exists := clients[key]; exists {
		return client
	}

	// Create new client
	opts := []option.RequestOption{}
	if apiKey != "" {
		opts = append(opts, option.WithAPIKey(apiKey))
	}
	if baseURL != "" {
		opts = append(opts, option.WithBaseURL(baseURL))
	}

	c := openai.NewClient(opts...)
	client = &c
	clients[key] = client

	return client
}

// GetClientCount returns the number of cached client instances (for testing/debugging)
func GetClientCount() int {
	clientsMu.RLock()
	defer clientsMu.RUnlock()
	return len(clients)
}

// ClearClients removes all cached client instances (for testing/debugging)
func ClearClients() {
	clientsMu.Lock()
	defer clientsMu.Unlock()
	clients = make(map[string]*openai.Client)
}
