package services

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strings"
	"time"

	"github.com/openai/openai-go"
	"github.com/wa-plus/wa-plus-extension/server/internal/logger"
	"github.com/wa-plus/wa-plus-extension/server/internal/services/prompts"
)

// AIPromptService handles AI prompt execution and template management
type AIPromptService interface {
	ExecutePrompt(ctx context.Context, prompt string) (string, error)
	ExecutePromptWithMessages(ctx context.Context, systemPrompt string, userPrompt string) (string, error)
	ExecutePromptWithMessagesStream(ctx context.Context, systemPrompt string, userPrompt string) (string, error)
	ExecutePromptWithTemplate(ctx context.Context, promptName string, data map[string]interface{}) (string, error)
}

type aiPromptService struct {
	client   *openai.Client
	apiKey   string
	baseURL  string
	model    string
	registry *prompts.PromptRegistry
}

// NewAIPromptService creates a new AI prompt service instance
func NewAIPromptService(apiKey, baseURL, model string) AIPromptService {
	if model == "" {
		model = prompts.DOUBAO_FLASH
	}

	client := prompts.GetOpenAIClient(apiKey, baseURL)
	registry := prompts.NewPromptRegistry()

	return &aiPromptService{
		client:   client,
		apiKey:   apiKey,
		baseURL:  baseURL,
		model:    model,
		registry: registry,
	}
}

// ExecutePrompt executes a raw prompt and returns the AI response
func (s *aiPromptService) ExecutePrompt(ctx context.Context, prompt string) (string, error) {
	if prompt == "" {
		return "", fmt.Errorf("prompt cannot be empty")
	}

	//@TODO use system prompt + user message
	params := openai.ChatCompletionNewParams{
		Messages: []openai.ChatCompletionMessageParamUnion{
			openai.UserMessage(prompt),
		},
		Model:     openai.ChatModel(s.model),
		MaxTokens: openai.Int(int64(prompts.MAXTOKEN)),
	}

	resp, err := s.client.Chat.Completions.New(ctx, params)
	if err != nil {
		if s.shouldFallbackToRawChatCompletion(err) {
			return s.executeRawChatCompletion(ctx, []rawChatMessage{{Role: "user", Content: prompt}})
		}
		return "", fmt.Errorf("OpenAI API error: %w", err)
	}

	if len(resp.Choices) == 0 {
		return "", fmt.Errorf("no response from OpenAI")
	}

	aiResponse := resp.Choices[0].Message.Content
	if aiResponse == "" {
		return "", fmt.Errorf("empty response from OpenAI")
	}

	return aiResponse, nil
}

// ExecutePromptWithMessages executes a prompt with separate system and user messages
func (s *aiPromptService) ExecutePromptWithMessages(ctx context.Context, systemPrompt string, userPrompt string) (string, error) {
	if systemPrompt == "" && userPrompt == "" {
		return "", fmt.Errorf("at least one of systemPrompt or userPrompt must be provided")
	}

	// Build messages array
	messages := []openai.ChatCompletionMessageParamUnion{}

	// Add system prompt if provided
	if systemPrompt != "" {
		messages = append(messages, openai.SystemMessage(systemPrompt))
	}

	// Add user prompt if provided
	if userPrompt != "" {
		messages = append(messages, openai.UserMessage(userPrompt))
	}

	params := openai.ChatCompletionNewParams{
		Messages:  messages,
		Model:     openai.ChatModel(s.model),
		MaxTokens: openai.Int(int64(prompts.MAXTOKEN)),
	}

	resp, err := s.client.Chat.Completions.New(ctx, params)
	if err != nil {
		if s.shouldFallbackToRawChatCompletion(err) {
			return s.executeRawChatCompletion(ctx, toRawChatMessages(systemPrompt, userPrompt))
		}
		return "", fmt.Errorf("OpenAI API error: %w", err)
	}

	if len(resp.Choices) == 0 {
		return "", fmt.Errorf("no response from OpenAI")
	}

	aiResponse := resp.Choices[0].Message.Content
	if aiResponse == "" {
		return "", fmt.Errorf("empty response from OpenAI")
	}

	return aiResponse, nil
}

// ExecutePromptWithMessagesStream executes a prompt through the raw streaming Chat Completions API.
// It is kept separate from ExecutePromptWithMessages so both implementations can be compared safely.
func (s *aiPromptService) ExecutePromptWithMessagesStream(ctx context.Context, systemPrompt string, userPrompt string) (string, error) {
	if systemPrompt == "" && userPrompt == "" {
		return "", fmt.Errorf("at least one of systemPrompt or userPrompt must be provided")
	}
	return s.executeRawChatCompletionStream(ctx, toRawChatMessages(systemPrompt, userPrompt))
}

