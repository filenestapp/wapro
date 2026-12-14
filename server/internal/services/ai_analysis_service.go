package services

import (
	"context"
	"encoding/json"
	"fmt"
	"strings"

	"github.com/openai/openai-go"
	"github.com/wa-plus/wa-plus-extension/server/internal/services/prompts"
)

type AIAnalysisService interface {
	AnalyzeConversations(ctx context.Context, request AnalysisRequest, systemPrompt string, streamCallback func(chunk string) error) error
}

type AnalysisRequest struct {
	Contacts      []ContactInfo `json:"contacts"`
	MessageCount  int           `json:"messageCount"`
	PromptID      string        `json:"promptId"`
	PromptName    string        `json:"promptName"`
	PromptContent string        `json:"promptContent"`
	SystemPrompt  string        `json:"systemPrompt,omitempty"` // Optional system prompt override
	Messages      []Message     `json:"messages"`
}

type ContactInfo struct {
	ID    string `json:"id"`
	Name  string `json:"name"`
	Phone string `json:"phone"`
}

type Message struct {
	ID               string   `json:"id"`
	Serial           string   `json:"serialized,omitempty"`
	ChatID           string   `json:"chatId,omitempty"`
	Type             string   `json:"type"`
	Body             string   `json:"body"`
	Caption          string   `json:"caption,omitempty"`
	Timestamp        int64    `json:"timestamp"`
	T                int64    `json:"t,omitempty"`
	From             string   `json:"from,omitempty"`
	FromName         string   `json:"fromName,omitempty"`
	To               string   `json:"to,omitempty"`
	FromMe           bool     `json:"fromMe,omitempty"`
	Author           string   `json:"author,omitempty"`
	Pushname         string   `json:"pushname,omitempty"`
	NotifyName       string   `json:"notifyName,omitempty"`
	VerifiedName     string   `json:"verifiedName,omitempty"`
	Ack              int      `json:"ack,omitempty"`
	Star             bool     `json:"star,omitempty"`
	Broadcast        bool     `json:"broadcast,omitempty"`
	Forwarded        bool     `json:"forwarded,omitempty"`
	ForwardingScore  int      `json:"forwardingScore,omitempty"`
	HasMedia         bool     `json:"hasMedia,omitempty"`
	MediaKey         string   `json:"mediaKey,omitempty"`
	Mimetype         string   `json:"mimetype,omitempty"`
	Filename         string   `json:"filename,omitempty"`
	Filesize         int      `json:"filesize,omitempty"`
	Lat              float64  `json:"lat,omitempty"`
	Lng              float64  `json:"lng,omitempty"`
	Loc              string   `json:"loc,omitempty"`
	QuotedMsgID      string   `json:"quotedMsgId,omitempty"`
	QuotedMsg        *Message `json:"quotedMsg,omitempty"`
	IsGroupMsg       bool     `json:"isGroupMsg,omitempty"`
	BizPrivacyStatus int      `json:"bizPrivacyStatus,omitempty"`
	Accuracy         float64  `json:"accuracy,omitempty"`
	Speed            float64  `json:"speed,omitempty"`
}

type aiAnalysisService struct {
	client *openai.Client
	model  string
}

// Prompt templates are now centralized in prompts.go

func NewAIAnalysisService(apiKey, baseURL, model string) AIAnalysisService {
	if model == "" {
		model = prompts.DOUBAO_THINKING
	}

	client := prompts.GetOpenAIClient(apiKey, baseURL)

	return &aiAnalysisService{
		client: client,
		model:  model,
	}
}

func (s *aiAnalysisService) AnalyzeConversations(ctx context.Context, request AnalysisRequest, systemPrompt string, streamCallback func(chunk string) error) error {
	// Use provided system prompt or fall back to default
	if systemPrompt == "" {
		if request.PromptContent == "" {
			systemPrompt = prompts.AIAnalysisSystemPrompt
		} else {
			systemPrompt = request.PromptContent
		}
	}

	// Build user message with conversation data
	userMessage := s.buildUserMessage(request)

	// Prepare streaming parameters
	params := openai.ChatCompletionNewParams{
		Messages: []openai.ChatCompletionMessageParamUnion{
			openai.SystemMessage(systemPrompt),
			openai.UserMessage(userMessage),
		},
		Model:       openai.ChatModel(s.model),
		MaxTokens:   openai.Int(4096),
		Temperature: openai.Float(0.7),
	}

	// Create streaming completion
	stream := s.client.Chat.Completions.NewStreaming(ctx, params)

	// Process stream chunks
	for stream.Next() {
		chunk := stream.Current()

		if len(chunk.Choices) > 0 {
			delta := chunk.Choices[0].Delta
			if delta.Content != "" {
				// Send chunk to callback
				if err := streamCallback(delta.Content); err != nil {
					// Callback failed - send structured error event
					s.sendErrorEvent(streamCallback, "CALLBACK_ERROR", fmt.Sprintf("Stream callback failed: %v", err))
					return fmt.Errorf("stream callback error: %w", err)
				}
			}
		}
	}

	// Check for streaming errors
	if err := stream.Err(); err != nil {
		// Send structured error event before returning
		s.sendErrorEvent(streamCallback, s.classifyError(err), fmt.Sprintf("Analysis failed: %v", err))
		return fmt.Errorf("streaming error: %w", err)
	}

	return nil
}

