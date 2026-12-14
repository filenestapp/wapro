package services

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"
)

func TestN8nWebhookService_Call(t *testing.T) {
	// Create a test server that simulates n8n webhook
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		// Verify request method
		if r.Method != "POST" {
			t.Errorf("Expected POST request, got %s", r.Method)
		}

		// Verify Content-Type header
		if r.Header.Get("Content-Type") != "application/json" {
			t.Errorf("Expected Content-Type: application/json, got %s", r.Header.Get("Content-Type"))
		}

		// Verify Basic Auth
		username, password, ok := r.BasicAuth()
		if !ok {
			t.Error("Expected Basic Auth header")
		}
		if username != "testuser" || password != "testpass" {
			t.Errorf("Expected username: testuser, password: testpass, got %s:%s", username, password)
		}

		// Read request body
		var payload map[string]interface{}
		if err := json.NewDecoder(r.Body).Decode(&payload); err != nil {
			t.Errorf("Failed to decode request body: %v", err)
		}

		// Verify payload
		if payload["message"] != "test message" {
			t.Errorf("Expected message: test message, got %v", payload["message"])
		}

		// Send response
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusOK)
		json.NewEncoder(w).Encode(map[string]interface{}{
			"success": true,
			"data":    "webhook received",
		})
	}))
	defer server.Close()

	// Create service
	service := NewN8nWebhookService(server.URL, "testuser", "testpass", 5*time.Second)

	// Test Call
	ctx := context.Background()
	payload := map[string]interface{}{
		"message": "test message",
		"data":    123,
	}

	result, err := service.Call(ctx, payload)
	if err != nil {
		t.Fatalf("Call failed: %v", err)
	}

	if result["success"] != true {
		t.Errorf("Expected success: true, got %v", result["success"])
	}

	if result["data"] != "webhook received" {
		t.Errorf("Expected data: webhook received, got %v", result["data"])
	}
}

func TestN8nWebhookService_CallWithTimeout(t *testing.T) {
	// Create a test server that delays response
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		time.Sleep(2 * time.Second)
		w.WriteHeader(http.StatusOK)
		json.NewEncoder(w).Encode(map[string]interface{}{"delayed": true})
	}))
	defer server.Close()

	// Create service with 1 second timeout
	service := NewN8nWebhookService(server.URL, "", "", 1*time.Second)

	ctx := context.Background()
	payload := map[string]interface{}{"test": "timeout"}

	// This should timeout
	_, err := service.CallWithTimeout(ctx, payload, 1*time.Second)
	if err == nil {
		t.Error("Expected timeout error, got nil")
	}
}

func TestN8nWebhookService_NoURL(t *testing.T) {
	service := NewN8nWebhookService("", "", "", 5*time.Second)

	ctx := context.Background()
	payload := map[string]interface{}{"test": "data"}

	_, err := service.Call(ctx, payload)
	if err == nil {
		t.Error("Expected error for empty webhook URL, got nil")
	}
}

func TestN8nWebhookService_UpdateConfig(t *testing.T) {
	service := NewN8nWebhookService("http://old-url.com", "olduser", "oldpass", 10*time.Second)

	// Update config
	newConfig := N8nWebhookConfig{
		WebhookURL: "http://new-url.com",
		Username:   "newuser",
		Password:   "newpass",
		Timeout:    20 * time.Second,
	}
	service.UpdateConfig(newConfig)

	// Create test server
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		username, password, _ := r.BasicAuth()
		if username != "newuser" || password != "newpass" {
			t.Errorf("Expected new credentials, got %s:%s", username, password)
		}
		w.WriteHeader(http.StatusOK)
		json.NewEncoder(w).Encode(map[string]interface{}{"updated": true})
	}))
	defer server.Close()

	// Update to test server URL
	newConfig.WebhookURL = server.URL
	service.UpdateConfig(newConfig)

	ctx := context.Background()
	result, err := service.Call(ctx, map[string]interface{}{"test": "update"})
	if err != nil {
		t.Fatalf("Call failed after update: %v", err)
	}

	if result["updated"] != true {
		t.Error("Expected updated config to be used")
	}
}

func TestN8nWebhookService_ErrorResponse(t *testing.T) {
	// Create a test server that returns error
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusBadRequest)
		w.Write([]byte("Bad request"))
	}))
	defer server.Close()

	service := NewN8nWebhookService(server.URL, "", "", 5*time.Second)

	ctx := context.Background()
	_, err := service.Call(ctx, map[string]interface{}{"test": "error"})
	if err == nil {
		t.Error("Expected error for bad request, got nil")
	}
}