type rawChatMessage struct {
	Role    string `json:"role"`
	Content string `json:"content"`
}

type rawChatCompletionRequest struct {
	Model          string            `json:"model"`
	Messages       []rawChatMessage  `json:"messages"`
	MaxTokens      int               `json:"max_tokens,omitempty"`
	Temperature    *float64          `json:"temperature,omitempty"`
	Stream         bool              `json:"stream"`
	Thinking       map[string]string `json:"thinking,omitempty"`
	ResponseFormat *struct {
		Type string `json:"type"`
	} `json:"response_format,omitempty"`
}

type rawChatCompletionResponse struct {
	Choices []struct {
		Message struct {
			Content string `json:"content"`
		} `json:"message"`
		Delta struct {
			Content string `json:"content"`
		} `json:"delta"`
	} `json:"choices"`
}

func toRawChatMessages(systemPrompt string, userPrompt string) []rawChatMessage {
	messages := make([]rawChatMessage, 0, 2)
	if systemPrompt != "" {
		messages = append(messages, rawChatMessage{Role: "system", Content: systemPrompt})
	}
	if userPrompt != "" {
		messages = append(messages, rawChatMessage{Role: "user", Content: userPrompt})
	}
	return messages
}

func (s *aiPromptService) shouldFallbackToRawChatCompletion(err error) bool {
	if err == nil {
		return false
	}
	errText := err.Error()
	return strings.Contains(errText, "text/event-stream") ||
		strings.Contains(errText, "expected destination type")
}

func (s *aiPromptService) executeRawChatCompletion(ctx context.Context, messages []rawChatMessage) (string, error) {
	baseURL := strings.TrimRight(s.baseURL, "/")
	if baseURL == "" {
		baseURL = "https://api.openai.com/v1"
	}
	endpoint := baseURL + "/chat/completions"

	body, err := json.Marshal(rawChatCompletionRequest{
		Model:     s.model,
		Messages:  messages,
		MaxTokens: prompts.MAXTOKEN,
		Stream:    false,
	})
	if err != nil {
		return "", fmt.Errorf("failed to marshal raw OpenAI request: %w", err)
	}

	req, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, bytes.NewReader(body))
	if err != nil {
		return "", fmt.Errorf("failed to create raw OpenAI request: %w", err)
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Accept", "application/json")
	if s.apiKey != "" {
		req.Header.Set("Authorization", "Bearer "+s.apiKey)
	}

	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		return "", fmt.Errorf("raw OpenAI API error: %w", err)
	}
	defer resp.Body.Close()

	respBody, err := io.ReadAll(resp.Body)
	if err != nil {
		return "", fmt.Errorf("failed to read raw OpenAI response: %w", err)
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return "", fmt.Errorf("raw OpenAI API status %d: %s", resp.StatusCode, string(respBody))
	}

	contentType := resp.Header.Get("Content-Type")
	var content string
	if strings.Contains(contentType, "text/event-stream") {
		content, err = parseChatCompletionSSE(respBody)
	} else {
		content, err = parseRawChatCompletionJSON(respBody)
	}
	if err != nil {
		return "", err
	}
	if content == "" {
		return "", fmt.Errorf("empty response from raw OpenAI")
	}
	return content, nil
}

func (s *aiPromptService) executeRawChatCompletionStream(ctx context.Context, messages []rawChatMessage) (string, error) {
	return executeRawChatCompletionStreamRequest(ctx, s.apiKey, s.baseURL, s.model, messages)
}

