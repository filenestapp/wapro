package services

import (
	"context"
	"encoding/json"
	"fmt"
	"regexp"
	"strings"

	"github.com/wa-plus/wa-plus-extension/server/internal/services/prompts"
)

type AITranslatorService interface {
	Translate(ctx context.Context, text string, targetLanguage string, model string, maxTokens int) (map[string]interface{}, error)
	TranslateChat(ctx context.Context, chatContent interface{}, text string, targetLanguage string) (map[string]interface{}, error)
	GenerateChatReplies(ctx context.Context, messages interface{}, outputLanguage string) (map[string]interface{}, error)
	FunctionClick(ctx context.Context, messageText string, function string) (map[string]interface{}, error)
	GenerateTextVariations(ctx context.Context, text string, count int) (map[string]interface{}, error)
}

type aiTranslatorService struct {
	apiKey  string
	baseURL string
	model   string
}

// Prompt constants are now centralized in prompts.go

// functionClickPrompts maps a FunctionClick function name to its system prompt.
// Register product-level message functions here.
var functionClickPrompts = map[string]string{}

func NewAITranslatorService(apiKey, baseURL, model string) AITranslatorService {
	if model == "" {
		model = prompts.DOUBAO_FLASH
	}

	return &aiTranslatorService{
		apiKey:  apiKey,
		baseURL: baseURL,
		model:   model,
	}
}

// callModel executes the model through the raw streaming Chat Completions API.
func (s *aiTranslatorService) callModel(ctx context.Context, systemPrompt string, userMessage string) (string, error) {
	messages := []rawChatMessage{{Role: "system", Content: systemPrompt}}
	if userMessage != "" {
		messages = append(messages, rawChatMessage{Role: "user", Content: userMessage})
	}
	return executeRawChatCompletionStreamRequest(ctx, s.apiKey, s.baseURL, s.model, messages)
}

func (s *aiTranslatorService) Translate(ctx context.Context, text string, targetLanguage string, model string, maxTokens int) (map[string]interface{}, error) {
	if text == "" {
		return nil, fmt.Errorf("text cannot be empty")
	}

	if targetLanguage == "" {
		targetLanguage = "en"
	}

	// Replace {OUTPUT_LANGUAGE} in the prompt
	systemPrompt := strings.ReplaceAll(prompts.NormalTranslatorPrompt, "{OUTPUT_LANGUAGE}", targetLanguage)

	if model == "" {
		model = s.model
	}

	aiResponse, err := executeRawChatCompletionStreamRequest(ctx, s.apiKey, s.baseURL, model, []rawChatMessage{
		{Role: "system", Content: systemPrompt},
		{Role: "user", Content: text},
	})
	if err != nil {
		return nil, err
	}

	// Extract JSON from the response
	result, err := extractJSON(aiResponse)
	if err != nil {
		// fmt.Printf("failed to extract JSON from response: %v\n", err)
		return nil, fmt.Errorf("failed to extract JSON from response: %w", err)
	}

	// fmt.Printf("Extracted JSON: %v\n", result)

	return result, nil
}

func sanitizeJSONStrings(s string) string {
	re := regexp.MustCompile(`"([^"\\]*(\\.[^"\\]*)*)"`)

	return re.ReplaceAllStringFunc(s, func(str string) string {
		// str 形如："......"
		// 我们只处理里面的内容
		inside := str[1 : len(str)-1]
		inside = strings.ReplaceAll(inside, "\r\n", `\n`)
		inside = strings.ReplaceAll(inside, "\n", `\n`)
		inside = strings.ReplaceAll(inside, "\r", `\n`)
		return `"` + inside + `"`
	})
}

// extractJSON extracts JSON object from a string that may contain other text
func extractJSON(s string) (map[string]interface{}, error) {
	s = strings.TrimSpace(s)

	// 先尝试直接解析（加 sanitize）
	{
		clean := sanitizeJSONStrings(s)
		var result map[string]interface{}
		if err := json.Unmarshal([]byte(clean), &result); err == nil {
			return result, nil
		}
	}

	// 尝试 markdown code block
	codeBlockRe := regexp.MustCompile("```(?:json)?\\s*([\\s\\S]*?)```")
	codeMatches := codeBlockRe.FindStringSubmatch(s)
	if len(codeMatches) > 1 {
		jsonStr := strings.TrimSpace(codeMatches[1])
		jsonStr = sanitizeJSONStrings(jsonStr)

		var candidate map[string]interface{}
		if err := json.Unmarshal([]byte(jsonStr), &candidate); err == nil {
			return candidate, nil
		}
	}

	// 用正则提取 JSON 片段再试
	re := regexp.MustCompile(`(?s)\{[^{}]*(?:\{[^{}]*\}[^{}]*)*\}`)
	matches := re.FindAllString(s, -1)

	for _, match := range matches {
		jsonStr := sanitizeJSONStrings(match)

		var candidate map[string]interface{}
		if err := json.Unmarshal([]byte(jsonStr), &candidate); err == nil {
			return candidate, nil
		}
	}

	return nil, fmt.Errorf("no valid JSON found in response: %s", s)
}

