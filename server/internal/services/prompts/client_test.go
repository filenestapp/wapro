package prompts

import (
	"sync"
	"testing"

	"github.com/openai/openai-go"
)

// TestGetOpenAIClient_Singleton verifies that same configuration returns same instance
func TestGetOpenAIClient_Singleton(t *testing.T) {
	// Clear any existing clients
	ClearClients()

	// Call GetOpenAIClient multiple times with same configuration
	client1 := GetOpenAIClient("test-key", "https://api.example.com")
	client2 := GetOpenAIClient("test-key", "https://api.example.com")
	client3 := GetOpenAIClient("test-key", "https://api.example.com")

	// Verify all pointers point to the same instance
	if client1 != client2 {
		t.Error("Same configuration returned different instances")
	}

	if client2 != client3 {
		t.Error("Same configuration returned different instances")
	}

	// Verify only one client was created
	if count := GetClientCount(); count != 1 {
		t.Errorf("Expected 1 client, got %d", count)
	}
}

// TestGetOpenAIClient_MultipleConfigs verifies that different configurations create different instances
func TestGetOpenAIClient_MultipleConfigs(t *testing.T) {
	// Clear any existing clients
	ClearClients()

	// Create clients with different configurations
	client1 := GetOpenAIClient("key1", "https://api1.example.com")
	client2 := GetOpenAIClient("key2", "https://api2.example.com")
	client3 := GetOpenAIClient("key1", "https://api1.example.com") // Same as client1

	// Verify different configurations create different instances
	if client1 == client2 {
		t.Error("Different configurations returned same instance")
	}

	// Verify same configuration returns same instance
	if client1 != client3 {
		t.Error("Same configuration returned different instances")
	}

	// Verify two clients were created
	if count := GetClientCount(); count != 2 {
		t.Errorf("Expected 2 clients, got %d", count)
	}
}

// TestGetOpenAIClient_Concurrency verifies that the singleton is thread-safe
func TestGetOpenAIClient_Concurrency(t *testing.T) {
	// Clear any existing clients
	ClearClients()

	var wg sync.WaitGroup
	clients := make([]*openai.Client, 100)

	// Call GetOpenAIClient concurrently from multiple goroutines
	for i := 0; i < 100; i++ {
		wg.Add(1)
		go func(idx int) {
			defer wg.Done()
			client := GetOpenAIClient("test-key", "https://api.example.com")
			clients[idx] = client
		}(i)
	}

	wg.Wait()

	// Verify all clients point to the same memory address
	firstClient := clients[0]
	for i := 1; i < len(clients); i++ {
		if clients[i] != firstClient {
			t.Errorf("Client %d is different from first client", i)
		}
	}

	// Verify only one client was created
	if count := GetClientCount(); count != 1 {
		t.Errorf("Expected 1 client, got %d", count)
	}
}

// TestGetOpenAIClient_ConcurrencyMultipleConfigs verifies thread safety with multiple configurations
func TestGetOpenAIClient_ConcurrencyMultipleConfigs(t *testing.T) {
	// Clear any existing clients
	ClearClients()

	configs := []struct {
		apiKey  string
		baseURL string
	}{
		{"key1", "https://api1.example.com"},
		{"key2", "https://api2.example.com"},
		{"key3", "https://api3.example.com"},
	}

	var wg sync.WaitGroup
	clientCount := 300

	// Call GetOpenAIClient concurrently with different configurations
	for i := 0; i < clientCount; i++ {
		wg.Add(1)
		go func(idx int) {
			defer wg.Done()
			config := configs[idx%len(configs)]
			client := GetOpenAIClient(config.apiKey, config.baseURL)
			_ = client
		}(i)
	}

	wg.Wait()

	// Verify exactly 3 clients were created (one per configuration)
	if count := GetClientCount(); count != 3 {
		t.Errorf("Expected 3 clients, got %d", count)
	}
}

// TestPromptConstants tests that all prompt constants are defined
func TestPromptConstants(t *testing.T) {
	tests := []struct {
		name     string
		constant string
	}{
		{"NormalTranslatorPrompt", NormalTranslatorPrompt},
		{"ChatTranslatorPrompt", ChatTranslatorPrompt},
		{"GenerateChatRepliesPrompt", GenerateChatRepliesPrompt},
		{"RADOMTEXTPROMPT", RADOMTEXTPROMPT},
		{"AIAssistantSystemPrompt", AIAssistantSystemPrompt},
		{"AIAnalysisSystemPrompt", AIAnalysisSystemPrompt},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if tt.constant == "" {
				t.Errorf("Constant %s is empty", tt.name)
			}
		})
	}
}

// TestModelConstants tests that all model constants are defined
func TestModelConstants(t *testing.T) {
	tests := []struct {
		name     string
		constant string
	}{
		{"DOUBAO_DSV3", DOUBAO_DSV3},
		{"DOUBAO_THINKING", DOUBAO_THINKING},
		{"DOUBAO_FLASH", DOUBAO_FLASH},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if tt.constant == "" {
				t.Errorf("Constant %s is empty", tt.name)
			}
		})
	}
}

// TestMaxTokenConstants tests that max token constants are defined
func TestMaxTokenConstants(t *testing.T) {
	if MAXTOKEN == 0 {
		t.Error("MAXTOKEN should not be zero")
	}
	if AIAssistantMaxTokens == 0 {
		t.Error("AIAssistantMaxTokens should not be zero")
	}
}
