package services

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestParseChatCompletionSSECombinesDeltaContent(t *testing.T) {
	content, err := parseChatCompletionSSE([]byte("data: {\"choices\":[{\"delta\":{\"content\":\"hello\"}}]}\n\ndata: {\"choices\":[{\"delta\":{\"content\":\" world\"}}]}\n\ndata: [DONE]\n\n"))
	if err != nil {
		t.Fatalf("parseChatCompletionSSE returned error: %v", err)
	}
	if content != "hello world" {
		t.Fatalf("content = %q, want hello world", content)
	}
}

func TestAIPromptServiceRawChatCompletionParsesSSE(t *testing.T) {
	var sawAuthorization bool
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/v1/chat/completions" {
			t.Fatalf("path = %s, want /v1/chat/completions", r.URL.Path)
		}
		sawAuthorization = r.Header.Get("Authorization") == "Bearer test-key"
		w.Header().Set("Content-Type", "text/event-stream")
		_, _ = w.Write([]byte("data: {\"choices\":[{\"delta\":{\"content\":\"{\\\"type\\\":\\\"object\\\"}\"}}]}\n\ndata: [DONE]\n\n"))
	}))
	defer server.Close()

	service := NewAIPromptService("test-key", server.URL+"/v1", "gpt-test").(*aiPromptService)
	content, err := service.executeRawChatCompletion(context.Background(), []rawChatMessage{{Role: "user", Content: "extract"}})
	if err != nil {
		t.Fatalf("executeRawChatCompletion returned error: %v", err)
	}
	if !sawAuthorization {
		t.Fatalf("Authorization header was not sent")
	}
	if content != "{\"type\":\"object\"}" {
		t.Fatalf("content = %q, want JSON content", content)
	}
}

func TestAIPromptServiceExecutePromptWithMessages(t *testing.T) {
	var requestBody map[string]interface{}
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/v1/chat/completions" {
			t.Fatalf("path = %s, want /v1/chat/completions", r.URL.Path)
		}
		if r.Header.Get("Authorization") != "Bearer test-key" {
			t.Fatalf("Authorization header = %q", r.Header.Get("Authorization"))
		}
		body, err := io.ReadAll(r.Body)
		if err != nil {
			t.Fatalf("failed to read request body: %v", err)
		}
		if err := json.Unmarshal(body, &requestBody); err != nil {
			t.Fatalf("failed to unmarshal request body: %v", err)
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{
			"id":"chatcmpl-test",
			"object":"chat.completion",
			"created":1783666593,
			"model":"gpt-test",
			"choices":[{
				"index":0,
				"message":{"role":"assistant","content":"{\"status\":\"success\"}"},
				"finish_reason":"stop"
			}]
		}`))
	}))
	defer server.Close()

	service := NewAIPromptService("test-key", server.URL+"/v1", "gpt-test")
	content, err := service.ExecutePromptWithMessages(context.Background(), "system prompt", "user prompt")
	if err != nil {
		t.Fatalf("ExecutePromptWithMessages returned error: %v", err)
	}
	if content != "{\"status\":\"success\"}" {
		t.Fatalf("content = %q", content)
	}
	assertChatMessages(t, requestBody, false)
}

func TestAIPromptServiceExecutePromptWithMessagesStream(t *testing.T) {
	var requestBody map[string]interface{}
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/v1/chat/completions" {
			t.Fatalf("path = %s, want /v1/chat/completions", r.URL.Path)
		}
		if r.Header.Get("Accept") != "text/event-stream" {
			t.Fatalf("Accept header = %q", r.Header.Get("Accept"))
		}
		body, err := io.ReadAll(r.Body)
		if err != nil {
			t.Fatalf("failed to read request body: %v", err)
		}
		if err := json.Unmarshal(body, &requestBody); err != nil {
			t.Fatalf("failed to unmarshal request body: %v", err)
		}
		w.Header().Set("Content-Type", "text/event-stream")
		_, _ = w.Write([]byte("data: {\"choices\":[{\"delta\":{\"content\":\"{\\\"status\\\":\"}}]}\n\n"))
		_, _ = w.Write([]byte("data: {\"choices\":[{\"delta\":{\"content\":\"\\\"success\\\"\"}}]}\n\n"))
		_, _ = w.Write([]byte("data: {\"choices\":[{\"delta\":{\"content\":\"}\"}}]}\n\n"))
		_, _ = w.Write([]byte("data: [DONE]\n\n"))
	}))
	defer server.Close()

	service := NewAIPromptService("test-key", server.URL+"/v1", "gpt-test")
	content, err := service.ExecutePromptWithMessagesStream(context.Background(), "system prompt", "user prompt")
	if err != nil {
		t.Fatalf("ExecutePromptWithMessagesStream returned error: %v", err)
	}
	if content != "{\"status\":\"success\"}" {
		t.Fatalf("content = %q", content)
	}
	assertChatMessages(t, requestBody, true)
	if thinking, ok := requestBody["thinking"].(map[string]interface{}); !ok || thinking["type"] != "disabled" {
		t.Fatalf("thinking = %#v, want disabled", requestBody["thinking"])
	}
	if responseFormat, ok := requestBody["response_format"].(map[string]interface{}); !ok || responseFormat["type"] != "json_object" {
		t.Fatalf("response_format = %#v, want json_object", requestBody["response_format"])
	}
	if requestBody["temperature"] != float64(0) {
		t.Fatalf("temperature = %#v, want 0", requestBody["temperature"])
	}
}

func assertChatMessages(t *testing.T, requestBody map[string]interface{}, wantStream bool) {
	t.Helper()
	if requestBody["model"] != "gpt-test" {
		t.Fatalf("model = %#v", requestBody["model"])
	}
	if wantStream {
		if requestBody["stream"] != true {
			t.Fatalf("stream = %#v, want true", requestBody["stream"])
		}
	} else if requestBody["stream"] == true {
		t.Fatalf("stream = %#v, want false or omitted", requestBody["stream"])
	}
	messages, ok := requestBody["messages"].([]interface{})
	if !ok || len(messages) != 2 {
		t.Fatalf("messages = %#v", requestBody["messages"])
	}
	systemMessage, ok := messages[0].(map[string]interface{})
	if !ok || systemMessage["role"] != "system" || systemMessage["content"] != "system prompt" {
		t.Fatalf("system message = %#v", messages[0])
	}
	userMessage, ok := messages[1].(map[string]interface{})
	if !ok || userMessage["role"] != "user" || userMessage["content"] != "user prompt" {
		t.Fatalf("user message = %#v", messages[1])
	}
}