// TranslateChat translates text with chat context
func (s *aiTranslatorService) TranslateChat(ctx context.Context, chatContent interface{}, text string, targetLanguage string) (map[string]interface{}, error) {
	if text == "" {
		return nil, fmt.Errorf("text cannot be empty")
	}

	if targetLanguage == "" {
		targetLanguage = "en"
	}

	// Build request payload
	requestData := map[string]interface{}{
		"chatContent":    chatContent,
		"text":           text,
		"targetLanguage": targetLanguage,
	}

	requestJSON, err := json.Marshal(requestData)
	if err != nil {
		return nil, fmt.Errorf("failed to marshal request: %w", err)
	}

	aiResponse, err := s.callModel(ctx, prompts.ChatTranslatorPrompt, string(requestJSON))
	if err != nil {
		return nil, err
	}

	result, err := extractJSON(aiResponse)
	if err != nil {
		return nil, fmt.Errorf("failed to extract JSON from response: %w", err)
	}

	return result, nil
}

// GenerateChatReplies generates smart replies based on chat messages
func (s *aiTranslatorService) GenerateChatReplies(ctx context.Context, messages interface{}, outputLanguage string) (map[string]interface{}, error) {
	if messages == nil {
		return nil, fmt.Errorf("messages cannot be empty")
	}

	if outputLanguage == "" {
		outputLanguage = "en"
	}

	// Convert messages to JSON string
	messagesJSON, err := json.Marshal(messages)
	if err != nil {
		return nil, fmt.Errorf("failed to marshal messages: %w", err)
	}

	// Replace {OUTPUT_LANGUAGE} in the prompt
	systemPrompt := strings.ReplaceAll(prompts.GenerateChatRepliesPrompt, "{OUTPUT_LANGUAGE}", outputLanguage)

	aiResponse, err := s.callModel(ctx, systemPrompt, string(messagesJSON))
	if err != nil {
		return nil, err
	}

	result, err := extractJSON(aiResponse)
	if err != nil {
		return nil, fmt.Errorf("failed to extract JSON from response: %w", err)
	}

	return result, nil
}

// FunctionClick executes AI function based on message context
func (s *aiTranslatorService) FunctionClick(ctx context.Context, messageText string, function string) (map[string]interface{}, error) {
	if messageText == "" {
		return nil, fmt.Errorf("messageText cannot be empty")
	}

	if function == "" {
		return nil, fmt.Errorf("function cannot be empty")
	}

	// Determine which prompt to use based on function type
	systemPrompt, ok := functionClickPrompts[function]
	if !ok {
		return nil, fmt.Errorf("unsupported function: %s", function)
	}

	aiResponse, err := s.callModel(ctx, systemPrompt, messageText)
	if err != nil {
		return nil, err
	}

	result, err := extractJSON(aiResponse)
	if err != nil {
		return nil, fmt.Errorf("failed to extract JSON from response: %w", err)
	}

	return result, nil
}

// GenerateTextVariations generates multiple variations of a text message
func (s *aiTranslatorService) GenerateTextVariations(ctx context.Context, text string, count int) (map[string]interface{}, error) {
	if text == "" {
		return nil, fmt.Errorf("text cannot be empty")
	}

	if count <= 0 {
		count = 3
	}

	// Build request message
	requestMessage := fmt.Sprintf("Original text: %s\n\nNumber of variations: %d", text, count)

	aiResponse, err := s.callModel(ctx, prompts.RADOMTEXTPROMPT, requestMessage)
	if err != nil {
		return nil, err
	}

	result, err := extractJSON(aiResponse)
	if err != nil {
		return nil, fmt.Errorf("failed to extract JSON from response: %w", err)
	}

	return result, nil
}