// classifyError determines the type of error for better client handling
func (s *aiAnalysisService) classifyError(err error) string {
	if err == nil {
		return "UNKNOWN_ERROR"
	}

	errMsg := err.Error()

	// Check for context cancellation
	if errMsg == "context canceled" || errMsg == "context deadline exceeded" {
		return "TIMEOUT_ERROR"
	}

	// Check for network/connection errors
	if contains(errMsg, "connection") || contains(errMsg, "network") || contains(errMsg, "EOF") {
		return "NETWORK_ERROR"
	}

	// Check for rate limiting
	if contains(errMsg, "rate limit") || contains(errMsg, "429") {
		return "RATE_LIMIT_ERROR"
	}

	// Check for API errors
	if contains(errMsg, "API error") || contains(errMsg, "authentication") || contains(errMsg, "401") {
		return "API_ERROR"
	}

	// Check for quota errors
	if contains(errMsg, "quota") || contains(errMsg, "insufficient") {
		return "QUOTA_ERROR"
	}

	// Check for timeout
	if contains(errMsg, "timeout") || contains(errMsg, "deadline") {
		return "TIMEOUT_ERROR"
	}

	// Default to generic error
	return "PROCESSING_ERROR"
}

// sendErrorEvent sends a structured error event through the callback
func (s *aiAnalysisService) sendErrorEvent(streamCallback func(chunk string) error, errorType, errorMessage string) {
	errorData := map[string]any{
		"type":    errorType,
		"message": errorMessage,
	}

	errorJSON, err := json.Marshal(errorData)
	if err != nil {
		// Fallback to plain text if JSON marshaling fails
		errorJSON = []byte(fmt.Sprintf(`{"type":"%s","message":"%s"}`, errorType, errorMessage))
	}

	// Send as SSE error event: "event: error\ndata: {json}\n\n"
	errorEvent := fmt.Sprintf("event:error\ndata:%s\n\n", string(errorJSON))

	// Ignore callback errors here since we're already in an error state
	_ = streamCallback(errorEvent)
}

// contains is a helper function to check if a string contains a substring (case-insensitive)
func contains(s, substr string) bool {
	return strings.Contains(strings.ToLower(s), strings.ToLower(substr))
}

func (s *aiAnalysisService) buildUserMessage(request AnalysisRequest) string {
	// Convert request to JSON for structured data
	requestJSON, _ := json.MarshalIndent(map[string]interface{}{
		"contacts":      request.Contacts,
		"messageCount":  request.MessageCount,
		"totalMessages": len(request.Messages),
	}, "", "  ")

	// Format messages for analysis
	messagesText := ""
	for i, msg := range request.Messages {
		timestamp := fmt.Sprintf("%d", msg.Timestamp)
		messageType := "text"
		if msg.HasMedia {
			messageType = msg.Type
		}

		// Try to get the best sender name available
		senderName := "Unknown"
		if msg.FromMe {
			senderName = "Me"
		} else if msg.NotifyName != "" {
			senderName = msg.NotifyName
		} else if msg.Pushname != "" {
			senderName = msg.Pushname
		} else if msg.Author != "" {
			senderName = msg.Author
		} else if msg.FromName != "" {
			senderName = msg.FromName
		} else if msg.VerifiedName != "" {
			senderName = msg.VerifiedName
		}

		// Use caption if body is empty and caption exists
		content := msg.Body
		if content == "" && msg.Caption != "" {
			content = msg.Caption
		}

		messagesText += fmt.Sprintf("\n[%d] %s - %s (%s): %s",
			i+1,
			timestamp,
			senderName,
			messageType,
			content,
		)
	}

	userMessage := fmt.Sprintf(`
**Request Details**:
%s

**Conversation Messages**:
%s

Please provide a comprehensive analysis in Markdown format following the structure outlined in the system prompt.`,
		string(requestJSON),
		messagesText,
	)

	return userMessage
}