func executeRawChatCompletionStreamRequest(ctx context.Context, apiKey, baseURL, model string, messages []rawChatMessage) (string, error) {
	baseURL = strings.TrimRight(baseURL, "/")
	if baseURL == "" {
		baseURL = "https://api.openai.com/v1"
	}
	endpoint := baseURL + "/chat/completions"
	temperature := 0.0
	startedAt := time.Now()

	body, err := json.Marshal(rawChatCompletionRequest{
		Model:       model,
		Messages:    messages,
		Temperature: &temperature,
		Stream:      true,
		Thinking: map[string]string{
			"type": "disabled",
		},
		ResponseFormat: &struct {
			Type string `json:"type"`
		}{
			Type: "json_object",
		},
	})
	if err != nil {
		return "", fmt.Errorf("failed to marshal streaming OpenAI request: %w", err)
	}

	req, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, bytes.NewReader(body))
	if err != nil {
		return "", fmt.Errorf("failed to create streaming OpenAI request: %w", err)
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Accept", "text/event-stream")
	if apiKey != "" {
		req.Header.Set("Authorization", "Bearer "+apiKey)
	}

	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		return "", fmt.Errorf("streaming OpenAI API error: %w", err)
	}
	defer resp.Body.Close()

	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		respBody, readErr := io.ReadAll(resp.Body)
		if readErr != nil {
			return "", fmt.Errorf("streaming OpenAI API status %d and failed to read response: %w", resp.StatusCode, readErr)
		}
		return "", fmt.Errorf("streaming OpenAI API status %d: %s", resp.StatusCode, string(respBody))
	}

	content, timings, err := parseChatCompletionSSEReader(resp.Body)
	if err != nil {
		return "", err
	}
	if content == "" {
		return "", fmt.Errorf("empty response from streaming OpenAI")
	}
	logger.WithContext(ctx).Info("Streaming AI prompt completed", map[string]interface{}{
		"ttftMs":       timings.TTFT.Milliseconds(),
		"generationMs": timings.Generation.Milliseconds(),
		"apiTotalMs":   time.Since(startedAt).Milliseconds(),
	})
	return content, nil
}

func parseRawChatCompletionJSON(respBody []byte) (string, error) {
	var completion rawChatCompletionResponse
	if err := json.Unmarshal(respBody, &completion); err != nil {
		return "", fmt.Errorf("failed to parse raw OpenAI JSON response: %w", err)
	}
	return extractRawChatCompletionContent(completion), nil
}

type streamTimings struct {
	TTFT       time.Duration
	Generation time.Duration
}

func parseChatCompletionSSE(respBody []byte) (string, error) {
	content, _, err := parseChatCompletionSSEReader(bytes.NewReader(respBody))
	return content, err
}

func parseChatCompletionSSEReader(reader io.Reader) (string, streamTimings, error) {
	var builder strings.Builder
	var timings streamTimings
	startedAt := time.Now()
	var firstTokenAt time.Time

	scanner := bufio.NewScanner(reader)
	scanner.Buffer(make([]byte, 0, 64*1024), 1024*1024)
	for scanner.Scan() {
		line := strings.TrimSpace(scanner.Text())
		if !strings.HasPrefix(line, "data:") {
			continue
		}
		payload := strings.TrimSpace(strings.TrimPrefix(line, "data:"))
		if payload == "" {
			continue
		}
		if payload == "[DONE]" {
			break
		}

		var completion rawChatCompletionResponse
		if err := json.Unmarshal([]byte(payload), &completion); err != nil {
			return "", timings, fmt.Errorf("failed to parse raw OpenAI SSE event: %w", err)
		}
		content := extractRawChatCompletionContent(completion)
		if content == "" {
			continue
		}
		if firstTokenAt.IsZero() {
			firstTokenAt = time.Now()
			timings.TTFT = firstTokenAt.Sub(startedAt)
		}
		builder.WriteString(content)
	}
	if err := scanner.Err(); err != nil {
		return "", timings, fmt.Errorf("failed to scan raw OpenAI SSE response: %w", err)
	}
	if !firstTokenAt.IsZero() {
		timings.Generation = time.Since(firstTokenAt)
	}
	return builder.String(), timings, nil
}

func extractRawChatCompletionContent(completion rawChatCompletionResponse) string {
	var builder strings.Builder
	for _, choice := range completion.Choices {
		if choice.Delta.Content != "" {
			builder.WriteString(choice.Delta.Content)
			continue
		}
		if choice.Message.Content != "" {
			builder.WriteString(choice.Message.Content)
		}
	}
	return builder.String()
}

// ExecutePromptWithTemplate executes a prompt by name using template data
func (s *aiPromptService) ExecutePromptWithTemplate(ctx context.Context, promptName string, data map[string]interface{}) (string, error) {
	if promptName == "" {
		return "", fmt.Errorf("prompt name cannot be empty")
	}

	// Get prompt from registry
	prompt, exists := s.registry.Get(promptName)
	if !exists {
		return "", fmt.Errorf("prompt not found: %s", promptName)
	}

	// Validate input data
	if err := prompt.Validate(data); err != nil {
		return "", fmt.Errorf("input validation failed: %w", err)
	}

	// Execute prompt template
	renderedPrompt, err := prompt.Execute(data)
	if err != nil {
		return "", fmt.Errorf("prompt execution failed: %w", err)
	}

	// Call AI service with rendered prompt
	return s.ExecutePrompt(ctx, renderedPrompt)
}
